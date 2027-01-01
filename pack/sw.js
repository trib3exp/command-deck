/* TRIB3 Backpack offline worker. Scope = this folder only. Saved copy first (opens instantly with no signal); a new version installs in the background when online. */
const V = "pack-5afef3da65", FONT = "https://fonts.googleapis.com/css2?family=Pixelify+Sans:wght@400;600;700&family=IBM+Plex+Sans:wght@400;500;600&display=swap";
const FILES = ["./", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png", "arcade/", "t3/", "t3/app.js", "t3/display.js", "t3/engine.js", "t3/fonts/barlow-sc-600.woff2", "t3/icon.png", "t3/img/cap_h.webp", "t3/img/cap_v.webp", "t3/img/chassis_land.webp", "t3/img/chassis_up.webp", "t3/img/deck_a.webp", "t3/img/deck_b.webp", "t3/img/grain.webp", "t3/img/hero.webp", "t3/img/jog.webp", "t3/img/knob.webp", "t3/img/mixer.webp", "t3/img/mixer_up.webp", "t3/img/xf.webp", "t3/pcm.js", "t3/rekordbox.js", "t3/serato.js", "t3/skin.js"];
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
  for (const k of await caches.keys()) if (k.startsWith("pack-") && k !== V) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", e => {
  const q = e.request; if (q.method !== "GET") return;
  const u = new URL(q.url), font = u.hostname === "fonts.googleapis.com" || u.hostname === "fonts.gstatic.com";
  if (!font && !u.href.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const c = await caches.open(V);
    return (await c.match(q, { ignoreVary: true, ignoreSearch: !font })) || fetch(q);
  })());
});
