import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";

const cli = resolve(
  ".build/eo-check/node_modules/@edgeone/makers/dist/makers.js",
);
const secret = "b".repeat(64);

for (const configured of [false, true]) {
  test(`Makers Git middleware, API configured: ${configured}`, (t) => {
    const root = mkdtempSync(join(tmpdir(), "dpfe-makers-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const read = (path) => readFileSync(join(root, path), "utf8");
    const write = (path, text) => writeFileSync(join(root, path), text);
    mkdirSync(join(root, "site"));
    write("site/index.html", "static");
    write("edgeone.json", JSON.stringify({ outputDirectory: "site" }));
    copyFileSync("middleware.js", join(root, "middleware.js"));
    if (configured)
      write(
        ".env",
        `DPFE_PUBLIC_HOST=exam.example.test\nDPFE_API_ORIGIN=https://192.0.2.10\nDPFE_ORIGIN_SECRET=${secret}\n`,
      );
    execFileSync(process.execPath, [cli, "build"], {
      cwd: root,
      stdio: "pipe",
    });
    const config = JSON.parse(read(".edgeone/edge-functions/config.json"));
    assert.deepEqual(
      config.middleware.matcher.map((item) => item.source),
      ["/api", "/api/:path*"],
    );
    let dispatch;
    runInNewContext(read(".edgeone/edge-functions/index.js"), {
      URL,
      Headers,
      Request,
      Response,
      console,
      fetch: () => assert.fail("unexpected network request"),
      addEventListener(name, listener) {
        if (name === "fetch") dispatch = listener;
      },
    });
    const request = new Request(
      "https://exam.example.test/api/admin/backup/file?id=1&id=2",
      {
        headers: {
          Range: "bytes=10-19",
          "If-Range": '"version"',
          "X-DPFE-Client-IP": "invalid",
          "X-Forwarded-For": "untrusted",
        },
      },
    );
    request.eo = { clientIp: "198.51.100.7" };
    let response;
    let called = false;
    dispatch(
      {
        request,
        waitUntil() {},
        respondWith(value) {
          response = value;
        },
      },
      {
        async fetch(url, init) {
          called = true;
          assert.equal(
            url,
            "https://192.0.2.10/api/admin/backup/file?id=1&id=2",
          );
          assert.equal(init.headers.get("Range"), "bytes=10-19");
          assert.equal(init.headers.get("If-Range"), '"version"');
          assert.equal(init.headers.get("X-Origin-Secret"), secret);
          assert.equal(
            init.headers.get("X-DPFE-Client-IP"),
            request.eo.clientIp,
          );
          assert.equal(init.headers.has("X-Forwarded-For"), false);
          return new Response("0123456789", {
            status: 206,
            headers: { "Content-Range": "bytes 10-19/100" },
          });
        },
      },
    );
    return response.then(async (r) => {
      assert.equal(called, configured);
      assert.equal(r.status, configured ? 206 : 503);
      assert.equal(r.headers.get("Cache-Control"), "no-store");
      if (configured) {
        assert.equal(r.headers.get("Content-Range"), "bytes 10-19/100");
        assert.equal(await r.text(), "0123456789");
      }
    });
  });
}
