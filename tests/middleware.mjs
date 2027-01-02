import assert from "node:assert/strict";
import test from "node:test";
import { config, middleware } from "../middleware.js";

const secret = "a".repeat(64);
const env = {
  DPFE_PUBLIC_HOST: "exam.f1shyu.com",
  DPFE_API_ORIGIN: "https://192.0.2.10",
  DPFE_ORIGIN_SECRET: secret,
};

const next = () => new Response("static");

test("matches only the same-origin API paths", () => {
  assert.deepEqual(config.matcher, ["/api", "/api/:path*"]);
});

test("fails closed when the production origin is not configured", async () => {
  const response = await middleware({
    request: new Request("https://exam.f1shyu.com/api/health"),
    env: { DPFE_PUBLIC_HOST: env.DPFE_PUBLIC_HOST },
    next,
  });
  assert.equal(response.status, 503);
  assert.equal(await response.text(), '{"detail":"API unavailable"}');
});

test("passes API method, query, credentials and streaming body to the origin", async (t) => {
  const body = new Uint8Array([0, 1, 255, 4]);
  const request = new Request(
    "https://exam.f1shyu.com/api/upload?a=1&a=%2B%20",
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: "Bearer test",
        Cookie: "sid=test",
        Origin: "https://exam.f1shyu.com",
        "Content-Type": "application/octet-stream",
        "X-Study": "1",
        "X-Study-Client": "token",
      },
      body,
    },
  );
  let target;
  let options;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    target = url;
    options = init;
    return new Response(body, {
      status: 200,
      headers: [["Content-Type", "application/octet-stream"]],
    });
  });

  const response = await middleware({
    request,
    env,
    next,
    clientIp: "198.51.100.7",
  });
  assert.equal(target, "https://192.0.2.10/api/upload?a=1&a=%2B%20");
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "manual");
  assert.equal(options.body, request.body);
  assert.equal(options.headers.get("Cookie"), "sid=test");
  assert.equal(options.headers.get("Authorization"), "Bearer test");
  assert.equal(options.headers.get("X-Study"), "1");
  assert.equal(options.headers.get("X-DPFE-Client-IP"), "198.51.100.7");
  assert.equal(options.headers.get("X-Origin-Secret"), secret);
  assert.equal(options.headers.get("Accept-Encoding"), "identity");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), body);
});

test("non-API paths and foreign hosts never reach the backend", async (t) => {
  const spy = t.mock.method(globalThis, "fetch", () => assert.fail());
  for (const path of ["/", "/admin", "/apiary", "/api/%2e%2e/assets/x.js"]) {
    const r = await middleware({
      request: new Request("https://exam.f1shyu.com" + path),
      env,
      next,
    });
    assert.equal(await r.text(), "static");
  }
  for (const url of [
    "https://preview.example/api",
    "http://exam.f1shyu.com/api/home",
  ]) {
    const r = await middleware({ request: new Request(url), env, next });
    assert.equal(r.status, 403);
  }
  for (const value of [
    "http://192.0.2.10",
    "https://192.0.2.10/",
    "https://192.0.2.10@evil.test",
    "https://192.0.2.10?x=",
    "https://192.0.2.10:123",
  ]) {
    const r = await middleware({
      request: new Request("https://exam.f1shyu.com/api"),
      env: { ...env, DPFE_API_ORIGIN: value },
      next,
    });
    assert.equal(r.status, 503);
  }
  assert.equal(spy.mock.callCount(), 0);
});

test("App preflight and token login remain credentialless", async (t) => {
  const origin = "capacitor://localhost";
  const requested = "authorization,content-type,x-study,x-study-client";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, env.DPFE_API_ORIGIN + "/api/auth/token/login");
    assert.equal(init.headers.get("Origin"), origin);
    assert.equal(init.headers.has("Cookie"), false);
    if (init.method === "OPTIONS") {
      assert.equal(init.headers.get("Access-Control-Request-Method"), "POST");
      assert.equal(
        init.headers.get("Access-Control-Request-Headers"),
        requested,
      );
    } else assert.equal(init.headers.get("X-Study-Client"), "token");
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": requested,
      },
    });
  });
  for (const method of ["OPTIONS", "POST"]) {
    const headers =
      method === "OPTIONS"
        ? {
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": requested,
          }
        : { "X-Study": "1", "X-Study-Client": "token" };
    const request = new Request(
      "https://exam.f1shyu.com/api/auth/token/login",
      { method, headers: { Origin: origin, ...headers } },
    );
    const r = await middleware({ request, env, next });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*");
    assert.equal(r.headers.get("Access-Control-Allow-Headers"), requested);
    assert.equal(r.headers.has("Access-Control-Allow-Credentials"), false);
  }
});

test("streams SSE without waiting for completion, preserves separate cookies and cancellation", async (t) => {
  const cookies = [
    "loggedout=; Max-Age=0",
    "sid=test; HttpOnly; Secure; SameSite=Lax",
  ];
  let cancelled = false;
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode(": connected\n\n"));
    },
    cancel() {
      cancelled = true;
    },
  });
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(stream, {
        headers: [
          ...cookies.map((c) => ["Set-Cookie", c]),
          ["Content-Type", "text/event-stream"],
          ["X-Middleware-Next", "1"],
          ["X-Middleware-Rewrite", "https://bad.test"],
          ["X-Origin-Secret", secret],
        ],
      }),
  );
  const r = await middleware({
    request: new Request("https://exam.f1shyu.com/api/ai/test"),
    env,
    next,
  });
  assert.equal(r.headers.get("Content-Type"), "text/event-stream");
  assert.deepEqual(r.headers.getSetCookie(), cookies);
  for (const key of [
    "X-Middleware-Next",
    "X-Middleware-Rewrite",
    "X-Origin-Secret",
  ])
    assert.equal(r.headers.has(key), false);
  const reader = r.body.getReader();
  assert.equal(
    new TextDecoder().decode((await reader.read()).value),
    ": connected\n\n",
  );
  await reader.cancel();
  assert.ok(cancelled);
});

test("does not expose origin redirects or accept a loop", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.redirect("https://192.0.2.10/login", 307),
  );
  const redirect = await middleware({
    request: new Request("https://exam.f1shyu.com/api/auth/login"),
    env,
    next,
  });
  assert.equal(redirect.status, 502);

  const loop = await middleware({
    request: new Request("https://exam.f1shyu.com/api/health"),
    env: { ...env, DPFE_API_ORIGIN: "https://exam.f1shyu.com" },
    next,
  });
  assert.equal(loop.status, 503);
});
