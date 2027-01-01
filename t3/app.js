'use strict';
const $ = s => document.querySelector(s);
const el = (tag, cls, parent, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (parent) parent.appendChild(e); return e; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const place = (e, x, y, w, h) => { Object.assign(e.style, { left: x + 'px', top: y + 'px' }); if (w != null) e.style.width = w + 'px'; if (h != null) e.style.height = h + 'px'; return e; };
let toastT; function toast(t, ms) { const e = $('#toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => e.style.display = 'none', ms || 2200); }
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };

let ctx, mix, engineMode = '';
const decks = [];
const library = [];

/* ---------------- controls ---------------- */
/* In sideways mode the unit is turned 90 degrees, so touches are read in the unit's own axes. */
let rot = false;
const pt = e => rot ? { x: e.clientY, y: -e.clientX } : { x: e.clientX, y: e.clientY };
const box = n => { const r = n.getBoundingClientRect(); return rot ? { left: r.top, top: -r.right, width: r.height, height: r.width } : r; };
/* a short tick in the thumb where the phone allows it */
const buzz = () => { try { if (navigator.vibrate) navigator.vibrate(8); } catch (e) {} };
function press(btn, down, up) {
  btn.addEventListener('pointerdown', e => { e.preventDefault(); try { btn.setPointerCapture(e.pointerId); } catch (x) {} btn.classList.add('down'); down && down(e); });
  const end = e => { if (!btn.classList.contains('down')) return; btn.classList.remove('down'); up && up(e); };
  btn.addEventListener('pointerup', end); btn.addEventListener('pointercancel', end); btn.addEventListener('lostpointercapture', end);
  /* no ghost click: a button that opens a panel must not also press what appears under the finger */
  btn.addEventListener('touchend', e => e.preventDefault(), { passive: false });
  return btn;
}
function btn(parent, label, x, y, w, h, down, up, cls) { const b = el('button', cls || '', parent, label); place(b, x, y, w, h); return press(b, down, up); }
function grab(n) { n.addEventListener('pointerdown', () => n.classList.add('down')); for (const e of ['pointerup', 'pointercancel', 'lostpointercapture']) n.addEventListener(e, () => n.classList.remove('down')); }
function knob(parent, label, x, y, def, onChange) {
  const k = el('div', 'knob', parent); place(k, x, y); const dial = el('i', '', k); const sp = el('span', '', k, label);
  let v = def, sy, sv, last = 0, moved = false;
  const set = n => { v = clamp(n, 0, 1); dial.style.setProperty('--r', (v - 0.5) * 270 + 'deg'); onChange(v); };
  k.addEventListener('pointerdown', e => { e.preventDefault(); try { k.setPointerCapture(e.pointerId); } catch (x) {} sy = pt(e).y; sv = v; const n = Date.now(); if (!moved && n - last < 300) { set(def); sv = def; } moved = false; last = n; });
  k.addEventListener('pointermove', e => { if (!k.hasPointerCapture(e.pointerId)) return; const y = pt(e).y; if (Math.abs(sy - y) > 4) moved = true; let n = sv + (sy - y) / 130; if (def === 0.5 && Math.abs(n - 0.5) < 0.03) n = 0.5; set(n); });
  dial.style.setProperty('--r', (v - 0.5) * 270 + 'deg');
  grab(k);
  return { set, get: () => v, label: sp, el: k };
}
function fader(parent, x, y, w, h, vertical, def, onChange) {
  const f = el('div', 'fader ' + (vertical ? 'v' : 'h'), parent); place(f, x, y, w, h); el('div', 'slot', f); const cap = el('div', 'cap', f);
  let v = def;
  /* the upright layout resizes faders: read the size each time; data-pad keeps the cap art inside the panel */
  const draw = () => { const p = +f.dataset.pad || (vertical ? 8 : 10); if (vertical) cap.style.top = (p + (1 - v) * ((parseFloat(f.style.height) || h) - 2 * p)) + 'px'; else cap.style.left = (p + v * ((parseFloat(f.style.width) || w) - 2 * p)) + 'px'; };
  f.redraw = draw;
  const set = (n, silent) => { v = clamp(n, 0, 1); draw(); if (!silent) onChange(v); };
  let start, sv, last = 0, moved = false;
  f.addEventListener('pointerdown', e => { e.preventDefault(); try { f.setPointerCapture(e.pointerId); } catch (x) {} start = vertical ? pt(e).y : pt(e).x; const n = Date.now(); if (!moved && n - last < 300) set(def); moved = false; last = n; sv = v; });
  f.addEventListener('pointermove', e => { if (!f.hasPointerCapture(e.pointerId)) return; const r = box(f), p = pt(e); const d = vertical ? (start - p.y) / (r.height * 0.9) : (p.x - start) / (r.width * 0.9); if (Math.abs(d) > 0.02) moved = true; let n = sv + d; if (def === 0.5 && Math.abs(n - 0.5) < 0.015) n = 0.5; set(n); });
  grab(f);
  draw();
  return { set, get: () => v, el: f };
}

/* ---------------- audio graph ---------------- */
const gain = v => { const g = ctx.createGain(); g.gain.value = v; return g; };
const biq = (type, f, q) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q != null) b.Q.value = q; return b; };
/* skips repeats: a knob drag would otherwise pile up thousands of identical events on the param timeline */
const ramp = (p, v, t) => { if (p._to === v) return; p._to = v; p.setTargetAtTime(v, ctx.currentTime, t || 0.012); };
const chain = (...n) => { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); };
function noiseBuffer() { const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; }
/* transparent below 0.8 of full scale, then bends smoothly and never passes 0.99 */
function softClip() { /* (trimBack in makeMix undoes the 1.2 dB the browser's compressor adds by itself) */
  const pre = gain(0.125), w = ctx.createWaveShaper(), n = 16385, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1) * 2 - 1) * 8, a = Math.abs(x); c[i] = a < 0.8 ? x : Math.sign(x) * (0.8 + 0.19 * Math.tanh((a - 0.8) / 0.19)); }
  w.curve = c; pre.connect(w); return { in: pre, out: w };
}
/* iOS: a call, Siri, an alarm or the lock screen leaves the context "interrupted" or running but frozen. Bring it back. */
function guardAudio() {
  if (guardAudio.on || !ctx.suspend) return; guardAudio.on = true;
  const wake = () => { if (ctx.state !== 'running' && ctx.state !== 'closed') { const p = ctx.resume(); if (p) p.catch(() => {}); } };
  let checking = false;
  const check = () => { wake(); if (checking || document.hidden) return; checking = true; const t = ctx.currentTime;
    setTimeout(async () => { checking = false; if (document.hidden || ctx.currentTime !== t) return; try { if (ctx.state === 'running') await ctx.suspend(); await ctx.resume(); } catch (e) {} }, 400); };
  /* pointerdown does not count as a user gesture on iOS, these do */
  for (const ev of ['touchend', 'pointerup', 'click', 'keydown']) document.addEventListener(ev, wake, { capture: true, passive: true });
  for (const ev of ['pageshow', 'focus']) addEventListener(ev, check);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  ctx.addEventListener('statechange', () => { if (ctx.state !== 'running' && !document.hidden) setTimeout(wake, 250); });
}
function slot() { const s = { in: gain(1), dry: gain(1), out: gain(1) }; chain(s.in, s.dry, s.out); return s; }

function makeChannel(noise) {
  const c = { input: gain(1), trim: gain(1), low: biq('lowshelf', 250), mid: biq('peaking', 1000, 0.8), high: biq('highshelf', 3500),
    hp: biq('highpass', 10, -3), lp: biq('lowpass', 20000, -3), dry: gain(1), crushIn: gain(0), shaper: ctx.createWaveShaper(), sum: gain(1),
    echoSend: gain(0), echo: ctx.createDelay(2), echoFb: gain(0.55), echoF: biq('bandpass', 1200, 0.5),
    nz: ctx.createBufferSource(), nzF: biq('bandpass', 1000, 2), nzG: gain(0), fx: slot(), meter: ctx.createAnalyser(), fader: gain(1), xf: gain(1), cue: gain(0) };
  const curve = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.round(x * 5) / 5; } c.shaper.curve = curve;
  chain(c.input, c.trim, c.low, c.mid, c.high, c.hp, c.lp, c.dry, c.sum);
  chain(c.lp, c.crushIn, c.shaper, c.sum);
  c.echo.delayTime.value = 0.36; chain(c.lp, c.echoSend, c.echo, c.echoF, c.sum); chain(c.echoF, c.echoFb, c.echo);
  c.nz.buffer = noise; c.nz.loop = true; chain(c.nz, c.nzF, c.nzG, c.sum); c.nz.start();
  chain(c.sum, c.fx.in); c.meter.fftSize = 512; chain(c.fx.out, c.meter); chain(c.fx.out, c.fader, c.xf); chain(c.fx.out, c.cue);
  return c;
}
function makeMix() {
  guardAudio();
  const noise = noiseBuffer(), clip = softClip(), cueClip = softClip();
  const m = { ch: [makeChannel(noise), makeChannel(noise)], bus: gain(1), fx: slot(), level: gain(0.9), limit: ctx.createDynamicsCompressor(), trimBack: gain(0.87), meter: ctx.createAnalyser(),
    cueBus: gain(1), out: gain(1), splitOut: gain(0), merger: ctx.createChannelMerger(2), monoM: gain(1), monoC: gain(1), sampler: gain(0.8), colorType: 'FILTER' };
  m.ch.forEach(c => { c.xf.connect(m.bus); c.cue.connect(m.cueBus); });
  m.limit.threshold.value = -3; m.limit.knee.value = 3; m.limit.ratio.value = 20; m.limit.attack.value = 0.002; m.limit.release.value = 0.12;
  chain(m.bus, m.fx.in); chain(m.fx.out, m.level, m.limit, m.trimBack, clip.in); clip.out.connect(m.meter); m.sampler.connect(m.level);
  chain(m.meter, m.out, ctx.destination);
  for (const n of [m.monoM, m.monoC]) { n.channelCount = 1; n.channelCountMode = 'explicit'; }
  chain(m.meter, m.monoM); m.monoM.connect(m.merger, 0, 0); m.cueBus.connect(cueClip.in); cueClip.out.connect(m.monoC); m.monoC.connect(m.merger, 0, 1); chain(m.merger, m.splitOut, ctx.destination);
  return m;
}
function setColor(i) {
  const c = mix.ch[i], k = c.colorVal || 0, a = Math.abs(k), t = mix.colorType;
  ramp(c.lp.frequency, t === 'FILTER' && k < -0.02 ? 20000 * Math.pow(0.006, a) : 20000);
  ramp(c.hp.frequency, t === 'FILTER' && k > 0.02 ? 20 * Math.pow(350, a) : 10);
  const q = t === 'FILTER' ? -3 + Math.min(1, a * 4) * 3 + a * 4 : -3; /* Q is in dB here: -3 is flat */
  ramp(c.lp.Q, k < 0 ? q : -3); ramp(c.hp.Q, k > 0 ? q : -3);
  const dk = decks[i]; ramp(c.echo.delayTime, dk && dk.bpm ? clamp(45 / (dk.bpm * dk.rate), 0.1, 1.9) : 0.36, 0.05); /* 3/4 beat */
  ramp(c.echoSend.gain, t === 'ECHO' ? a * 0.9 : 0); ramp(c.echoF.frequency, k < 0 ? 600 : 2600);
  ramp(c.nzG.gain, t === 'NOISE' && a > 0.02 && c.live ? a * 0.22 : 0); ramp(c.nzF.frequency, 1000 * Math.pow(8, k));
  ramp(c.crushIn.gain, t === 'CRUSH' ? a : 0); ramp(c.dry.gain, t === 'CRUSH' ? 1 - a : 1);
}

