// Keeps the app and every game's data available offline. Saved copies are used
// straight away and refreshed in the background, so changes show on the next visit.
const SHELL_CACHE = 'tracker-shell-v2';
const IMAGE_CACHE = 'tracker-images-v1';
const SHELL = ['./', './index.html', './app.css', './app.js', './engine.js', './images.js', './progress.js', './manifest.json', './icon.svg', './letters.html', './customers.html', './games/index.json'];

async function saveEverything() {
  const cache = await caches.open(SHELL_CACHE);
  const get = async path => {
    const res = await fetch(path, { cache: 'no-cache' });
    if (!res.ok) throw new Error(path);
    await cache.put(path, res.clone());
    return res;
  };
  await Promise.all(SHELL.map(get));
  const { games } = await (await cache.match('./games/index.json')).json();
  await Promise.all(games.map(async id => {
    const game = await (await get(`./games/${id}/game.json`)).json();
    const files = [...game.lists.map(l => l.items), game.theme?.css, ...(game.theme?.files || [])].filter(Boolean);
    await Promise.all(files.map(file => get(`./games/${id}/${file}`)));
  }));
}

self.addEventListener('install', event => {
  event.waitUntil(saveEverything().then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  const old = key => key.startsWith('ar-tracker-pwa-') || (key.startsWith('tracker-') && ![SHELL_CACHE, IMAGE_CACHE].includes(key));
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(old).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const { origin, hostname } = new URL(request.url);

  if (origin === self.location.origin) {
    const fresh = fetch(request.url, { cache: 'no-cache' }).then(async res => {
      if (res.ok) await (await caches.open(SHELL_CACHE)).put(request.url, res.clone());
      return res;
    });
    event.waitUntil(fresh.catch(() => {}));
    event.respondWith(caches.open(SHELL_CACHE).then(c => c.match(request.url, { ignoreSearch: true })).then(saved => saved || fresh));
  } else if (hostname.endsWith('.fandom.com') || hostname.endsWith('.nocookie.net')) {
    event.respondWith(caches.open(IMAGE_CACHE).then(async cache => {
      const saved = await cache.match(request);
      if (saved) return saved;
      const res = await fetch(request);
      if (res.ok || res.type === 'opaque') await cache.put(request, res.clone()).catch(() => {});
      return res;
    }));
  }
});
