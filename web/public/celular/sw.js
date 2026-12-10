/* Service worker do app do comboio: guarda as telas para abrir sem internet.
   A API (/api/) nunca é guardada: os lançamentos ficam na fila do IndexedDB, não aqui. */
const VERSAO = 'comboio-v2';
const BASICO = ['/celular/', '/celular/manifest.webmanifest', '/celular/icone-192.png', '/icone.svg'];

/** Guarda a página e os arquivos que ela usa (JS/CSS com hash), lidos do próprio HTML. */
async function guardarTela(cache, resposta) {
  const html = await resposta.clone().text();
  await cache.put('/celular/', resposta);
  const arquivos = [...new Set(html.match(/\/assets\/[^"'\s>]+/g) || [])];
  await Promise.all(arquivos.map(async (a) => { if (!(await cache.match(a))) await cache.add(a); }));
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSAO);
    await c.addAll(BASICO.filter((u) => u !== '/celular/'));
    await guardarTela(c, await fetch('/celular/', { cache: 'no-store' }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((nomes) => Promise.all(nomes.filter((n) => n.startsWith('comboio-') && n !== VERSAO).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Página: tenta a rede (versão nova), sem rede usa a guardada
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((r) => {
      if (r.ok) { const copia = r.clone(); e.waitUntil(caches.open(VERSAO).then((c) => guardarTela(c, copia)).catch(() => {})); }
      return r;
    }).catch(() => caches.match('/celular/')));
    return;
  }
  // Arquivos com hash no nome (/assets/...) nunca mudam: cache primeiro
  e.respondWith(caches.match(req).then((achado) => achado || fetch(req).then((r) => {
    if (r.ok && (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/celular/') || url.pathname === '/icone.svg')) {
      const copia = r.clone();
      caches.open(VERSAO).then((c) => c.put(req, copia));
    }
    return r;
  })));
});