/* ---------------- beat FX ---------------- */
const BEATS = [0.125, 0.25, 0.5, 0.75, 1, 2, 4];
const beatLabel = b => b === 0.125 ? '1/8' : b === 0.25 ? '1/4' : b === 0.5 ? '1/2' : b === 0.75 ? '3/4' : b < 1 ? '' + b : '' + b;
const bfx = { types: ['ECHO', 'REVERB', 'FLANGER', 'TRANS', 'FILTER', 'ROLL'], type: 0, beat: 4, target: 2, depth: 0.6, on: false, unit: null, slot: null };
const targetBpm = () => { const d = bfx.target < 2 ? decks[bfx.target] : masterDeck(); return (d && d.bpm ? d.bpm * d.rate : 124); };
const bfxSeconds = () => clamp(60 / targetBpm() * BEATS[bfx.beat], 0.02, 3.8);
let reverbIR = null;
function makeIR() {
  if (reverbIR && reverbIR.sampleRate === ctx.sampleRate) return reverbIR;
  const n = ctx.sampleRate * 2.6 | 0, b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const x = b.getChannelData(c); for (let i = 0; i < n; i++) x[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3); }
  return reverbIR = b;
}
/* seconds until the next multiple of `beats` on the target deck's grid, so LFO effects land on the beat */
function untilBeat(beats) {
  const d = bfx.target < 2 ? decks[bfx.target] : masterDeck(); if (!d || !d.playing || !d.bpm) return 0;
  const x = (d.curPos() - d.first * d.sr) / d.beatLen() / beats; return (1 - (x - Math.floor(x))) * beats * 60 / (d.bpm * d.rate || 120);
}
function buildUnit(type) {
  const u = { input: gain(0), output: gain(1), stops: [], nodes: [], dry: 1, tail: 0 };
  const keep = (...n) => { u.nodes.push(...n); return n[0]; };
  /* LFO: `mult` cycles are counted in units of the chosen beat length; restarted on the grid when the beat length changes */
  const lfo = (wave, mult, amp, dest) => {
    const g = keep(gain(amp)), sm = keep(biq('lowpass', wave === 'square' ? 160 : 2000, -3)); chain(g, sm, dest); let o = null, beat = -1;
    const start = () => { const when = ctx.currentTime + untilBeat(BEATS[bfx.beat] * mult), n = ctx.createOscillator(); n.type = wave; n.frequency.value = 1 / (bfxSeconds() * mult); n.connect(g); n.start(when);
      if (o) { try { o.stop(when); } catch (e) {} } u.stops = u.stops.filter(x => x !== o); u.stops.push(n); o = n; beat = bfx.beat; };
    start();
    return { g, update() { if (beat !== bfx.beat) start(); else ramp(o.frequency, 1 / (bfxSeconds() * mult)); } };
  };
  const T = bfxSeconds(), d = bfx.depth;
  if (type === 'ECHO') { const dl = keep(ctx.createDelay(4)), fb = keep(gain(0.55)), lp = keep(biq('lowpass', 4500, -3)), hp = keep(biq('highpass', 90, -3)); dl.delayTime.value = T; chain(u.input, dl, lp, hp, u.output); chain(hp, fb, dl); u.output.gain.value = d;
    u.update = () => { ramp(dl.delayTime, bfxSeconds(), 0.05); ramp(u.output.gain, bfx.depth); }; u.tail = () => clamp(bfxSeconds() * 8, 1.5, 12); }
  else if (type === 'REVERB') { const cv = keep(ctx.createConvolver()); cv.buffer = makeIR(); chain(u.input, cv, u.output); u.output.gain.value = d;
    u.update = () => ramp(u.output.gain, bfx.depth); u.tail = () => 2.7; }
  else if (type === 'FLANGER') { /* a delay inside a feedback loop cannot go under 128 samples, so the sweep stays above 3 ms */
    const dl = keep(ctx.createDelay(0.05)), fb = keep(gain(0.5)); dl.delayTime.value = 0.0062; chain(u.input, dl, u.output); chain(dl, fb, dl); const l = lfo('sine', 4, 0.003, dl.delayTime); u.output.gain.value = d * 0.8;
    u.update = () => { l.update(); ramp(u.output.gain, bfx.depth * 0.8); }; }
  else if (type === 'TRANS') { const g = keep(gain(1 - d / 2)); chain(u.input, g, u.output); /* the browser's square wave only reaches 0.85: scaled up so full depth really shuts the gate */
    const SQ = 1 / 0.85, l = lfo('square', 1, d / 2 * SQ, g.gain); u.dry = 0;
    u.update = () => { l.update(); ramp(g.gain, 1 - bfx.depth / 2); ramp(l.g.gain, bfx.depth / 2 * SQ); }; }
  else if (type === 'FILTER') { const f = keep(biq('lowpass', 1400, 2 + d * 8)); chain(u.input, f, u.output); const l = lfo('sine', 2, 3600, f.detune); u.dry = 0;
    u.update = () => { l.update(); ramp(f.Q, 2 + bfx.depth * 8); }; }
  else { u.update = () => rollDecks(true); u.roll = true; }
  return u;
}
function killUnit(u) { if (u.dead) return; u.dead = true; u.stops.forEach(o => { try { o.stop(); } catch (e) {} o.disconnect(); }); [u.input, u.output, ...u.nodes].forEach(n => n.disconnect()); }
const tails = [];
function fadeUnit(u) { clearTimeout(u.timer); const i = tails.indexOf(u); if (i >= 0) tails.splice(i, 1); ramp(u.output.gain, 0, u.tail ? 0.04 : 0.008); setTimeout(() => killUnit(u), u.tail ? 400 : 120); }
function rollDecks(on) {
  decks.forEach(d => {
    const hit = bfx.target === 2 || bfx.target === d.i;
    if (on && hit && d.bpm) { const len = 60 / d.bpm * BEATS[bfx.beat] * d.sr; if (d.rollIn == null) d.rollIn = d.curPos(); d.rolling = true; d.send({ t: 'roll', loop: d.fit({ in: d.rollIn, out: d.rollIn + len }) }); }
    else if (d.rolling) { d.rolling = false; d.rollIn = null; d.send({ t: 'roll' }); }
  });
}
function bfxOff() {
  const u = bfx.unit, s = bfx.slot; if (!u) return;
  bfx.unit = bfx.slot = null;
  if (u.roll) { rollDecks(false); return; }
  ramp(s.dry.gain, 1); ramp(u.input.gain, 0, 0.006);
  setTimeout(() => { try { s.in.disconnect(u.input); } catch (e) {} }, 80);
  if (!u.tail) return fadeUnit(u);
  tails.push(u); while (tails.length > 2) fadeUnit(tails[0]); /* hammering ON/OFF must not stack up reverbs */
  u.timer = setTimeout(() => fadeUnit(u), u.tail() * 1000);
}
function bfxOn() {
  bfxOff();
  const u = buildUnit(bfx.types[bfx.type]); bfx.unit = u; bfx.slot = bfx.target < 2 ? mix.ch[bfx.target].fx : mix.fx;
  if (u.roll) { rollDecks(true); return; }
  bfx.slot.in.connect(u.input); u.output.connect(bfx.slot.out); ramp(u.input.gain, 1); ramp(bfx.slot.dry.gain, u.dry);
}

/* ---------------- sampler ---------------- */
const SAMPLES = ['HORN', 'SIREN', 'KICK', 'CLAP', 'SNARE', 'LASER', 'RISER', 'CRASH'];
let sampleBufs = [];
function synthSamples() {
  const sr = ctx.sampleRate;
  const make = (sec, fn) => { const b = ctx.createBuffer(1, sec * sr | 0, sr), d = b.getChannelData(0); let ph = 0; for (let i = 0; i < d.length; i++) { const t = i / sr; d[i] = fn(t, f => (ph += f / sr), t / sec); } return b; };
  const nz = () => Math.random() * 2 - 1, saw = p => 2 * (p % 1) - 1, sin = p => Math.sin(2 * Math.PI * p);
  sampleBufs = [
    make(1.1, (t) => { const on = t < 0.16 || (t > 0.22 && t < 0.38) || t > 0.44; return on ? 0.25 * (saw(t * 392) + saw(t * 494) + saw(t * 587)) * Math.min(1, (1.1 - t) * 4) : 0; }),
    make(1.6, (t, acc) => 0.35 * sin(acc(700 + 350 * Math.sin(2 * Math.PI * 2.2 * t)))),
    make(0.45, (t, acc) => sin(acc(45 + 130 * Math.exp(-t * 28))) * Math.exp(-t * 8)),
    make(0.35, t => nz() * 0.6 * (t < 0.03 ? Math.exp(-(t % 0.01) * 300) : Math.exp(-(t - 0.03) * 18))),
    make(0.3, (t, acc) => (nz() * 0.5 + sin(acc(190)) * 0.5) * Math.exp(-t * 16)),
    make(0.5, (t, acc) => 0.4 * sin(acc(120 + 3000 * Math.exp(-t * 9))) * (1 - t * 2)),
    make(2.2, (t, acc, k) => (nz() * 0.18 + 0.2 * saw(acc(150 + 1400 * k * k))) * k),
    make(1.6, t => nz() * 0.5 * Math.exp(-t * 3))
  ];
}
const voices = [];
function playSample(i) { /* a pad retriggers itself instead of stacking up */
  const old = voices[i], t = ctx.currentTime; if (old) { old.g.gain.setTargetAtTime(0, t, 0.004); old.s.stop(t + 0.04); }
  const s = ctx.createBufferSource(), g = gain(1), v = voices[i] = { s, g }; s.buffer = sampleBufs[i]; chain(s, g, mix.sampler); s.onended = () => { g.disconnect(); if (voices[i] === v) voices[i] = null; }; s.start();
}

/* ---------------- demo tracks ---------------- */
function synthTrack(bpm, root, seed) {
  const sr = ctx.sampleRate, beat = 60 / bpm, bars = 48, n = Math.ceil(bars * 4 * beat * sr);
  const L = new Float32Array(n), R = new Float32Array(n);
  let s = seed; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const add = (at, sec, fn, panL, panR) => { const a = at * sr | 0, len = sec * sr | 0; for (let i = 0; i < len && a + i < n; i++) { const v = fn(i / sr); L[a + i] += v * panL; R[a + i] += v * panR; } };
  const hz = semi => root * Math.pow(2, semi / 12);
  for (let bar = 0; bar < bars; bar++) {
    const brk = bar >= 24 && bar < 32, chordRoot = [0, 0, -4, -2][bar % 4];
    for (let b = 0; b < 4; b++) {
      const t = (bar * 4 + b) * beat;
      if (!brk) add(t, 0.32, x => 0.75 * Math.sin(2 * Math.PI * (48 * x + 90 / 30 * (1 - Math.exp(-x * 30)))) * Math.exp(-x * 9), 1, 1);
      let prev = 0; add(t + beat / 2, 0.09, x => { const w = rnd(), h = w - prev; prev = w; return h * 0.11 * Math.exp(-x * 45); }, 0.7, 1);
      if (bar >= 8 && (b === 1 || b === 3)) add(t, 0.18, x => rnd() * 0.22 * Math.exp(-x * 22), 1, 0.85);
      if (bar >= 4 && !brk) for (const [off, note] of [[0.5, 0], [0.75, b === 3 ? 7 : 0]]) {
        let lp = 0; const f = hz(chordRoot + note) / 2;
        add(t + off * beat, beat * 0.22, x => { lp += ((2 * ((x * f) % 1) - 1) - lp) * 0.08; return lp * 0.5 * Math.min(1, x * 200) * Math.exp(-x * 5); }, 1, 1);
      }
      if (bar >= 16 && (b === 0 || b === 2)) for (const [i, iv] of [0, 3, 7, 10].entries()) {
        const f = hz(chordRoot + iv + 12);
        add(t + beat * (b === 0 ? 0 : 0.75), brk ? beat * 1.6 : 0.22, x => (Math.sin(2 * Math.PI * f * x) + 0.4 * Math.sin(4 * Math.PI * f * x)) * 0.05 * Math.min(1, x * 100) * Math.exp(-x * (brk ? 1.6 : 9)), i % 2 ? 1 : 0.5, i % 2 ? 0.5 : 1);
      }
    }
  }
  for (let i = 0; i < n; i++) { L[i] = Math.tanh(L[i]); R[i] = Math.tanh(R[i]); }
  const b = ctx.createBuffer(2, n, sr); b.getChannelData(0).set(L); b.getChannelData(1).set(R); return b;
}

