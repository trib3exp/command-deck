'use strict';
/* Big files on a phone. WAV and AIFF are read in 1 MB slices straight into 16 bit, so the file and a float copy of it
   are never in memory together. Long ones are resampled (then mixed to mono) to stay inside a fixed budget.
   FLAC only has its length read here, so it can be refused before decoding. */
window.T3Pcm = (() => {
  const MB = 1048576, DECK_MAX = 170 * MB, BOTH_MAX = 300 * MB, AN_SECS = 360, SLICE = MB;
  const read = async (file, at, n) => new DataView(await file.slice(at, at + n).arrayBuffer());
  const id = (v, o) => o + 4 <= v.byteLength ? String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3)) : '';
  /* header only; null means "not a file we read ourselves" */
  async function sniff(file) {
    try {
      const h = await read(file, 0, 42), magic = id(h, 0), kind = id(h, 8);
      if (magic === 'fLaC' && h.byteLength >= 26) {
        const a = h.getUint32(18), sr = a >>> 12, frames = (h.getUint8(21) & 15) * 4294967296 + h.getUint32(22);
        return sr && frames ? { pcm: false, secs: frames / sr } : null;
      }
      const wav = (magic === 'RIFF' || magic === 'RF64') && kind === 'WAVE', aif = magic === 'FORM' && (kind === 'AIFF' || kind === 'AIFC');
      if (!wav && !aif) return null;
      const o = { pcm: true, le: wav, float: false }; let at = 12, dataAt = 0, dataLen = 0, n = 0;
      while (at + 8 <= file.size && n++ < 200) {
        const c = await read(file, at, 48), name = id(c, 0), size = c.getUint32(4, wav);
        if (wav && name === 'fmt ') {
          let tag = c.getUint16(8, true); o.ch = c.getUint16(10, true); o.sr = c.getUint32(12, true); o.block = c.getUint16(20, true); o.bits = c.getUint16(22, true);
          if (tag === 0xFFFE) tag = c.getUint16(32, true);
          if (tag !== 1 && tag !== 3) return null;
          o.float = tag === 3; o.bytes = o.block / o.ch;
        } else if (!wav && name === 'COMM') {
          o.ch = c.getUint16(8); o.bits = c.getUint16(14); o.bytes = Math.ceil(o.bits / 8); o.block = o.bytes * o.ch;
          o.sr = Math.round(c.getUint32(18) * Math.pow(2, (c.getUint16(16) & 0x7FFF) - 16383 - 31));
          const comp = kind === 'AIFC' ? id(c, 26) : 'NONE';
          if (comp === 'sowt') o.le = true; else if (/^fl(32|64)$/i.test(comp)) o.float = true; else if (comp !== 'NONE' && comp !== 'twos') return null;
        } else if (wav && name === 'data') { dataAt = at + 8; dataLen = size && size !== 0xFFFFFFFF ? size : file.size - dataAt; }
        else if (!wav && name === 'SSND') { const off = c.getUint32(8); dataAt = at + 16 + off; dataLen = size - 8 - off; }
        if (dataAt && o.ch) break;
        at += 8 + size + (size & 1);
      }
      if (!dataAt || !o.ch || !(o.sr >= 4000 && o.sr <= 768000)) return null;
      if (!(o.float ? o.bytes === 4 || o.bytes === 8 : o.bytes >= 1 && o.bytes <= 4) || o.block !== o.bytes * o.ch) return null;
      o.at = dataAt; o.frames = Math.floor(Math.min(dataLen, file.size - dataAt) / o.block); o.secs = o.frames / o.sr;
      return o.frames > 0 ? o : null;
    } catch (e) { return null; }
  }
  /* best quality that fits; other = bytes the other deck is holding. null = too long even at the lowest */
  function plan(head, other) {
    const budget = Math.min(DECK_MAX, Math.max(120 * MB, BOTH_MAX - (other || 0))), ch = Math.min(2, head.ch), top = Math.min(48000, head.sr);
    for (const [rate, c] of [[top, ch], [44100, ch], [32000, ch], [22050, ch], [22050, 1], [16000, 1]]) {
      const sr = Math.min(rate, top), bytes = Math.floor(head.secs * sr) * 2 * c;
      if (bytes <= budget) return { sr, ch: c, bytes, reduced: sr < Math.min(44100, head.sr) || c < ch, minutes: head.secs / 60 };
    }
    return null;
  }
  const maxMinutes = Math.floor(DECK_MAX / 2 / 16000 / 60);
  /* length guess when the browser will not say: the slowest bit rate the format is likely to use */
  const guessSeconds = file => file.size / (/\.(flac|wav|aif|aiff|caf)$/i.test(file.name) ? 90000 : 16000);

  /* count frames from one slice into float arrays, keeping at most two channels */
  function unpack(ab, h, out, to, count) {
    const { ch, bytes, le } = h;
    for (let c = 0; c < out.length; c++) {
      const d = out[c];
      if (le && !h.float && bytes === 2) { const s = new Int16Array(ab, 0, count * ch); for (let i = 0, j = c; i < count; i++, j += ch) d[to + i] = s[j] / 32768; }
      else if (le && h.float && bytes === 4) { const s = new Float32Array(ab, 0, count * ch); for (let i = 0, j = c; i < count; i++, j += ch) d[to + i] = s[j]; }
      else if (h.float) { const v = new DataView(ab); for (let i = 0, j = c * bytes; i < count; i++, j += h.block) d[to + i] = bytes === 4 ? v.getFloat32(j, le) : v.getFloat64(j, le); }
      else if (bytes === 1) { const s = new Uint8Array(ab); for (let i = 0, j = c; i < count; i++, j += ch) d[to + i] = (le ? s[j] - 128 : s[j] << 24 >> 24) / 128; }
      else { /* top three bytes are plenty for a 16 bit result */
        const s = new Uint8Array(ab), a = le ? bytes - 1 : 0, b = le ? bytes - 2 : 1;
        for (let i = 0, j = c * bytes; i < count; i++, j += h.block) d[to + i] = ((s[j + a] << 24 >> 24) * 256 + s[j + b]) / 32768;
      }
    }
  }
  /* windowed sinc, 256 phases, cut off just under the lower of the two rates; taps is a multiple of 4 */
  function filter(ratio) {
    const half = 2 * Math.ceil(2.75 * ratio), taps = half * 2, t = new Float32Array(257 * taps), fc = 0.9 / ratio;
    for (let f = 0; f <= 256; f++) {
      let sum = 0;
      for (let k = 0; k < taps; k++) {
        const x = k - half + 1 - f / 256, y = Math.PI * x * fc, w = Math.abs(x) < half ? 0.42 + 0.5 * Math.cos(Math.PI * x / half) + 0.08 * Math.cos(2 * Math.PI * x / half) : 0;
        sum += t[f * taps + k] = (Math.abs(x) < 1e-9 ? 1 : Math.sin(y) / y) * w;
      }
      for (let k = 0; k < taps; k++) t[f * taps + k] /= sum;
    }
    return { half, taps, t };
  }
  /* one channel of one slice; a plain function of its own so the browser compiles it well */
  function resample(b, out, from, to, ratio, base, F, k) {
    const { half, taps, t } = F;
    for (let n = from; n < to; n++) {
      const pos = n * ratio, i = pos | 0, o = ((pos - i) * 256 + 0.5 | 0) * taps, s = i - base - half + 1;
      let v = 0;
      for (let q = 0; q < taps; q += 4) v += b[s + q] * t[o + q] + b[s + q + 1] * t[o + q + 1] + b[s + q + 2] * t[o + q + 2] + b[s + q + 3] * t[o + q + 3];
      const x = Math.round(v * k); out[n] = x > 32767 ? 32767 : x < -32768 ? -32768 : x;
    }
  }
  function copy(b, out, from, to, base, k) { for (let n = from; n < to; n++) { const x = Math.round(b[n - base] * k); out[n] = x > 32767 ? 32767 : x < -32768 ? -32768 : x; } }
  /* returns the same shape as prepare() in app.js, plus the waveform for the whole track; null if onStep says stop */
  async function load(file, h, p, onStep) {
    const ratio = h.sr / p.sr, len = Math.floor(h.frames / ratio), outCh = p.ch, inCh = p.ch === 1 ? Math.min(2, h.ch) : outCh;
    const out = [new Int16Array(len)]; if (outCh > 1) out.push(new Int16Array(len));
    const mono = new Int16Array(Math.min(len, Math.round(AN_SECS * p.sr)));
    const top = h.float ? 2 : ratio === 1 ? 1 : 1.12, k = 32767 / top, scale = 1 / k;
    const wbin = Math.round(p.sr / 150), wn = Math.ceil(len / wbin), peak = new Float32Array(wn), low = new Float32Array(wn), high = new Float32Array(wn);
    const a1 = 1 - Math.exp(-2 * Math.PI * 160 / p.sr), a2 = 1 - Math.exp(-2 * Math.PI * 2500 / p.sr); let l1 = 0, l2 = 0, done = 0;
    const F = ratio === 1 ? null : filter(ratio), pad = F ? F.half : 0, per = Math.floor(SLICE / h.block), size = per + 4 * pad + 8;
    const inp = []; for (let c = 0; c < inCh; c++) inp.push(new Float32Array(size));
    const tmp = outCh < inCh ? new Float32Array(per) : null;
    let base = -pad, have = pad, next = 0; /* inp[0] is source frame `base` */
    while (done < len) {
      const count = Math.min(per, h.frames - next);
      if (count > 0) {
        const ab = await file.slice(h.at + next * h.block, h.at + (next + count) * h.block).arrayBuffer();
        if (tmp) { unpack(ab, h, [inp[0].subarray(have), tmp], 0, count); for (let i = 0; i < count; i++) inp[0][have + i] = (inp[0][have + i] + tmp[i]) * 0.5; }
        else unpack(ab, h, inp, have, count);
        have += count; next += count;
      }
      const eof = next >= h.frames;
      if (eof) { const end = Math.min(size, have + pad + 2); for (const b of inp) b.fill(0, have, end); have = end; }
      /* every output sample whose filter window is already read */
      const first = done;
      let upto = Math.min(len, Math.max(done, Math.floor((base + have - pad - 1) / ratio)));
      while (upto < len && Math.floor(upto * ratio) - base + pad < have) upto++;
      for (let c = 0; c < outCh; c++) { if (F) resample(inp[c], out[c], done, upto, ratio, base, F, k); else copy(inp[c], out[c], done, upto, base, k); }
      done = upto;
      for (let n = first; n < done; n++) {
        const s = outCh > 1 ? (out[0][n] + out[1][n]) >> 1 : out[0][n], x = s * scale, w = (n / wbin) | 0, ax = x < 0 ? -x : x;
        if (n < mono.length) mono[n] = s;
        l1 += a1 * (x - l1); l2 += a2 * (x - l2); const hi = x - l2;
        if (ax > peak[w]) peak[w] = ax; low[w] += l1 * l1; high[w] += hi * hi;
      }
      /* keep only what the filter still needs */
      const drop = Math.max(0, Math.min(have, Math.floor(done * ratio) - pad - base));
      for (const b of inp) b.copyWithin(0, drop, have); base += drop; have -= drop;
      if (eof && done === first) break;
      if (onStep && onStep(done / len) === false) return null;
      await new Promise(r => setTimeout(r, 0));
    }
    for (let w = 0; w < wn; w++) { low[w] = Math.sqrt(low[w] / wbin); high[w] = Math.sqrt(high[w] / wbin); }
    return { sr: p.sr, len, L: out[0], R: out[1] || null, scale, mono, wave: { bpm: 0, first: 0, peak, low, high, wbin, quick: true } };
  }
  return { sniff, plan, load, guessSeconds, maxMinutes };
})();
