// Cloudflare Pages advanced mode. Keep the body streaming in both directions.
const failure = (status) =>
  Response.json(
    { detail: status === 504 ? "API timeout" : "API unavailable" },
    { status, headers: { "Cache-Control": "no-store" } },
  );

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/"))
      return env.ASSETS.fetch(request);
    try {
      if (
        url.host !== env.PUBLIC_HOST ||
        !/^https:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i.test(env.API_ORIGIN)
      )
        return failure(502);
      const origin = new URL(env.API_ORIGIN);
      if (origin.hostname === url.hostname) return failure(502);
      const headers = new Headers();
      for (const key of [
        "accept",
        "authorization",
        "cookie",
        "content-type",
        "origin",
        "x-study",
        "x-study-client",
        "access-control-request-method",
        "access-control-request-headers",
      ]) {
        if (request.headers.has(key))
          headers.set(key, request.headers.get(key));
      }
      if (env.ORIGIN_SECRET) headers.set("X-Origin-Secret", env.ORIGIN_SECRET);
      const upstream = await fetch(origin.origin + url.pathname + url.search, {
        method: request.method,
        headers,
        body: request.body,
        redirect: "manual",
        signal: request.signal,
        cache: "no-store",
      });
      const response = new Response(upstream.body, upstream);
      response.headers.set("Cache-Control", "no-store");
      const location = response.headers.get("location");
      if (location) {
        const target = new URL(
          location,
          origin.origin + url.pathname + url.search,
        );
        if (![origin.origin, url.origin].includes(target.origin)) {
          await response.body?.cancel();
          return failure(502);
        }
        response.headers.set(
          "Location",
          url.origin + target.pathname + target.search + target.hash,
        );
      }
      return response;
    } catch (error) {
      return failure(error.name === "TimeoutError" ? 504 : 502);
    }
  },
};