/* ---------------- analysis ---------------- */
function analyse(buf) {
  const sr = buf.sampleRate, L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
  const hop = 64, FR = 4, frames = Math.floor(L.length / (hop * FR)), fps = sr / (hop * FR), nf = frames * FR;
  const wbin = Math.round(sr / 150), wn = Math.ceil(L.length / wbin);
  const peak = new Float32Array(wn), low = new Float32Array(wn), high = new Float32Array(wn);
  const fine = new Float32Array(nf), lowE = new Float32Array(frames), midE = new Float32Array(frames), highE = new Float32Array(frames); /* fine: 1.3 ms peak envelope */
  const a = 1 - Math.exp(-2 * Math.PI * 160 / sr), a2 = 1 - Math.exp(-2 * Math.PI * 2500 / sr), a3 = 1 - Math.exp(-2 * Math.PI * 450 / sr);
  let l1 = 0, l2 = 0, l3 = 0, l4 = 0; /* the mid band is filtered twice so bass notes do not leak into it */
  for (let i = 0; i < L.length; i++) {
    const x = (L[i] + R[i]) * 0.5; l1 += a * (x - l1); l2 += a2 * (x - l2); l3 += a3 * (l2 - l3); l4 += a3 * (l2 - l3 - l4);
    const h = x - l2, md = l2 - l3 - l4, w = (i / wbin) | 0, ax = Math.abs(x);
    if (ax > peak[w]) peak[w] = ax; low[w] += l1 * l1; high[w] += h * h;
    const q = (i / hop) | 0; if (q < nf) { if (ax > fine[q]) fine[q] = ax; const f = q >> 2; lowE[f] += l1 * l1; midE[f] += md * md; highE[f] += h * h; }
  }
  for (let w = 0; w < wn; w++) { low[w] = Math.sqrt(low[w] / wbin); high[w] = Math.sqrt(high[w] / wbin); }
  const none = { bpm: 0, first: 0, peak, low, high, wbin };
  /* attacks: log rise finds hits at any level, plain low and mid rise favours kick and snare over an off-beat bass */
  const on = new Float32Array(frames), mid = new Float32Array(frames), kick = new Float32Array(frames), dn = 1 / (hop * FR); let kMax = 1e-9, eMax = 1e-9, mMax = 1e-9;
  for (let f = 0; f < frames; f++) { lowE[f] = Math.sqrt(lowE[f] * dn); midE[f] = Math.sqrt(midE[f] * dn); highE[f] = Math.sqrt(highE[f] * dn); if (midE[f] > mMax) mMax = midE[f]; if (lowE[f] > eMax) eMax = lowE[f]; }
  for (let f = 2; f < frames; f++) {
    const dl = Math.max(0, lowE[f] - lowE[f - 2]) / eMax, dh = Math.max(0, Math.log(1 + 60 * highE[f]) - Math.log(1 + 60 * highE[f - 2]));
    on[f] = Math.max(0, Math.log(1 + 30 * lowE[f]) - Math.log(1 + 30 * lowE[f - 2])) + 0.5 * dh;
    mid[f] = Math.max(0, midE[f] - midE[f - 2]) / mMax; kick[f] = dl * (0.2 + Math.min(1, dh)) + 0.7 * mid[f]; if (kick[f] > kMax) kMax = kick[f];
  }
  let mean = 0; for (let f = 0; f < frames; f++) mean += on[f]; mean /= frames || 1;
  /* rough tempo: a beat must repeat after 1, 2, 4 and 8 beats, which rules out 2/3 and 4/3 readings */
  const D = 3, m = Math.floor(frames / D), od = new Float32Array(m), dfps = fps / D;
  for (let f = 0; f < m; f++) od[f] = Math.max(on[f * D], on[f * D + 1], on[f * D + 2]) - mean;
  const lo = dfps * 60 / 182, hi = dfps * 60 / 68, top = Math.min(m - 1, Math.ceil(hi * 8) + 3), ac = new Float32Array(top + 2);
  if (m < hi * 4) return none;
  for (let lag = 1; lag <= top; lag++) { let s = 0; for (let f = lag; f < m; f++) s += od[f] * od[f - lag]; ac[lag] = s / (m - lag); }
  /* a beat rarely lands on a whole lag, so the strongest value also takes most of its better neighbour */
  const acAt = x => { const i = Math.round(x); if (i + 2 > top) return 0; let j = ac[i] > ac[i - 1] ? i : i - 1; if (ac[i + 1] > ac[j]) j = i + 1; return ac[j] + 0.6 * Math.max(0, ac[j - 1], ac[j + 1]); };
  let best = 0, bpm = 0;
  for (let lag = lo; lag <= hi; lag += 0.125) {
    const b = 60 * dfps / lag, pref = Math.exp(-0.5 * Math.pow(Math.log2(b / 128) / 0.9, 2));
    const bar = acAt(lag * 4), other = Math.max(acAt(lag * 16 / 3), acAt(lag * 6)); /* a longer lag repeating better means 4 of these is not a bar */
    const sc = (2 * acAt(lag) + 1.5 * acAt(lag * 2) + 2 * bar + acAt(lag * 8) - 3 * Math.max(0, other - 1.2 * bar)) * pref; if (sc > best) { best = sc; bpm = b; }
  }
  if (!bpm) return none;
  /* a very fast track can be read at two thirds: then the shorter beat repeats far better than the chosen one */
  { const lag = 60 * dfps / bpm, f = lag * 2 / 3; if (bpm * 1.5 <= 182 && acAt(f) > 1.5 * acAt(lag) && acAt(f * 2) > 0.8 * acAt(lag * 2)) bpm *= 1.5; }
  /* refine: strongest spectral line of the attacks around that tempo, narrowing in */
  const line = (b, sig) => { let t = 0; for (const h of [1, 2, 4]) { const w = 2 * Math.PI * h * b / 60 / fps, cr = Math.cos(w), ci = Math.sin(w); let c = 1, s = 0, re = 0, im = 0; for (let f = 0; f < frames; f++) { const v = sig[f]; re += v * c; im += v * s; const n = c * cr - s * ci; s = c * ci + s * cr; c = n; } t += Math.sqrt(re * re + im * im); } return t; };
  const res = 60 / (frames / fps); /* width of one spectral line, in BPM */
  let span = 1.6;
  for (let step = Math.max(0.01, res * 0.12); ; step *= 0.25) {
    let bs = -1, bb = bpm; for (let b = bpm - span; b <= bpm + span; b += step) { const s = line(b, on); if (s > bs) { bs = s; bb = b; } }
    bpm = bb; span = step * 1.5; if (step < res * 0.02) break;
  }
  /* beat phase: fold the attacks onto one beat */
  const fold = (P, sig, bins, from, to) => { const o = new Float32Array(bins); for (let f = from; f < to; f++) { const v = sig[f]; if (v) { const x = f / P; o[((x - Math.floor(x)) * bins) | 0] += v; } } return o; };
  const smooth = (o, r) => o.map((_, i) => { let s = 0; for (let k = -r; k <= r; k++) s += o[(i + k + o.length) % o.length] * (r + 1 - Math.abs(k)); return s; });
  const arg = o => { let b = 0; for (let i = 1; i < o.length; i++) if (o[i] > o[b]) b = i; return b; };
  const B = 96; let P = 60 / bpm * fps;
  const votes = [[kick, 1], [mid, 1.4], [on, 0.3]].map(([sig, w]) => { const o = smooth(fold(P, sig, B, 0, frames), 3); let t = 0; for (const v of o) t += v; return o.map(v => v * w / (t || 1)); });
  let ph = arg(votes[0].map((v, i) => v + votes[1][i] + votes[2][i])) / B * P;
  /* exact grid: find the attack edge in the 1.3 ms envelope for stretches of the track, then fit a line through them */
  const edge = (P4, p4, k0, k1) => { /* beats k0..k1, returns offset in fine frames and a weight */
    const r = Math.min(40, P4 * 0.2 | 0), o = new Float32Array(2 * r + 1); let c = 0;
    for (let k = k0; k < k1; k++) { const x = Math.round(p4 + k * P4); if (x - r < 0 || x + r >= nf) continue; let mx = 0; for (let j = 0; j <= FR; j++) mx = Math.max(mx, kick[(x >> 2) + j - 2] || 0); if (mx < kMax * 0.08) continue; for (let j = -r; j <= r; j++) o[j + r] += fine[x + j]; c++; }
    if (c < 3) return null;
    let bj = 0, bv = 0; for (let j = 6; j < o.length - 6; j++) { let u = 0, d = 0; for (let q = 0; q < 6; q++) { u += o[j + q]; d += o[j - 1 - q]; } if (u - d > bv) { bv = u - d; bj = j; } }
    let base = 0, pk = 0; for (let q = 1; q <= 6; q++) base += o[bj - q] / 6; for (let q = 0; q < 6; q++) pk = Math.max(pk, o[bj + q]);
    const th = base + (pk - base) * 0.3; let j = Math.max(1, bj - 5); while (j < bj + 5 && o[j] < th) j++;
    const fr = o[j] > o[j - 1] ? clamp01((th - o[j - 1]) / (o[j] - o[j - 1])) : 0;
    return [j - 1 + fr - r, c * (pk - base) / (pk + 1e-9)];
  };
  const clamp01 = v => Math.max(0, Math.min(1, v));
  let P4 = P * FR, p4 = ph * FR;
  for (let pass = 0; pass < 3; pass++) {
    const nb = Math.floor((nf - p4) / P4), seg = pass ? 16 : 32, pts = [];
    if (!pass) { const e = edge(P4, p4, 0, nb); if (e) p4 += e[0]; continue; }
    for (let k = 0; k + 8 <= nb; k += seg) { const e = edge(P4, p4, k, Math.min(nb, k + seg)); if (e) pts.push([k + seg / 2 - 0.5, e[0], e[1]]); }
    if (!pts.length) break;
    const med = pts.map(p => p[1]).sort((x, y) => x - y)[pts.length >> 1]; let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const [x, y, w] of pts) { if (Math.abs(y - med) > (pass > 1 ? 6 : 14)) continue; sw += w; sx += w * x; sy += w * y; sxx += w * x * x; sxy += w * x * y; }
    const det = sw * sxx - sx * sx, sl = det > 1e-6 * sw * sw && pts.length > 3 ? (sw * sxy - sx * sy) / det : 0;
    p4 += (sy - sl * sx) / sw; P4 += sl;
  }
  bpm = 60 / (P4 * hop / sr);
  /* whole-number tempos only when the difference is too small to hear by the end of the track */
  const near = Math.round(bpm), half = nf / P4 / 2;
  if (Math.abs(near - bpm) / bpm * half * P4 * hop / sr < 0.006) { const Q = 60 / near * sr / hop; p4 += half * (P4 - Q); P4 = Q; bpm = near; }
  /* beat 1 = first beat that is really there */
  let k0 = Math.ceil((-p4 - 6) / P4); const last = Math.min(k0 + 512, Math.floor(nf / P4) - 1); let ref = 0;
  for (const v of fine) ref += v; ref /= nf;
  for (let k = k0; k < last; k++) { const x = Math.round(p4 + k * P4); let s = 0; for (let j = 0; j < 24; j++) s = Math.max(s, fine[x + j] || 0); if (s > ref * 0.5) { k0 = k; break; } }
  return { bpm: Math.round(bpm * 1000) / 1000, first: Math.max(0, (p4 + k0 * P4) * hop / sr), peak, low, high, wbin };
}

