'use strict';
/* Serato import: _Serato_/database V2 and Subcrates/*.crate from a stick, plus the Serato tags inside each picked song
   (hot cues, beat grid, BPM, title, artist), so cues and grid work when only songs are picked.
   Formats as documented by Holzhaus/serato-tags. Everything here is untrusted input: sizes are capped, reads go through
   Blob.slice (tags only, never the audio), and text only ever reaches the page through textContent.
   app.js calls SR.take(files) from addFiles, SR.restore() after the library, SR.panel()/filter()/after() from renderList. */
const SR = (() => {
  const MAX_DB = 64e6, MAX_TAG = 4e6;
  const norm = s => String(s || '').normalize('NFC').replace(/\\/g, '/').toLowerCase();
  const base = p => p.slice(p.lastIndexOf('/') + 1);
  const isAudio = f => /^audio\//.test(f.type) || /\.(mp3|m4a|aac|wav|aif|aiff|flac|ogg|opus|mp4|m4b)$/i.test(f.name);
  const isDb = n => /^database V2( \d+| ?\(\d+\))?$/i.test(n);
  const isCrate = n => /\.crate$/i.test(n) && !n.startsWith('._');
  const pause = () => new Promise(r => setTimeout(r, 0));

  /* ---- bytes ---- */
  const read = async (blob, at, n) => new Uint8Array(await blob.slice(at, at + n).arrayBuffer());
  const be = (b, o, n = 4) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + (b[o + i] || 0); return v; };
  const le = (b, o) => be([b[o + 3], b[o + 2], b[o + 1], b[o]], 0);
  const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
  const text = (b, enc = 'utf-8') => new TextDecoder(enc).decode(b).replace(/\0+$/, '').slice(0, 500);
  const unsync = b => { const out = new Uint8Array(b.length); let n = 0; for (let i = 0; i < b.length; i++) { out[n++] = b[i]; if (b[i] === 0xff && b[i + 1] === 0) i++; } return out.subarray(0, n); };
  function b64(s) {
    s = s.replace(/[^A-Za-z0-9+/]/g, '');
    /* Serato can write one character too many */
    s += s.length % 4 === 1 ? 'A==' : '='.repeat((4 - s.length % 4) % 4);
    try { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); } catch (e) { return new Uint8Array(0); }
  }

  /* ---- database V2 and .crate: 4 letter name, u32 length, payload; strings are UTF-16BE ---- */
  function* fields(b) {
    for (let o = 0; o + 8 <= b.length;) {
      const len = be(b, o + 4); if (len > b.length - o - 8) return;
      yield [ascii(b, o, 4), b.subarray(o + 8, o + 8 + len)]; o += 8 + len;
    }
  }
  function tracksIn(b, max = 100000) {
    const out = [];
    for (const [name, body] of fields(b)) {
      if (name !== 'otrk' || out.length >= max) continue;
      const t = {};
      for (const [k, v] of fields(body)) if (/^(pfil|ptrk|tsng|tart|tbpm)$/.test(k)) t[k] = text(v, 'utf-16be');
      const path = t.pfil || t.ptrk; if (!path) continue;
      out.push({ path, title: t.tsng || '', artist: t.tart || '', bpm: +t.tbpm || 0 });
    }
    return out;
  }
  const crateName = n => n.replace(/\.crate$/i, '').split('%%').join(' / ');

  /* ---- the Serato tags themselves (the same bytes whatever file they sit in) ---- */
  /* Markers2: 01 01, base64, zero padding. Ogg stores only the base64. */
  function markers2(d, hot) {
    const at = d[0] === 1 && d[1] === 1 ? 2 : 0, end = d.indexOf(0, at);
    const p = b64(ascii2(d.subarray(at, end < 0 ? d.length : end)));
    if (p[0] !== 1 || p[1] !== 1) return false;
    for (let o = 2; o < p.length && p[o];) {
      const z = p.indexOf(0, o); if (z < 0 || z + 5 > p.length) break;
      const type = ascii(p, o, Math.min(z - o, 16)), len = be(p, z + 1), body = z + 5;
      if (len > p.length - body) break;
      if (type === 'CUE' && len >= 12 && p[body + 1] < 8) hot[p[body + 1]] = be(p, body + 2) / 1000;
      o = body + len;
    }
    return true;
  }
  const ascii2 = b => new TextDecoder('latin1').decode(b);
  /* Markers_: cues 1-5, and Serato trusts it over Markers2. ID3/AIFF entries are 22 bytes of 7-bit values, MP4 ones 19. */
  function markers1(d, hot, mp4) {
    const size = mp4 ? 19 : 22;
    if (d[0] !== 2 || d[1] !== 5 || be(d, 2) > 64 || d.length < 6 + 5 * size) return;
    for (let i = 0; i < 5; i++) {
      const o = 6 + i * size, type = d[o + size - 2];
      let ms = null;
      if (mp4) { const v = be(d, o); if (v !== 0xffffffff && type === 1) ms = v; }
      else if (d[o] === 0 && type === 1) ms = (d[o + 1] & 7) << 21 | (d[o + 2] & 127) << 14 | (d[o + 3] & 127) << 7 | (d[o + 4] & 127);
      hot[i] = ms == null ? null : ms / 1000;
    }
  }
  /* markers are [position, beats to the next one] and the last is [position, bpm] */
  function gridFrom(marks) {
    if (!marks.length) return null;
    const segs = []; let total = 0;
    for (let i = 0; i < marks.length - 1; i++) {
      const [pos, beats] = marks[i], dt = marks[i + 1][0] - pos;
      if (dt > 0 && beats > 0) { segs.push({ pos, beats, bpm: 60 * beats / dt }); total += beats; }
    }
    const last = marks[marks.length - 1];
    segs.push({ pos: last[0], beats: Math.max(64, total), bpm: last[1] }); /* the last tempo runs to the end of the song */
    /* the deck holds one tempo: take the one that covers the most beats, anchored where it first starts */
    const weigh = s => segs.reduce((n, x) => n + (Math.abs(x.bpm - s.bpm) < 0.5 ? x.beats : 0), 0);
    const best = segs.reduce((a, s) => weigh(s) > weigh(a) ? s : a);
    if (!(best.bpm >= 30 && best.bpm <= 400) || !(best.pos > -600 && best.pos < 36000)) return null;
    const bar = 240 / best.bpm;
    return { bpm: Math.round(best.bpm * 1000) / 1000, first: (best.pos % bar + bar) % bar };
  }
  function beatgrid(d) {
    if (d[0] !== 1 || d[1] !== 0 || d.length < 14) { /* Ogg writes it as text: "(0.254858,115.000000)" */
      const m = [...ascii2(d.subarray(0, 100000)).matchAll(/\((-?[\d.]+),([\d.]+)\)/g)].map(x => [+x[1], +x[2]]);
      return gridFrom(m);
    }
    const n = be(d, 2); if (!n || n > (d.length - 6) / 8) return null;
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength), marks = [];
    for (let i = 0, o = 6; i < n; i++, o += 8) marks.push([v.getFloat32(o), i === n - 1 ? v.getFloat32(o + 4) : v.getUint32(o + 4)]);
    return gridFrom(marks);
  }
  /* FLAC, MP4: base64 of "application/octet-stream\0\0<tag name>\0<data>" */
  function unwrap(d) {
    const p = b64(ascii2(d));
    const a = p.indexOf(0), b = a < 0 ? -1 : p.indexOf(0, a + 1), c = b < 0 ? -1 : p.indexOf(0, b + 1);
    return c < 0 ? new Uint8Array(0) : p.subarray(c + 1);
  }

  /* ---- where each file format keeps them ---- */
  async function id3(f, at, out) {
    const h = await read(f, at, 10);
    if (h.length < 10 || ascii(h, 0, 3) !== 'ID3' || h[3] < 3 || h[3] > 4) return 0;
    const safe = b => (b[0] | b[1] | b[2] | b[3]) & 128 ? be(b, 0) : b[0] << 21 | b[1] << 14 | b[2] << 7 | b[3];
    const ver = h[3], size = safe(h.subarray(6, 10));
    let src = f, o = at + 10, end = Math.min(at + 10 + size, f.size);
    if (ver === 3 && h[5] & 0x80) { if (size > MAX_TAG * 4) return 10 + size; src = new Blob([unsync(await read(f, o, size))]); o = 0; end = src.size; }
    if (h[5] & 0x40) { const x = await read(src, o, 4); o += ver === 4 ? safe(x) : be(x, 0) + 4; }
    for (let i = 0; i < 300 && o + 10 <= end; i++) {
      const fh = await read(src, o, 10), id = ascii(fh, 0, 4);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      const len = ver === 4 ? safe(fh.subarray(4, 8)) : be(fh, 4);
      o += 10; if (len > end - o) break;
      if (/^(GEOB|TIT2|TPE1|TBPM)$/.test(id) && len > 1 && len <= MAX_TAG && !(fh[9] & (ver === 4 ? 0x0c : 0xc0))) {
        let d = await read(src, o, len);
        if (ver === 4) { if (fh[9] & 1) d = d.subarray(4); if (fh[9] & 2) d = unsync(d); }
        const enc = d[0], wide = enc === 1 || enc === 2;
        if (id !== 'GEOB') {
          const v = text(d.subarray(1), enc === 1 ? 'utf-16' : enc === 2 ? 'utf-16be' : enc === 3 ? 'utf-8' : 'windows-1252').split('\0')[0];
          out[id === 'TIT2' ? 'title' : id === 'TPE1' ? 'artist' : 'bpm'] = v;
        } else {
          const skip = (p, two) => { if (two) { while (p + 1 < d.length && (d[p] || d[p + 1])) p += 2; return p + 2; } while (p < d.length && d[p]) p++; return p + 1; };
          const mime = skip(1, false), name = skip(mime, wide), data = skip(name, wide);
          const desc = text(d.subarray(name, data), enc === 1 ? 'utf-16' : enc === 2 ? 'utf-16be' : 'utf-8').split('\0')[0];
          if (data <= d.length) out.tags[desc] = d.subarray(data);
        }
      }
      o += len;
    }
    return 10 + size + (h[5] & 0x10 ? 10 : 0);
  }
  async function chunks(f, little, out) {
    for (let o = 12, i = 0; i < 200 && o + 8 <= f.size; i++) {
      const h = await read(f, o, 8), len = little ? le(h, 4) : be(h, 4);
      if (ascii(h, 0, 4).toLowerCase() === 'id3 ') await id3(f, o + 8, out);
      o += 8 + len + (len & 1);
    }
  }
  const VORBIS = { serato_markers_v2: 'Serato Markers2', serato_beatgrid: 'Serato BeatGrid', serato_markers2: 'Serato Markers2' };
  function comments(d, out, ogg) {
    let o = 4 + le(d, 0); const n = le(d, o); o += 4;
    for (let i = 0; i < n && i < 500 && o + 4 <= d.length; i++) {
      const len = le(d, o); o += 4; if (len > d.length - o) break;
      const eq = d.subarray(o, o + Math.min(len, 64)).indexOf(0x3d);
      if (eq > 0) {
        const k = ascii(d, o, eq).toLowerCase(), v = d.subarray(o + eq + 1, o + len);
        if (k === 'title' || k === 'artist' || k === 'bpm') out[k] = text(v);
        else if (VORBIS[k]) out.tags[VORBIS[k]] = ogg ? v : unwrap(v);
      }
      o += len;
    }
  }
  async function flac(f, at, out) {
    for (let o = at + 4, i = 0; i < 100 && o + 4 <= f.size; i++) {
      const h = await read(f, o, 4), len = be(h, 1, 3);
      if ((h[0] & 127) === 4 && len <= MAX_TAG) comments(await read(f, o + 4, len), out, false);
      if (h[0] & 128) break;
      o += 4 + len;
    }
  }
  /* the comment packet is the second one; its pages are at the very start of the file */
  async function ogg(f, out) {
    const parts = []; let packet = 0, size = 0;
    for (let o = 0, i = 0; i < 2000 && o + 27 <= f.size && size <= MAX_TAG; i++) {
      const h = await read(f, o, 27 + 255); if (ascii(h, 0, 4) !== 'OggS') return;
      const lace = h.subarray(27, 27 + h[26]); let p = o + 27 + h[26];
      for (const l of lace) {
        if (packet === 1) { parts.push(f.slice(p, p + l)); size += l; }
        p += l;
        if (l < 255 && ++packet === 2) {
          const d = new Uint8Array(await new Blob(parts).arrayBuffer());
          const skip = ascii(d, 0, 8) === 'OpusTags' ? 8 : ascii(d, 1, 6) === 'vorbis' ? 7 : 0;
          if (skip) comments(d.subarray(skip), out, true);
          return;
        }
      }
      o = p;
    }
  }
  const MP4_NAMES = { beatgrid: 'Serato BeatGrid', markers: 'Serato Markers_', markersv2: 'Serato Markers2' };
  async function mp4(f, out) {
    async function boxes(from, to, fn) {
      for (let o = from, i = 0; i < 500 && o + 8 <= to; i++) {
        const h = await read(f, o, 16); let len = be(h, 0), head = 8;
        if (len === 1) { len = be(h, 8, 8); head = 16; } else if (!len) len = to - o;
        if (len < head || len > to - o) break;
        await fn(ascii(h, 4, 4), o + head, o + len);
        o += len;
      }
    }
    const into = (want, next) => async (type, a, b) => { if (type === want) await next(a, b); };
    const item = async (type, a, b) => {
      if (!['----', '\xa9nam', '\xa9ART', 'tmpo'].includes(type)) return;
      let mean = '', name = '', data = null;
      await boxes(a, b, async (t, x, y) => {
        if (y - x > MAX_TAG) return;
        if (t === 'mean') mean = text((await read(f, x, y - x)).subarray(4));
        else if (t === 'name') name = text((await read(f, x, y - x)).subarray(4));
        else if (t === 'data') data = (await read(f, x, y - x)).subarray(8);
      });
      if (!data) return;
      if (type === '\xa9nam') out.title = text(data);
      else if (type === '\xa9ART') out.artist = text(data);
      else if (type === 'tmpo') out.bpm = out.bpm || be(data, 0, Math.min(data.length, 4));
      else if (mean === 'com.serato.dj' && MP4_NAMES[name]) { out.tags[MP4_NAMES[name]] = unwrap(data); if (name === 'markers') out.mp4 = true; }
    };
    await boxes(0, f.size, into('moov', (a, b) => boxes(a, b, into('udta', (c, d) => boxes(c, d, into('meta', (e, g) => boxes(e + 4, g, into('ilst', (x, y) => boxes(x, y, item)))))))));
  }

  /* everything one song says about itself: { title, artist, bpm, grid, hot[8] (seconds) } */
  async function readTags(f) {
    const out = { tags: {} };
    try {
      const h = await read(f, 0, 12), magic = ascii(h, 0, 4);
      if (magic === 'RIFF') await chunks(f, true, out);
      else if (magic === 'FORM') await chunks(f, false, out);
      else if (magic === 'OggS') await ogg(f, out);
      else if (ascii(h, 4, 4) === 'ftyp') await mp4(f, out);
      else if (magic === 'fLaC') await flac(f, 0, out);
      else { const skip = await id3(f, 0, out); if (skip && ascii(await read(f, skip, 4), 0, 4) === 'fLaC') await flac(f, skip, out); }
    } catch (e) { console.warn('tags', f.name, e); }
    const t = out.tags, hot = Array(8).fill(null);
    if (t['Serato Markers2']) markers2(t['Serato Markers2'], hot);
    if (t['Serato Markers_']) markers1(t['Serato Markers_'], hot, out.mp4);
    const auto = t['Serato Autotags'], grid = t['Serato BeatGrid'] ? beatgrid(t['Serato BeatGrid']) : null;
    const bpm = grid ? grid.bpm : +out.bpm || (auto ? parseFloat(ascii2(auto.subarray(2, 12))) : 0) || 0;
    return { title: out.title || '', artist: out.artist || '', bpm: bpm >= 30 && bpm <= 400 ? bpm : 0, grid, hot, serato: !!grid || hot.some(x => x != null) };
  }

  /* ---- what has been imported, kept on the phone ---- */
  const st = { tracks: [], crates: [], done: new Set() };
  let pick = -1, job = Promise.resolve(), missing = [];
  const db = (mode, fn) => new Promise((ok, no) => {
    const r = indexedDB.open('t3sr', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onerror = () => no(r.error);
    r.onsuccess = () => { const d = r.result, tx = d.transaction('kv', mode), q = fn(tx.objectStore('kv')); tx.oncomplete = () => { d.close(); ok(q.result); }; tx.onerror = tx.onabort = () => { d.close(); no(tx.error); }; };
  });
  const keep = () => db('readwrite', s => s.put({ tracks: st.tracks, crates: st.crates, done: st.done }, 'state')).catch(() => {});

  /* ---- matching paths on the stick to songs on the phone (library keys are "filename:bytes") ---- */
  function indexLibrary() {
    const byName = new Map();
    for (const t of library) {
      if (t.make || !t.key) continue;
      const name = norm(t.key.slice(0, t.key.lastIndexOf(':')));
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push({ t, rel: norm(t.file && t.file.webkitRelativePath) });
    }
    return byName;
  }
  function findSong(byName, path) {
    const p = norm(path), all = byName.get(base(p)); if (!all) return null;
    const exact = all.find(x => x.rel && ('/' + x.rel).endsWith('/' + p.replace(/^\//, '')));
    return (exact || all[0]).t;
  }
  const fromRb = t => { const s = store.get('t3:' + t.key); return !!(s && s.rb); };
  function applyDb() {
    const byName = indexLibrary(); let n = 0;
    for (const r of st.tracks) {
      const t = findSong(byName, r.path); if (!t) continue; n++;
      if (fromRb(t)) continue;
      if (r.title) t.name = (r.artist ? r.artist + ' - ' : '') + r.title;
      if (r.bpm >= 30 && r.bpm <= 400 && !t.srGrid) t.bpm = t.rbBpm = r.bpm;
    }
    return n;
  }

  /* put grid and cues where the deck already looks for them ('t3:' + key). rekordbox data and cues set on the phone win. */
  function applyCues(t, a) {
    const s = store.get('t3:' + t.key), g = a.grid, hot = a.hot;
    if (s && s.rb) return;
    const ours = { cue: hot[0] != null ? hot[0] : g ? g.first : 0, hot: hot.slice(), bpm: g ? g.bpm : 0, first: g ? g.first : 0, grid: 2, sr: 1 };
    let next;
    if (!s || s.sr) next = ours;
    else if (!st.done.has(t.key)) next = { cue: s.cue || ours.cue, hot: hot.map((h, i) => s.hot && s.hot[i] != null ? s.hot[i] : h), bpm: s.bpm || ours.bpm, first: s.bpm ? s.first : ours.first, grid: 2 };
    st.done.add(t.key);
    if (!next || JSON.stringify(s) === JSON.stringify(next)) return;
    store.set('t3:' + t.key, next);
    for (const d of decks) { /* already on a deck: update it in place */
      if (d.key !== t.key || !d.len) continue;
      const atCue = !d.playing && Math.abs(d.curPos() - d.cue) < d.sr * 0.03;
      d.cue = next.cue * d.sr; d.hot = next.hot.map(h => h == null ? null : h * d.sr);
      if (next.bpm) { d.bpm = next.bpm; d.first = next.first; }
      if (atCue) d.seek(d.cue);
      lastSig = ''; d.ui();
    }
  }
  /* the tags of the songs just picked; returns how many carried a Serato grid or cues */
  async function readSongs(files) {
    let cued = 0, n = 0;
    for (const f of files) {
      const key = f.name + ':' + f.size, t = library.find(x => x.key === key);
      if (!t) continue;
      const a = await readTags(f);
      if (a.title && !fromRb(t)) t.name = (a.artist ? a.artist + ' - ' : '') + a.title;
      if (a.bpm && !fromRb(t)) t.bpm = t.rbBpm = a.bpm;
      t.srGrid = !!a.grid;
      if (a.serato) { applyCues(t, a); cued++; }
      if (++n % 25 === 0) { renderList(); await pause(); }
    }
    return cued;
  }
  async function readLibrary(files) {
    const dbs = files.filter(f => isDb(f.name)).sort((a, b) => b.lastModified - a.lastModified);
    const crates = files.filter(f => isCrate(f.name)).slice(0, 2000);
    let bad = 0, got = false;
    for (const f of dbs) {
      try {
        if (f.size > MAX_DB) throw new Error('too big');
        const b = await read(f, 0, f.size); if (ascii(b, 0, 4) !== 'vrsn') throw new Error('not a Serato database');
        st.tracks = tracksIn(b); got = true; break;
      } catch (e) { console.warn('database V2', e); bad++; }
    }
    let n = 0;
    for (const f of crates) {
      try {
        if (f.size > MAX_TAG * 4) throw new Error('too big');
        const b = await read(f, 0, f.size); if (ascii(b, 0, 4) !== 'vrsn') throw new Error('not a crate');
        const c = { name: crateName(f.name), paths: tracksIn(b, 20000).map(r => r.path) };
        const i = st.crates.findIndex(x => x.name === c.name); if (i < 0) st.crates.push(c); else st.crates[i] = c;
        got = true;
      } catch (e) { console.warn('crate', f.name, e); bad++; }
      if (++n % 50 === 0) await pause();
    }
    if (crates.length) { st.crates.sort((a, b) => a.name.localeCompare(b.name)); pick = -1; }
    return { got, bad };
  }

  /* called with every pick; true when it held Serato library files (so app.js does not complain about them) */
  function take(files) {
    const all = [...files].filter(f => !f.name.startsWith('._'));
    const ours = all.some(f => isDb(f.name) || isCrate(f.name)), songs = all.filter(isAudio);
    if (ours) toast('Reading Serato library…', 30000);
    job = job.then(async () => {
      const got = ours ? await readLibrary(all) : null, cued = await readSongs(songs), matched = applyDb();
      if (got || songs.length) { lastSig = ''; renderList(); }
      if (got || cued) keep();
      if (got && got.got) toast(matched || cued ? `Serato: ${st.crates.length} crates, ${matched || songs.length} songs matched, ${cued} with grid or cues.` : `Serato: ${st.crates.length} crates, ${st.tracks.length || new Set(st.crates.flatMap(c => c.paths)).size} songs listed. Now add the songs from the stick.`, 5500);
      else if (got) toast('Could not read those Serato files.', 4500);
      else if (cued && songs.length > 1) toast(`${songs.length} songs added, ${cued} with Serato grid or cues.`, 3500);
    }).catch(e => { console.error(e); toast('Serato import failed.', 4000); });
    return ours;
  }
  async function restore() {
    try {
      const s = await db('readonly', q => q.get('state'));
      if (s) { if (!st.tracks.length && !st.crates.length) { st.tracks = s.tracks || []; st.crates = s.crates || []; } for (const k of s.done || []) st.done.add(k); }
      if (st.tracks.length || st.crates.length) { applyDb(); renderList(); }
    } catch (e) { console.warn('Serato data not kept here', e); }
  }

  /* ---- the library list ---- */
  function panel(list) {
    if (!st.crates.length) return;
    const row = el('div', 'row', list), sel = el('select', '', row);
    sel.style.cssText = 'flex:1;min-width:0;font-size:16px;padding:6px;background:#14161a;color:#e8e6e1;border:1px solid #353a44;border-radius:5px';
    sel.setAttribute('aria-label', 'Serato crate');
    el('option', '', sel, 'Serato: all songs').value = '-1';
    st.crates.forEach((c, i) => { el('option', '', sel, `${c.name} (${c.paths.length})`).value = i; });
    sel.value = String(pick);
    sel.addEventListener('change', () => { pick = +sel.value; renderList(); });
  }
  /* rows to show: everything, or the chosen crate in its own order. Songs not yet picked are listed below it. */
  function filter(rows) {
    const c = st.crates[pick]; missing = []; if (!c) return rows;
    const byName = indexLibrary(), shown = new Set(rows), out = new Set();
    for (const p of c.paths) { const t = findSong(byName, p); if (!t) missing.push(p); else if (shown.has(t)) out.add(t); }
    return [...out];
  }
  function after(list) {
    if (!missing.length) return;
    el('div', 'hint', list, `${missing.length} not added yet. Tap "Add songs" and pick these from the stick:`);
    for (const p of missing.slice(0, 100)) { const row = el('div', 'row played', list); el('div', 'n', row, base(p)); el('div', 'm', row, p.slice(0, p.lastIndexOf('/'))); }
  }
  return { take, restore, panel, filter, after, readTags, tracksIn, state: st, idle: () => job };
})();
if (typeof module !== 'undefined') module.exports = SR;
