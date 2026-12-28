// Vite supplies the exact public shell allowlist and a build-specific cache name.
const files = new Set(SHELL_FILES);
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
    })(),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("dpfe-shell-") && name !== SHELL_CACHE)
          await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  const path = url.pathname;
  if (!files.has(path)) return;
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
