const V='t3-12',FILES=["./", "manifest.webmanifest", "icon.png", "app.js?v=12", "engine.js?v=12", "skin.js?v=12", "display.js?v=12", "rekordbox.js?v=12", "serato.js?v=12", "pcm.js?v=12", "img/cap_h.webp", "img/cap_v.webp", "img/chassis_land.webp", "img/chassis_up.webp", "img/deck_a.webp", "img/deck_b.webp", "img/jog.webp", "img/grain.webp", "img/hero.webp", "img/knob.webp", "img/mixer.webp", "img/mixer_up.webp", "img/xf.webp", "fonts/barlow-sc-600.woff2"];
self.addEventListener('install',e=>e.waitUntil(caches.open(V).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'no-cache'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('t3-')&&x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const q=e.request;if(q.method!=='GET'||!q.url.startsWith(self.registration.scope))return;
e.respondWith(caches.open(V).then(async c=>{const nav=q.mode==='navigate',key=nav?new URL('./',self.registration.scope).href:q;
const net=fetch(q).then(r=>{if(r.ok)c.put(key,r.clone());return r}).catch(()=>null);
const hit=await c.match(key,{ignoreVary:true,ignoreSearch:nav});if(!hit)return(await net)||Response.error();
return(await Promise.race([net,new Promise(r=>setTimeout(r,3000))]))||hit}))});
