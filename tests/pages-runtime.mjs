import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const hash = (b) =>
  createHash("sha256").update(new Uint8Array(b)).digest("hex");
let outbound;
const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    compatibilityDate: "2025-10-01",
    script: readFileSync(".build/cloudflare/site/_worker.js", "utf8"),
    bindings: {
      PUBLIC_HOST: "web.example.org",
      API_ORIGIN: "https://origin.example.org",
      ORIGIN_SECRET: "injected",
    },
    outboundService: async (req) => {
      const body = await req.arrayBuffer();
      outbound = {
        url: req.url,
        headers: req.headers,
        method: req.method,
        size: body.byteLength,
      };
      return new Response(req.method === "OPTIONS" ? null : body, {
        status: req.method === "OPTIONS" ? 204 : 201,
        headers: [
          ["Set-Cookie", "sid=a; HttpOnly; Secure"],
          ["Set-Cookie", "loggedout=; Max-Age=0"],
          ["Content-Disposition", "attachment; filename=test.bin"],
        ],
      });
    },
  }),
);
try {
  for (const method of ["POST", "OPTIONS", "DELETE"]) {
    const bytes = Buffer.alloc(method === "POST" ? 10000000 : 0, 12);
    const r = await mf.dispatchFetch(
      "https://web.example.org/api?a=1&a=%2B%20",
      {
        method,
        headers: {
          Origin: "https://web.example.org",
          "x-origin-secret": "outside",
          "x-study": "1",
          Cookie: "sid=b",
          authorization: "Bearer token",
          "access-control-request-method": "POST",
        },
        body: method === "POST" ? bytes : undefined,
      },
    );
    assert.equal(r.status, method === "OPTIONS" ? 204 : 201);
    assert.equal(outbound.method, method);
    assert.equal(outbound.url, "https://origin.example.org/api?a=1&a=%2B%20");
    assert.equal(outbound.headers.get("x-origin-secret"), "injected");
    assert.equal(outbound.headers.get("cookie"), "sid=b");
    assert.equal(r.headers.getSetCookie().length, 2);
    assert.equal(hash(await r.arrayBuffer()), hash(bytes));
    console.log(method, bytes.length, r.status, "passed");
  }
} finally {
  await mf.dispose();
}