/* ---------------- deck ---------------- */
class Deck {
  constructor(i) {
    Object.assign(this, { i, name: 'No track', key: '', sr: 44100, len: 0, bpm: 0, first: 0, rate: 1, range: 10, playing: false, v: 0, pos: 0, at: 0,
      cue: 0, hot: Array(8).fill(null), loop: null, loopIn: null, mode: 'HOT CUE', quant: true, sync: false, keylock: false, slip: false, reverse: false, vinyl: true, wave: null, over: null, angle: 0, jumpBeats: 0, rolling: false });
  }
  connect(ch) {
    const onMsg = m => { this.pos = m.pos; this.v = m.v; this.at = m.time != null ? m.time : ctx.currentTime; this.slipPos = m.slip; /* ran off the end: noise, master and lamps follow. m.n drops reports posted before the last PLAY was heard */
      if (this.playing && !m.playing && m.n === this.playSeq && this.pos >= this.len - 4) { this.playing = false; mix.ch[this.i].live = false; setColor(this.i); if (master === this.i && decks[1 - this.i].playing) setMaster(1 - this.i); this.ui(); } };
    if (engineMode === 'worklet') {
      const n = new AudioWorkletNode(ctx, 't3-deck', { numberOfInputs: 0, outputChannelCount: [2] });
      n.port.onmessage = e => onMsg(e.data); n.connect(ch.input); n.port.postMessage({ t: 'id', id: this.i });
      n.onprocessorerror = e => { console.error('deck engine stopped', e); toast('Deck ' + 'AB'[this.i] + ' audio stopped. Reload the page.'); };
      this.send = (m, tr) => n.port.postMessage(m, tr || []); this.node = n;
    } else {
      const dsp = new window.T3DeckDSP(ctx.sampleRate, onMsg), n = ctx.createScriptProcessor(1024, 0, 2);
      dsp.msg({ t: 'id', id: this.i });
      n.onaudioprocess = e => { const t = e.playbackTime || ctx.currentTime; if (!(Math.abs(dsp.time - t) < 0.05)) dsp.time = Math.round(t * ctx.sampleRate / 1024) * 1024 / ctx.sampleRate; dsp.process(e.outputBuffer.getChannelData(0), e.outputBuffer.getChannelData(1), e.outputBuffer.length); };
      n.connect(ch.input); this.send = m => dsp.msg(m); this.node = n;
    }
  }
  curPos() { return clamp(this.pos + this.v * (ctx.currentTime - this.at) * this.sr, 0, this.len); }
  beatLen() { return 60 / this.bpm * this.sr; }
  snap(p) { if (!this.quant || !this.bpm) return p; const L = this.beatLen(), f = this.first * this.sr; return clamp(f + Math.round((p - f) / L) * L, 0, this.len - 2); }
  seek(p) { if (!this.len || !Number.isFinite(p)) return; if (this.loop && (p < this.loop.in || p >= this.loop.out)) this.setLoop(null); this.pos = p; this.at = ctx.currentTime; this.send({ t: 'seek', pos: p }); this.reanchor(); if (this.playing && this.sync && this.quant) this.align(); }
  /* a held beat FX ROLL moves with a jump: otherwise it keeps looping the old spot, or stops rolling */
  reanchor() { if (this.rolling && bfx.on && bfx.unit && bfx.unit.roll) { this.rollIn = null; rollDecks(true); } }
  setPlay(on) {
    if (this.loading) return toast('Still loading this deck');
    if (!this.len) { openBrowse(); return; }
    if (on && this.curPos() >= this.len - 4) this.seek(this.cue);
    this.playing = on; this.send({ t: 'play', on, n: this.playSeq = (this.playSeq || 0) + 1 }); mix.ch[this.i].live = on; setColor(this.i);
    if (on && !this.previewing) this.joined();
    /* a stopped master hands over to the deck that is still playing */
    if (!on && !this.previewing && master === this.i && decks[1 - this.i].playing) setMaster(1 - this.i);
    this.ui();
  }
  joined() { if (this.sync) this.align(); else if (!masterDeck().playing) setMaster(this.i); }
  setRate(r) { this.rate = r; this.send({ t: 'set', v: { rate: r } }); if (master === this.i) decks.forEach(d => d !== this && d.sync && d.follow()); if (bfx.on && bfx.unit) bfx.unit.update(); }
  follow() {
    const m = masterDeck(); if (m === this || !m.bpm || !this.bpm || !(m.rate > 0.01)) return false;
    let r = m.bpm * m.rate / this.bpm; while (r > 1.5) r /= 2; while (r < 0.67) r *= 2;
    this.rate = r; this.send({ t: 'set', v: { rate: r } }); if (this.tempo) this.tempo.set(0.5 - (r - 1) / (this.range / 100) / 2, true); return true;
  }
  align() {
    const m = masterDeck(); if (!this.follow() || !m.playing) return;
    /* compared on the audio thread, where both positions are exact */
    this.send({ t: 'align', with: m.i, first: this.first * this.sr, beat: this.beatLen(), mFirst: m.first * m.sr, mBeat: m.beatLen() });
  }
  /* a loop must lie inside the track or it never wraps: slid back (or forward) by whole beats, cut to size if longer than the track */
  fit(l) {
    const max = this.len - 2, n = Math.min(l.out - l.in, max), step = this.bpm ? Math.min(this.beatLen(), n) : n; let a = l.in;
    if (a + n > max) a -= Math.ceil((a + n - max) / step - 1e-6) * step; else if (a < 0) a += Math.ceil(-a / step - 1e-6) * step;
    a = clamp(a, 0, max - n); return { in: a, out: a + n };
  }
  setLoop(l, seek) { if (l && this.len) { l = this.fit(l); if (seek != null) seek = l.in; } if (l) this.lastLoop = l; this.loop = l; this.send({ t: 'loop', loop: l, seek }); if (!l && this.playing && this.sync && this.quant) this.align(); /* leaving a half-beat loop can land off the beat */ this.ui(); }
  beatLoop(beats) {
    if (!this.bpm) return;
    const len = beats * this.beatLen();
    if (this.loop && Math.abs(this.loop.out - this.loop.in - len) < 4) return this.setLoop(null);
    const a = this.loop ? this.loop.in : this.snap(this.curPos()); this.setLoop({ in: a, out: a + len });
  }
  scaleLoop(f) { if (this.loop) this.setLoop({ in: this.loop.in, out: this.loop.in + (this.loop.out - this.loop.in) * f }); }
  analysed(an) {
    const s = store.get('t3:' + this.key), mine = s && s.bpm && s.grid === 2, atStart = !this.playing && Math.abs(this.curPos() - this.cue) < 4;
    this.wave = an; dropOver(this); this.grid0 = { bpm: an.bpm, first: an.first };
    if (!mine) {
      this.bpm = an.bpm; this.first = an.first;
      if (!s || !s.cue) { this.cue = this.bpm ? this.first * this.sr : 0; if (atStart) this.seek(this.cue); }
    }
    if (this.sync) { this.follow(); if (this.playing) this.align(); }
    lastSig = ''; this.ui();
  }
  save() { if (this.key) store.set('t3:' + this.key, { cue: this.cue / this.sr, hot: this.hot.map(h => h == null ? null : h / this.sr), bpm: this.bpm, first: this.first, grid: 2 }); }
  /* empty the deck first, so the old track's memory is free while the next one is read */
  eject() {
    dropOver(this);
    this.setLoop(null); this.loopIn = this.lastLoop = this.rollIn = null; this.previewing = false; this.taps = []; clearTimeout(this.delT); clearInterval(this.seekT);
    this.send({ t: 'unload' }); mix.ch[this.i].live = false; setColor(this.i);
    Object.assign(this, { name: 'No track', key: '', len: 0, bpm: 0, first: 0, wave: null, over: null, playing: false, pos: 0, v: 0, rolling: false, cue: 0, hot: Array(8).fill(null) });
    lastSig = ''; this.ui();
  }
  load(track, src, an) {
    this.name = track.name; this.key = track.key; this.sr = src.sr; this.len = src.len;
    this.bpm = an.bpm; this.first = an.first; this.wave = an; dropOver(this); this.playing = false; this.pos = 0; this.v = 0; this.rolling = false;
    this.grid0 = { bpm: an.bpm, first: an.first };
    const { L, R } = src;
    this.send({ t: 'load', L, R, sr: src.sr, scale: src.scale }, R ? [L.buffer, R.buffer] : [L.buffer]);
    const s = store.get('t3:' + this.key);
    this.hot = Array(8).fill(null); this.cue = this.bpm ? this.first * this.sr : 0;
    if (s) { this.cue = s.cue * this.sr; this.hot = s.hot.map(h => h == null ? null : h * this.sr); if (s.bpm && s.grid === 2) { this.bpm = s.bpm; this.first = s.first; } }
    this.tempo.set(0.5, true); this.setRate(1); this.seek(this.cue); if (this.sync) this.follow(); mix.ch[this.i].live = false; setColor(this.i); this.ui();
  }
}
let master = 0;
const masterDeck = () => decks[master];
function setMaster(i) { master = i; decks[i].sync = false; decks.forEach(d => { if (d.sync) d.follow(); d.ui(); }); }

