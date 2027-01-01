'use strict';
/* Everything drawn on canvas: centre screen, jog displays, level meters. Called from app.js. */
/* screen canvas in its own units (2 per css px). Soft keys cover y 0..48. app.js uses these for touch.
   Lane A: strip 50..94, wave 94..156. Phase meter 156..172. Lane B: wave 172..234, strip 234..278. */
const SCR = { W: 692, H: 368, laneY: [50, 164], laneH: 114, ovY: [280, 324], ovH: 44, ovX: 6, ovW: 680 };
const DCOL = ['#e8822f', '#2bb9b1'], STRIPY = [50, 234], WAVEY = [94, 172], STRIPH = 44;
/* WH: wave height. COLS columns of STEP units across. Upright the screen is taller and its columns finer (setScreen). */
let WH = 62, COLS = 346, STEP = 2, scrBgStale = false;
function setScreen(H) {
  const up = H !== 368, ovH = !up ? 44 : H < 380 ? 30 : 36;
  WH = (H - 156 - 2 * ovH) >> 1;
  Object.assign(SCR, { H, ovH, ovY: [H - 2 * ovH, H - ovH], laneY: [50, 94 + WH + 8], laneH: WH + 52 });
  STRIPY[1] = 94 + 2 * WH + 16; WAVEY[1] = 94 + WH + 16; scrBgStale = true;
  COLS = up ? 576 : 346; STEP = SCR.W / COLS; if (!up) STEP = 2;
}
const scrK = () => scv.width / SCR.W; /* canvas pixels per screen unit */
const FT = px => '700 ' + px + 'px system-ui';
const CF = (px, w) => (w || 700) + ' ' + px + 'px "T3 Cond","DIN Alternate","Avenir Next Condensed","Helvetica Neue",sans-serif';
const layer = (w, h, k) => { const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); const g = c.getContext('2d'); g.scale(c.width / w, c.height / h); return [c, g]; };
const remain = s => { s = Math.max(0, s); const t = Math.floor(s * 10); return '-' + fmt(t / 10) + '.' + t % 10; };
const tempoText = r => { const v = (r - 1) * 100; return (v > 0.04 ? '+' : v < -0.04 ? '' : '±') + v.toFixed(1) + '%'; };
const beatNo = d => d.bpm && d.len ? Math.floor((d.curPos() / d.sr - d.first) / (60 / d.bpm) + 0.01) : null;

