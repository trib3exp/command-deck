/* The look is pre-rendered hardware art (img/, built by render/render.py) laid under the controls by index.html.
   Nothing is painted at run time; this only fetches both orientations early so turning the phone never flashes bare. */
(function () {
  /* only the art of the way the phone is held is asked for, and nothing here keeps hold of it, so the other set can be dropped */
  let seen = null;
  window.T3Skin = { paint(unit) {
    const up = unit.classList.contains('upright'); if (up === seen) return; seen = up;
    (up ? ['chassis_up', 'mixer_up', 'grain', 'deck_a', 'deck_b', 'jog'] : ['chassis_land', 'mixer', 'xf', 'grain', 'deck_a', 'deck_b', 'jog']).forEach(n => { new Image().src = 'img/' + n + '.webp'; });
  } };
})();
/* arrows, play, note and corner marks drawn as shapes: iOS turns the text characters into blue emoji */
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const SHAPES = { '◀': [9, 'M8 1V9L1 5Z'], '▶': [9, 'M1 1V9L8 5Z'], '❚': [4, 'M.8 1H3.2V9H.8Z'], '⛶': [11, 'M1 1H4V2.4H2.4V4H1ZM7 1H10V4H8.6V2.4H7ZM1 6H2.4V7.6H4V9H1ZM8.6 6H10V9H7V7.6H8.6Z'], '♫': [11, 'M3 1.6L10 0V7.2A1.8 1.4 0 1 1 8.8 5.9V2.9L4.2 4V8.4A1.8 1.4 0 1 1 3 7.1Z'] };
  window.T3Icons = function (node) {
    const text = node.textContent; if (!/[◀▶❚⛶♫]/.test(text)) return;
    node.textContent = '';
    const line = node.appendChild(document.createElement('span')); /* one box, so a column button does not stack the marks */
    for (const part of text.split(/([◀▶❚⛶♫])/)) {
      if (!part) continue; const s = SHAPES[part];
      if (!s) { line.appendChild(document.createTextNode(part)); continue; }
      const v = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
      v.setAttribute('viewBox', '0 0 ' + s[0] + ' 10'); v.setAttribute('aria-hidden', 'true'); v.setAttribute('class', 'ic'); v.style.width = (s[0] / 10) + 'em';
      p.setAttribute('d', s[1]); p.setAttribute('fill', 'currentColor'); v.appendChild(p); line.appendChild(v);
    }
  };
})();
/* ---------------- upright arrangement ----------------
   The unit is 394 wide and as tall as the screen allows: screen, tabs, one panel (deck or mixer), crossfader.
   The mixer is laid out like a four-column club mixer; sideways every element gets its own style back. */
