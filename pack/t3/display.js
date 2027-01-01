'use strict';
/* Everything drawn on canvas: centre screen, jog displays, level meters. Called from app.js. */
/* screen canvas in its own units (2 per css px). Soft keys cover y 0..48. app.js uses these for touch.
   Lane A: strip 50..94, wave 94..156. Phase meter 156..172. Lane B: wave 172..234, strip 234..278. */
const SCR = { W: 692, H: 368, laneY: [50, 164], laneH: 114, ovY: [280, 324], ovH: 44, ovX: 6, ovW: 680 };
const DCOL = ['#e8822f', '#2bb9b1'], STRIPY = [50, 234], WAVEY = [94, 172], WH = 62, STRIPH = 44;
const FT = px => '700 ' + px + 'px system-ui';
const CF = (px, w) => (w || 700) + ' ' + px + 'px "T3 Cond","DIN Alternate","Avenir Next Condensed","Helvetica Neue",sans-serif';
const layer = (w, h, k) => { const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); const g = c.getContext('2d'); g.scale(c.width / w, c.height / h); return [c, g]; };
const remain = s => { s = Math.max(0, s); const t = Math.floor(s * 10); return '-' + fmt(t / 10) + '.' + t % 10; };
const tempoText = r => { const v = (r - 1) * 100; return (v > 0.04 ? '+' : v < -0.04 ? '' : '±') + v.toFixed(1) + '%'; };
const beatNo = d => d.bpm && d.len ? Math.floor((d.curPos() / d.sr - d.first) / (60 / d.bpm) + 0.01) : null;

