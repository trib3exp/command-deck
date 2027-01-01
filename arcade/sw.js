/* TRIB3 Arcade offline worker. Scope = this folder only. Network first (an update wins when online), saved copy with no signal. */
const V = "arcade-a645a21751", FONT = "https://fonts.googleapis.com/css2?family=Pixelify+Sans:wght@400;600;700&family=IBM+Plex+Sans:wght@400;500;600&display=swap";
const FILES = ["./", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png"];
self.addEventListener("install", e => e.waitUntil((async () => {
  const c = await caches.open(V);
  await c.addAll(FILES.map(f => new Request(f, { cache: "no-cache" })));
  try {
    const css = await fetch(FONT);
    await c.put(FONT, css.clone());
    const urls = [...(await css.text()).matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map(m => m[1]);
    await Promise.allSettled(urls.map(u => c.add(u)));
  } catch (x) {} /* fonts are optional: system fonts stand in */
  await self.skipWaiting();
})()));
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("arcade-") && k !== V) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", e => {
  const q = e.request; if (q.method !== "GET") return;
  const u = new URL(q.url), font = u.hostname === "fonts.googleapis.com" || u.hostname === "fonts.gstatic.com";
  if (!font && !u.href.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const c = await caches.open(V), key = q.mode === "navigate" ? new URL("./", self.registration.scope).href : q;
    const hit = await c.match(key, { ignoreVary: true, ignoreSearch: !font });
    if (font && hit) return hit;
    const net = fetch(q).then(r => { if (r.ok || r.type === "opaque") c.put(key, r.clone()); return r }).catch(() => null);
    if (!hit) return (await net) || Response.error();
    return (await Promise.race([net, new Promise(r => setTimeout(r, 3000))])) || hit;
  })());
});