(function () {
  let kept = null;
  const css = (n, o) => { for (const k in o) n.style[k] = typeof o[k] === 'number' ? o[k] + 'px' : o[k]; };
  const at = (n, x, y, w, h) => { const o = { left: x, top: y }; if (w != null) o.width = w; if (h != null) o.height = h; css(n, o); };
  function collect(mixEl, xfBar, screenEl) {
    const q = s => [...mixEl.querySelectorAll(s)], btns = q('button'), text = t => btns.find(b => b.textContent === t);
    const P = { knobs: q('.knob'), faders: q('.fader'), cue: q('button.hp'), meters: mixEl.querySelector('canvas.meters'), mini: q('.mini'), cfx: q('button.cfx'),
      split: text('SPLIT'), type: mixEl.querySelector('button.lcd'), tgt: mixEl.querySelector('button.tgt'), arrows: btns.filter(b => b.querySelector('svg.ic')),
      fxon: mixEl.querySelector('button.fxon'), xf: xfBar.querySelector('.fader'), ab: [...xfBar.querySelectorAll('.mini')], keys: [...screenEl.querySelectorAll('.sbtn')] };
    const all = Object.values(P).flat();
    kept = { P, css: all.map(n => [n, n.style.cssText]) };
  }
  function mixer(P, Mh) {
    const pitch = Math.max(40, Math.min(58, Math.round(Mh * 0.108))), dial = pitch - 13, cueH = Math.max(28, Math.min(38, Math.round(Mh * 0.07)));
    const knob = (n, cx, y) => { at(n, cx - 35, y, 70, pitch); n.style.setProperty('--d', dial + 'px'); };
    const CH = [106, 280];
    CH.forEach((cx, i) => {
      for (let k = 0; k < 5; k++) knob(P.knobs[i * 5 + k], cx, 4 + k * pitch);
      const cy = 4 + 5 * pitch + 6, fy = cy + cueH + 4;
      at(P.cue[i], cx - 28, cy, 56, cueH);
      at(P.faders[i], cx - 27, fy, 54, Mh - fy - 4); P.faders[i].dataset.pad = 20; P.faders[i].redraw();
    });
    /* centre: master, level meters, sampler, split cue */
    const splitH = 32, sy = Mh - 6 - splitH, smp = sy - pitch - 8;
    knob(P.knobs[10], 193, 4);
    const mh = Math.min(smp - pitch - 12, 190), mw = Math.min(82, Math.round(mh * 0.62)), my = pitch + 8 + Math.max(0, (smp - pitch - 12 - mh) / 2);
    at(P.meters, 193 - mw / 2, my, mw, mh);
    knob(P.knobs[11], 193, smp); at(P.split, 161, sy, 64, splitH);
    /* left: sound colour FX */
    const [cfxHead, aTag, bTag] = [P.mini[0], null, null];
    at(cfxHead, 3, 4, 60);
    const bh = Math.max(36, Math.min(48, Math.round(Mh * 0.1))), step = Math.min((Mh - 26 - bh) / 3, bh * 2.1);
    const y0 = 18 + Math.max(0, (Mh - 26 - bh - 3 * step) / 2);
    P.cfx.forEach((b, k) => at(b, 5, y0 + k * step, 56, bh));
    /* right: beat FX, spread over the whole height */
    at(P.mini[1], 323, 4, 60);
    const items = [36, 34, 44, pitch, 40], gap = Math.max(2, (Mh - 24 - items.reduce((a, b) => a + b)) / 4);
    let y = 18; const next = h => { const v = y; y += h + gap; return v; };
    at(P.type, 325, next(items[0]), 56, items[0]);
    at(P.tgt, 325, next(items[1]), 56, items[1]);
    const ay = next(items[2]); at(P.arrows[0], 325, ay, 27, 30); at(P.arrows[1], 354, ay, 27, 30); at(P.mini[2], 323, ay + 32, 60);
    knob(P.knobs[12], 353, next(items[3]));
    at(P.fxon, 325, next(items[4]), 56, items[4]);
  }
  window.T3Upright = function (v) {
    const { unit, mixEl, xfBar, screenEl, tabs } = v;
    if (!kept) collect(mixEl, xfBar, screenEl);
    const P = kept.P;
    if (!v.upright) {
      for (const [n, s] of kept.css) n.style.cssText = s;
      for (const n of [mixEl, xfBar, screenEl]) n.style.width = n.style.height = '';
      for (const f of [...P.faders, P.xf]) { delete f.dataset.pad; f.redraw(); }
      return null;
    }
    const H = v.H, short = H < 700, xfH = short ? 42 : 46;
    const sh = Math.max(200, Math.min(250, Math.round(H * 0.285))), top = sh + 38;
    at(screenEl, 4, 2, 386, sh); at(tabs, 6, sh + 4, 382, 32);
    const Mh = H - top - xfH - 8;
    at(mixEl, 4, top, 386, Mh); mixer(P, Mh);
    at(xfBar, 4, H - xfH - 4, 386, xfH);
    at(P.xf, 76, 1, 234, xfH - 2); P.xf.dataset.pad = 22; P.xf.redraw();
    at(P.ab[0], 40, xfH / 2 - 6, 24); at(P.ab[1], 322, xfH / 2 - 6, 24);
    P.keys.forEach((b, i) => css(b, { left: 3 + i * 95, width: 92 }));
    unit.classList.toggle('short', short);
    /* decks: one scale, as large as width or height allows; short phones give them the crossfader's room too */
    const room = H - top - 4 - (short ? 0 : xfH + 4), s = Math.min(388 / 300, room / 438);
    return { top: top + Math.max(0, (room - 438 * s) / 2), scale: s, screenW: 382, screenH: sh - 4 };
  };
})();
