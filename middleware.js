// Makers runs this on the edge, never in the Vite or Capacitor bundle.
export const config = {
  matcher: ["/api", "/api/:path*"],
};

const requestHeaders = [
  "accept",
  "authorization",
  "cookie",
  "content-type",
  "origin",
  "x-study",
  "x-study-client",
  "content-length",
  "range",
  "if-range",
  "access-control-request-method",
  "access-control-request-headers",
];

function failure(status) {
  return new Response('{"detail":"API unavailable"}', {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export async function middleware({ request, env, next, clientIp }) {
  const url = new URL(request.url);
  if (url.pathname !== "/api" && !url.pathname.startsWith("/api/"))
    return next();
  const {
    DPFE_PUBLIC_HOST: host,
    DPFE_API_ORIGIN: origin,
    DPFE_ORIGIN_SECRET: secret,
  } = env ?? {};
  if (!host || !origin || !secret) return failure(503);
  if (url.protocol !== "https:" || url.host !== host) return failure(403);

  try {
    if (
      !/^https:\/\/(?:\d{1,3}\.){3}\d{1,3}$/.test(origin) ||
      new URL(origin).origin !== origin ||
      url.origin === origin ||
      !/^[0-9a-f]{64}$/.test(secret)
    )
      return failure(503);

    const headers = new Headers();
    for (const name of requestHeaders) {
      if (request.headers.has(name))
        headers.set(name, request.headers.get(name));
    }
    if (clientIp && /^[0-9a-f:.]{2,45}$/i.test(clientIp))
      headers.set("X-DPFE-Client-IP", clientIp);
    headers.set("X-Origin-Secret", secret);
    headers.set("Accept-Encoding", "identity");
    // Makers limits buffered body readers. Keep uploads and SSE as streams.
    const upstream = await fetch(origin + url.pathname + url.search, {
      method: request.method,
      headers,
      body: request.body,
      redirect: "manual",
      signal: request.signal,
      eo: { timeoutSetting: { connectTimeout: 10000, readTimeout: 120000 } },
    });
    // Both clients refuse API redirects; never expose a private upstream Location.
    if (
      upstream.status >= 300 &&
      upstream.status < 400 &&
      upstream.status !== 304
    ) {
      await upstream.body?.cancel();
      return failure(502);
    }
    const responseHeaders = new Headers(upstream.headers);
    const setCookies = upstream.headers.getSetCookie?.();
    for (const name of [...responseHeaders.keys()]) {
      if (
        /^(?:x-middleware-|x-origin-secret$|location$|connection$|transfer-encoding$)/i.test(
          name,
        )
      ) {
        responseHeaders.delete(name);
      }
    }
    if (setCookies?.length) {
      responseHeaders.delete("set-cookie");
      for (const cookie of setCookies)
        responseHeaders.append("Set-Cookie", cookie);
    }
    responseHeaders.set("Cache-Control", "no-store");
    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (error) {
    return failure(/timeout/i.test(String(error)) ? 504 : 502);
  }
}