/* ---------------- deck panel ---------------- */
const MODES = ['HOT CUE', 'BEAT LOOP', 'SLIP LOOP', 'BEAT JUMP', 'SAMPLER', 'GRID'];
const GRID_PADS = ['½ BPM', '2× BPM', 'BAR 1 HERE', 'TAP', '◀ GRID', 'GRID ▶', 'CLEAR CUES', 'AUTO GRID'];
const HOTC = ['#d8605a', '#d68b45', '#ccb24e', '#5fb470', '#48b1ab', '#5a8ecc', '#8e78c0', '#c4699d'];
function buildDeck(d, root) {
  const p = el('div', 'deck ' + 'AB'[d.i], root); d.panel = p;
  const U = {};
  /* mirrored columns either side of the jog, like a CDJ: switches on the left, sync and tempo on the right */
  const L = i => 4 + i * 30;
  U.slip = btn(p, 'SLIP', 3, L(0), 40, 26, () => { d.slip = !d.slip; d.send({ t: 'set', v: { slip: d.slip } }); d.ui(); });
  U.rev = btn(p, 'REV', 3, L(1), 40, 26, () => { d.reverse = true; d.send({ t: 'set', v: { reverse: true } }); }, () => { d.reverse = false; d.send({ t: 'set', v: { reverse: false } }); });
  U.quant = btn(p, 'Q', 3, L(2), 40, 26, () => { d.quant = !d.quant; d.ui(); });
  U.vinyl = btn(p, 'VINYL', 3, L(3), 40, 26, () => { d.vinyl = !d.vinyl; d.ui(); });
  U.mt = btn(p, 'MT', 3, L(4), 40, 26, () => { d.keylock = !d.keylock; d.send({ t: 'set', v: { keylock: d.keylock } }); d.ui(); }, null, 'seg');
  U.range = btn(p, '±10%', 3, L(5), 40, 26, () => { const R = [6, 10, 16, 100]; d.range = R[(R.indexOf(d.range) + 1) % 4]; d.tempo.set(clamp(0.5 - (d.rate - 1) / (d.range / 100) / 2, 0, 1), d.sync); d.ui(); }, null, 'seg');
  btn(p, 'TAP', 3, L(6), 40, 26, () => tap(d), null, 'seg');
  btn(p, 'LOAD', 3, L(7), 40, 26, () => openBrowse(d.i), null, 'seg load');

  const jog = el('div', 'jog', p); place(jog, 47, 20, 206, 206); const cv = el('canvas', '', jog); cv.width = cv.height = 428; U.jog = jog; U.cv = cv.getContext('2d');
  jogControl(d, jog);

  U.sync = btn(p, 'SYNC', 257, 4, 40, 28, () => { if (master === d.i) { const o = decks[1 - d.i]; if (!o.len) return toast('Load the other deck first'); setMaster(1 - d.i); } d.sync = !d.sync; if (d.sync) { if (d.playing) d.align(); else d.follow(); } d.ui(); }, null, 'seg');
  U.master = btn(p, 'MSTR', 257, 35, 40, 28, () => setMaster(d.i), null, 'seg');
  d.tempo = fader(p, 258, 66, 38, 156, true, 0.5, v => { if (d.sync) { d.sync = false; d.ui(); } d.setRate(1 + (0.5 - v) * 2 * d.range / 100); });
  U.treset = btn(p, 'RESET', 257, 224, 40, 20, () => { d.tempo.set(0.5); }, null, 'seg');

  const loopRow = [['IN', () => { if (!d.len) return; d.loopIn = d.snap(d.curPos()); toast('Loop in set'); }], ['OUT', () => { if (d.loopIn == null) return toast('Set IN first'); const o = d.snap(d.curPos()); if (o > d.loopIn) d.setLoop({ in: d.loopIn, out: o }); else toast('Loop is too short'); }],
    ['RELOOP', () => { if (d.loop) d.setLoop(null); else if (d.lastLoop) d.setLoop(d.lastLoop, d.lastLoop.in); else toast('No loop yet. Use IN and OUT or BEAT LOOP.'); }], ['½×', () => d.loop ? d.scaleLoop(0.5) : toast('No loop running')], ['2×', () => d.loop ? d.scaleLoop(2) : toast('No loop running')]];
  U.loopBtns = loopRow.map(([t, f], i) => btn(p, t, 3 + i * 59.5, 250, 56, 26, f, null, 'loopb'));

  U.modes = MODES.map((m, i) => btn(p, m, 3 + i * 49.5, 280, 46.5, 25, () => { d.del = m === 'HOT CUE' && d.mode === m && !d.del; if (d.rolling && d.mode === 'SLIP LOOP') { d.rolling = false; d.send({ t: 'roll' }); reroll(d); } d.mode = m; d.ui(); if (d.del) toast('Delete mode: tap a hot cue to clear it'); }, null, 'mode'));
  U.pads = [];
  for (let i = 0; i < 8; i++) {
    const x = 3 + (i % 4) * 74.25, y = 309 + Math.floor(i / 4) * 38;
    U.pads.push(btn(p, '', x, y, 71, 35, () => padDown(d, i), () => padUp(d, i), 'pad'));
  }
  /* transport, centred: search, CUE, PLAY, search */
  btn(p, '◀◀', 16, 391, 62, 38, () => holdSeek(d, -1), () => holdSeek(d, 0), 'srch');
  U.cue = btn(p, 'CUE', 93, 383, 54, 54, () => { buzz(); cueDown(d); }, () => cueUp(d), 'round cueb');
  U.play = btn(p, '▶❚❚', 153, 383, 54, 54, () => { buzz(); if (d.previewing) { d.previewing = false; d.joined(); d.ui(); return; } d.setPlay(!d.playing); }, null, 'round playb');
  btn(p, '▶▶', 222, 391, 62, 38, () => holdSeek(d, 1), () => holdSeek(d, 0), 'srch');
  for (const n of [U.slip, U.rev, U.quant, U.vinyl, U.mt, U.range, U.sync, U.master, U.treset]) n.classList.add('util');
  p.querySelectorAll('button.load, button.srch').forEach(n => n.classList.add('util'));
  [...p.querySelectorAll('button')].filter(n => n.textContent === 'TAP').forEach(n => n.classList.add('util'));
  U.loopBtns[0].classList.add('io'); U.loopBtns[1].classList.add('io');
  p.querySelectorAll('button').forEach(T3Icons);
  d.U = U;
  d.ui = () => {
    const c = (b, on) => b.classList.toggle('on', !!on);
    c(U.slip, d.slip); c(U.quant, d.quant); c(U.vinyl, d.vinyl); c(U.sync, d.sync); c(U.master, master === d.i); c(U.mt, d.keylock); lamps(d);
    c(U.loopBtns[0], d.loop); c(U.loopBtns[1], d.loop); c(U.loopBtns[2], d.loop); U.range.textContent = d.range === 100 ? 'WIDE' : '±' + d.range + '%';
    U.modes.forEach((b, i) => c(b, d.mode === MODES[i]));
    U.modes[0].textContent = d.del ? 'DELETE' : 'HOT CUE'; U.loopBtns[2].textContent = d.loop ? 'EXIT' : 'RELOOP';
    U.pads.forEach((b, i) => {
      let t = '', lit = false, pc = '';
      if (d.mode === 'HOT CUE') { t = 'ABCDEFGH'[i] + (d.hot[i] != null ? ' ' + fmt(d.hot[i] / d.sr) : ''); lit = d.hot[i] != null; pc = HOTC[i]; }
      else if (d.mode === 'BEAT LOOP' || d.mode === 'SLIP LOOP') { const bt = d.mode === 'BEAT LOOP' ? [0.25, 0.5, 1, 2, 4, 8, 16, 32][i] : [0.125, 0.25, 0.5, 1, 0.0625, 2, 4, 8][i]; t = bt < 1 ? '1/' + 1 / bt : '' + bt; lit = d.mode === 'BEAT LOOP' && d.loop && d.bpm && Math.abs(d.loop.out - d.loop.in - bt * d.beatLen()) < 4; }
      else if (d.mode === 'BEAT JUMP') t = ['◀ 1', '1 ▶', '◀ 4', '4 ▶', '◀ 8', '8 ▶', '◀ 16', '16 ▶'][i];
      else if (d.mode === 'GRID') t = GRID_PADS[i];
      else t = SAMPLES[i];
      b.textContent = t; T3Icons(b); b.classList.toggle('lit', !!lit); b.style.setProperty('--pc', pc || 'var(--mc)');
    });
    p.dataset.mode = MODES.indexOf(d.mode); /* the pads' lamps take the mode's colour */
  };
  d.ui();
}
/* CDJ lamps: PLAY blinks while paused; CUE is steady on the cue point and blinks once the deck is parked elsewhere */
function lamps(d) {
  const U = d.U, paused = !!d.len && !d.playing;
  U.play.classList.toggle('on', d.playing); U.play.classList.toggle('blink', paused);
  U.cue.classList.toggle('on', paused); U.cue.classList.toggle('blink', paused && Math.abs(d.curPos() - d.cue) > d.sr * 0.03);
}
function padDown(d, i) {
  buzz();
  if (d.mode === 'SAMPLER') return playSample(i);
  if (!d.len) return;
  if (d.mode === 'GRID') return gridPad(d, i);
  if (d.mode === 'HOT CUE') {
    if (d.del) { if (d.hot[i] != null) { d.hot[i] = null; d.save(); d.ui(); } }
    else if (d.hot[i] == null) { d.hot[i] = d.snap(d.curPos()); d.save(); d.ui(); }
    else {
      let to = d.hot[i];
      /* quantized jump while playing keeps the beat phase */
      if (d.playing && d.quant && d.bpm) { const x = (d.curPos() - d.first * d.sr) / d.beatLen(); let f = x - Math.floor(x); if (f > 0.5) f -= 1; to = clamp(to + f * d.beatLen(), 0, d.len - 2); }
      d.seek(to);
      /* a hot cue starts a paused deck and leaves it running; it also takes over from a held CUE preview */
      if (d.previewing) { d.previewing = false; d.joined(); d.ui(); } else if (!d.playing) d.setPlay(true);
    }
  } else if (d.mode === 'BEAT LOOP') d.beatLoop([0.25, 0.5, 1, 2, 4, 8, 16, 32][i]);
  else if (d.mode === 'SLIP LOOP') { if (!d.bpm) return; const bt = [0.125, 0.25, 0.5, 1, 0.0625, 2, 4, 8][i], a = d.curPos(); d.rolling = true; d.send({ t: 'roll', loop: d.fit({ in: a, out: a + bt * d.beatLen() }) }); }
  else { const n = [-1, 1, -4, 4, -8, 8, -16, 16][i]; if (!d.bpm) return; let by = n * d.beatLen(); if (d.loop) { const was = d.loop.in; d.setLoop({ in: was + by, out: d.loop.out + by }); by = d.loop.in - was; } d.pos = clamp(d.curPos() + by, 0, d.len); d.at = ctx.currentTime; d.send({ t: 'nudge', by }); d.reanchor(); }
}
function gridPad(d, i) {
  const sec = d.curPos() / d.sr;
  if (i === 3) return tap(d);
  if (i === 6) { d.hot.fill(null); toast('Hot cues cleared'); }
  else if (i === 7) { Object.assign(d, d.grid0); toast('Grid reset'); }
  else {
    if (!d.bpm) return toast('No grid yet. Use TAP.');
    if (i === 0 || i === 1) { const b = d.bpm * (i ? 2 : 0.5); if (b < 40 || b > 260) return; d.bpm = b; d.first = d.first % (60 / b); }
    else if (i === 2) { const beat = 60 / d.bpm; let f = d.first + Math.round((sec - d.first) / beat) * beat; d.first = f % (beat * 4); toast('Bar 1 set'); }
    else { const bar = 240 / d.bpm; d.first = (d.first + (i === 4 ? -0.01 : 0.01) + bar) % bar; toast('Grid ' + (i === 4 ? 'earlier' : 'later') + ' 10 ms'); }
  }
  d.save(); d.ui(); if (d.sync) { d.follow(); if (d.playing) d.align(); }
}
function padUp(d, i) {
  if (d.mode === 'SLIP LOOP' && d.rolling) { d.rolling = false; d.send({ t: 'roll' }); d.send({ t: 'loop', loop: d.loop }); reroll(d); }
}
/* a slip loop borrows the roll; hand it back to the beat FX ROLL if that is still on */
function reroll(d) { d.rollIn = null; if (bfx.on && bfx.unit && bfx.unit.roll) rollDecks(true); }
function cueDown(d) {
  if (!d.len) return openBrowse(d.i);
  if (d.playing && !d.previewing) { d.setPlay(false); d.seek(d.cue); return; }
  if (Math.abs(d.curPos() - d.cue) > d.sr * 0.03) { d.cue = d.snap(d.curPos()); d.seek(d.cue); d.save(); toast('Cue set'); return; }
  d.previewing = true; d.setPlay(true);
}
function cueUp(d) { if (d.previewing) { d.previewing = false; d.setPlay(false); d.seek(d.cue); } }
function holdSeek(d, dir) { clearInterval(d.seekT); if (dir && d.len) { const go = () => d.seek(clamp(d.curPos() + dir * d.sr * (d.playing ? 2 : 0.5), 0, d.len - 2)); go(); d.seekT = setInterval(go, 120); } }
function tap(d) {
  const now = ctx.currentTime; d.taps = (d.taps || []).filter(t => now - t < 3); d.taps.push(now);
  if (d.taps.length >= 4 && d.len) { const bpm = 60 * (d.taps.length - 1) / (now - d.taps[0]) / d.rate; if (!(bpm >= 60 && bpm <= 200)) return toast('Tap on the beat, 60 to 200 BPM'); d.bpm = Math.round(bpm * 10) / 10; d.first = (d.curPos() / d.sr) % (60 / d.bpm); d.save(); if (d.sync) d.follow(); toast('Grid set to ' + d.bpm.toFixed(1) + ' BPM'); }
  else toast('Keep tapping on the beat');
}
function jogControl(d, jog) {
  let id = null, lastA, lastT, top, idle;
  const ang = e => { const r = box(jog), p = pt(e); return Math.atan2(p.y - r.top - r.height / 2, p.x - r.left - r.width / 2); };
  jog.addEventListener('pointerdown', e => {
    e.preventDefault(); if (id != null) return; id = e.pointerId; try { jog.setPointerCapture(id); } catch (x) {}
    const r = box(jog), p = pt(e), rad = Math.hypot(p.x - r.left - r.width / 2, p.y - r.top - r.height / 2) / (r.width / 2);
    top = d.vinyl && rad < 0.78; lastA = ang(e); lastT = e.timeStamp;
    if (top) { jog.classList.add('touch'); d.send({ t: 'set', v: { scratching: true, scratchVel: 0 } }); d.scratch = true; }
  });
  jog.addEventListener('pointermove', e => {
    if (e.pointerId !== id) return;
    const a = ang(e); let da = a - lastA; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    const dt = Math.max(0.008, (e.timeStamp - lastT) / 1000); lastA = a; lastT = e.timeStamp;
    const vel = da / (2 * Math.PI) / dt * 1.8; /* one turn = 1.8 s of audio, like a record at 33 rpm */
    if (top) d.send({ t: 'scratch', by: da / (2 * Math.PI) * 1.8 * d.sr });
    else if (d.playing) d.send({ t: 'set', v: { bend: clamp(vel * 0.08, -0.16, 0.16) } });
    else if (d.len) d.seek(clamp(d.curPos() + da / (2 * Math.PI) * d.sr * 1.8, 0, d.len - 2));
    clearTimeout(idle); idle = setTimeout(() => { if (id != null) if (!top) d.send({ t: 'set', v: { bend: 0 } }); }, 60);
  });
  const end = e => { if (e.pointerId !== id) return; id = null; clearTimeout(idle); jog.classList.remove('touch'); d.scratch = false; d.send({ t: 'set', v: { scratching: false, scratchVel: 0, bend: 0 } }); };
  jog.addEventListener('pointerup', end); jog.addEventListener('pointercancel', end); jog.addEventListener('lostpointercapture', end);
}

