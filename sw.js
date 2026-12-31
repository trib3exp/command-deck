/* TRIB3 command deck offline worker (Dec 26). Scope = this folder only.
   Caches the (already encrypted) deck page, the saved briefing, fonts and the encrypted offline pack so the whole ship opens with no signal.
   Network first for the deck (an update wins whenever there is a signal); cache when offline. Guest and team pages are never touched.
   Kill switch: open the site with ?nosw (unregisters and clears), or replace this file with the stub in offline/ROLLBACK.md. */
const V = "deck-shell-v1", D = "deck-data-v1";
const SCOPE = new URL(self.registration.scope).pathname;
const rel = u => u.pathname.startsWith(SCOPE) ? u.pathname.slice(SCOPE.length) : null;
const KEY = p => new Request(new URL(p, self.registration.scope).href);
const FONT = h => h === "fonts.googleapis.com" || h === "fonts.gstatic.com";
const timeout = (ms, v) => new Promise(r => setTimeout(() => r(v), ms));

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(V);
    await Promise.allSettled(["index.html", "manifest.webmanifest", "icon-180.png", "icon-192.png"].map(p => c.add(new Request(p, { cache: "no-cache" }))));
    self.skipWaiting();
  })());
});
self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (/^deck-/.test(k) && k !== V && k !== D) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function netFirst(req, cacheName, key, ms) {
  const c = await caches.open(cacheName);
  const net = fetch(new Request(req.url, { cache: "no-cache", credentials: "same-origin" })).then(r => { if (r && r.ok) c.put(key || req, r.clone()); return r }).catch(() => null);
  const first = await Promise.race([net, timeout(ms || 6000, "t")]);
  if (first && first !== "t" && first.ok) return first;
  const hit = await c.match(key || req, { ignoreSearch: !!key });
  if (hit) { const h = new Headers(hit.headers); h.set("x-from-cache", "1"); return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers: h }) }
  const late = await net;
  return late || new Response("Offline and not saved yet. Open the deck once with a signal, then it works offline.", { status: 503, headers: { "content-type": "text/plain" } });
}
async function cacheFirst(req, cacheName) {
  const c = await caches.open(cacheName), hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req); if (r && r.ok) c.put(req, r.clone()); return r;
}
async function swr(req) {
  const c = await caches.open(V), hit = await c.match(req);
  const net = fetch(req).then(r => { if (r && (r.ok || r.type === "opaque")) c.put(req, r.clone()); return r }).catch(() => null);
  return hit || (await net) || Response.error();
}

