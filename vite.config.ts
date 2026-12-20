import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

// The toolchain uses relative URLs inside a classic Worker. Keep it out of the page bundle.
function javaAssets() {
  const pkg = "node_modules/@live-codes/java-wasm";
  const dir = "public/java-lab";
  mkdirSync(dir, { recursive: true });
  for (const name of [
    "compiler.wasm",
    "compiler.wasm-deobfuscator.wasm",
    "compile-classlib-teavm.bin",
    "runtime-classlib-teavm.bin",
  ]) {
    copyFileSync(`${pkg}/dist/teavm/${name}`, `${dir}/${name}`);
  }
  for (const name of ["LICENSE", "THIRD-PARTY-NOTICES.md"])
    copyFileSync(`${pkg}/${name}`, `${dir}/${name}`);
  copyFileSync(
    "node_modules/@codemirror/lang-java/LICENSE",
    `${dir}/codemirror.txt`,
  );

  // Upstream buffers stdout/stderr until exit. Bound both before allocation and disable network-backed file reads.
  const original = readFileSync(`${pkg}/dist/worker-java.js`, "utf8");
  const sinks = /([ci])\+=String.fromCharCode\(T&65535\)/g;
  if (
    original.match(sinks)?.length !== 2 ||
    !original.includes("fetch(p).then")
  )
    throw Error("Review java-wasm worker limits after upgrading");
  const worker = original
    .replace(
      sinks,
      'if($1.length>=16000)throw Error("输出超出 16000 字符限制");$&',
    )
    .replace("fetch(p).then", 'Promise.reject(Error("Network disabled")).then');
  writeFileSync(
    `${dir}/worker-java.js`,
    "// DPPFFE: bounded stdout/stderr and in-memory files only. See THIRD-PARTY-NOTICES.md.\n" +
      worker,
  );
}
javaAssets();
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/katex/")) return "formula";
          if (id.includes("/node_modules/highlight.js/")) return "code";
        },
      },
    },
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { proxy: { "/api": "http://127.0.0.1:8010" } },
});