/* ---------------- mixer panel ---------------- */
let xfBar;
function buildMixer(root) {
  const m = el('div', '', root); m.id = 'mixer';
  const label = (text, x, y, w, cls) => { const t = el('div', 'mini ' + (cls || ''), m, text); place(t, x, y, w); return t; };
  /* mirrored channel strips: knobs outside, faders inside, meters in the middle */
  [0, 1].forEach(i => {
    const c = mix.ch[i], kx = i ? 250 : 60, fx = i ? 218 : 102;
    const eq = (node) => v => ramp(node.gain, v < 0.5 ? -40 * Math.pow(1 - v * 2, 1.6) : (v - 0.5) * 12);
    knob(m, 'TRIM', kx, 0, 0.5, v => ramp(c.trim.gain, Math.pow(v * 2, 2)));
    knob(m, 'HI', kx, 40, 0.5, eq(c.high));
    knob(m, 'MID', kx, 80, 0.5, eq(c.mid));
    knob(m, 'LOW', kx, 120, 0.5, eq(c.low));
    const col = knob(m, 'COLOR', kx, 160, 0.5, v => { c.colorVal = (v - 0.5) * 2; setColor(i); }); col.el.style.setProperty('--mark', i ? '#19c9c0' : '#ff7a1a'); col.el.classList.add('colk');
    fader(m, fx, 0, 30, 164, true, 1, v => ramp(c.fader.gain, v * v));
    const cue = btn(m, 'CUE', fx - 1, 168, 32, 30, () => { c.cueOn = !c.cueOn; ramp(c.cue.gain, c.cueOn ? 1 : 0); cue.classList.toggle('on', c.cueOn); if (c.cueOn && !mix.split) toast('Turn on SPLIT to hear cue in one ear'); }, null, 'seg abs hp');
    cue.style.setProperty('--c', i ? '#19c9c0' : '#ff7a1a');
  });
  const xf = v => { const a = Math.min(1, Math.cos(v * Math.PI / 2) * 1.414), b = Math.min(1, Math.sin(v * Math.PI / 2) * 1.414); ramp(mix.ch[0].xf.gain, a, 0.004); ramp(mix.ch[1].xf.gain, b, 0.004); };
  xfBar = el('div', '', root); xfBar.id = 'xfbar';
  fader(xfBar, 70, 1, 210, 38, false, 0.5, xf);
  let t = el('div', 'mini', xfBar, 'A'); place(t, 44, 15, 20); t = el('div', 'mini', xfBar, 'B'); place(t, 286, 15, 20);
  /* centre column: master, meters, sampler level */
  knob(m, 'MASTER', 155, 0, 0.7, v => ramp(mix.level.gain, v * v * 1.8));
  const mv = el('canvas', 'abs meters', m); mv.width = 108; mv.height = 212; place(mv, 148, 46, 54, 106); mix.mg = mv.getContext('2d');
  knob(m, 'SAMPLER', 155, 160, 0.7, v => ramp(mix.sampler.gain, v * 1.2));
  /* left column: sound color FX, one button each, as on a club mixer */
  label('COLOR FX', 0, 0, 56, 'sect');
  const colors = ['FILTER', 'ECHO', 'NOISE', 'CRUSH'];
  const cbs = colors.map((n, k) => btn(m, n, 2, 12 + k * 35, 52, 31, () => { mix.colorType = mix.colorType === n ? '' : n; cbs.forEach((b, j) => b.classList.toggle('on', colors[j] === mix.colorType)); setColor(0); setColor(1); }, null, 'seg abs cfx util'));
  cbs.forEach((b, j) => { b.style.setProperty('--c', '#7fd4ff'); b.classList.toggle('on', colors[j] === mix.colorType); });
  const split = btn(m, 'SPLIT', 2, 166, 52, 32, () => { mix.split = !mix.split; ramp(mix.out.gain, mix.split ? 0 : 1); ramp(mix.splitOut.gain, mix.split ? 1 : 0); split.classList.toggle('on', mix.split); toast(mix.split ? 'Split: speakers left ear, cue right ear' : 'Split off'); }, null, 'seg abs util');
  /* right column: beat FX */
  label('BEAT FX', 294, 0, 56, 'sect');
  const type = btn(m, bfx.types[0], 296, 12, 52, 31, () => { bfx.type = (bfx.type + 1) % bfx.types.length; type.textContent = bfx.types[bfx.type]; if (bfx.on) bfxOn(); }, null, 'seg abs lcd');
  const tgt = btn(m, 'MASTER', 296, 47, 52, 31, () => { bfx.target = (bfx.target + 1) % 3; tgt.textContent = ['CH A', 'CH B', 'MASTER'][bfx.target]; if (bfx.on) bfxOn(); }, null, 'seg abs util tgt');
  let beat;
  const stepBeat = s => { bfx.beat = clamp(bfx.beat + s, 0, BEATS.length - 1); beat.textContent = beatLabel(BEATS[bfx.beat]) + ' BEAT'; if (bfx.on && bfx.unit) bfx.unit.update(); };
  btn(m, '◀', 296, 82, 25, 27, () => stepBeat(-1), null, 'abs seg util');
  btn(m, '▶', 323, 82, 25, 27, () => stepBeat(1), null, 'abs seg util');
  beat = label('1 BEAT', 294, 111, 56, 'readout');
  knob(m, 'DEPTH', 302, 121, 0.6, v => { bfx.depth = v; if (bfx.on && bfx.unit && !bfx.unit.roll) bfx.unit.update(); });
  const on = btn(m, 'FX ON', 296, 166, 52, 32, () => { bfx.on = !bfx.on; on.classList.toggle('on', bfx.on); if (bfx.on) bfxOn(); else bfxOff(); }, null, 'abs seg fxon util');
  on.style.setProperty('--c', '#7fd4ff');
  m.querySelectorAll('button').forEach(T3Icons);
  return m;
}

