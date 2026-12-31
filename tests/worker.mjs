import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import worker from "../deploy/cloudflare/_worker.js";
import { webOrigin } from "../src/webOrigin.mjs";
import { splitOrigins } from "../scripts/edgeone-config.mjs";

test("EdgeOne split build requires an explicit pair of same-site HTTPS origins", () => {
  const pair = (web, api) =>
    splitOrigins({ WEB_FRONTEND_ORIGIN: web, VITE_API_BASE_URL: api });
  const web = "https://web.study.co.uk";
  const api = "https://api.study.co.uk:8010";
  assert.deepEqual(pair(web, api), { web, api });
  for (const bad of [
    undefined,
    "",
    "http://localhost",
    "https://WEB.study.co.uk",
    "https://web.study.co.uk:0",
    "https://web.study.co.uk.",
    "https://web.study.co.uk/",
    "https://web.study.co.uk/api",
    "https://web.other.co.uk",
    "https://*.study.co.uk",
    "https://user@web.study.co.uk",
    api,
    "https://api.study.co.uk",
  ]) {
    assert.throws(() => pair(bad, api));
  }
  assert.throws(() => pair(web, undefined));
  assert.throws(() => pair(web, api + "/api"));
  assert.throws(() => pair("https://a.github.io", "https://b.github.io"));
});

test("EdgeOne Git builds and prebuilt uploads use separate configurations", async (context) => {
  const cwd = mkdtempSync(join(tmpdir(), "dpfe-pages-"));
  context.after(() => rmSync(cwd, { recursive: true, force: true }));
  const read = (path) => readFileSync(join(cwd, path), "utf8");
  mkdirSync(join(cwd, "dist"));
  cpSync("src/offline-worker.js", join(cwd, "dist/offline-worker.js"));
  for (const path of ["edgeone.json", "agreement/index.html"])
    cpSync(path, join(cwd, path));
  const config = JSON.parse(read("edgeone.json"));
  assert.equal(config.installCommand, "npm ci");
  assert.equal(config.nodeVersion, "24.11.0");
  assert.equal(config.buildCommand, "npm run build:edgeone");
  assert.equal(config.outputDirectory, ".build/edgeone-split/site");
  execFileSync(process.execPath, [resolve("scripts/pages.mjs"), "edgeone"], {
    cwd,
  });
  assert.deepEqual(JSON.parse(read(".build/edgeone/edgeone.json")), {
    redirects: config.redirects,
    headers: config.headers,
    outputDirectory: "site",
  });
  const sameOrigin = ".build/edgeone/site";
  assert.match(
    read(sameOrigin + "/agreement/index.html"),
    /src="\.\/page\.js"/,
  );
  for (const pages of [false, true]) {
    const events = {};
    const deleted = [];
    let skipped = false;
    const root = pages ? sameOrigin : "dist";
    runInNewContext(read(root + "/offline-worker.js"), {
      SHELL_FILES: [],
      SHELL_CACHE: "dpfe-shell-new",
      self: {
        addEventListener: (name, handler) => (events[name] = handler),
        skipWaiting: () => (skipped = true),
        clients: { claim() {} },
      },
      caches: {
        open() {},
        keys: () => ["dpfe-shell-old", "dpfe-shell-new", "other"],
        delete: (name) => deleted.push(name),
      },
    });
    for (const name of ["install", "activate"])
      await new Promise((waitUntil) => events[name]({ waitUntil }));
    assert.equal(skipped, pages);
    assert.deepEqual(deleted, pages ? [] : ["dpfe-shell-old"]);
  }
});

test("public API root validation before normalization", () => {
  for (const value of [
    "http://example.org",
    "https://a@host",
    "https://a:b@host",
    "https://host?",
    "https://host#",
    "https://host/api/api",
    "https://host/a/..",
    "https://host//",
    "https://x:65536",
    "https://x\\a",
    "//x",
  ])
    assert.throws(() => webOrigin(value));
  assert.equal(webOrigin(), "");
  assert.equal(webOrigin("https://EXAMPLE.org/"), "https://example.org");
  assert.equal(webOrigin("http://127.0.0.1:8010"), "http://127.0.0.1:8010");
});
const env = {
  API_ORIGIN: "https://origin.example.org",
  PUBLIC_HOST: "web.example.org",
  ORIGIN_SECRET: "injected",
};
const api = "https://web.example.org/api";
test("fail closed on preview, invalid targets and loops", async (t) => {
  const spy = t.mock.method(globalThis, "fetch", () => {
    throw Error();
  });
  for (const value of [
    "",
    api.slice(0, -4),
    "http://a",
    "https://host/path",
    "https://user@host",
    "https://host#test",
    "https://host?q=1",
  ])
    assert.equal(
      (await worker.fetch(new Request(api), { ...env, API_ORIGIN: value }))
        .status,
      502,
    );
  assert.equal(
    (await worker.fetch(new Request("https://preview.pages.dev/api"), env))
      .status,
    502,
  );
  assert.equal(spy.mock.callCount(), 0);
});
test("streaming upload, duplicate queries, secrets and response headers", async (t) => {
  const suffix = "/upload?a=1&a=%2B%20";
  const bytes = new Uint8Array([0, 1, 255, 4]);
  const request = new Request(api + suffix, {
    method: "POST",
    headers: {
      "X-Origin-Secret": "external",
      "X-Forwarded-Host": "evil",
      "X-Study": "1",
      "X-Study-Client": "token",
      Authorization: "Bearer test",
      Cookie: "sid=test",
      Origin: "https://web.example.org",
      Accept: "*/*",
      "Content-Type": "application/octet-stream",
    },
    body: bytes,
  });
  let options, url;
  t.mock.method(globalThis, "fetch", async (u, init) => {
    options = init;
    url = u;
    return new Response(bytes, {
      status: 422,
      headers: [
        ["Set-Cookie", "a=1"],
        ["Set-Cookie", "b=2"],
        ["Content-Disposition", "attachment; filename=test.bin"],
      ],
    });
  });
  const r = await worker.fetch(request, env);
  assert.equal(url, env.API_ORIGIN + "/api" + suffix);
  assert.equal(options.body, request.body);
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "manual");
  assert.equal(options.headers.get("X-Origin-Secret"), "injected");
  assert.equal(options.headers.has("X-Forwarded-Host"), false);
  for (const key of [
    "origin",
    "authorization",
    "cookie",
    "x-study",
    "x-study-client",
    "accept",
    "content-type",
  ])
    assert.equal(options.headers.get(key), request.headers.get(key));
  assert.equal(r.status, 422);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.deepEqual(r.headers.getSetCookie(), ["a=1", "b=2"]);
  assert.match(r.headers.get("content-disposition"), /test.bin/);
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), bytes);
});
test("redirect confinement and timeout", async (t) => {
  let target = env.API_ORIGIN + "/api/home";
  t.mock.method(globalThis, "fetch", async () => {
    if (!target) throw new DOMException("private diagnostics", "TimeoutError");
    return Response.redirect(target, 307);
  });
  assert.equal(
    (await worker.fetch(new Request(api), env)).headers.get("location"),
    api + "/home",
  );
  target = "https://evil.example/";
  assert.equal((await worker.fetch(new Request(api), env)).status, 502);
  target = "";
  const response = await worker.fetch(new Request(api), env);
  assert.equal(response.status, 504);
  assert.doesNotMatch(await response.text(), /private/);
});
