/* Clear-shell look: a drawn circuit board, chips, wiring and hardware under a transparent case.
   Painted once per layout onto one canvas behind the controls, plus a glass layer over them. */
(function () {
  let seed = 7;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const rr = (g, x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  const lin = (g, x0, y0, x1, y1, stops) => { const l = g.createLinearGradient(x0, y0, x1, y1); stops.forEach((c, i) => l.addColorStop(i / (stops.length - 1), c)); return l; };
  const rad = (g, x, y, r, stops) => { const l = g.createRadialGradient(x - r * .35, y - r * .35, r * .05, x, y, r); stops.forEach((c, i) => l.addColorStop(i / (stops.length - 1), c)); return l; };
  const shadow = (g, on) => { g.shadowColor = on ? '#000c' : 'transparent'; g.shadowBlur = on ? 6 : 0; g.shadowOffsetY = on ? 3 : 0; g.shadowOffsetX = on ? 1 : 0; };

  function board(g, x, y, w, h) {
    shadow(g, true); rr(g, x, y, w, h, 10); g.fillStyle = lin(g, x, y, x + w, y + h, ['#0f4a38', '#0a3529', '#07281f']); g.fill(); shadow(g, false);
    g.strokeStyle = '#3f8f6e'; g.lineWidth = 1; g.stroke();
    g.save(); rr(g, x, y, w, h, 10); g.clip();
    g.fillStyle = '#ffffff08'; for (let i = x; i < x + w; i += 4) for (let j = y + (i % 8 ? 2 : 0); j < y + h; j += 4) g.fillRect(i, j, 1, 1);
    /* background copper bundles */
    for (let n = 0; n < w * h / 2600; n++) {
      let px = x + rnd() * w, py = y + rnd() * h; const lanes = 1 + (rnd() * 4 | 0), a = 20 + rnd() * 60, b = 12 + rnd() * 30, c = 20 + rnd() * 50, sx = rnd() < .5 ? -1 : 1, sy = rnd() < .5 ? -1 : 1;
      g.strokeStyle = rnd() < .5 ? '#2c7a5a' : '#1f6348'; g.lineWidth = 1.1;
      for (let k = 0; k < lanes; k++) {
        const o = k * 3.2; g.beginPath(); g.moveTo(px, py + o); g.lineTo(px + sx * (a - o * .4), py + o); g.lineTo(px + sx * (a + b - o * .4), py + sy * b + o); g.lineTo(px + sx * (a + b + c), py + sy * b + o); g.stroke();
        via(g, px, py + o, 1.6); via(g, px + sx * (a + b + c), py + sy * b + o, 1.6);
      }
    }
    g.restore();
    [[x + 9, y + 9], [x + w - 9, y + 9], [x + 9, y + h - 9], [x + w - 9, y + h - 9]].forEach(p => screw(g, p[0], p[1], 5.5));
  }
  function via(g, x, y, r) { g.fillStyle = '#d9b563'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.fillStyle = '#10261e'; g.beginPath(); g.arc(x, y, r * .45, 0, 7); g.fill(); }
  function screw(g, x, y, r) {
    shadow(g, true); g.fillStyle = rad(g, x, y, r, ['#f4f6f8', '#8d949c', '#3c4148']); g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); shadow(g, false);
    g.strokeStyle = '#23272c'; g.lineWidth = r * .28; const a = rnd() * 1.5; g.beginPath();
    for (const t of [a, a + Math.PI / 2]) { g.moveTo(x - Math.cos(t) * r * .62, y - Math.sin(t) * r * .62); g.lineTo(x + Math.cos(t) * r * .62, y + Math.sin(t) * r * .62); } g.stroke();
  }
  function chip(g, x, y, w, h, label, sub) {
    g.fillStyle = lin(g, x, y, x, y + h, ['#eef0f2', '#8f969e']);
    for (let i = x + 4; i < x + w - 4; i += 5) { g.fillRect(i, y - 4, 2.4, 5); g.fillRect(i, y + h - 1, 2.4, 5); }
    for (let j = y + 4; j < y + h - 4; j += 5) { g.fillRect(x - 4, j, 5, 2.4); g.fillRect(x + w - 1, j, 5, 2.4); }
    shadow(g, true); rr(g, x, y, w, h, 2.5); g.fillStyle = lin(g, x, y, x + w, y + h, ['#33363c', '#17181c', '#0c0d10']); g.fill(); shadow(g, false);
    g.strokeStyle = '#ffffff22'; g.lineWidth = 1; g.stroke();
    g.fillStyle = '#ffffff30'; g.beginPath(); g.arc(x + 6, y + 6, 2, 0, 7); g.fill();
    g.fillStyle = '#c9ccd2'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `700 ${Math.min(10, w / 7)}px ui-monospace,Menlo,monospace`; g.fillText(label, x + w / 2, y + h / 2 - (sub ? 5 : 0));
    if (sub) { g.font = `500 ${Math.min(7, w / 10)}px ui-monospace,Menlo,monospace`; g.fillStyle = '#8b9098'; g.fillText(sub, x + w / 2, y + h / 2 + 6); }
  }
  function cap(g, x, y, r) { /* electrolytic capacitor seen from above */
    shadow(g, true); g.fillStyle = '#15161a'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); shadow(g, false);
    g.fillStyle = rad(g, x, y, r * .8, ['#ffffff', '#b8bec6', '#6a7079']); g.beginPath(); g.arc(x, y, r * .78, 0, 7); g.fill();
    g.fillStyle = '#1c2a55'; g.beginPath(); g.moveTo(x, y); g.arc(x, y, r * .98, -.55, .55); g.fill();
    g.strokeStyle = '#555b63'; g.lineWidth = .8; g.beginPath(); g.moveTo(x - r * .4, y); g.lineTo(x + r * .4, y); g.moveTo(x, y - r * .4); g.lineTo(x, y + r * .4); g.stroke();
  }
  function smd(g, x, y) {
    const v = rnd() < .5, w = v ? 4 : 8, h = v ? 8 : 4, c = ['#1a1a1d', '#b98a52', '#3a3b40', '#d8d2c2'][rnd() * 4 | 0];
    g.fillStyle = '#d5d9de'; g.fillRect(x - (v ? 0 : 1.5), y - (v ? 1.5 : 0), w + (v ? 0 : 3), h + (v ? 3 : 0)); g.fillStyle = c; g.fillRect(x + (v ? 0 : 1.2), y + (v ? 1.2 : 0), w - (v ? 0 : 2.4), h - (v ? 2.4 : 0));
  }
  function coil(g, x, y, r) {
    shadow(g, true); g.fillStyle = '#26282d'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); shadow(g, false);
    g.lineWidth = 1.3; for (let a = 0; a < 6.28; a += .28) { g.strokeStyle = a % .56 < .28 ? '#e59b52' : '#a35e26'; g.beginPath(); g.moveTo(x + Math.cos(a) * r * .38, y + Math.sin(a) * r * .38); g.lineTo(x + Math.cos(a + .2) * r * .92, y + Math.sin(a + .2) * r * .92); g.stroke(); }
    g.fillStyle = '#3b3e44'; g.beginPath(); g.arc(x, y, r * .34, 0, 7); g.fill();
  }
  function wire(g, pts, color, w) {
    const path = () => { g.beginPath(); g.moveTo(pts[0], pts[1]); g.bezierCurveTo(pts[2], pts[3], pts[4], pts[5], pts[6], pts[7]); };
    g.lineCap = 'round'; shadow(g, true); path(); g.strokeStyle = color; g.lineWidth = w; g.stroke(); shadow(g, false);
    g.save(); g.translate(-w * .18, -w * .18); path(); g.strokeStyle = '#ffffff70'; g.lineWidth = w * .24; g.stroke(); g.restore();
    for (const i of [0, 6]) { g.fillStyle = '#e8e2cf'; rr(g, pts[i] - 4, pts[i + 1] - 4, 8, 8, 2); g.fill(); g.fillStyle = color; g.fillRect(pts[i] - 2, pts[i + 1] - 2, 4, 4); }
  }
  function ribbon(g, x0, y0, x1, y1, bend) {
    const cols = ['#d9d9d9', '#cfcfd4', '#d9d9d9', '#cfcfd4', '#d9d9d9', '#c23b3b'];
    cols.forEach((c, i) => { const o = i * 3; g.strokeStyle = c; g.lineWidth = 2.6; g.beginPath(); g.moveTo(x0, y0 + o); g.bezierCurveTo(x0 + (x1 - x0) * .4, y0 + o + bend, x0 + (x1 - x0) * .6, y1 + o + bend, x1, y1 + o); g.stroke(); });
    g.fillStyle = '#e9e4d2'; g.fillRect(x0 - 4, y0 - 3, 8, 22); g.fillRect(x1 - 4, y1 - 3, 8, 22);
  }
  function gear(g, x, y, r, teeth, color) {
    g.fillStyle = color; g.beginPath(); for (let i = 0; i <= teeth * 2; i++) { const a = i * Math.PI / teeth, q = i % 2 ? r : r * .86; g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); g.lineTo(x + Math.cos(a + .5 * Math.PI / teeth) * q, y + Math.sin(a + .5 * Math.PI / teeth) * q); } g.fill();
    g.fillStyle = '#0a1512'; for (let k = 0; k < 5; k++) { const a = k * 1.2566; g.beginPath(); g.arc(x + Math.cos(a) * r * .48, y + Math.sin(a) * r * .48, r * .17, 0, 7); g.fill(); }
    screw(g, x, y, r * .22);
  }
  function motor(g, x, y, r) { /* what shows through a clear jog wheel */
    shadow(g, true); g.fillStyle = rad(g, x, y, r, ['#3a4048', '#1b1e23', '#0b0d10']); g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); shadow(g, false);
    g.strokeStyle = '#d7dde4'; g.lineWidth = 1; for (let a = 0; a < 6.283; a += .105) { g.beginPath(); g.moveTo(x + Math.cos(a) * r * .9, y + Math.sin(a) * r * .9); g.lineTo(x + Math.cos(a) * r * .97, y + Math.sin(a) * r * .97); g.stroke(); }
    for (let k = 0; k < 9; k++) { const a = k * .698; coil(g, x + Math.cos(a) * r * .68, y + Math.sin(a) * r * .68, r * .15); }
    gear(g, x - r * .2, y - r * .14, r * .3, 18, '#c79a4b'); gear(g, x + r * .24, y + r * .2, r * .2, 12, '#aab2bb');
    for (let k = 0; k < 6; k++) screw(g, x + Math.cos(k * 1.047 + .5) * r * .93, y + Math.sin(k * 1.047 + .5) * r * .93, r * .045);
  }

  /* ---- faceplates: smoked brushed-metal plates over the board, one per section ---- */
  function plate(g, x, y, w, h, o) {
    o = o || {};
    const path = () => { rr(g, x, y, w, h, 6); if (o.hole) { g.moveTo(o.hole[0] + o.hole[2], o.hole[1]); g.arc(o.hole[0], o.hole[1], o.hole[2], 0, Math.PI * 2, true); } };
    g.save(); shadow(g, true); path(); g.globalAlpha = o.clear || 1; g.fillStyle = lin(g, x, y, x, y + h, ['rgba(52,59,69,.80)', 'rgba(28,33,40,.74)', 'rgba(16,19,24,.80)']); g.fill('evenodd'); g.globalAlpha = 1; shadow(g, false);
    path(); g.clip('evenodd');
    for (let j = y + .5; j < y + h; j += 1) { g.fillStyle = rnd() < .5 ? `rgba(255,255,255,${(rnd() * .05).toFixed(3)})` : `rgba(0,0,0,${(rnd() * .12).toFixed(3)})`; g.fillRect(x + rnd() * 5 - 2, j, w, .6); }
    g.restore();
    rr(g, x + .5, y + .5, w - 1, h - 1, 5.5); g.strokeStyle = lin(g, x, y, x, y + h, ['#ffffff70', '#ffffff1c', '#ffffff12', '#ffffff30']); g.lineWidth = 1; g.stroke();
  }
  function groove(g, x0, y0, x1, y1) {
    g.lineWidth = 1; g.strokeStyle = '#000c'; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    const v = x0 === x1; g.strokeStyle = '#ffffff2e'; g.beginPath(); g.moveTo(x0 + (v ? 1 : 0), y0 + (v ? 0 : 1)); g.lineTo(x1 + (v ? 1 : 0), y1 + (v ? 0 : 1)); g.stroke();
  }
  function silk(g, text, x, y, size, color, turn) {
    g.save(); g.translate(x, y); g.rotate(turn || 0); g.font = `700 ${size || 6}px "Helvetica Neue",Helvetica,Arial,sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = color || '#c7d0da'; g.fillText(text, 0, .3); g.restore();
  }
  /* a fader's printed scale: ticks either side of the slot, longer at the ends and the middle */
  function scale(g, x, y, len, vertical, gap, n) {
    g.lineWidth = .8;
    for (let i = 0; i <= n; i++) {
      const major = i % (n / 2) === 0, l = major ? 8 : 4.5, t = y + len * i / n, u = x + len * i / n;
      g.strokeStyle = major ? '#eef3f8cc' : '#aeb8c388'; g.beginPath();
      for (const s of [-1, 1]) { if (vertical) { g.moveTo(x + s * gap, t); g.lineTo(x + s * (gap + l), t); } else { g.moveTo(u, y + s * gap); g.lineTo(u, y + s * (gap + l)); } }
      g.stroke();
    }
  }
  function deckPlates(g, x, y, b) {
    g.save(); g.translate(x, y); seed = 41;
    const col = b ? '#19c9c0' : '#ff7a1a';
    /* parts that show through the clear window around the platter */
    cap(g, 63, 42, 8); coil(g, 238, 42, 9); coil(g, 62, 209, 9); cap(g, 237, 209, 8);
    chip(g, 60, 10, 26, 12, 'IC1'); chip(g, 214, 10, 26, 12, 'IC2');
    plate(g, 1, 1, 43.5, 244); plate(g, 255.5, 1, 43.5, 246); plate(g, 46, 1, 208, 246, { hole: [150, 123, 104], clear: .5 });
    plate(g, 1, 248, 298, 59); plate(g, 1, 308.5, 298, 75); plate(g, 1, 385, 298, 52);
    /* recessed jog well */
    g.lineWidth = 3; g.strokeStyle = lin(g, 150, 18, 150, 228, ['#000000', '#050608', '#8f99a6']); g.beginPath(); g.arc(150, 123, 104.5, 0, 7); g.stroke();
    g.lineWidth = 1; g.strokeStyle = '#ffffff2a'; g.beginPath(); g.arc(150, 123, 107, 0, 7); g.stroke();
    [[52.5, 7.5], [247.5, 7.5], [52.5, 240], [247.5, 240], [8, 430], [292, 430]].forEach(p => screw(g, p[0], p[1], 3.4));
    g.fillStyle = col; g.fillRect(68, 8, 34, 2); g.fillRect(198, 8, 34, 2);
    groove(g, 112, 242, 134, 242); groove(g, 166, 242, 188, 242); silk(g, 'LOOP', 150, 242, 6.5);
    /* tempo scale */
    scale(g, 277, 74, 140, true, 5, 20); silk(g, 'TEMPO', 262, 104, 5.5, '#c7d0da', -Math.PI / 2);
    silk(g, '\u2212', 292, 70, 7); silk(g, '+', 292, 219, 7);
    g.restore();
  }
  function mixerPlates(g, x, y) {
    g.save(); g.translate(x, y); seed = 57;
    [[0, 56], [58, 77], [137, 76], [215, 77], [294, 56]].forEach(p => plate(g, p[0], 0, p[1], 200));
    for (const [fx, c, name] of [[117, '#ff7a1a', 'CH A'], [233, '#19c9c0', 'CH B']]) {
      scale(g, fx, 8, 148, true, 5, 10);
      const lx = fx < 175 ? 145.5 : 204.5; silk(g, name, lx, 9, 6.5, c); g.fillStyle = c; g.fillRect(lx - 7, 15, 14, 1.5);
    }
    rr(g, 147, 45, 56, 108, 3); g.fillStyle = '#030405'; g.fill(); g.strokeStyle = '#ffffff30'; g.lineWidth = 1; g.stroke();
    groove(g, 143, 156.5, 207, 156.5); groove(g, 5, 162, 51, 162); groove(g, 299, 162, 345, 162);
    [[143.5, 193], [206.5, 193]].forEach(p => screw(g, p[0], p[1], 3.2));
    g.restore();
  }
  /* crossfader plate, with a window onto a codec chip either side */
  function xfPlate(g, x, y) {
    g.save(); g.translate(x, y); seed = 63;
    for (const wx of [0, 312]) { rr(g, wx, 1, 38, 38, 5); g.strokeStyle = '#0a0c0f'; g.lineWidth = 3; g.stroke(); g.strokeStyle = '#ffffff45'; g.lineWidth = 1; g.stroke(); chip(g, wx + 7, 9, 24, 22, wx ? 'DAC B' : 'DAC A'); }
    plate(g, 41, 0, 268, 38);
    scale(g, 80, 20, 190, false, 6, 20);
    g.restore();
  }
  /* knob seats and their printed dot scales (the top is left clear for the label of the knob above) */
  function knobSeats(g, root, ref) {
    root.querySelectorAll('.knob').forEach(n => {
      const p = where(n, ref), cx = p.x + p.w / 2, cy = p.y + 16;
      g.fillStyle = '#07090b'; g.beginPath(); g.arc(cx, cy, 15.4, 0, 7); g.fill(); g.strokeStyle = '#ffffff26'; g.lineWidth = 1; g.stroke();
      g.fillStyle = '#c7d0da'; for (const a of [-135, -101, -68, 68, 101, 135]) { const t = (a - 90) * Math.PI / 180; g.beginPath(); g.arc(cx + Math.cos(t) * 17.4, cy + Math.sin(t) * 17.4, .9, 0, 7); g.fill(); }
    });
  }
  /* the platter's machined outer ring, painted once into its own canvas under the jog display */
  function jogRing(jog, q) {
    let c = jog.querySelector(':scope > canvas.jring'); if (!c) { c = document.createElement('canvas'); c.className = 'jring'; jog.prepend(c); }
    const S = jog.offsetWidth || 206, k = Math.min(q, 2.6); c.width = c.height = Math.round(S * k);
    const g = c.getContext('2d'), R = S / 2; g.setTransform(k, 0, 0, k, 0, 0); g.translate(R, R);
    const ring = (r0, r1, fill) => { g.beginPath(); g.arc(0, 0, r1, 0, 7); g.arc(0, 0, r0, 0, Math.PI * 2, true); g.fillStyle = fill; g.fill('evenodd'); };
    const metal = lin(g, -R * .7, -R * .7, R * .7, R * .7, ['#f2f5f8', '#5d646d', '#c3cad2', '#3a3f46', '#aab2bb']);
    ring(R - 3.5, R, metal);
    ring(R - 14.5, R - 3.5, lin(g, -R * .7, -R * .7, R * .7, R * .7, ['#555c66', '#1d2025', '#3b4048', '#111317', '#30353c']));
    const n = 48, m = R - 9; for (let i = 0; i < n; i++) {
      const a = i * Math.PI * 2 / n, x = Math.cos(a) * m, y = Math.sin(a) * m;
      g.fillStyle = lin(g, x - 3, y - 3, x + 3, y + 3, ['#000000', '#101216', '#7c8591']); g.beginPath(); g.arc(x, y, 3.3, 0, 7); g.fill();
    }
    ring(R - 16, R - 14.5, metal);
    ring(R - 44, R - 16, '#05080b40');
    g.strokeStyle = '#000a'; g.lineWidth = 1; for (const r of [R - 3.5, R - 16.5]) { g.beginPath(); g.arc(0, 0, r, 0, 7); g.stroke(); }
    g.strokeStyle = '#ffffff1c'; g.lineWidth = .6; for (let r = R - 20; r > R - 44; r -= 4) { g.beginPath(); g.arc(0, 0, r, 0, 7); g.stroke(); }
  }

  const where = (n, root) => { let x = 0, y = 0; for (let e = n; e && e !== root; e = e.offsetParent) { x += e.offsetLeft + e.clientLeft; y += e.offsetTop + e.clientTop; } return { x, y, w: n.offsetWidth, h: n.offsetHeight }; };

  function paint(unit, W, H, q) {
    let bg = document.getElementById('board'), glass = document.getElementById('glass');
    if (!bg) { bg = document.createElement('canvas'); bg.id = 'board'; unit.prepend(bg); glass = document.createElement('canvas'); glass.id = 'glass'; unit.append(glass); }
    for (const c of [bg, glass]) { c.width = Math.round(W * q); c.height = Math.round(H * q); c.style.width = W + 'px'; c.style.height = H + 'px'; }
    const g = bg.getContext('2d'); g.setTransform(q, 0, 0, q, 0, 0); seed = 7;
    /* inside of the case */
    g.fillStyle = lin(g, 0, 0, W, H, ['#1a2026', '#0c0f13', '#161b21']); g.fillRect(0, 0, W, H);
    g.strokeStyle = '#ffffff0b'; g.lineWidth = 2; for (let x = -H; x < W; x += 14) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + H, H); g.stroke(); }
    const land = W > H, boards = land ? [[5, 6, 279, 434], [295, 196, 380, 244], [686, 6, 279, 434]] : [[30, 224, 334, 436]];
    if (!land) boards.push([4, 224, 22, 436], [368, 224, 22, 436]);
    boards.forEach(b => board(g, ...b));
    /* upright, the three panels slide, so their wiring is drawn on each panel (below) and not on this board */
    const shown = W > H ? [...unit.querySelectorAll('button, .knob, .fader, .jog')].filter(n => n.offsetParent && n.offsetWidth) : [];
    /* a trace from every control down to its processor, so the wiring means something */
    const hubs = boards.map(b => [b[0] + b[2] / 2, b[1] + b[3] * .66]);
    g.lineWidth = 1.2;
    shown.forEach((n, i) => {
      const p = where(n, unit), cx = p.x + p.w / 2, cy = p.y + p.h / 2;
      const hub = hubs.reduce((a, b) => Math.hypot(b[0] - cx, b[1] - cy) < Math.hypot(a[0] - cx, a[1] - cy) ? b : a);
      const lane = (i % 9 - 4) * 3, dx = hub[0] + lane - cx, dy = hub[1] + lane - cy, d = Math.min(Math.abs(dx), Math.abs(dy));
      g.strokeStyle = i % 3 ? '#caa65a88' : '#5fc79a77'; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.sign(dx) * d, cy + Math.sign(dy) * d); g.lineTo(hub[0] + lane, hub[1] + lane); g.stroke();
    });
    /* solder footprint and status LED under each control */
    shown.forEach(n => {
      if (n.classList.contains('jog')) return; const p = where(n, unit);
      g.strokeStyle = '#d8dde055'; g.lineWidth = .8; g.strokeRect(p.x - 1.5, p.y - 1.5, p.w + 3, p.h + 3);
      via(g, p.x - 1.5, p.y - 1.5, 2); via(g, p.x + p.w + 1.5, p.y + p.h + 1.5, 2);
    });
    /* parts in the gaps */
    boards.forEach(b => { for (let n = 0; n < b[2] * b[3] / 1500; n++) smd(g, b[0] + 14 + rnd() * (b[2] - 30), b[1] + 14 + rnd() * (b[3] - 30)); });
    if (land) {
      chip(g, 121, 340, 66, 44, 'T3-DSP A', 'ARM 2231'); chip(g, 783, 340, 66, 44, 'T3-DSP B', 'ARM 2231');
      chip(g, 450, 262, 70, 50, 'T3 MIX', '32-BIT');
      [[24, 250], [282, 250], [688, 250], [946, 250]].forEach(p => cap(g, p[0], p[1], 9));
      ribbon(g, 270, 392, 330, 240, 26); ribbon(g, 700, 392, 640, 240, 26);
      wire(g, [18, 438, 90, 420, 200, 462, 334, 418], '#c8322f', 3.6); wire(g, [952, 438, 880, 420, 770, 462, 636, 418], '#e2b21f', 3.6);
      wire(g, [300, 14, 312, 90, 300, 160, 316, 214], '#2866c9', 3); wire(g, [670, 14, 658, 90, 670, 160, 654, 214], '#c8322f', 3);
    } else {
      chip(g, 150, 500, 90, 56, 'T3-DSP', 'ARM 2231'); chip(g, 48, 600, 50, 30, 'CODEC'); chip(g, 300, 600, 50, 30, 'RAM');
      [[46, 250], [348, 250], [46, 646], [348, 646]].forEach(p => cap(g, p[0], p[1], 10));
      wire(g, [15, 240, 2, 380, 30, 500, 14, 650], '#c8322f', 3.6); wire(g, [380, 240, 394, 380, 362, 500, 378, 650], '#2866c9', 3.6);
      wire(g, [34, 690, 120, 660, 260, 712, 360, 686], '#e2b21f', 3.4);
    }
    shown.filter(n => n.classList.contains('jog')).forEach(n => { const p = where(n, unit); motor(g, p.x + p.w / 2, p.y + p.h / 2, p.w / 2 - 4); });
    /* knock the board back so the controls lead */
    g.fillStyle = '#04070a3a'; g.fillRect(0, 0, W, H);
    if (land) {
      unit.querySelectorAll('.deck').forEach(n => { const p = where(n, unit); deckPlates(g, p.x, p.y, n.classList.contains('B')); });
      const m = unit.querySelector('#mixer'); if (m) { const p = where(m, unit); mixerPlates(g, p.x, p.y); knobSeats(g, m, unit); }
    }
    const xf = unit.querySelector('#xfbar'); if (xf) { const p = where(xf, unit); xfPlate(g, p.x, p.y); }
    seed = 23;
    /* silkscreen */
    g.fillStyle = '#cfe9dc99'; g.font = '700 6px ui-monospace,Menlo,monospace'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    if (land) {
      silk(g, 'TRIB3 / T3 \u201cPOCKET DECK\u201d \u2014 UNIT 001 \u2014 \u201cFOR PLAYING LOUD\u201d \u2014 \u201cELECTRICITY\u201d \u2192', 485, 441.4, 5.2, '#e4e2daCC');
    } else g.fillText('T3-MAIN  REV C', 168, 664);
    unit.querySelectorAll('.jog').forEach(n => jogRing(n, q));

    /* the clear case on top: rim, bevel, glare, case screws */
    const t = glass.getContext('2d'); t.setTransform(q, 0, 0, q, 0, 0);
    rr(t, 1.5, 1.5, W - 3, H - 3, 16); t.strokeStyle = lin(t, 0, 0, W, H, ['#ffffffcc', '#9fd8ff55', '#ffffff22', '#ffffff88']); t.lineWidth = 2.5; t.stroke();
    rr(t, 6, 6, W - 12, H - 12, 12); t.strokeStyle = '#ffffff22'; t.lineWidth = 1; t.stroke();
    t.fillStyle = lin(t, 0, 0, W * .7, H, ['#ffffff12', '#ffffff04', '#ffffff00', '#ffffff00']); t.fillRect(0, 0, W, H);
    t.fillStyle = '#ffffff07'; t.beginPath(); t.moveTo(W * .56, 0); t.lineTo(W * .66, 0); t.lineTo(W * .42, H); t.lineTo(W * .32, H); t.fill();
    seed = 99; (land ? [] : [[10, H - 10], [W - 10, H - 10]]).forEach(p => screw(t, p[0], p[1], 6));
    /* TRIB3 / T3 labelling: tape tags and quoted names */
    const HV = '"Helvetica Neue",Helvetica,Arial,sans-serif';
    const tag = (text, x, y, ang, bg, fg, size) => {
      t.save(); t.translate(x, y); t.rotate(ang || 0); t.font = `800 ${size || 7.5}px ${HV}`; t.textAlign = 'center'; t.textBaseline = 'middle';
      const w = t.measureText(text).width + 8, h = (size || 7.5) + 5;
      if (bg) { t.shadowColor = '#000a'; t.shadowBlur = 3; t.shadowOffsetY = 1; t.fillStyle = bg; t.fillRect(-w / 2, -h / 2, w, h); t.shadowColor = 'transparent'; }
      t.fillStyle = fg || '#111'; t.fillText(text, 0, .5); t.restore();
    };
    const white = '#f1efe8e8', orange = '#ff6a13';
    /* tape tags sit in the clear strips above and below each platter, never on a control */
    unit.querySelectorAll('.deck').forEach(n => {
      if (!land) return; const p = where(n, unit), B = n.classList.contains('B');
      tag('\u201cDECK ' + (B ? 'B' : 'A') + '\u201d', p.x + 150, p.y + 10, 0, null, '#f4f4f0', 7.5);
      tag('\u201cSPIN\u201d', p.x + 80, p.y + 236, -.05, white);
      tag('T3 / ' + (B ? '002' : '001'), p.x + 220, p.y + 236, .05, B ? white : orange);
    });
  }
  /* one see-through board per sliding panel: traces, solder pads, the jog motor and its labels */
  function panels(unit, q) {
    unit.querySelectorAll('.deck, #mixer').forEach(panel => {
      let c = panel.querySelector(':scope > canvas.pcb'); if (!c) { c = document.createElement('canvas'); c.className = 'pcb'; panel.prepend(c); }
      const W = panel.offsetWidth, H = panel.offsetHeight, k = Math.min(q, 2); c.width = Math.round(W * k); c.height = Math.round(H * k); c.style.width = W + 'px'; c.style.height = H + 'px';
      const g = c.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0);
      const items = [...panel.querySelectorAll('button, .knob, .fader, .jog')].filter(n => n.offsetWidth), hub = [W / 2, H * .66];
      g.lineWidth = 1.2;
      items.forEach((n, i) => {
        const p = where(n, panel), cx = p.x + p.w / 2, cy = p.y + p.h / 2, lane = (i % 9 - 4) * 3, dx = hub[0] + lane - cx, dy = hub[1] + lane - cy, d = Math.min(Math.abs(dx), Math.abs(dy));
        g.strokeStyle = i % 3 ? '#caa65a88' : '#5fc79a77'; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.sign(dx) * d, cy + Math.sign(dy) * d); g.lineTo(hub[0] + lane, hub[1] + lane); g.stroke();
      });
      items.forEach(n => {
        const p = where(n, panel);
        if (n.classList.contains('jog')) { motor(g, p.x + p.w / 2, p.y + p.h / 2, p.w / 2 - 4); return; }
        g.strokeStyle = '#d8dde055'; g.lineWidth = .8; g.strokeRect(p.x - 1.5, p.y - 1.5, p.w + 3, p.h + 3); via(g, p.x - 1.5, p.y - 1.5, 2); via(g, p.x + p.w + 1.5, p.y + p.h + 1.5, 2);
      });
      g.fillStyle = '#04070a3a'; g.fillRect(0, 0, W, H);
      if (panel.id === 'mixer') { mixerPlates(g, 0, 0); knobSeats(g, panel, panel); } else deckPlates(g, 0, 0, panel.classList.contains('B'));
      panel.querySelectorAll(':scope > .tape').forEach(n => n.remove());
      const jog = panel.querySelector('.jog'); if (!jog) return;
      const b = panel.classList.contains('B');
      [['\u201cSPIN\u201d', 80, 236, -3, '#f1efe8'], ['T3 / ' + (b ? '002' : '001'), 220, 236, 3, b ? '#f1efe8' : '#ff6a13'], ['\u201cDECK ' + (b ? 'B' : 'A') + '\u201d', 150, 10, 0, ''],
        /* the long side labels travel with the decks, so they never sit on the mixer's knobs */
        ['TRIB3\u2002/\u2002T3\u2002\u201cPOCKET DECK\u201d\u2002\u2014\u2002UNIT 001\u2002\u2014\u2002\u201cFOR PLAYING LOUD\u201d', -39, 217, -90, '#f1efe8'], ['\u201cELECTRICITY\u201d \u2192', 325, 217, 90, '#ff6a13']].forEach(([text, x, y, turn, bg]) => {
        const s = document.createElement('span'); s.className = 'tape'; s.textContent = text; panel.append(s);
        s.style.cssText = `position:absolute;left:${x}px;top:${y}px;transform:translate(-50%,-50%) rotate(${turn}deg);pointer-events:none;white-space:nowrap;padding:2px 4px;font:800 7.5px "Helvetica Neue",Arial,sans-serif;background:${bg || 'none'};color:${bg ? '#111' : '#f4f4f0'}`;
      });
    });
  }
  window.T3Skin = { paint(unit, W, H, q) { paint(unit, W, H, q); if (W < H) panels(unit, q); } };
})();