/* three bands, mirrored: lows blue, mids amber, highs white */
const BANDS = ['#1877f2', '#ffa928', '#fffaf0'], bandH = [new Float32Array(576), new Float32Array(576), new Float32Array(576)];
function bandsAt(w, a, b, x) {
  let p = 0, l = 0, hi = 0; for (let k = a; k < b; k++) { if (w.peak[k] > p) p = w.peak[k]; if (w.low[k] > l) l = w.low[k]; if (w.high[k] > hi) hi = w.high[k]; }
  const L = Math.max(p, l * 1.25), M = Math.max(0, p - l * 0.6) * 0.8;
  bandH[0][x] = Math.min(1, L); bandH[1][x] = Math.min(1, M, L); bandH[2][x] = Math.min(1, hi * 2.2, L);
}
/* k > 0 snaps column edges to whole canvas pixels so the upright waveform stays crisp */
function paintBands(g, n, step, mid, half, k) {
  for (let c = 0; c < 3; c++) { g.fillStyle = BANDS[c]; const v = bandH[c]; for (let x = 0; x < n; x++) { const h = v[x] * half; if (h <= 0.4) continue; if (k) { const a = Math.round(x * step * k) / k, b = Math.round((x + 1) * step * k) / k; g.fillRect(a, mid - h, b - a, h * 2); } else g.fillRect(x * step, mid - h, step, h * 2); } }
}
function drawOverview(d) {
  const [c, g] = layer(SCR.ovW, SCR.ovH, scrK()), w = d.wave, n = 340;
  for (let x = 0; x < n; x++) { const a = x * w.peak.length / n | 0, b = Math.min(w.peak.length, Math.max(a + 1, (x + 1) * w.peak.length / n | 0)); bandsAt(w, a, b, x); }
  paintBands(g, n, 2, SCR.ovH / 2 + 3, SCR.ovH / 2 - 5);
  return c;
}
/* everything on the screen that never changes, painted once per resolution */
let scrBg = null, scrBgK = 0;
function screenBg() {
  if (scrBg && scrBgK === scrK() && !scrBgStale) return scrBg;
  if (scrBg) scrBg.width = 0;
  const [c, g] = layer(SCR.W, SCR.H, scrK()); scrBgK = scrK(); scrBgStale = false; scrBg = c;
  g.fillStyle = '#000'; g.fillRect(0, 0, SCR.W, SCR.H);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  /* a faint backlight behind each waveform */
  WAVEY.forEach(y => { const q = g.createLinearGradient(0, y, 0, y + WH); q.addColorStop(0, '#000'); q.addColorStop(0.5, '#08111f'); q.addColorStop(1, '#000'); g.fillStyle = q; g.fillRect(0, y, SCR.W, WH); });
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
  g.font = FT(20); g.fillStyle = d.len ? '#f2f2f2' : '#737a85'; g.fillText(d.len ? fitName(g, d.name) : 'Tap MUSIC to load deck ' + 'AB'[i], 48, top);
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
  const up = WH !== 62;
  for (let n = 0; n < COLS; n++) {
    const x = n * STEP, a = Math.floor(center + (x - W / 2) * binPer), b = Math.max(a + 1, Math.floor(center + (x + STEP - W / 2) * binPer));
    if (b < 0 || a >= w.peak.length) bandH[0][n] = bandH[1][n] = bandH[2][n] = 0; else bandsAt(w, Math.max(0, a), Math.min(b, w.peak.length), n);
  }
  paintBands(g, COLS, STEP, mid, WH / 2 - 3, up && scrK());
  if (d.bpm && Number.isFinite(center + binPer)) {
    const L = d.beatLen() / w.wbin, f = d.first * d.sr / w.wbin;
    for (let n = Math.ceil((center - W / 2 * binPer - f) / L); ; n++) {
      const x = W / 2 + (f + n * L - center) / binPer; if (!(x <= W)) break;
      const one = ((n % 4) + 4) % 4 === 0; g.fillStyle = up ? (one ? '#ff4a4ad0' : '#ffffff80') : '#ffffff50'; g.fillRect(x, y, up ? 1.8 : 1, WH);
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
  g.textBaseline = 'middle'; g.font = FT(15); g.fillStyle = '#6d737d'; g.textAlign = 'right'; g.fillText('PHASE', mid - 112, WAVEY[0] + WH + 8);
  decks.forEach((d, i) => {
    const b = beatNo(d), y = WAVEY[0] + WH + (i ? 9 : 1);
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
/* The jog display: an on-jog LCD under glass, in canvas units of 428 (centre 214). Panel radius 128 fills the art's opening:
   progress and hot cues at 123, the turning needle at 113, type inside 106. Two layers are painted once per canvas size
   (the panel under the type, pixel grid and glass over it), so a frame is only copies, arcs and text. */
const JC = 214, LCD = 128, GL = 132, TAU = 2 * Math.PI, TOP = -Math.PI / 2;
const LF = px => '600 ' + px + 'px "T3 Cond","DIN Alternate","Avenir Next Condensed","Helvetica Neue",sans-serif';
let jogBg = null, jogGl = null, jogBgK = 0;
function jogLayers(px) {
  if (jogBg && jogBgK === px) return;
  if (jogBg) jogBg.width = jogGl.width = 0;
  jogBgK = px;
  const disc = (g, x, y, r, s) => { g.fillStyle = s; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
  const ring = (g, x, r, w, s, a, b) => { g.strokeStyle = s; g.lineWidth = w; g.beginPath(); g.arc(x, x, r, a || 0, b || TAU); g.stroke(); };
  {
    const [c, g] = layer(428, 428, px / 428); jogBg = c;
    disc(g, JC, JC, LCD + 1, '#000');
    /* IPS black: blue in the middle, falling off to the edge */
    const q = g.createRadialGradient(JC, JC - 30, 6, JC, JC, LCD); q.addColorStop(0, '#101a2e'); q.addColorStop(0.65, '#070c18'); q.addColorStop(1, '#03050a');
    disc(g, JC, JC, LCD - 1.5, q);
    ring(g, JC, 123, 5, '#17223a');
    ring(g, JC, 113, 10, '#0d1424'); ring(g, JC, 118.5, 0.8, '#2b3a5c'); ring(g, JC, 107.5, 0.8, '#223050');
    for (let n = 0; n < 72; n++) { const a = n / 72 * TAU; ring(g, JC, 113, n % 18 ? 4 : 10, n % 18 ? '#27344f' : '#5b6c91', a - 0.005, a + 0.005); }
  }
  {
    const [c, g] = layer(2 * GL, 2 * GL, px / 428); jogGl = c; const k = c.width / (2 * GL);
    /* pixel structure, laid in whole device pixels */
    const cell = document.createElement('canvas'); cell.width = cell.height = 3; const cg = cell.getContext('2d');
    cg.fillStyle = '#00000030'; cg.fillRect(0, 2, 3, 1); cg.fillRect(2, 0, 1, 2); cg.fillStyle = '#6f9bff09'; cg.fillRect(0, 0, 1, 2);
    g.save(); g.beginPath(); g.arc(GL, GL, LCD - 1.5, 0, TAU); g.clip();
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = g.createPattern(cell, 'repeat'); g.fillRect(0, 0, c.width, c.height); g.setTransform(k, 0, 0, k, 0, 0);
    /* the glass sits above the panel: shadow under the bezel, a soft window reflection top left, a faint return bottom right */
    let q = g.createRadialGradient(GL, GL + 3, LCD - 13, GL, GL + 1, LCD); q.addColorStop(0, '#0000'); q.addColorStop(1, '#000b');
    g.fillStyle = q; g.fillRect(0, 0, 2 * GL, 2 * GL);
    q = g.createLinearGradient(30, 20, 150, 170); q.addColorStop(0, '#dce9ff2c'); q.addColorStop(0.55, '#dce9ff0d'); q.addColorStop(1, '#dce9ff00');
    g.fillStyle = q; g.beginPath(); g.moveTo(0, 0); g.lineTo(208, 0); g.bezierCurveTo(150, 62, 74, 94, 0, 172); g.fill();
    q = g.createLinearGradient(210, 220, 170, 180); q.addColorStop(0, '#9dbbff16'); q.addColorStop(1, '#9dbbff00');
    g.fillStyle = q; g.fillRect(130, 130, 134, 134);
    g.restore();
    ring(g, GL, LCD - 0.5, 2.5, '#000'); ring(g, GL, LCD + 1, 1, '#aab4c455', 0.15 * Math.PI, 0.85 * Math.PI);
    ring(g, GL, LCD - 3, 1.2, '#ffffff38', 1.08 * Math.PI, 1.42 * Math.PI);
  }
}
/* one LED of the ring under the clear platter, drawn once per deck colour */
const ledDot = [];
function ledSprite(i, k) {
  const c = ledDot[i]; if (c && c.k === k) return c;
  const [s, g] = layer(44, 44, k); s.k = k;
  const q = g.createRadialGradient(22, 22, 0, 22, 22, 21); q.addColorStop(0, '#fff'); q.addColorStop(0.16, DCOL[i]); q.addColorStop(0.45, DCOL[i] + '66'); q.addColorStop(1, DCOL[i] + '00');
  g.fillStyle = q; g.fillRect(0, 0, 44, 44); return ledDot[i] = s;
}
/* the platter light: a comet that turns with the record, and a flash of the whole ring on each beat (harder on the one) */
function platterLight(g, d, turn) {
  if (!d.len) return;
  const s = ledSprite(d.i, sharp / 2), TAU = 2 * Math.PI;
  let pulse = 0;
  if (d.playing && d.bpm) { const x = (d.curPos() / d.sr - d.first) / (60 / d.bpm), n = Math.floor(x), f = x - n; pulse = (1 - f) * (1 - f) * (((n % 4) + 4) % 4 === 0 ? 0.85 : 0.55); }
  g.globalCompositeOperation = 'lighter';
  for (let n = 0; n < 36; n++) {
    const a = n / 36 * TAU; let back = (turn - a) % TAU; if (back < 0) back += TAU;
    const al = Math.min(1, (d.playing ? 0.14 : 0.2) + Math.max(0, 1 - back / 2.4) * 0.8 + pulse);
    g.globalAlpha = al; g.drawImage(s, 214 + Math.cos(a) * 160 - 22, 214 + Math.sin(a) * 160 - 22, 44, 44);
  }
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
}
/* digits in equal cells, so a running time does not shuffle about. Returns the width used. */
function digits(g, t, x, y, px) {
  const w = ch => px * (ch >= '0' && ch <= '9' ? 0.48 : ch === '-' ? 0.36 : 0.22);
  let all = 0; for (const ch of t) all += w(ch);
  if (x != null) { let at = x - all / 2; for (const ch of t) { g.fillText(ch, at + w(ch) / 2, y); at += w(ch); } }
  return all;
}
const mmss = s => { const t = Math.floor(Math.max(0, s) * 10), m = t / 600 | 0, x = t / 10 % 60; return '-' + (m < 10 ? '0' : '') + m + ':' + (x < 10 ? '0' : '') + x.toFixed(1); };
/* the last 30 seconds of a track that is not looping: the display flashes red */
const ending = d => !!d.len && !d.loop && (d.len - d.curPos()) / d.sr < 30;
const jogTick = d => d.loading ? 'L' + (performance.now() / 120 | 0) : ending(d) ? 'E' + (performance.now() / 400 & 1) : '';
function lcdBadge(g, t, x, y, w, on, c) {
  if (on) { g.fillStyle = c; g.fillRect(x, y, w, 17); g.fillStyle = '#03050a'; }
  else { g.strokeStyle = '#2d3a57'; g.lineWidth = 1.2; g.strokeRect(x + 0.6, y + 0.6, w - 1.2, 15.8); g.fillStyle = '#48587a'; }
  g.fillText(t, x + w / 2, y + 9.2);
}
function drawJog(d) {
  const g = d.U.cv, C = JC, col = DCOL[d.i], has = !!d.len && !d.loading, pos = has ? d.curPos() : 0, t = pos / d.sr, frac = has ? pos / d.len : 0;
  jogLayers(g.canvas.width);
  g.clearRect(0, 0, 428, 428); g.drawImage(jogBg, 0, 0, 428, 428);
  const turn = TOP + t / 1.8 * TAU, warn = has && ending(d), flash = warn && !(performance.now() / 400 & 1);
  platterLight(g, d, turn);
  const arc = (r, w, s, a, b) => { g.strokeStyle = s; g.lineWidth = w; g.beginPath(); g.arc(C, C, r, a, b); g.stroke(); };
  const text = (s, x, y, px, c) => { g.font = LF(px); g.fillStyle = c; g.fillText(s, x, y); };
  g.textAlign = 'center'; g.textBaseline = 'middle';
  if (has) {
    /* played part, loop, cue and hot cues round the edge */
    if (frac > 0) arc(123, 5, warn ? '#ff3b30' : col, TOP, TOP + frac * TAU);
    if (d.loop) arc(123, 5, '#ffe14a', TOP + d.loop.in / d.len * TAU, TOP + Math.max(d.loop.out / d.len, d.loop.in / d.len + 0.008) * TAU);
    const mark = (p, c, in_, half) => { const a = TOP + p / d.len * TAU, x = Math.cos(a), y = Math.sin(a); g.fillStyle = c; g.beginPath(); g.moveTo(C + x * in_, C + y * in_); g.lineTo(C + x * 127 - y * half, C + y * 127 + x * half); g.lineTo(C + x * 127 + y * half, C + y * 127 - x * half); g.fill(); };
    mark(d.cue, '#ffb000', 119, 3.5);
    d.hot.forEach((h, k) => { if (h != null) mark(h, HOTC[k], 114, 6); });
    /* the needle and its short tail */
    arc(113, 10, col + '33', turn - 0.75, turn - 0.4); arc(113, 10, col + '77', turn - 0.4, turn - 0.16); arc(113, 10, col, turn - 0.16, turn);
    arc(113, 15, '#fff', turn - 0.022, turn + 0.022);
  }
  text('DECK ' + 'AB'[d.i], C, C - 88, 18, col);
  if (d.loading) {
    const a = performance.now() / 160;
    arc(113, 10, col, a, a + 1.3);
    text('LOADING', C, C - 12, 36, '#eef3ff'); text('READING TRACK', C, C + 22, 16, '#7a8bb0');
  } else if (!has) {
    text('NO TRACK', C, C - 16, 36, '#aebbd6'); text('TAP LOAD', C, C + 18, 18, col);
    text('---.- BPM', C, C + 58, 20, '#3c4a6b');
  } else {
    g.font = LF(14);
    lcdBadge(g, 'MASTER', C - 77, C - 73, 51, master === d.i, '#ffb000');
    lcdBadge(g, 'SYNC', C - 22, C - 73, 38, d.sync, '#4aa8ff');
    lcdBadge(g, 'KEY LOCK', C + 20, C - 73, 57, d.keylock, '#ff5a4f');
    /* tempo: whole part large, decimal small */
    const bpm = d.bpm ? (d.bpm * d.rate).toFixed(1) : '---.-', big = bpm.slice(0, -2), dec = bpm.slice(-2);
    g.font = LF(66); const bw = digits(g, big, null, 0, 66), dw = digits(g, dec, null, 0, 38), x = C - (bw + dw) / 2 - 4;
    g.fillStyle = '#f4f7ff'; digits(g, big, x + bw / 2, C - 25, 66);
    g.font = LF(38); digits(g, dec, x + bw + dw / 2, C - 16, 38);
    text('BPM', x + bw + dw + 10, C - 14, 12, '#7a8bb0');
    text(tempoText(d.rate), C - 30, C + 11, 21, d.sync ? '#4aa8ff' : '#dfe6f5');
    text(d.range === 100 ? 'WIDE' : '±' + d.range + '%', C + 40, C + 12, 16, '#7a8bb0');
    /* whole-track waveform sliver (the screen's overview picture), played part dimmed */
    const wx = C - 84, wy = C + 23, ww = 168, wh = 22, X = p => wx + clamp(p / d.len, 0, 1) * ww;
    g.fillStyle = '#000'; g.fillRect(wx, wy, ww, wh);
    if (d.over) g.drawImage(d.over, wx, wy, ww, wh);
    g.fillStyle = '#03050ab0'; g.fillRect(wx, wy, ww * frac, wh);
    if (d.loop) { g.fillStyle = '#ffb00070'; g.fillRect(X(d.loop.in), wy, Math.max(3, X(d.loop.out) - X(d.loop.in)), wh); }
    d.hot.forEach((h, k) => { if (h == null) return; g.fillStyle = HOTC[k]; g.fillRect(X(h) - 1, wy - 3, 2.5, wh + 3); g.fillRect(X(h) - 1, wy - 3, 6, 4); });
    g.fillStyle = '#fff'; g.fillRect(X(pos) - 1, wy - 2, 2.5, wh + 4);
    g.fillStyle = flash ? '#ff3b30' : warn ? '#ff8a80' : '#f4f7ff'; g.font = LF(36); digits(g, mmss((d.len - pos) / d.sr), C, C + 63, 36);
    const b = beatNo(d), now = b == null ? -1 : ((b % 4) + 4) % 4;
    for (let k = 0; k < 4; k++) { g.fillStyle = k === now ? (k ? col : '#fff') : '#1c2742'; g.fillRect(C - 51 + k * 26, C + 82, 23, 8); }
    if (warn) { if (flash) arc(119.5, 3, '#ff3b30', 0, TAU); text('TRACK END', C, C + 99, 14, flash ? '#ff3b30' : '#7a2b30'); }
    else if (d.loop) { const n = d.bpm ? (d.loop.out - d.loop.in) / d.beatLen() : 0; g.fillStyle = '#ffb000'; g.fillRect(C - 29, C + 92, 58, 15); text('LOOP' + (n ? ' ' + (n < 0.99 ? '1/' + Math.round(1 / n) : Math.round(n * 10) / 10) : ''), C, C + 100, 14, '#03050a'); }
    else text('REMAIN', C, C + 99, 12, '#5d6d92');
  }
  g.drawImage(jogGl, C - GL, C - GL, 2 * GL, 2 * GL);
}
const tmp = new Float32Array(512);
function drawMeter(g, an, w, h) {
  an.getFloatTimeDomainData(tmp); let p = 0; for (const v of tmp) if (Math.abs(v) > p) p = Math.abs(v);
  const lv = clamp(1 + 20 * Math.log10(p + 1e-6) / 40, 0, 1); g.fillStyle = '#111'; g.fillRect(0, 0, w, h);
  for (let x = 0; x < lv * w; x += 8) { g.fillStyle = x > w * 0.88 ? '#f44' : x > w * 0.7 ? '#fc3' : '#3d6'; g.fillRect(x, 0, 6, h); }
}
/* three LED ladders (A, master, B) with peak hold. Both faces, glow included, are painted once; a frame only copies the
   lit height and the held segment, and only when either has moved */
let metOff, metOn;
const METX = [6, 42, 78], METC = ['#46e07a', '#ffc23d', '#ff4a40'], metHeld = [0, 0, 0], metAt = [0, 0, 0];
let metKey = '';
function meterFace(lit) {
  const [c, g] = layer(108, 212, 1); g.textAlign = 'center'; g.textBaseline = 'middle';
  METX.forEach((x, k) => {
    for (let n = 0; n < 15; n++) {
      const z = n > 12 ? 2 : n > 9 ? 1 : 0, y = 188 - (n + 1) * 12.5;
      if (lit) { g.shadowColor = METC[z]; g.shadowBlur = 8; g.fillStyle = METC[z]; g.fillRect(x + 3, y, 18, 7); g.shadowBlur = 0; g.fillStyle = '#ffffffa0'; g.fillRect(x + 6, y + 1.5, 12, 2); }
      else { g.fillStyle = ['#0f2617', '#2a220d', '#2c1112'][z]; g.fillRect(x + 3, y, 18, 7); g.fillStyle = '#ffffff1c'; g.fillRect(x + 3, y, 18, 1); }
    }
    if (!lit) { g.font = CF(18); g.fillStyle = [DCOL[0], '#e8e8e8', DCOL[1]][k]; g.fillText(['A', 'M', 'B'][k], x + 12, 201); }
  });
  return c;
}
function drawMeters() {
  const g = mix.mg; if (!g) return; if (!metOff) { metOff = meterFace(false); metOn = meterFace(true); }
  const now = performance.now(), lv = [mix.ch[0].meter, mix.meter, mix.ch[1].meter].map((an, k) => {
    an.getFloatTimeDomainData(tmp); let p = 0; for (const v of tmp) if (Math.abs(v) > p) p = Math.abs(v);
    const n = Math.round(clamp(1 + 20 * Math.log10(p + 1e-6) / 40, 0, 1) * 15);
    if (n >= metHeld[k]) { metHeld[k] = n; metAt[k] = now + 900; }
    else if (now > metAt[k]) { metHeld[k]--; metAt[k] = now + 70; }
    return n;
  });
  const key = lv.join() + ';' + metHeld.join(); if (key === metKey) return; metKey = key;
  g.clearRect(0, 0, 108, 212); g.drawImage(metOff, 0, 0);
  METX.forEach((x, k) => {
    const h = lv[k] * 12.5; if (h) g.drawImage(metOn, x - 3, 185 - h, 30, h + 6, x - 3, 185 - h, 30, h + 6);
    if (metHeld[k] > lv[k]) { const y = 188 - metHeld[k] * 12.5; g.drawImage(metOn, x - 3, y - 2, 30, 11, x - 3, y - 2, 30, 11); }
  });
}