self.addEventListener("fetch", e => {
  const q = e.request; if (q.method !== "GET") return;
  const u = new URL(q.url);
  if (FONT(u.hostname)) return e.respondWith(swr(q));
  if (u.origin !== location.origin) return;
  if (/\/(vault|older)\//.test(u.pathname)) return; // vault page has its own worker and caches
  const p = rel(u); if (p === null) return;
  if (q.mode === "navigate" && (p === "" || p === "index.html")) return e.respondWith(netFirst(q, V, KEY("index.html"), 3500));
  if (p === "manifest.webmanifest" || /^icon-\d+\.png$/.test(p)) return e.respondWith(netFirst(q, V, null, 4000));
  if (p === "build.json" || p === "crew-live.json") return e.respondWith(netFirst(q, D, KEY(p), 4000));
  if (p.startsWith("offline/")) return e.respondWith(netFirst(q, D, KEY(p), 6000));
  if (p === "briefings/manifest.json" || p === "tour/manifest.json") return e.respondWith(netFirst(q, D, KEY(p), 5000));
  if (p.startsWith("briefings/") || p.startsWith("tour/")) return e.respondWith(cacheFirst(q, D));
});

/* z44 optional brief video: "videoinfo" = size + saved?, "video" = download it. Never part of the automatic save. */
async function vidDay() { const r = await fetch(new Request("briefings/manifest.json", { cache: "no-cache" })); if (!r.ok) return null; const j = await r.json(); return (j.days || []).filter(d => d.mp4 || d.pdf).slice(-1)[0] || null }
self.addEventListener("message", e => {
  const m = e.data || {}; if (m.type !== "videoinfo" && m.type !== "video") return; const port = e.ports && e.ports[0];
  e.waitUntil((async () => { const out = { type: m.type, have: false, bytes: 0, err: "" };
    try { const day = await vidDay(); const names = day ? ["mp4", "clips"].map(k => day[k]).filter(Boolean) : []; const c = await caches.open(D);
      let have = names.length > 0;
      for (const n of names) { const kk = KEY("briefings/" + n); const hit = await c.match(kk); if (hit) { out.bytes += +(hit.headers.get("content-length") || 0) || (await hit.clone().arrayBuffer()).byteLength; continue } have = false;
        if (m.type === "videoinfo") { try { const h = await fetch(new Request("briefings/" + n, { headers: { Range: "bytes=0-0" }, cache: "no-cache" })); const cr = /\/(\d+)\s*$/.exec(h.headers.get("content-range") || ""); out.bytes += cr ? +cr[1] : (+(h.headers.get("content-length") || 0) > 1 ? +h.headers.get("content-length") : 0); try { h.body && h.body.cancel() } catch (y) {} } catch (x) {} }
        else { const r = await fetch(new Request("briefings/" + n, { cache: "no-cache" })); if (!r.ok) throw new Error(n + " " + r.status); const b = await r.clone().arrayBuffer(); out.bytes += b.byteLength; await c.put(kk, r) } }
      out.have = m.type === "video" ? true : have; out.names = names.length;
    } catch (x) { out.err = String(x && x.message || x) }
    try { port && port.postMessage(out) } catch (x) {} })())
});
/* "Save latest now": page asks, worker re-downloads everything the ship needs and replies with sizes. */
self.addEventListener("message", e => {
  const m = e.data || {}; if (m.type !== "save") return;
  const port = e.ports && e.ports[0];
  e.waitUntil((async () => {
    const out = { type: "saved", t: Date.now(), bytes: 0, files: 0, err: [] };
    const say = s => { try { port && port.postMessage({ type: "step", s }) } catch (x) {} };
    const put = async (cn, url, key, opts) => {
      try {
        const r = await fetch(new Request(url, Object.assign({ cache: m.force ? "reload" : "no-cache" }, opts || {})));
        if (!r.ok && r.type !== "opaque") throw new Error(url + " " + r.status);
        const c = await caches.open(cn); const b = await r.clone().arrayBuffer(); out.bytes += b.byteLength; out.files++;
        await c.put(key || url, r); return b;
      } catch (x) { out.err.push(String(url).slice(-48) + ": " + (x && x.message || x)); return null }
    };
    /* efficiency: the 10 MB deck and the briefing are only fetched again when the build id changed (or the person pressed Save latest now) */
    let same = false, stamp = "";
    try { const dc = await caches.open(D), old = await dc.match(KEY("build.json")), had = await (await caches.open(V)).match(KEY("index.html"));
      const nb = await fetch(new Request("build.json", { cache: "reload" })); if (nb.ok) { stamp = await nb.clone().text(); const got = await dc.match(KEY("saved-build")); same = !!(old && had && got && (await got.text()) === stamp && !m.force); await dc.put(KEY("build.json"), nb); out.bytes += stamp.length; out.files++ } } catch (x) {}
    out.skipped = same;
    if (!same) { say("The ship"); if ((await put(V, "index.html", KEY("index.html"))) && stamp) await (await caches.open(D)).put(KEY("saved-build"), new Response(stamp)) }
    await put(V, "manifest.webmanifest"); await put(V, "icon-192.png"); await put(V, "icon-180.png");
    say("Your lists and briefing");
    await put(D, "offline/pack.meta.json", KEY("offline/pack.meta.json")); await put(D, "offline/pack.enc", KEY("offline/pack.enc"));
    await put(D, "offline/essentials.pdf", KEY("offline/essentials.pdf"));
    await put(D, "crew-live.json", KEY("crew-live.json"));
    const bm = await put(D, "briefings/manifest.json", KEY("briefings/manifest.json"));
    if (bm) { try {
      const j = JSON.parse(new TextDecoder().decode(bm)), day = (j.days || []).filter(d => d.mp4 || d.pdf).slice(-1)[0];
      if (day) for (const k of ["mp4", "pdf", "clips"]) if (day[k]) { if (k !== "pdf" && !m.video) continue; const kk = KEY("briefings/" + day[k]); if (await (await caches.open(D)).match(kk)) continue; say("Latest briefing " + k); await put(D, "briefings/" + day[k], kk) }
      const c = await caches.open(D); for (const r of await c.keys()) { const n = rel(new URL(r.url)); if (n && /^briefings\/.+\.enc$/.test(n) && !(day && Object.values(day).includes(n.slice(10)))) await c.delete(r) }
    } catch (x) { out.err.push("briefing: " + x.message) } }
    const tm = await put(D, "tour/manifest.json", KEY("tour/manifest.json"));
    if (tm) { try { const j = JSON.parse(new TextDecoder().decode(tm)); const names = (j.segs || j.files || j.clips || []).map(s => typeof s === "string" ? s : s.f || s.file || s.name).filter(Boolean);
      for (const n of names) { const kk = KEY("tour/" + n); if (await (await caches.open(D)).match(kk)) continue; await put(D, "tour/" + n, kk) } } catch (x) {} }
    say("Fonts");
    for (const href of (m.fonts || []).slice(0, 4)) {
      try { const r = await fetch(href, { mode: "cors" }); const css = await r.clone().text(); const c = await caches.open(V); await c.put(href, r);
        for (const f of new Set((css.match(/https:\/\/fonts\.gstatic\.com[^)'"\s]+/g) || []))) { const fr = await fetch(f, { mode: "cors" }); if (fr.ok) { out.bytes += (await fr.clone().arrayBuffer()).byteLength; await c.put(f, fr) } }
      } catch (x) { out.err.push("font: " + x.message) }
    }
    try { port && port.postMessage(out) } catch (x) {}
    const all = await self.clients.matchAll(); all.forEach(c => c.postMessage(out));
  })());
});
