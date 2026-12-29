// Vite supplies the exact public shell allowlist and a build-specific cache name.
const files = new Set(SHELL_FILES);
const pagesBuild = typeof PAGES_BUILD !== "undefined";
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // Cache optional math and syntax assets on first use instead of every install.
      const paths = [...files].filter(
        (path) =>
          !/^\/assets\/(?:formula|katex|code|rehype-highlight|mathPlugins|KaTeX_.*)-/.test(
            path,
          ),
      );
      // The self-hosted API shares a small connection pool with static files.
      for (let i = 0; i < paths.length; i += 4) {
        await cache.addAll(paths.slice(i, i + 4));
      }
      // Only switch after every essential asset and the matching HTML are ready.
      if (pagesBuild) await self.skipWaiting();
    })(),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const previous = (await caches.keys()).filter(
        (name) => name.startsWith("dpfe-shell-") && name !== SHELL_CACHE,
      );
      if (pagesBuild) previous.pop();
      for (const name of previous) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  const path = url.pathname;
  if (!files.has(path)) {
    // An already open tab may still request a previous build's hashed chunk.
    if (pagesBuild && path.startsWith("/assets/"))
      event.respondWith(
        (async () => {
          for (const name of await caches.keys()) {
            if (!name.startsWith("dpfe-shell-") || name === SHELL_CACHE)
              continue;
            const saved = await caches.match(path, { cacheName: name });
            if (saved) return saved;
          }
          return fetch(request);
        })(),
      );
    return;
  }
  event.respondWith(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      const saved = await cache.match(path);
      if (!saved) {
        const response = await fetch(request);
        if (response.ok)
          await cache.put(path, response.clone()).catch(() => {});
        return response;
      }
      if (path.startsWith("/assets/")) return saved;
      try {
        const response = await fetch(request);
        return response.status >= 500 ? saved : response;
      } catch {
        return saved;
      }
    })(),
  );
});