/* ---------------- screen ---------------- */
const fmt = s => { s = Math.max(0, s); return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
let zoom = 6, sctx, scv, fullBtn;
/* back to the command deck: close this tab if the phone allows it, otherwise go there */
const DECK_URL = 'https://trib3exp.github.io/command-deck/';
let leaveAsked = 0;
function leave() {
  if (decks.some(d => d.playing) && Date.now() - leaveAsked > 3500) { leaveAsked = Date.now(); return toast('Music will stop. Tap again to leave.', 3500); }
  saveSession(); window.close(); setTimeout(() => location.assign(DECK_URL), 300);
}
function buildScreen(root) {
  const s = el('div', '', root); s.id = 'screen'; scv = el('canvas', '', s); scv.id = 'wave'; scv.width = SCR.W; scv.height = SCR.H; sctx = scv.getContext('2d');
  /* soft keys across the top of the screen */
  const key = (label, i, down, up, cls) => { const b = btn(s, label, null, null, 82, 22, down, up, 'sbtn ' + (cls || '')); b.style.cssText = `left:${3 + i * 86}px;top:2px;width:82px;height:21px`; return b; };
  key('♫ MUSIC', 0, () => openBrowse(), null, 'music');
  key('ZOOM', 1, () => { zoom = zoom === 6 ? 3 : zoom === 3 ? 12 : 6; });
  fullBtn = key('FULL ⛶', 2, null, toggleFull);
  key('‹ BACK', 3, null, leave);
  s.querySelectorAll('.sbtn').forEach(T3Icons);
  /* stopped decks only: touch the overview to jump, drag a waveform to search */
  let drag = null;
  scv.addEventListener('pointerdown', e => {
    const r = box(scv), p = pt(e), x = (p.x - r.left) / r.width * SCR.W, y = (p.y - r.top) / r.height * SCR.H;
    if (y >= SCR.ovY[0]) { const d = decks[y < SCR.ovY[1] ? 0 : 1]; if (d.len && !d.playing) d.seek(clamp((x - SCR.ovX) / SCR.ovW, 0, 1) * d.len); return; }
    const d = decks[y < SCR.laneY[1] ? 0 : 1]; if (!d.len || d.playing) return;
    drag = { d, id: e.pointerId, x: p.x, w: r.width, at: d.curPos() }; try { scv.setPointerCapture(e.pointerId); } catch (x) {}
  });
  scv.addEventListener('pointermove', e => { if (drag && e.pointerId === drag.id) drag.d.seek(clamp(drag.at - (pt(e).x - drag.x) / drag.w * zoom * drag.d.sr, 0, drag.d.len - 2)); });
  for (const ev of ['pointerup', 'pointercancel']) scv.addEventListener(ev, () => drag = null);
  return s;
}
let frame = 0, lastSig = '';
const signature = () => [zoom, master, deckTab, ...decks.map(d => [Math.round(d.curPos() / 256), d.len, d.name, d.rate, d.bpm, d.first, d.cue, d.sync, d.keylock, d.range, d.loop && d.loop.in, d.loop && d.loop.out, d.hot.join(), d.loading, jogTick(d)].join())].join('|');
/* upright only one panel is in view (all of them while a swipe is dragging the row) */
const shown = tab => !upright || sliding || deckTab === tab;
function loop() {
  frame++; const sig = signature(); if (sig !== lastSig) { lastSig = sig; drawScreen(); decks.forEach(d => d.panel.offsetParent && shown(d.i) && drawJog(d)); }
  if (shown(2)) drawMeters();
  if (frame % 6 === 0) decks.forEach(lamps);
  if (frame % 30 === 0) decks.forEach(d => { if (d.sync && d.playing && !d.scratch) d.follow(); });
  requestAnimationFrame(loop);
}

/* ---------------- browse / library ---------------- */
let browse, list, title, browseFor = null, sortBy = 0, query = '';
const SORTS = ['ADDED', 'NAME', 'BPM'];
/* added files are kept on the phone when the browser allows it */
const idb = {
  open() { return new Promise((ok, no) => { try { const r = indexedDB.open('t3', 1); r.onupgradeneeded = () => r.result.createObjectStore('tracks', { keyPath: 'key' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); } catch (e) { no(e); } }); },
  async run(mode, fn) { const db = await this.open(); return new Promise((ok, no) => { const tx = db.transaction('tracks', mode), q = fn(tx.objectStore('tracks')); tx.oncomplete = () => { db.close(); ok(q && q.result); }; tx.onerror = tx.onabort = () => { db.close(); no(tx.error); }; }); },
  /* stored as raw bytes: Safari is unreliable at keeping File objects */
  async put(t) { const bytes = await t.file.arrayBuffer(); return this.run('readwrite', s => s.put({ key: t.key, name: t.name, bpm: t.bpm || 0, bytes, type: t.file.type })); },
  async blob(key) { const r = await this.run('readonly', s => s.get(key)); return r && (r.file || new Blob([r.bytes], { type: r.type })); },
  del(key) { return this.run('readwrite', s => s.delete(key)); },
  /* one record at a time: reading every song at once is what a phone cannot afford */
  async names() { const out = []; await this.run('readonly', s => { const q = s.openCursor(); q.onsuccess = () => { const c = q.result; if (!c) return; out.push({ key: c.value.key, name: c.value.name, bpm: c.value.bpm, stored: true }); c.continue(); }; return q; }); return out; }
};
async function restoreLibrary() {
  try { for (const t of await idb.names()) if (!library.some(x => x.key === t.key)) library.push(t); } catch (e) { console.warn('library not kept here', e); }
  if (typeof RB !== 'undefined') await RB.restore();
  if (typeof SR !== 'undefined') await SR.restore();
}
function addFiles(files) {
  const rb = typeof RB !== 'undefined' && RB.take(files); /* export.pdb and ANLZ files */
  const added = []; let skipped = 0;
  for (const f of files) {
    if (f.name.startsWith('._') || !(/^audio\//.test(f.type) || /\.(mp3|m4a|aac|wav|aif|aiff|flac|ogg|opus|caf|mp4|m4b)$/i.test(f.name))) { skipped++; continue; }
    const key = f.name + ':' + f.size, have = library.find(t => t.key === key);
    if (have) { have.file = f; added.push(have); continue; }
    const t = { name: f.name.replace(/\.[^.]+$/, ''), key, file: f }; library.unshift(t); added.push(t);
  }
  const sr = typeof SR !== 'undefined' && SR.take(files); /* crates, database V2 and the tags inside songs */
  renderList();
  if (!added.length) return rb || sr ? undefined : toast(skipped ? 'Those were not audio files' : 'Nothing was picked', 3500);
  /* one song picked: put it straight on a deck */
  const target = browseFor != null ? browseFor : decks.findIndex(d => !d.playing);
  if (added.length === 1 && target >= 0 && !decks[target].playing) return typeof SR !== 'undefined' ? SR.idle().then(() => loadTo(target, added[0])) : loadTo(target, added[0]); /* tags first, so the deck gets the title */
  toast(added.length + ' songs added. Tap Load A or Load B.', 3500);
}
function buildBrowse(root) {
  browse = el('div', '', document.body); browse.id = 'browse';
  const h = el('header', '', browse); title = el('b', '', h, 'YOUR MUSIC');
  const help = el('button', '', h, '?'); help.addEventListener('click', showHelp);
  const x = el('button', '', h, 'Close'); x.addEventListener('click', () => browse.classList.remove('open'));
  const h2 = el('header', 'adds', browse);
  const add = el('button', 'primary', h2, '+ Add songs (phone or USB)'); add.addEventListener('click', () => $('#file').click());
  if ('webkitdirectory' in $('#file')) { const fold = el('button', '', h2, '+ Folder'); fold.addEventListener('click', () => $('#folder').click()); }
  const h3 = el('header', '', browse);
  const q = el('input', '', h3); q.type = 'search'; q.placeholder = 'Search'; q.addEventListener('input', () => { query = q.value.toLowerCase(); renderList(); });
  const so = el('button', '', h3, SORTS[0]); so.addEventListener('click', () => { sortBy = (sortBy + 1) % 3; so.textContent = SORTS[sortBy]; renderList(); });
  list = el('div', '', browse); list.id = 'list';
}
function renderList() {
  list.textContent = '';
  const rb = typeof RB !== 'undefined' ? RB : null, found = library.filter(t => t.name.toLowerCase().includes(query));
  let rows = rb ? (rb.panel(list), rb.filter(found, list)) : found;
  const sr = typeof SR !== 'undefined' ? SR : null; if (sr) { sr.panel(list); rows = sr.filter(rows); }
  if (sortBy === 1) rows.sort((a, b) => a.name.localeCompare(b.name));
  if (sortBy === 2) rows.sort((a, b) => (a.bpm || 999) - (b.bpm || 999));
  rows.forEach(t => {
    const r = el('div', 'row' + (t.played ? ' played' : ''), list); el('div', 'n', r, t.name); el('div', 'm', r, t.bpm ? t.bpm.toFixed(1) : '');
    const order = browseFor === 1 ? [1, 0] : [0, 1];
    order.forEach(i => { const b = el('button', '', r, 'Load ' + 'AB'[i]); b.style.borderColor = i ? '#19c9c0' : '#ff7a1a'; b.addEventListener('click', () => loadTo(i, t)); });
    if (t.file || t.stored) { const x = el('button', 'rm', r, '✕'); x.setAttribute('aria-label', 'Remove'); x.addEventListener('click', () => { library.splice(library.indexOf(t), 1); idb.del(t.key).catch(() => {}); renderList(); }); }
  });
  if (rb) rb.after(list);
  if (sr) sr.after(list);
  el('div', 'hint', list, 'Tap "Add songs", then Browse, and pick files from the phone, iCloud or a USB stick (under Locations). rekordbox stick: also pick export.pdb from PIONEER/rekordbox for playlists, and ANLZ files for grids and cues. Serato stick: pick the songs (their cues and grid come with them), plus "database V2" and the .crate files in _Serato_ for crates. Then tap Load A or Load B. Apple Music and Spotify downloads are locked and cannot be used.');
}
function openBrowse(i) { browseFor = i == null ? null : i; title.textContent = browseFor == null ? 'YOUR MUSIC' : 'LOAD DECK ' + 'AB'[browseFor]; renderList(); browse.classList.add('open'); }
/* beat analysis in a background worker so the screen never freezes; runs inline if workers are blocked */
function analyseMono(a) {
  const f = new Float32Array(a.mono.length); for (let i = 0; i < f.length; i++) f[i] = a.mono[i] * a.scale;
  return analyse({ sampleRate: a.sr, numberOfChannels: 1, getChannelData: () => f });
}
let anWorker;
function analyseAsync(a) {
  return new Promise(ok => {
    const inline = () => ok(analyseMono(a));
    let t;
    try {
      if (!anWorker) {
        anWorker = { w: new Worker(URL.createObjectURL(new Blob([analyse + '\n' + analyseMono + "\nonmessage=e=>{try{postMessage({an:analyseMono(e.data)})}catch(x){postMessage({back:e.data},[e.data.mono.buffer])}};postMessage({ready:1})"], { type: 'text/javascript' }))), ready: false };
      }
      const me = anWorker, w = me.w;
      /* once the buffer has been handed over there is nothing left to analyse here, so a dead worker gives null */
      let sent = false;
      const fail = () => { clearTimeout(t); w.terminate(); if (anWorker === me) anWorker = null; if (sent) ok(null); else inline(); };
      const send = () => { sent = true; w.postMessage(a, [a.mono.buffer]); };
      t = setTimeout(fail, 30000); w.onerror = fail;
      w.onmessage = e => {
        const m = e.data;
        if (m.ready) { me.ready = true; return send(); }
        clearTimeout(t); if (m.an) ok(m.an); else { a = m.back; inline(); }
      };
      if (me.ready) send();
    } catch (e) { clearTimeout(t); inline(); }
  });
}
/* waveform only, fast enough to show the track at once; tempo and grid arrive from the worker a moment later */
function quickWave(buf) {
  const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L, sr = buf.sampleRate;
  const wbin = Math.round(sr / 150), n = Math.ceil(L.length / wbin), peak = new Float32Array(n), low = new Float32Array(n), high = new Float32Array(n);
  for (let w = 0; w < n; w++) { let p = 0; for (let k = w * wbin, e = Math.min(L.length, k + wbin); k < e; k += 4) { const v = Math.abs(L[k] + R[k]) / 2; if (v > p) p = v; } peak[w] = p; }
  return { bpm: 0, first: 0, peak, low, high, wbin, quick: true };
}
const breathe = () => new Promise(r => setTimeout(r, 0));
/* 16 bit for the deck (half the memory of float) and a mono copy for analysis, in small slices so playback and touch stay smooth */
async function prepare(buf) {
  const chs = [buf.getChannelData(0)]; if (buf.numberOfChannels > 1) chs.push(buf.getChannelData(1));
  const len = buf.length, STEP = 1 << 18;
  let pk = 1; for (const c of chs) for (let a = 0; a < len; a += STEP) { for (let i = a, e = Math.min(len, a + STEP); i < e; i++) { const v = c[i] < 0 ? -c[i] : c[i]; if (v > pk) pk = v; } await breathe(); }
  const k = 32767 / pk, [L, R] = chs.map(() => new Int16Array(len)), mono = new Int16Array(len);
  for (let a = 0; a < len; a += STEP) {
    const e = Math.min(len, a + STEP);
    chs.forEach((c, n) => { const o = n ? R : L; for (let i = a; i < e; i++) o[i] = (c[i] * k + 32768.5 | 0) - 32768; });
    for (let i = a; i < e; i++) mono[i] = R ? (L[i] + R[i]) >> 1 : L[i];
    await breathe();
  }
  return { sr: buf.sampleRate, len, L, R: R || null, scale: 1 / k, mono };
}
/* length from the file header, so an hour long mix is refused before it fills the memory */
function probeSeconds(file) {
  return new Promise(ok => {
    const a = new Audio(), url = URL.createObjectURL(file), done = v => { clearTimeout(t); a.onloadedmetadata = a.onerror = null; a.removeAttribute('src'); URL.revokeObjectURL(url); ok(v); };
    const t = setTimeout(() => done(0), 1200);
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : 0); a.onerror = () => done(0); a.preload = 'metadata'; a.src = url;
  });
}
const decodeWith = (c, ab) => new Promise((res, rej) => { const p = c.decodeAudioData(ab, res, rej); if (p) p.catch(() => {}); });
/* decode below the phone's 48 kHz to save memory; long tracks a step lower still */
async function decode(file, secs) {
  const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  try { return await decodeWith(new OC(2, 1, secs > 420 ? 32000 : 44100), await file.arrayBuffer()); }
  catch (e) { return decodeWith(ctx, await file.arrayBuffer()); }
}
let loadSeq = 0, loadChain = Promise.resolve();
const newest = [0, 0];
/* one load at a time: two decodes at once is enough to make a phone close the page */
function loadTo(i, t) {
  if (decks[i].playing) return toast('Deck ' + 'AB'[i] + ' is playing. Load the other deck.', 3000);
  const seq = newest[i] = ++loadSeq; toast('Loading ' + t.name + '…', 30000); browse.classList.remove('open');
  return loadChain = loadChain.then(() => doLoad(i, t, seq));
}
async function doLoad(i, t, seq) {
  const d = decks[i];
  if (seq !== newest[i]) return; /* a later pick for this deck wins */
  if (d.playing) return toast('Deck started playing. Load cancelled.', 4500);
  d.loading = true;
  try {
    let file = null, secs = 0, fit = null, head = null;
    if (!t.make) {
      file = t.file || await idb.blob(t.key); if (!file) throw new Error('gone');
      /* the size is worked out from the header before anything is decoded */
      head = await T3Pcm.sniff(file);
      if (head && head.pcm) { fit = T3Pcm.plan(head, decks[1 - i].bytes); if (!fit) throw new Error('huge'); }
      else { secs = (head ? head.secs : await probeSeconds(file)) || T3Pcm.guessSeconds(file); if (secs > 720) throw new Error('long'); }
    }
    d.eject(); d.bytes = 0; toast('Loading ' + t.name + '…', 30000); await breathe();
    let src, wave;
    if (fit) {
      let shown = 0;
      src = await T3Pcm.load(file, head, fit, f => { if (seq !== newest[i] || d.playing) return false; if (f * 10 >= shown + 1) { shown = f * 10 | 0; toast('Loading ' + t.name + ' ' + shown * 10 + '%', 30000); } });
      if (!src) return d.playing ? toast('Deck started playing. Load cancelled.', 4500) : undefined;
      wave = src.wave; src.wave = null; if (t.an) Object.assign(wave, { bpm: t.an.bpm, first: t.an.first, quick: false });
    } else {
      let buf = t.make ? t.make() : await decode(file, secs);
      if (buf.duration > 720) throw new Error('long');
      wave = t.an || quickWave(buf); src = await prepare(buf); buf = null;
    }
    if (seq !== newest[i]) return;
    const mono = src.mono; src.mono = null;
    d.bytes = src.len * (src.R ? 4 : 2);
    d.load(t, src, wave); d.loading = false; t.played = true;
    const low = fit && fit.reduced;
    toast('Deck ' + 'AB'[i] + ': ' + t.name + (low ? ' · long file, loaded at ' + Math.round(fit.sr / 1000) + ' kHz' + (fit.ch < 2 ? ' mono' : '') + ' to fit the phone' : ''), low ? 6000 : undefined);
    if (!t.an) {
      let an = await analyseAsync({ sr: src.sr, scale: src.scale, mono });
      if (an) { if (fit) an = Object.assign(wave, { bpm: an.bpm, first: an.first, quick: false }); t.an = an; t.bpm = t.rbBpm || an.bpm; if (seq === newest[i]) d.analysed(an); }
    }
    /* very big files (long WAV or AIFF) are not copied into the phone's storage */
    if (t.file && !t.stored && t.file.size < 6e7) idb.put(t).then(() => { t.stored = true; }).catch(() => {});
    saveSession();
  } catch (e) { console.error(e); toast(e.message === 'long' ? 'MP3, M4A and FLAC over 12 minutes are too big for the phone. A WAV or AIFF copy will load.' : e.message === 'huge' ? 'Too long for the phone. The limit is about ' + T3Pcm.maxMinutes + ' minutes.' : e.message === 'gone' ? 'That song is no longer on the phone. Add it again.' : 'Could not read "' + t.name + '". Try an MP3 or M4A copy.', 4500); }
  finally { d.loading = false; }
}
/* what is on the decks, so a reload (or iOS closing the page) puts it back */
function saveSession() { if (decks.length) store.set('t3:session', decks.map(d => ({ key: d.key, pos: d.len ? d.curPos() / d.sr : 0 }))); }
async function restoreSession(s) {
  for (let i = 0; i < 2; i++) {
    const t = s && s[i] && library.find(x => x.key === s[i].key);
    if (!t || decks[i].key === t.key || decks[i].playing) continue;
    await loadTo(i, t); if (decks[i].key === t.key && !decks[i].playing) decks[i].seek(clamp(s[i].pos * decks[i].sr, 0, decks[i].len - 2));
  }
}
/* drag songs onto the page (Files split view, iPad, computer). Without this a dropped file would replace the deck. */
function acceptDrops() {
  const has = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  addEventListener('dragover', e => { e.preventDefault(); if (has(e)) e.dataTransfer.dropEffect = 'copy'; });
  addEventListener('drop', e => {
    e.preventDefault(); if (!has(e) || !decks.length) return;
    const on = e.target.closest && e.target.closest('.deck'); browseFor = on ? (on.classList.contains('B') ? 1 : 0) : null;
    addFiles([...e.dataTransfer.files]);
  });
}

/* ---------------- help + keep awake ---------------- */
const HELP = [['Jog', 'Centre = scratch (VINYL on). Outer ring = nudge. Paused = search.'], ['Cue', 'Paused: tap to set, hold to preview, add PLAY to keep it running.'],
  ['Pads', 'HOT CUE sets and jumps. Tap HOT CUE again for delete mode. GRID fixes BPM and beats.'], ['Knobs', 'Drag up or down. Double tap to centre.'],
  ['Music', 'Tap ♫ MUSIC (or LOAD on a deck), then Add songs.'],
  ['Upright', 'Swipe from the side edges or any gap to slide between Deck A, the mixer and Deck B.'],
  ['Full screen', 'FULL turns the unit sideways. For no Safari bars: Share, then Add to Home Screen.'], ['Headphones', 'SPLIT sends the speakers mix to the left ear and CUE to the right (wired splitter).'],
  ['Phone', 'Turn it sideways for the full unit. Keep this page on screen: the phone may stop audio in the background.']];
function showHelp() {
  const o = $('#help'); o.textContent = ''; const box = el('div', 'box', o); el('h2', '', box, 'How it works');
  for (const [k, v] of HELP) { const r = el('p', '', box); el('b', '', r, k + ' '); r.appendChild(document.createTextNode(v)); }
  el('button', '', box, 'Got it').addEventListener('click', () => { o.style.display = 'none'; store.set('t3:seen', 1); });
  o.style.display = 'flex';
}
let wakeLock;
async function stayAwake() { try { if (navigator.wakeLock && !document.hidden) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {} }

/* ---------------- layout ---------------- */
let unit, deckTab = 0, tabs, screenEl, mixEl;
let sideways = false, sharp = 2;
function dropOver(d) { if (d.over) d.over.width = 0; d.over = null; }
/* canvases at device pixels; the screen canvas is held under 900k pixels (iPhone memory) */
let scrCss = [346, 184];
function sharpen(k, deckScale) {
  const dpr = window.devicePixelRatio || 1, q = clamp(k * dpr, 1.5, 3), [cw, ch] = scrCss;
  const px = Math.round(cw * Math.min(q, Math.sqrt(900000 / (cw * ch)))), py = Math.round(px * SCR.H / SCR.W);
  if (scv.width !== px || scv.height !== py) { scv.width = px; scv.height = py; sctx.setTransform(px / SCR.W, 0, 0, px / SCR.W, 0, 0); for (const d of decks) dropOver(d); }
  const j = clamp(k * deckScale * dpr, 1.5, 3), jpx = Math.round(206 * j);
  sharp = q;
  for (const d of decks) { const c = d.U.cv.canvas; if (c.width !== jpx) { c.width = c.height = jpx; d.U.cv.setTransform(jpx / 428, 0, 0, jpx / 428, 0, 0); } }
}
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
function toggleFull() {
  const d = document.documentElement, req = d.requestFullscreen || d.webkitRequestFullscreen, on = !(sideways || fsEl());
  sideways = on;
  try {
    if (on && req) Promise.resolve(req.call(d, { navigationUI: 'hide' })).then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape')).catch(() => {});
    else if (!on && fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  } catch (e) {}
  if (on && !req && !standalone()) toast('No Safari bars: tap Share, then Add to Home Screen', 5000);
  layout(); setTimeout(layout, 400);
}
/* upright: Deck A, mixer and Deck B sit side by side; SPOT is each tab's place in that row */
const SPOT = { 0: 0, 2: 1, 1: 2 }, TAB_AT = [0, 2, 1];
let sliding = false, deckScale = 1;
let upright = false, mode = '', painted = '', paintTabs = () => {};
function slideTo(at, smooth) {
  /* xc-translate: the translate property needs Chrome 104; older Android and Samsung Internet would stack all three panels */
  const prop = window.CSS && CSS.supports('translate', '1px') ? 'translate' : 'transform';
  for (const [n, id] of [[decks[0].panel, 0], [mixEl, 2], [decks[1].panel, 1]]) {
    n.style.transition = smooth ? prop + ' .32s cubic-bezier(.22,.8,.24,1)' : 'none';
    const x = (SPOT[id] - at) * 394 + 'px', s = at != null && id !== 2 ? deckScale : 1;
    if (prop === 'translate') { n.style.translate = at == null ? 'none' : x + ' 0px'; n.style.scale = s === 1 ? 'none' : s; }
    else n.style.transform = at == null ? 'none' : 'translateX(' + x + ') scale(' + s + ')';
  }
}
function showTab(id) { deckTab = id; unit.dataset.tab = id; paintTabs(); slideTo(SPOT[id], true); lastSig = ''; }
function swipes() {
  let s = null;
  unit.addEventListener('pointerdown', e => {
    if (!upright || s || e.target.closest('button, .knob, .fader, .jog, #screen, #xfbar, #decktabs')) return;
    const k = unit.getBoundingClientRect().width / 394; s = { id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now(), k, on: false };
  });
  addEventListener('pointermove', e => {
    if (!s || e.pointerId !== s.id) return;
    const dx = (e.clientX - s.x) / s.k, dy = (e.clientY - s.y) / s.k;
    if (!s.on) { if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) { s = null; return; } if (Math.abs(dx) < 10) return; s.on = true; sliding = true; lastSig = ''; }
    const from = SPOT[deckTab]; let at = from - dx / 394;
    if (at < 0) at /= 3; if (at > 2) at = 2 + (at - 2) / 3; /* a soft stop at both ends */
    s.dx = dx; slideTo(at, false);
  });
  const end = e => {
    if (!s || e.pointerId !== s.id) return;
    const g = s; s = null; if (!g.on) return; sliding = false;
    const quick = Date.now() - g.t < 300 && Math.abs(g.dx) > 24, far = Math.abs(g.dx) > 90;
    const step = e.type !== 'pointercancel' && (quick || far) ? (g.dx < 0 ? 1 : -1) : 0;
    showTab(TAB_AT[clamp(SPOT[deckTab] + step, 0, 2)]);
  };
  addEventListener('pointerup', end); addEventListener('pointercancel', end);
}
function layout() {
  const st = $('#stage'), sw = st.clientWidth, sh = st.clientHeight;
  rot = sideways && sh > sw; document.body.classList.toggle('rot', rot);
  const land = rot || sw > sh;
  /* upright the design height follows the screen's shape, so the unit fills it top to bottom */
  const W = land ? 970 : 394, H = land ? 446 : clamp(Math.round(394 * sh / sw), 640, 880);
  unit.style.width = W + 'px'; unit.style.height = H + 'px';
  const k = rot ? Math.min(sh / W, sw / H) : Math.min(sw / W, sh / H); unit.style.transform = `${rot ? 'rotate(90deg) ' : ''}scale(${k}) translate(-50%,-50%)`;
  upright = !land; unit.classList.toggle('upright', upright);
  const up = T3Upright({ upright, H, unit, mixEl, xfBar, screenEl, tabs });
  deckScale = up ? up.scale : 1; unit.dataset.tab = deckTab;
  scrCss = up ? [up.screenW, up.screenH] : [346, 184];
  setScreen(up ? Math.round(SCR.W * up.screenH / up.screenW) : 368);
  sharpen(k, deckScale);
  if (fullBtn) { fullBtn.textContent = sideways || fsEl() ? 'EXIT ⛶' : 'FULL ⛶'; T3Icons(fullBtn); }
  if (land) {
    place(decks[0].panel, 4, 4); place(decks[1].panel, 666, 4); place(screenEl, 310, 4); place(mixEl, 310, 197); place(xfBar, 310, 400);
    tabs.style.display = 'none'; slideTo(null);
  } else {
    tabs.style.display = 'block';
    decks.forEach(d => place(d.panel, (394 - 300 * deckScale) / 2, up.top)); slideTo(SPOT[deckTab], false);
  }
  lastSig = '';
  /* turning the phone swaps the whole arrangement: fade it in so it does not jump */
  const now = land + '/' + rot;
  if (mode && mode !== now && unit.animate) unit.animate([{ opacity: 0 }, { opacity: 0, offset: 0.15 }, { opacity: 1 }], { duration: 420, easing: 'ease-out' });
  mode = now;
  /* the phone reports several sizes while turning: only redraw the shell when it really changes */
  const q = clamp(k * (window.devicePixelRatio || 1), 1, 2.6), key = [W, H, q.toFixed(2)].join();
  if (window.T3Skin && key !== painted) { painted = key; T3Skin.paint(unit, W, H, q); }
}
function buildUI() {
  unit = $('#unit');
  screenEl = buildScreen(unit);
  decks.forEach(d => buildDeck(d, unit));
  mixEl = buildMixer(unit);
  tabs = el('div', '', unit); tabs.id = 'decktabs';
  const TABS = [[0, 'DECK A', '#ff7a1a'], [2, 'MIXER + FX', '#e8e6e1'], [1, 'DECK B', '#19c9c0']];
  const tb = TABS.map(([id, label], n) => btn(tabs, label, n * 129, 0, 124, 29, () => showTab(id), null, 'abs util'));
  const paint = () => tb.forEach((b, n) => { b.classList.toggle('on', TABS[n][0] === deckTab); b.style.setProperty('--c', TABS[n][2]); });
  paint(); paintTabs = paint;
  buildBrowse(unit); swipes();
  document.addEventListener('touchstart', () => {}, { passive: true });
  if (document.fonts && document.fonts.load) document.fonts.load('600 20px "T3 Cond"').then(() => { lastSig = ''; }, () => {});
  addEventListener('resize', layout); addEventListener('orientationchange', () => setTimeout(layout, 250));
  if (window.visualViewport) visualViewport.addEventListener('resize', layout);
  for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, () => { if (!fsEl() && sw0()) sideways = false; layout(); });
  /* stops the iPhone magnifier, double tap zoom and ghost clicks on the unit */
  unit.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  layout();
}
const sw0 = () => !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);

/* ---------------- boot ---------------- */
async function startEngine() {
  if (ctx.audioWorklet) {
    try { await ctx.audioWorklet.addModule('engine.js?v=11'); engineMode = 'worklet'; return; } catch (e) { console.warn('worklet file failed', e); }
    /* sandboxed viewers can refuse the file; the same code from a blob still keeps audio off the screen thread */
    try { const u = URL.createObjectURL(new Blob(['(' + window.T3Engine + ')(globalThis)'], { type: 'text/javascript' })); await ctx.audioWorklet.addModule(u); engineMode = 'worklet'; return; } catch (e) { console.warn('worklet blob failed', e); }
  }
  engineMode = 'script';
}
/* xc-silent: iOS before 16.4 has no audioSession, so the ring/silent switch mutes Web Audio. A looping silent <audio> moves the page to the media channel. */
let loud;
function beatSilentSwitch() {
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!ios || navigator.audioSession) return;
  if (!loud) {
    const n = 4000, v = new DataView(new ArrayBuffer(44 + n * 2)), str = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
    loud = new Audio(URL.createObjectURL(new Blob([v], { type: 'audio/wav' }))); loud.loop = true; loud.setAttribute('playsinline', ''); loud.setAttribute('x-webkit-airplay', 'deny');
    document.addEventListener('touchend', () => { if (loud.paused && !document.hidden) beatSilentSwitch(); }, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) loud.pause(); });
  }
  const p = loud.play(); if (p) p.catch(() => {});
}
$('#go').addEventListener('click', async () => {
  const boot = $('#boot'); $('#go').disabled = true; boot.textContent = 'Starting…';
  try {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
    beatSilentSwitch(); /* xc-call */
    const AC = window.AudioContext || window.webkitAudioContext; ctx = new AC({ latencyHint: 'interactive' });
    ctx.resume(); stayAwake();
    await startEngine();
    mix = makeMix(); synthSamples();
    decks.push(new Deck(0), new Deck(1)); decks.forEach((d, i) => d.connect(mix.ch[i]));
    buildUI();
    library.push({ name: 'T3 Demo 1 (practice loop, 124)', key: 'demo1', make: () => synthTrack(124, 110, 7) }, { name: 'T3 Demo 2 (practice loop, 126)', key: 'demo2', make: () => synthTrack(126, 98, 99) });
    boot.textContent = 'Loading practice tracks…';
    const last = store.get('t3:session');
    await loadTo(0, library[0]); await loadTo(1, library[1]);
    $('#power').style.display = 'none'; { const h = $('#power .hero'); if (h) h.remove(); } loop(); await restoreLibrary();
    /* if the page was closed while putting the last tracks back, do not try again and close it again */
    if (store.get('t3:restoring')) { store.set('t3:restoring', 0); toast('Your last tracks were not reloaded. Tap ♫ MUSIC to pick them.', 5000); }
    else { store.set('t3:restoring', 1); await restoreSession(last); store.set('t3:restoring', 0); } setInterval(saveSession, 4000); if (!store.get('t3:seen')) showHelp();
    window.T3 = { decks, mix, library, bfx, get ctx() { return ctx; }, get engine() { return engineMode; } };
  } catch (e) { console.error(e); boot.textContent = 'Could not start audio: ' + e.message; $('#go').disabled = false; }
});
for (const id of ['#file', '#folder']) $(id).addEventListener('change', e => { if (ctx) ctx.resume(); addFiles([...e.target.files]); e.target.value = ''; });
acceptDrops();
$('#back').addEventListener('click', leave);
addEventListener('focus', () => ctx && ctx.resume());
addEventListener('pagehide', saveSession);
document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx) { ctx.resume(); stayAwake(); } });
document.addEventListener('pointerdown', () => { if (ctx && ctx.state !== 'running') ctx.resume(); });
document.addEventListener('gesturestart', e => e.preventDefault());

/* cc-install: offline copy. Only the standalone page has a manifest; the backpack copy uses the backpack worker. */
if ('serviceWorker' in navigator && document.querySelector('link[rel=manifest]')) navigator.serviceWorker.register('sw.js').catch(() => {});
