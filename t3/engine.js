/* XDJ-T3 deck engine. Runs inside an AudioWorklet, or on the main thread as a fallback.
   Positions are in source samples (float). Track data may be Float32, or Int16 plus m.scale. */
function T3Engine(g) {
  const XF = 240;          /* fade-out of whatever was playing before a jump */
  const FIN = 72;          /* fade-in after a jump, 1.5 ms (8 samples when landing right on an attack) */
  const LX = 240;          /* loop seam crossfade, done just before the wrap */
  const SX = 384;          /* key lock splice crossfade */
  const SR_ = 576, REF = 512, DEC = 4;           /* key lock search half-range, match length, coarse step */
  const REFN = REF / DEC, CN = (2 * SR_ + REF) / DEC + 1;
  const BLK = 128;         /* attack detector block */
  const PH = 1024, TAPS = 8, SINC = new Float32Array((PH + 1) * TAPS);   /* 8 tap windowed sinc for tempo changes */
  for (let f = 0; f <= PH; f++) {
    let sum = 0;
    for (let t = 0; t < TAPS; t++) {
      const x = t - 3 - f / PH, y = Math.PI * x * 0.94, w = Math.cos(Math.PI * x / 8.4);
      SINC[f * TAPS + t] = (Math.abs(x) < 1e-9 ? 1 : Math.sin(y) / y) * (Math.abs(x) < 4.2 ? w * w : 0); sum += SINC[f * TAPS + t];
    }
    for (let t = 0; t < TAPS; t++) SINC[f * TAPS + t] /= sum;
  }
  const REG = {};          /* decks living in this thread, so sync can compare exact positions */

  class DeckDSP {
    constructor(sr, post) {
      this.sr = sr; this.post = post || function () {};
      this.L = null; this.R = null; this.len = 0; this.step = 1; this.gain = 1;
      this.pos = 0; this.shadow = 0; this.v = 0;
      this.playing = false; this.rate = 1; this.bend = 0;
      this.scratching = false; this.scratchVel = 0; this.hand = null;
      this.reverse = false; this.keylock = false; this.slip = false;
      this.loop = null; this.rollLoop = null; this.diverted = false;
      this.fade = 1; this.fin = FIN; this.lvl = 0; this.tick = 0; this.time = null; this.id = -1;
      this.a = 0; this.b = 0;
      this.ghosts = [];
      for (let i = 0; i < 4; i++) this.ghosts.push({ on: false, p: 0, inc: 0, lp: null, g: 0, dg: 0 });
      /* key lock: h1 is the playing head, h0 the head being faded out */
      this.st = false; this.h1 = 0; this.l1 = null; this.h0 = 0; this.l0 = null; this.sx = 0; this.wait = 0;
      this.ref = new Float32Array(REFN); this.cand = new Float32Array(CN);
      this.scan = 0; this.env = 0; this.hit = -1;
      this.kS = 1 - Math.exp(-1 / (sr * 0.004)); this.kL = 1 - Math.exp(-1 / (sr * 0.003)); this.kM = 1 - Math.exp(-1 / (sr * 0.012));
    }
    msg(m) {
      switch (m.t) {
        case 'id': this.id = m.id; REG[m.id] = this; break;
        case 'unload': this.L = this.R = null; this.len = 0; this.playing = false; this.v = 0; break;
        case 'load':
          this.L = m.L; this.R = m.R || m.L; this.len = m.L.length; this.step = m.sr / this.sr; this.gain = m.scale || 1;
          this.pos = this.shadow = 0; this.v = 0; this.playing = false; this.loop = this.rollLoop = null;
          this.diverted = false; this.st = false; this.hand = null;
          for (const q of this.ghosts) q.on = false;
          this.report(0); break;
        case 'play':
          this.n = m.n;
          if (m.on && !this.playing && !this.scratching && this.L) {
            /* start at full speed at once: the first beat stays sharp and sync has no lag */
            if (Math.abs(this.v) < 0.5) { this.ghost(); this.v = this.goal(true); this.start(); }
          }
          this.playing = m.on; break;
        case 'seek': this.jump(m.pos); this.shadow = this.pos; break;
        case 'nudge': { const s = this.shadow; this.jump(this.pos + m.by); this.shadow = this.away() ? s + m.by : this.pos; break; }
        case 'align': this.align(m); break;
        case 'set':
          if (m.v.scratching && !this.scratching) this.hand = null;
          if (m.v.scratching === false) this.hand = null;
          Object.assign(this, m.v); break;
        case 'scratch': this.hand = (this.hand == null ? this.pos : this.hand) + m.by; break; /* hand moved by m.by samples */
        case 'loop': {
          const old = this.loop, n = m.loop; this.loop = n;
          if (m.seek != null) { this.jump(m.seek); this.shadow = this.pos; }
          /* a new or shortened loop that already ends behind us: fold back in, on the beat */
          else if (n && n.out > n.in && this.pos >= n.out && !this.rollLoop && (!old || Math.abs(old.in - n.in) < 1) &&
            (!old || this.pos < old.out + 1)) this.jump(n.in + (this.pos - n.in) % (n.out - n.in));
          break;
        }
        case 'roll': {
          const n = this.rollLoop = m.loop || null;
          if (n && this.pos >= n.out) { const s = this.shadow; this.jump(n.in + (this.pos - n.in) % (n.out - n.in)); this.shadow = s; }
          break;
        }
      }
    }
    goal(playing) {
      return playing ? (this.reverse ? -1 : 1) * (this.rate + this.bend) : 0;
    }
    away() { return !!this.rollLoop || (this.slip && (this.scratching || this.reverse || !!this.loop)); }
    /* keep what is sounding now as a short fade-out, so any jump is click free */
    ghost() {
      if (!this.L) return;
      const g0 = this.fade * this.fade * (3 - 2 * this.fade);
      if (this.st) {
        const w = this.sx > 0 ? this.sx / SX : 0;
        this.addGhost(this.h1, this.step, this.l1, g0 * (1 - w));
        if (w > 0) this.addGhost(this.h0, this.step, this.l0, g0 * w);
      } else this.addGhost(this.pos, this.v * this.step, this.rollLoop || this.loop, g0 * this.lvl);
      this.st = false; this.sx = 0;
    }
    addGhost(p, inc, lp, lvl) {
      if (lvl < 1e-4) return;
      let q = this.ghosts[0];
      for (const c of this.ghosts) { if (!c.on) { q = c; break; } if (c.g < q.g) q = c; }
      q.on = true; q.p = p; q.inc = inc; q.lp = lp; q.g = lvl; q.dg = lvl / XF;
    }
    jump(p) {
      this.ghost();
      this.pos = Math.max(0, Math.min(this.len - 2, p));
      if (!this.playing && !this.scratching) this.v = 0; /* stopped deck stays exactly on the cue */
      this.start(); this.hit = -1; this.hand = null; this.report(0);
    }
    /* begin sounding at pos: soft fade-in, or almost none if there is quiet before it and a hit on it */
    start() {
      this.fade = 0; this.lvl = Math.min(1, Math.abs(this.v) * 25);
      const L = this.L, p = this.pos | 0; let a = 0, b = 1e-6; if (!L) return;
      for (let i = 2; i < 66; i++) { if (p - i >= 0) a = Math.max(a, Math.abs(L[p - i])); if (p + i < this.len) b = Math.max(b, Math.abs(L[p + i])); }
      this.fin = a < b * 0.08 ? 8 : FIN;
    }
    /* line this deck's beat up with another deck, using both exact positions */
    align(m) {
      const o = REG[m.with]; if (!o || !o.L || !this.L || !o.playing || !m.beat || !m.mBeat) return;
      let mp = o.pos; if (o.time != null && this.time != null) mp += (this.time - o.time) * o.v * o.sr * o.step;
      const fr = x => x - Math.floor(x);
      let pm = (mp - m.mFirst) / m.mBeat, ps = (this.pos - m.first) / m.beat, diff;
      const ratio = (m.beat / this.step / Math.abs(this.rate || 1)) / (m.mBeat / o.step / Math.abs(o.rate || 1));
      if (ratio > 1.5) { diff = fr(pm) - fr(ps * 2); diff -= Math.round(diff); diff /= 2; }
      else if (ratio < 0.67) { diff = fr(pm * 2) - fr(ps); diff -= Math.round(diff); }
      else { diff = fr(pm) - fr(ps); diff -= Math.round(diff); }
      if (Math.abs(diff * m.beat) < this.sr * 0.0005) return;
      let p = this.pos + diff * m.beat; const lp = this.loop;
      if (lp && this.pos >= lp.in && this.pos < lp.out) { if (p >= lp.out) p -= lp.out - lp.in; else if (p < lp.in) p += lp.out - lp.in; }
      while (p < 0) p += m.beat;
      this.msg({ t: 'nudge', by: p - this.pos });
    }
    /* one stereo sample at p into this.a / this.b. 8 tap sinc; averaged when moving fast (less aliasing) */
    at(p, inc) {
      const L = this.L, R = this.R, s = Math.abs(inc);
      if (p < 0 || p >= this.len - 1) { this.a = this.b = 0; return; }
      if (s > 1.7) {
        const n = Math.min(16, Math.ceil(s)), d = s / n; let a = 0, b = 0, q = p - s / 2 + d / 2;
        for (let i = 0; i < n; i++, q += d) {
          if (q < 0 || q >= this.len - 1) continue;
          const k = q | 0, f = q - k; a += L[k] + (L[k + 1] - L[k]) * f; b += R[k] + (R[k + 1] - R[k]) * f;
        }
        const m = this.gain / n; this.a = a * m; this.b = b * m; return;
      }
      const i = p | 0, f = p - i, gn = this.gain;
      if (f === 0) { this.a = L[i] * gn; this.b = R[i] * gn; return; }
      if (i < 3 || i + 5 > this.len) { this.a = (L[i] + (L[i + 1] - L[i]) * f) * gn; this.b = (R[i] + (R[i + 1] - R[i]) * f) * gn; return; }
      let o = Math.round(f * PH) * TAPS, a = 0, b = 0;
      for (let j = i - 3; j < i + 5; j++, o++) { const c = SINC[o]; a += L[j] * c; b += R[j] * c; }
      this.a = a * gn; this.b = b * gn;
    }
    /* same, with the loop seam crossfaded into the lead-in of the other end */
    read(p, inc, lp) {
      this.at(p, inc);
      if (!lp) return;
      const n = lp.out - lp.in, x = Math.min(LX, n / 4);
      let w = 0, q = 0;
      if (inc > 0) { if (p > lp.out - x && p < lp.out) { w = (p - lp.out + x) / x; q = p - n; } }
      else if (p >= lp.in && p < lp.in + x) { w = 1 - (p - lp.in) / x; q = p + n; }
      if (w > 0) { const a = this.a * (1 - w), b = this.b * (1 - w); this.at(q, inc); this.a = a + this.a * w; this.b = b + this.b * w; }
    }
    /* advance p by inc, wrapping only when the loop end is actually crossed */
    wrap(p, inc, lp) {
      const n = p + inc;
      if (lp && lp.out > lp.in) {
        if (inc > 0 && p < lp.out && n >= lp.out) return lp.in + (n - lp.out) % (lp.out - lp.in);
        if (inc < 0 && p >= lp.in && n < lp.in) return n + (lp.out - lp.in);
      }
      return n;
    }
    drift() {
      let d = this.h1 - this.pos; const lp = this.l1;
      if (lp) { const n = lp.out - lp.in; if (d > n / 2) d -= n; else if (d < -n / 2) d += n; }
      return d;
    }
    /* key lock: move the playing head to a spot near the true position that continues the waveform */
    splice(range, lp) {
      const L = this.L, R = this.R, len = this.len, ref = this.ref, cand = this.cand;
      const mono = i => (i < 0 || i >= len ? 0 : L[i] + R[i]);
      const h = Math.round(this.h1), t = Math.round(this.pos), c0 = t - range, cn = ((2 * range + REF) / DEC | 0) + 1;
      let er = 1e-9;
      for (let i = 0; i < REFN; i++) { const x = mono(h + i * DEC); ref[i] = x; er += x * x; }
      for (let i = 0; i < cn; i++) cand[i] = mono(c0 + i * DEC);
      let e = 1e-9, best = -9, bo = 0; for (let i = 0; i < REFN; i++) e += cand[i] * cand[i];
      const no = (2 * range / DEC | 0) + 1;
      for (let o = 0; o < no; o++) {
        let s = 0; for (let i = 0; i < REFN; i++) s += ref[i] * cand[o + i];
        const off = (o * DEC - range) / SR_, sc = s / Math.sqrt(er * Math.max(e, 1e-9)) - 0.12 * off * off;
        if (sc > best) { best = sc; bo = o; }
        const x = cand[o], y = cand[o + REFN] || 0; e += y * y - x * x;
      }
      let fb = c0 + bo * DEC, fs = -9;
      for (let o = -DEC; o <= DEC; o++) {
        let s = 0, q = 1e-9; const k = c0 + bo * DEC + o;
        for (let i = 0; i < REF; i += 3) { const x = mono(k + i); s += x * mono(h + i); q += x * x; }
        s /= Math.sqrt(q); if (s > fs) { fs = s; fb = k; }
      }
      this.h0 = this.h1; this.l0 = this.l1; this.sx = SX;
      this.h1 = Math.max(0, fb + (this.h1 - h)); this.l1 = lp && this.h1 < lp.out ? lp : null;
      return best;
    }
    /* look ahead for a drum attack, so it can be played whole and on time */
    lookahead() {
      const at = Math.round(this.pos) + 1536, L = this.L, R = this.R; let e = 0;
      if (at + BLK < this.len) for (let i = at + 1; i < at + BLK; i += 2) { const x = (L[i] + R[i] - L[i - 1] - R[i - 1]) * this.gain, y = (L[i] + R[i]) * this.gain; e += x * x * 4 + y * y * 0.02; }
      if (e > 0.02 && e > this.env * 6 && this.hit < 0) this.hit = at;
      this.env += (e - this.env) * (e > this.env ? 0.5 : 0.12);
    }
    report(ahead) {
      const now = typeof currentTime !== 'undefined' ? currentTime + ahead / this.sr : this.time;
      this.time = now;
      this.post({ t: 'pos', n: this.n, pos: this.pos, v: this.v, playing: this.playing, time: now, slip: this.shadow, loop: this.loop });
    }
    process(oL, oR, n) {
      if (!this.L) { oL.fill(0); oR.fill(0); return; }
      const away = this.away();
      if (this.diverted && !away) { this.jump(this.shadow); if (this.playing && !this.scratching) { this.v = this.goal(true); this.lvl = 1; } }
      this.diverted = away;
      const lp = this.rollLoop || this.loop, step = this.step, scr = this.scratching;
      let target = scr ? this.scratchVel : this.goal(this.playing);
      const k = scr ? this.kS : this.kM;
      const spd = this.rate + this.bend;
      const want = this.keylock && !scr && !this.reverse && this.playing && spd > 0.4 && spd < 2.05 && Math.abs(spd - 1) > 0.0008;
      if (want && !this.st && Math.abs(this.v - spd) < 0.03) { this.st = true; this.h1 = this.pos; this.l1 = lp; this.sx = 0; this.wait = 0; this.hit = -1; this.scan = 0; }
      else if (!want && this.st) { this.ghost(); this.start(); }
      const adv = step * spd;
      for (let i = 0; i < n; i++) {
        if (scr && this.hand != null) {
          /* hand position is known: chase it, so the sticker and the sound never drift apart */
          target = Math.max(-14, Math.min(14, (this.hand - this.pos) / (step * this.sr * 0.014)));
        }
        this.v += (target - this.v) * k;
        if (Math.abs(this.v) < 1e-4 && Math.abs(target) < 1e-4) this.v = 0;
        let l = 0, r = 0;
        const v = this.v;
        this.lvl += (Math.min(1, Math.abs(v) * 25) - this.lvl) * this.kL;
        if (v !== 0) {
          const inc = v * step;
          if (this.st) {
            if (--this.scan <= 0) { this.scan = BLK; this.lookahead(); }
            if (this.wait > 0) this.wait--;
            if (this.sx <= 0) {
              const d = this.drift(), ad = Math.abs(d);
              if (this.hit >= 0) {
                /* an attack is coming: get back on time just before it, then leave it alone */
                const left = this.hit - Math.max(this.h1, this.pos);
                if (left < -900 || left > 4000) this.hit = -1;
                else if (left > 0 && left < SX + 320 && ad > 60 && this.wait < 1e6) { this.splice(left > SX ? 48 : 24, lp); this.wait = 1200; }
                else if (left < 0 && ad > 700 && this.wait <= 0) { this.splice(SR_, lp); this.wait = 200; }
              } else if (ad > 340 && this.wait <= 0) {
                const q = this.splice(SR_, lp); this.wait = q < 0.5 ? 480 : 200;
              }
            }
            this.read(this.h1, step, this.l1); l = this.a; r = this.b;
            if (this.sx > 0) {
              const w = this.sx / SX; this.read(this.h0, step, this.l0);
              l = l * (1 - w) + this.a * w; r = r * (1 - w) + this.b * w;
              this.h0 = this.wrap(this.h0, step, this.l0); this.sx--;
            }
            this.h1 = this.wrap(this.h1, step, this.l1);
            if (this.l1 !== lp) this.l1 = lp;
          } else {
            this.read(this.pos, inc, lp); l = this.a; r = this.b;
            l *= this.lvl; r *= this.lvl;
          }
          this.pos = this.wrap(this.pos, inc, lp);
        }
        if (away) {
          if (this.playing) this.shadow = this.rollLoop && !this.slip ? this.wrap(this.shadow, adv, this.loop) : this.shadow + adv;
        } else this.shadow = this.pos;
        if (this.pos < 0) { this.pos = 0; this.v = 0; }
        if (this.pos >= this.len - 2) { this.ghost(); this.pos = this.len - 2; this.v = 0; if (!scr) this.playing = false; }
        if (this.fade < 1) { this.fade = Math.min(1, this.fade + 1 / this.fin); const w = this.fade * this.fade * (3 - 2 * this.fade); l *= w; r *= w; }
        for (let q = 0; q < 4; q++) {
          const gh = this.ghosts[q]; if (!gh.on) continue;
          this.read(gh.p, gh.inc, gh.lp); l += this.a * gh.g; r += this.b * gh.g;
          gh.p = this.wrap(gh.p, gh.inc, gh.lp); gh.g -= gh.dg; if (gh.g <= 0) gh.on = false;
        }
        oL[i] = l; oR[i] = r;
      }
      if (this.time != null) this.time += n / this.sr;
      this.tick += n;
      if (this.tick >= 768) { this.tick = 0; this.report(n); }
    }
  }
  if (typeof registerProcessor === 'function') {
    registerProcessor('t3-deck', class extends AudioWorkletProcessor {
      constructor() {
        super();
        this.d = new DeckDSP(sampleRate, m => this.port.postMessage(m));
        this.port.onmessage = e => this.d.msg(e.data);
      }
      process(inputs, outputs) {
        const o = outputs[0];
        this.d.time = currentTime;
        this.d.process(o[0], o[1] || o[0], o[0].length);
        return true;
      }
    });
  } else g.T3DeckDSP = DeckDSP;
}
if (typeof window !== 'undefined') window.T3Engine = T3Engine;
T3Engine(typeof window !== 'undefined' ? window : globalThis);
