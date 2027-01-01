'use strict';
/* rekordbox USB import: PIONEER/rekordbox/export.pdb + USBANLZ/.../ANLZ0000.DAT/.EXT, read on the phone.
   Formats as documented by Deep Symmetry (djl-analysis, crate-digger). Everything here is untrusted input:
   every offset is bounds checked and text only ever reaches the page through textContent.
   app.js calls RB.take(files) from addFiles, RB.restore() after the library, RB.panel()/RB.filter() from renderList. */
const RB = (() => {
  const MAX_PDB = 200e6, MAX_ANLZ = 16e6, MAX_ROWS = 200000, MAX_ENTRIES = 600000;
  const norm = s => String(s || '').normalize('NFC').replace(/\\/g, '/').toLowerCase();
  const base = p => p.slice(p.lastIndexOf('/') + 1);
  const isPdb = n => /^export(?!ext|library)[^/]*\.pdb$/i.test(n);
  const isAnlz = n => /^ANLZ\d{4}( \d+| ?\(\d+\))?\.(DAT|EXT)$/i.test(n);
  const pause = () => new Promise(r => setTimeout(r, 0));

  /* ---- export.pdb (little endian, paged) ---- */
  function dsString(b, at) {
    if (at < 0 || at >= b.length) return '';
    const k = b[at]; let from, to, enc = 'utf-8';
    if (k === 0x40 || k === 0x90) {
      if (at + 4 > b.length) return '';
      const len = b[at + 1] | b[at + 2] << 8; if (len < 4) return '';
      from = at + 4; to = at + len; if (k === 0x90) enc = 'utf-16le';
    } else if (k & 1) { from = at + 1; to = at + (k >> 1); } else return '';
    if (to > b.length || to - from > 4096) return '';
    return new TextDecoder(enc).decode(b.subarray(from, to)).replace(/\0+$/, '');
  }
  async function parsePdb(buf) {
    const b = new Uint8Array(buf), v = new DataView(buf);
    const u16 = o => v.getUint16(o, true), u32 = o => v.getUint32(o, true);
    if (b.length < 28 || u32(0) !== 0) throw new Error('not a rekordbox database');
    const size = u32(4), count = u32(8);
    if (size < 512 || size > 65536 || (size & (size - 1)) || !count || count > 64 || 28 + count * 16 > size || b.length < size) throw new Error('not a rekordbox database');
    const tables = {};
    for (let i = 0; i < count; i++) { const o = 28 + i * 16; tables[u32(o)] = { first: u32(o + 8), last: u32(o + 12) }; }
    const seen = new Set(); let pages = 0;
    /* calls fn(offset of row) for every live row of one table */
    async function rows(type, fn) {
      const t = tables[type]; if (!t) return;
      let n = 0;
      for (let p = t.first; p > 0 && (p + 1) * size <= b.length && !seen.has(p);) {
        seen.add(p);
        const at = p * size; if (u32(at + 8) !== type) break;
        const offsets = (b[at + 24] | b[at + 25] << 8) & 0x1fff;
        if (!(b[at + 27] & 0x40)) {
          const groups = offsets ? Math.floor((offsets - 1) / 16) + 1 : 0;
          for (let g = 0; g < groups; g++) {
            const end = at + size - g * 0x24; if (end - 36 < at + 40) break;
            const present = u16(end - 4);
            for (let r = 0; r < 16; r++) {
              if (!(present >> r & 1)) continue;
              const row = at + 40 + u16(end - 6 - 2 * r);
              if (row >= at + size || ++n > MAX_ENTRIES) continue;
              try { fn(row); } catch (e) { if (!(e instanceof RangeError)) throw e; }
            }
          }
        }
        if (p === t.last) break;
        p = u32(at + 12);
        if (++pages % 200 === 0) await pause();
      }
    }
    const artists = new Map(), tracks = [], lists = [], entries = new Map();
    await rows(2, o => { const far = u16(o) & 4; artists.set(u32(o + 4), dsString(b, o + (far ? u16(o + 10) : b[o + 9]))); });
    await rows(0, o => {
      if (tracks.length >= MAX_ROWS) return;
      const str = i => { const rel = u16(o + 94 + 2 * i); return rel ? dsString(b, o + rel) : ''; };
      const path = str(20), file = str(19) || base(path);
      if (!file) return;
      tracks.push({ id: u32(o + 72), title: str(17) || file.replace(/\.[^.]+$/, ''), artist: artists.get(u32(o + 68)) || '', bpm: u32(o + 56) / 100, size: u32(o + 16), file, path, anlz: str(14) });
    });
    await rows(7, o => { if (lists.length < 20000) lists.push({ id: u32(o + 12), parent: u32(o), order: u32(o + 8), folder: u32(o + 16) !== 0, name: dsString(b, o + 20) || '(unnamed)' }); });
    let total = 0;
    await rows(8, o => { if (++total > MAX_ENTRIES) return; const list = u32(o + 8); let a = entries.get(list); if (!a) entries.set(list, a = []); a.push([u32(o), u32(o + 4)]); });

    /* playlists in rekordbox's tree order, folders flattened into "Folder / Name" */
    const kids = new Map(); for (const l of lists) { if (!kids.has(l.parent)) kids.set(l.parent, []); kids.get(l.parent).push(l); }
    const playlists = [], walked = new Set();
    (function walk(parent, prefix, depth) {
      if (depth > 12) return;
      for (const l of (kids.get(parent) || []).sort((x, y) => x.order - y.order)) {
        if (walked.has(l.id)) continue; walked.add(l.id);
        if (l.folder) walk(l.id, prefix + l.name + ' / ', depth + 1);
        else playlists.push({ name: prefix + l.name, ids: (entries.get(l.id) || []).sort((x, y) => x[0] - y[0]).map(x => x[1]) });
      }
    })(0, '', 0);
    return { tracks, playlists };
  }

  /* ---- ANLZ .DAT / .EXT (big endian, tagged) ---- */
  function parseAnlz(buf) {
    const v = new DataView(buf), n = v.byteLength;
    const u16 = o => v.getUint16(o), u32 = o => v.getUint32(o);
    const tag = o => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    if (n < 12 || tag(0) !== 'PMAI') throw new Error('not an analysis file');
    const out = { path: '', beats: null, cues: [], cues2: [] };
    for (let o = u32(4); o >= 12 && o + 12 <= n;) {
      const name = tag(o), head = u32(o + 4), len = u32(o + 8), end = o + len;
      if (len < 12 || end > n) break;
      if (name === 'PPTH' && len >= 16) {
        const bytes = Math.min(u32(o + 12), len - 16, 8192);
        out.path = new TextDecoder('utf-16be').decode(new Uint8Array(buf, o + 16, bytes & ~1)).replace(/\0+$/, '');
      } else if (name === 'PQTZ' && len >= 24) {
        const count = Math.min(u32(o + 20), Math.floor((len - 24) / 8), 20000), beats = [];
        for (let i = 0, a = o + 24; i < count; i++, a += 8) beats.push([u16(a), u16(a + 2) / 100, u32(a + 4) / 1000]);
        if (beats.length) out.beats = beats;
      } else if ((name === 'PCOB' && len >= 24) || (name === 'PCO2' && len >= 20)) {
        const two = name === 'PCO2', count = Math.min(u16(o + (two ? 16 : 18)), 200);
        let a = o + Math.max(head, two ? 20 : 24);
        for (let i = 0; i < count && a + 12 <= end; i++) {
          const size = u32(a + 8), need = two ? 28 : 40;
          if (size < need || a + size > end) break;
          if (tag(a) === (two ? 'PCP2' : 'PCPT')) {
            const ms = u32(a + (two ? 20 : 32)), hot = u32(a + 12);
            /* PCPT status 0 marks a disabled entry only on some exports; position is what matters */
            if (ms !== 0xffffffff && hot <= 8) (two ? out.cues2 : out.cues).push({ hot, t: ms / 1000 });
          }
          a += size;
        }
      }
      o = end;
    }
    return out;
  }
  /* the deck holds one tempo and one downbeat, so a changing grid is reduced to its longest steady part */
  function gridOf(beats) {
    if (!beats || !beats.length) return null;
    let best = [0, 0], from = 0;
    for (let i = 1; i <= beats.length; i++) {
      if (i < beats.length && beats[i][1] === beats[from][1]) continue;
      if (i - from > best[1] - best[0]) best = [from, i];
      from = i;
    }
    const run = beats.slice(best[0], best[1]);
    let bpm = run[0][1];
    const fit = run.length > 16 ? 60 * (run.length - 1) / (run[run.length - 1][2] - run[0][2]) : 0;
    if (fit && Math.abs(fit - bpm) < 0.05) bpm = fit;
    if (!(bpm >= 30 && bpm <= 400)) return null;
    const down = run.find(x => x[0] === 1) || run[0], bar = 240 / bpm;
    return { bpm: Math.round(bpm * 1000) / 1000, first: ((down[2] - (down[0] === 1 ? 0 : (down[0] - 1) * 60 / bpm)) % bar + bar) % bar, varies: run.length < beats.length };
  }
  /* merge what .DAT and .EXT say about one song. PCO2 (with hot cues D-H) wins over PCOB. */
  function mergeAnlz(old, a) {
    const m = old || { path: a.path, grid: null, hot: Array(8).fill(null), memory: [], two: false };
    if (a.beats) m.grid = gridOf(a.beats);
    const two = a.cues2.length > 0, cues = two ? a.cues2 : a.cues;
    if (cues.length && (two || !m.two)) {
      if (two && !m.two) { m.hot = Array(8).fill(null); m.memory = []; m.two = true; }
      const mem = cues.filter(c => !c.hot).map(c => c.t), hot = cues.filter(c => c.hot);
      if (mem.length) m.memory = mem.sort((x, y) => x - y);
      for (const c of hot) m.hot[c.hot - 1] = c.t;
    }
    return m;
  }

  /* ---- what has been imported, kept on the phone ---- */
  const st = { tracks: [], playlists: [], anlz: new Map(), done: new Set() };
  let pick = -1, job = Promise.resolve(), missing = [];
  const db = (mode, fn) => new Promise((ok, no) => {
    const r = indexedDB.open('t3rb', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onerror = () => no(r.error);
    r.onsuccess = () => { const d = r.result, tx = d.transaction('kv', mode), q = fn(tx.objectStore('kv')); tx.oncomplete = () => { d.close(); ok(q.result); }; tx.onerror = tx.onabort = () => { d.close(); no(tx.error); }; };
  });
  const keep = () => db('readwrite', s => s.put({ tracks: st.tracks, playlists: st.playlists, anlz: st.anlz, done: st.done }, 'state')).catch(() => {});

  /* ---- matching songs to rekordbox rows ---- */
  /* library keys are "filename:bytes", which survives a reload when the File itself does not */
  function indexLibrary() {
    const byName = new Map();
    for (const t of library) {
      if (t.make || !t.key) continue;
      const cut = t.key.lastIndexOf(':'), name = norm(t.key.slice(0, cut));
      const item = { t, size: +t.key.slice(cut + 1), rel: norm(t.file && t.file.webkitRelativePath) };
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push(item);
    }
    return byName;
  }
  function findSong(byName, path, file, size) {
    const all = byName.get(norm(file || base(path || ''))); if (!all) return null;
    const p = norm(path);
    const exact = p && all.find(x => x.rel && ('/' + x.rel).endsWith(p.startsWith('/') ? p : '/' + p));
    if (exact) return exact.t;
    const same = size ? all.filter(x => x.size === size) : [];
    if (same.length) return same[0].t;
    /* a name alone is trusted only when it cannot be confused */
    return all.length === 1 && (st.tracks.filter(r => norm(r.file) === norm(file)).length < 2) ? all[0].t : null;
  }
  function matchAll() {
    const byName = indexLibrary(), found = new Map();
    for (const r of st.tracks) { const t = findSong(byName, r.path, r.file, r.size); if (t) found.set(r.id, t); }
    return found;
  }

  /* put grid and cues where the deck already looks for them ('t3:' + key). Cues set on the phone are never replaced. */
  function applyCues(t, a) {
    if (!a || (!a.grid && !a.memory.length && a.hot.every(h => h == null))) return false;
    const s = store.get('t3:' + t.key), g = a.grid;
    const ours = { cue: a.memory.length ? a.memory[0] : g ? g.first : 0, hot: a.hot.slice(), bpm: g ? g.bpm : 0, first: g ? g.first : 0, grid: 2, rb: 1 };
    let next;
    if (!s || s.rb) next = ours;
    else if (!st.done.has(t.key)) next = { cue: s.cue || ours.cue, hot: ours.hot.map((h, i) => s.hot && s.hot[i] != null ? s.hot[i] : h), bpm: s.bpm || ours.bpm, first: s.bpm ? s.first : ours.first, grid: 2 };
    st.done.add(t.key);
    if (!next) return true;
    const changed = JSON.stringify(s) !== JSON.stringify(next);
    store.set('t3:' + t.key, next);
    if (changed) for (const d of decks) { /* already on a deck: update it in place */
      if (d.key !== t.key || !d.len) continue;
      const atCue = !d.playing && Math.abs(d.curPos() - d.cue) < d.sr * 0.03;
      d.cue = next.cue * d.sr; d.hot = next.hot.map(h => h == null ? null : h * d.sr);
      if (next.bpm) { d.bpm = next.bpm; d.first = next.first; }
      if (atCue) d.seek(d.cue);
      lastSig = ''; d.ui();
    }
    return true;
  }
  function apply() {
    const found = matchAll(); let cued = 0;
    for (const r of st.tracks) {
      const t = found.get(r.id); if (!t) continue;
      t.name = (r.artist ? r.artist + ' - ' : '') + r.title;
      if (r.bpm) t.bpm = t.rbBpm = r.bpm;
      const a = st.anlz.get(norm(r.path));
      if (applyCues(t, a)) cued++;
      if (a && a.grid) t.bpm = t.rbBpm = a.grid.bpm;
    }
    /* analysis files without a database: the path inside each one names its song */
    const listed = new Set(st.tracks.map(r => norm(r.path))), byName = indexLibrary();
    for (const [path, a] of st.anlz) {
      if (listed.has(path)) continue;
      const t = findSong(byName, path, base(path), 0); if (!t) continue;
      if (applyCues(t, a)) cued++;
      if (a.grid) t.bpm = t.rbBpm = a.grid.bpm;
    }
    return { songs: found.size, cued };
  }

  /* ---- picked files ---- */
  async function read(files) {
    const pdbs = files.filter(f => isPdb(f.name)), anlz = files.filter(f => isAnlz(f.name) && !f.name.startsWith('._'));
    let bad = 0, newDb = false;
    /* if a folder holds several, the one in PIONEER/rekordbox, newest first */
    pdbs.sort((a, b) => /pioneer\/rekordbox\//.test(norm(b.webkitRelativePath)) - /pioneer\/rekordbox\//.test(norm(a.webkitRelativePath)) || b.lastModified - a.lastModified);
    for (const f of pdbs) {
      try {
        if (f.size > MAX_PDB) throw new Error('too big');
        const d = await parsePdb(await f.arrayBuffer());
        st.tracks = d.tracks; st.playlists = d.playlists; pick = -1; newDb = true; break;
      } catch (e) { console.warn('export.pdb', e); bad++; }
    }
    /* a whole stick has analysis for every song; read only those whose song was picked too */
    let todo = anlz;
    if (anlz.length && st.tracks.length && anlz.every(f => f.webkitRelativePath)) {
      const found = matchAll(), want = new Set();
      for (const r of st.tracks) if (found.has(r.id) && r.anlz) want.add(norm(r.anlz).replace(/\.\w+$/, ''));
      const stem = f => { const p = '/' + norm(f.webkitRelativePath).replace(/\.\w+$/, ''), i = p.indexOf('/usbanlz/'); return i < 0 ? null : p.slice(p.lastIndexOf('/', i - 1), p.length); };
      if (want.size) todo = anlz.filter(f => { const s = stem(f); return s == null || want.has(s); });
    }
    todo = todo.slice().sort((a, b) => /ext$/i.test(a.name) - /ext$/i.test(b.name));
    const fresh = new Map(); let n = 0;
    for (const f of todo) {
      try {
        if (f.size > MAX_ANLZ) throw new Error('too big');
        const a = parseAnlz(await f.arrayBuffer());
        if (a.path) fresh.set(norm(a.path), mergeAnlz(fresh.get(norm(a.path)), a));
      } catch (e) { bad++; }
      if (++n % 50 === 0) { toast('Reading rekordbox analysis ' + n + ' of ' + todo.length + '…', 30000); await pause(); }
    }
    for (const [k, a] of fresh) {
      const old = st.anlz.get(k);
      /* picking only the .DAT later must not throw away what the .EXT gave, and the other way round */
      if (old) { a.grid = a.grid || old.grid; if (old.two && !a.two) { a.hot = old.hot; a.memory = old.memory; a.two = true; } }
      st.anlz.set(k, a);
    }
    return { newDb, bad, read: fresh.size, lib: files.some(f => /^exportLibrary\.db$/i.test(f.name)) };
  }

  /* called with every pick; true when it held rekordbox files (so app.js does not complain about them) */
  function take(files) {
    const all = [...files], ours = all.some(f => isPdb(f.name) || isAnlz(f.name) || /^exportLibrary\.db$/i.test(f.name));
    if (!ours && !st.tracks.length && !st.anlz.size) return false;
    if (ours) toast('Reading rekordbox files…', 30000);
    job = job.then(async () => {
      const got = ours ? await read(all) : null, sum = apply();
      lastSig = ''; renderList(); keep();
      if (!got) return;
      if (got.newDb) toast(sum.songs ? `rekordbox: ${sum.songs} of ${st.tracks.length} songs matched, ${sum.cued} with grid or cues.` : `rekordbox: ${st.tracks.length} songs, ${st.playlists.length} playlists. Now add the songs from the stick's Contents folder.`, 5500);
      else if (got.read) toast(`rekordbox analysis for ${got.read} song${got.read > 1 ? 's' : ''}, ${sum.cued} matched with grid or cues.`, 4500);
      else if (got.lib && !st.tracks.length) toast('exportLibrary.db is encrypted. Pick export.pdb (same folder) instead.', 5500);
      else toast(got.bad ? 'Could not read those rekordbox files.' : 'No grid or cues found for the picked songs.', 4500);
    }).catch(e => { console.error(e); toast('rekordbox import failed.', 4000); });
    return ours;
  }
  async function restore() {
    try {
      const s = await db('readonly', q => q.get('state'));
      if (s && !st.tracks.length && !st.anlz.size) { st.tracks = s.tracks || []; st.playlists = s.playlists || []; st.anlz = s.anlz || new Map(); st.done = s.done || new Set(); }
      if (st.tracks.length || st.anlz.size) { apply(); renderList(); }
    } catch (e) { console.warn('rekordbox data not kept here', e); }
  }

  /* ---- the library list ---- */
  function panel(list) {
    if (!st.playlists.length) return;
    const row = el('div', 'row', list), sel = el('select', '', row);
    sel.style.cssText = 'flex:1;min-width:0;font-size:16px;padding:6px;background:#14161a;color:#e8e6e1;border:1px solid #353a44;border-radius:5px';
    sel.setAttribute('aria-label', 'rekordbox playlist');
    el('option', '', sel, 'All songs').value = '-1';
    st.playlists.slice(0, 2000).forEach((p, i) => { el('option', '', sel, `${p.name} (${p.ids.length})`).value = i; });
    sel.value = String(pick);
    sel.addEventListener('change', () => { pick = +sel.value; renderList(); });
  }
  /* rows to show: everything, or the chosen playlist in its own order. Songs not yet picked are listed below it. */
  function filter(rows, list) {
    const p = st.playlists[pick]; missing = []; if (!p) return rows;
    const found = matchAll(), byId = new Map(st.tracks.map(r => [r.id, r])), shown = new Set(rows), out = [];
    for (const id of p.ids) { const t = found.get(id); if (t) { if (shown.has(t)) out.push(t); } else if (byId.has(id)) missing.push(byId.get(id)); }
    return out;
  }
  function after(list) {
    if (!missing.length) return;
    el('div', 'hint', list, `${missing.length} not added yet. Tap "Add songs" and pick these from the stick:`);
    for (const r of missing.slice(0, 100)) { const row = el('div', 'row played', list); el('div', 'n', row, (r.artist ? r.artist + ' - ' : '') + r.title); el('div', 'm', row, r.file); }
  }
  const inPlaylist = () => !!st.playlists[pick];
  return { take, restore, panel, filter, after, inPlaylist, parsePdb, parseAnlz, gridOf, mergeAnlz, state: st, idle: () => job };
})();
if (typeof module !== 'undefined') module.exports = RB;
