import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { relative } from "node:path";
import { unzipSync } from "fflate";
import { splitOrigins } from "./edgeone-config.mjs";

const { web, api } = splitOrigins(process.env);
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const root = ".build/edgeone-split";
const config = read("edgeone.json");
assert.equal(config.outputDirectory, `${root}/site`);
assert.deepEqual(read(`${root}/edgeone.json`), {
  outputDirectory: "site",
  headers: config.headers,
  redirects: config.redirects,
});
assert.deepEqual(read(`${root}/site/dpfe-deployment.json`), {
  web,
  api,
  version: read("package.json").version,
});
const archive = unzipSync(readFileSync(".build/dpfe-edgeone-split.zip"));
const names = readdirSync(`${root}/site`, {
  recursive: true,
  withFileTypes: true,
})
  .filter((entry) => !entry.isDirectory())
  .map((entry) =>
    relative(root, `${entry.parentPath}/${entry.name}`).replaceAll("\\", "/"),
  );
assert.deepEqual(
  Object.keys(archive).sort(),
  ["edgeone.json", ...names].sort(),
);
for (const [name, bytes] of Object.entries(archive))
  assert.ok(readFileSync(`${root}/${name}`).equals(bytes), name);
for (const name of [
  "index.html",
  "404.html",
  "agreement/page.js",
  "java-lab/compiler.wasm",
  "offline-worker.js",
])
  assert.ok(archive["site/" + name]?.length, name);
const html = readFileSync(`${root}/site/index.html`, "utf8");
const entry = html.match(
  /<script type="module"[^>]+src="(\/assets\/[^"?]+\.js)"/,
)[1];
const code = readFileSync(`${root}/site${entry}`, "utf8");
assert.ok(code.includes(web) && code.includes(api), "缺少域名绑定或 API 配置");
console.log(`EdgeOne ZIP: ${names.length} 个静态文件与发布目录一致`);