/* three bands, mirrored: lows blue, mids amber, highs white */
const BANDS = ['#1467e0', '#e0901f', '#f6f2ea'], bandH = [new Float32Array(346), new Float32Array(346), new Float32Array(346)];
function bandsAt(w, a, b, x) {
  let p = 0, l = 0, hi = 0; for (let k = a; k < b; k++) { if (w.peak[k] > p) p = w.peak[k]; if (w.low[k] > l) l = w.low[k]; if (w.high[k] > hi) hi = w.high[k]; }
  const L = Math.max(p, l * 1.25), M = Math.max(0, p - l * 0.6) * 0.8;
  bandH[0][x] = Math.min(1, L); bandH[1][x] = Math.min(1, M, L); bandH[2][x] = Math.min(1, hi * 2.2, L);
}
function paintBands(g, n, step, mid, half) {
  for (let c = 0; c < 3; c++) { g.fillStyle = BANDS[c]; const v = bandH[c]; for (let x = 0; x < n; x++) { const h = v[x] * half; if (h > 0.4) g.fillRect(x * step, mid - h, step, h * 2); } }
}
function drawOverview(d) {
  const [c, g] = layer(SCR.ovW, SCR.ovH, sharp / 2), w = d.wave, n = 340;
  for (let x = 0; x < n; x++) { const a = x * w.peak.length / n | 0, b = Math.min(w.peak.length, Math.max(a + 1, (x + 1) * w.peak.length / n | 0)); bandsAt(w, a, b, x); }
  paintBands(g, n, 2, SCR.ovH / 2 + 3, SCR.ovH / 2 - 5);
  return c;
}
/* everything on the screen that never changes, painted once per resolution */
let scrBg = null, scrBgK = 0;
function screenBg() {
  if (scrBg && scrBgK === sharp) return scrBg;
  if (scrBg) scrBg.width = 0;
  const [c, g] = layer(SCR.W, SCR.H, sharp / 2); scrBgK = sharp; scrBg = c;
  g.fillStyle = '#000'; g.fillRect(0, 0, SCR.W, SCR.H);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let i = 0; i < 2; i++) {
    const y = STRIPY[i];
    g.fillStyle = '#14161b'; g.fillRect(0, y, SCR.W, STRIPH);
    g.fillStyle = '#2c3038'; g.fillRect(0, i ? y : y + STRIPH - 1, SCR.W, 1);
    for (const x of [380, 494, 576]) g.fillRect(x, y + 5, 1, STRIPH - 10);
    g.fillStyle = DCOL[i]; g.fillRect(3, y + 3, 38, STRIPH - 6);
    g.fillStyle = '#000'; g.font = '800 30px system-ui'; g.fillText('AB'[i], 22, y + STRIPH / 2 + 1);
    g.fillStyle = '#0a0b0e'; g.fillRect(0, SCR.ovY[i], SCR.W, SCR.ovH - 2);
    g.fillStyle = DCOL[i]; g.fillRect(0, SCR.ovY[i], 4, SCR.ovH - 2);
  }
  return c;
}
function badge(g, t, x, y, w, on, c) {
  g.fillStyle = on ? c : '#262a31'; g.fillRect(x, y, w, 19);
  g.fillStyle = on ? '#000' : '#6d737d'; g.font = '800 15px system-ui'; g.textAlign = 'center'; g.fillText(t, x + w / 2, y + 10.5);
}
const nameFit = new Map();
function fitName(g, name) {
  let n = nameFit.get(name); if (n != null) return n;
  g.font = FT(20); n = name; if (g.measureText(n).width > 326) { while (n.length > 4 && g.measureText(n + '…').width > 326) n = n.slice(0, -1); n += '…'; }
  if (nameFit.size > 40) nameFit.clear(); nameFit.set(name, n); return n;
}
function drawStrip(g, d, i) {
  const y = STRIPY[i], col = DCOL[i], top = y + 12, low = y + 32;
  g.textBaseline = 'middle'; g.textAlign = 'left';
  g.font = FT(20); g.fillStyle = d.len ? '#f2f2f2' : '#737a85'; g.fillText(d.len ? fitName(g, d.name) : 'Tap ♫ MUSIC to load deck ' + 'AB'[i], 48, top);
  badge(g, 'MASTER', 48, y + 22, 68, master === i, '#ffb000');
  badge(g, 'SYNC', 120, y + 22, 50, d.sync, col);
  badge(g, 'MT', 174, y + 22, 32, d.keylock, '#ff4d4d');
  g.textAlign = 'left'; g.font = FT(18);
  if (d.loop && d.bpm) { const n = (d.loop.out - d.loop.in) / d.beatLen(), t = n < 0.99 ? '1/' + Math.round(1 / n) : '' + Math.round(n * 10) / 10; g.fillStyle = '#ffb000'; g.fillRect(212, y + 22, 72, 19); g.fillStyle = '#000'; g.fillText('⟳ ' + t, 218, low); }
  const b = beatNo(d);
  g.textAlign = 'right'; g.fillStyle = '#c9ced6'; g.fillText(b == null || b < 0 ? '--.- BAR' : (Math.floor(b / 4) + 1) + '.' + (b % 4 + 1) + ' BAR', 372, low);
  g.font = FT(24); g.fillStyle = '#fff'; g.fillText(d.len ? remain((d.len - d.curPos()) / d.sr) : '--:--.-', 486, top + 1);
  g.font = FT(15); g.fillStyle = '#6d737d'; g.fillText('REMAIN', 486, low + 1);
  g.font = FT(19); g.fillStyle = '#e8e8e8'; g.fillText(tempoText(d.rate), 570, top);
  g.fillStyle = '#8b929c'; g.font = FT(16); g.fillText(d.range === 100 ? 'WIDE' : '±' + d.range, 570, low);
  g.font = '800 34px system-ui'; g.fillStyle = master === i ? '#ffb000' : '#fff'; g.fillText(d.bpm ? (d.bpm * d.rate).toFixed(1) : '---.-', 687, y + STRIPH / 2 + 1);
}
function drawWave(g, d, i) {
  const W = SCR.W, y = WAVEY[i], mid = y + WH / 2, w = d.wave;
  if (!w) { g.fillStyle = '#1c1f25'; g.fillRect(0, mid, W, 1); return; }
  const secPer = zoom / W * d.rate, binPer = secPer * d.sr / w.wbin, center = (d.len ? d.curPos() : 0) / w.wbin, X = p => W / 2 + (p / w.wbin - center) / binPer;
  let lx1 = 0, lx2 = 0;
  if (d.loop) { lx1 = X(d.loop.in); lx2 = X(d.loop.out); g.fillStyle = '#ffb00040'; g.fillRect(lx1, y, lx2 - lx1, WH); }
  for (let n = 0; n < 346; n++) {
    const x = n * 2, a = Math.floor(center + (x - W / 2) * binPer), b = Math.max(a + 1, Math.floor(center + (x + 2 - W / 2) * binPer));
    if (b < 0 || a >= w.peak.length) bandH[0][n] = bandH[1][n] = bandH[2][n] = 0; else bandsAt(w, Math.max(0, a), Math.min(b, w.peak.length), n);
  }
  paintBands(g, 346, 2, mid, WH / 2 - 3);
  if (d.bpm && Number.isFinite(center + binPer)) {
    const L = d.beatLen() / w.wbin, f = d.first * d.sr / w.wbin;
    for (let n = Math.ceil((center - W / 2 * binPer - f) / L); ; n++) {
      const x = W / 2 + (f + n * L - center) / binPer; if (!(x <= W)) break;
      const one = ((n % 4) + 4) % 4 === 0; g.fillStyle = '#ffffff50'; g.fillRect(x, y, 1, WH);
      g.fillStyle = one ? '#ff2b2b' : '#fff'; const s = one ? 7 : 5; g.fillRect(x - (one ? 2 : 0.5), y, one ? 5 : 2, s); g.fillRect(x - (one ? 2 : 0.5), y + WH - s, one ? 5 : 2, s);
    }
  }
  if (d.loop) { g.fillStyle = '#ffb000'; g.fillRect(lx1, y, 3, WH); g.fillRect(lx2 - 3, y, 3, WH); g.fillRect(lx1, y, lx2 - lx1, 3); }
  const cx = X(d.cue);
  if (cx > -10 && cx < W + 10) { g.fillStyle = '#ffb000'; g.beginPath(); g.moveTo(cx - 9, y + WH); g.lineTo(cx + 9, y + WH); g.lineTo(cx, y + WH - 14); g.fill(); }
  g.font = '800 18px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
  d.hot.forEach((h, k) => { if (h == null) return; const x = X(h); if (x < -22 || x > W + 2) return; g.fillStyle = HOTC[k]; g.fillRect(x - 1, y, 2, WH); g.fillRect(x - 1, y, 20, 21); g.fillStyle = '#000'; g.fillText('ABCDEFGH'[k], x + 9, y + 11.5); });
}
function drawPhase(g) {
  const mid = SCR.W / 2;
  g.textBaseline = 'middle'; g.font = FT(15); g.fillStyle = '#6d737d'; g.textAlign = 'right'; g.fillText('PHASE', mid - 112, 164);
  decks.forEach((d, i) => {
    const b = beatNo(d), y = i ? 165 : 157;
    for (let k = 0; k < 4; k++) { g.fillStyle = b != null && ((b % 4) + 4) % 4 === k ? DCOL[i] : '#23272e'; g.fillRect(mid - 100 + k * 50, y, 48, 6); }
  });
}
function drawScreen() {
  const g = sctx, W = SCR.W; g.drawImage(screenBg(), 0, 0, W, SCR.H);
  decks.forEach((d, i) => { drawWave(g, d, i); drawStrip(g, d, i); });
  drawPhase(g);
  /* fixed centre playhead over both waveforms */
  for (const y of WAVEY) { g.fillStyle = '#000a'; g.fillRect(W / 2 - 3, y, 7, WH); g.fillStyle = '#fff'; g.fillRect(W / 2 - 1, y, 3, WH); g.fillStyle = '#ff2b2b'; g.fillRect(W / 2 - 5, y, 11, 3); g.fillRect(W / 2 - 5, y + WH - 3, 11, 3); }
  /* full-width overviews */
  decks.forEach((d, i) => {
    if (!d.wave || !d.len) return; if (!d.over) d.over = drawOverview(d);
    const x0 = SCR.ovX, ww = SCR.ovW, y = SCR.ovY[i], h = SCR.ovH - 2, X = p => x0 + clamp(p / d.len, 0, 1) * ww, px = X(d.curPos());
    g.drawImage(d.over, x0, y, ww, SCR.ovH);
    g.fillStyle = '#000a'; g.fillRect(x0, y, px - x0, h);
    if (d.loop) { g.fillStyle = '#ffb00066'; g.fillRect(X(d.loop.in), y, Math.max(3, X(d.loop.out) - X(d.loop.in)), h); }
    g.fillStyle = '#ffb000'; g.fillRect(X(d.cue) - 1, y + h - 10, 3, 10);
    d.hot.forEach((c, k) => { if (c == null) return; const x = X(c); g.fillStyle = HOTC[k]; g.fillRect(x - 1, y, 3, h); g.fillRect(x - 1, y, 12, 10); });
    g.fillStyle = '#fff'; g.fillRect(px - 2, y, 4, h);
  });
}
/* the parts of the jog display that stand still: see-through outer band, marker ring track, LCD glass */
let jogBg = null, jogBgK = 0;
function jogBack() {
  if (jogBg && jogBgK === sharp) return jogBg;
  if (jogBg) jogBg.width = 0;
  const [c, g] = layer(428, 428, sharp / 2), C = 214; jogBgK = sharp; jogBg = c;
  const ring = (r, w, s) => { g.strokeStyle = s; g.lineWidth = w; g.beginPath(); g.arc(C, C, r, 0, 7); g.stroke(); };
  ring(136, 16, '#08090bf2'); ring(144.5, 1, '#5a5f6877');
  g.fillStyle = '#04050af2'; g.beginPath(); g.arc(C, C, 128, 0, 7); g.fill();
  ring(121, 6, '#20242c');
  return c;
}
function drawJog(d) {
  const g = d.U.cv, C = 214, col = DCOL[d.i], pos = d.len ? d.curPos() : 0, t = pos / d.sr, frac = d.len ? pos / d.len : 0, TAU = 2 * Math.PI, up = -Math.PI / 2;
  g.clearRect(0, 0, 428, 428); g.drawImage(jogBack(), 0, 0, 428, 428);
  const turn = up + t / 1.8 * TAU;
  g.strokeStyle = col; g.lineWidth = 7; g.beginPath(); g.arc(C, C, 136, turn - 0.28, turn + 0.28); g.stroke();
  g.lineWidth = 12; g.strokeStyle = '#e9ebee'; g.beginPath(); g.arc(C, C, 136, turn - 0.022, turn + 0.022); g.stroke();
  if (frac > 0) { g.strokeStyle = col; g.lineWidth = 4; g.beginPath(); g.arc(C, C, 121, up, up + frac * TAU); g.stroke(); }
  if (d.len) d.hot.forEach((h, k) => { if (h == null) return; const a = up + h / d.len * TAU; g.fillStyle = HOTC[k]; g.beginPath(); g.arc(C + Math.cos(a) * 159, C + Math.sin(a) * 159, 9, 0, 7); g.fill(); });
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.strokeStyle = col; g.lineWidth = 2; g.strokeRect(C - 16, C - 101, 32, 26); g.fillStyle = col; g.font = CF(20); g.fillText('AB'[d.i], C, C - 87);
  g.fillStyle = '#fff'; g.font = CF(58, 500); g.fillText(d.bpm ? (d.bpm * d.rate).toFixed(1) : '---.-', C, C - 36);
  g.font = FT(26); g.fillStyle = '#aab2bd'; g.fillText(tempoText(d.rate) + (master === d.i ? '  ★' : ''), C, C + 10);
  g.font = CF(38, 500); g.fillStyle = '#e4e6e9'; g.fillText(d.len ? remain((d.len - pos) / d.sr) : '--:--.-', C, C + 54);
  const b = beatNo(d); for (let k = 0; k < 4; k++) { g.fillStyle = b != null && ((b % 4) + 4) % 4 === k ? col : '#2a2e36'; g.fillRect(C - 66 + k * 34, C + 86, 30, 5); }
}
const tmp = new Float32Array(512);
function drawMeter(g, an, w, h) {
  an.getFloatTimeDomainData(tmp); let p = 0; for (const v of tmp) if (Math.abs(v) > p) p = Math.abs(v);
  const lv = clamp(1 + 20 * Math.log10(p + 1e-6) / 40, 0, 1); g.fillStyle = '#111'; g.fillRect(0, 0, w, h);
  for (let x = 0; x < lv * w; x += 8) { g.fillStyle = x > w * 0.88 ? '#f44' : x > w * 0.7 ? '#fc3' : '#3d6'; g.fillRect(x, 0, 6, h); }
}
/* three LED ladders (A, master, B): unlit and lit faces painted once, each frame only copies the lit height */
let metOff, metOn;
function meterFace(lit) {
  const [c, g] = layer(108, 212, 1); g.textAlign = 'center'; g.textBaseline = 'middle';
  [6, 42, 78].forEach((x, k) => {
    for (let n = 0; n < 15; n++) { g.fillStyle = n > 12 ? (lit ? '#e0463f' : '#1e0f10') : n > 9 ? (lit ? '#dba83a' : '#1d190e') : lit ? '#3fbf68' : '#0d1a11'; g.fillRect(x + 3, 188 - (n + 1) * 12.5, 18, 7); }
    if (!lit) { g.font = CF(18); g.fillStyle = [DCOL[0], '#e8e8e8', DCOL[1]][k]; g.fillText(['A', 'M', 'B'][k], x + 12, 201); }
  });
  return c;
}
function drawMeters() {
  const g = mix.mg; if (!g) return; if (!metOff) { metOff = meterFace(false); metOn = meterFace(true); }
  g.clearRect(0, 0, 108, 212); g.drawImage(metOff, 0, 0);
  [mix.ch[0].meter, mix.meter, mix.ch[1].meter].forEach((an, k) => {
    an.getFloatTimeDomainData(tmp); let p = 0; for (const v of tmp) if (Math.abs(v) > p) p = Math.abs(v);
    const h = Math.round(clamp(1 + 20 * Math.log10(p + 1e-6) / 40, 0, 1) * 15) * 12.5, x = [6, 42, 78][k];
    if (h) g.drawImage(metOn, x, 188 - h, 24, h, x, 188 - h, 24, h);
  });
}
