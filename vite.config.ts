import { createHash } from "node:crypto";
import { webOrigin } from "./src/webOrigin.mjs";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import {
  existsSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";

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
  const lineField = 'lineNumber:i("lineNumber")';
  const sinks = /([ci])\+=String.fromCharCode\(T&65535\)/g;
  if (
    !original.includes(lineField) ||
    original.match(sinks)?.length !== 2 ||
    !original.includes("fetch(p).then")
  )
    throw Error("Review java-wasm worker limits after upgrading");
  const worker = original
    // The upstream bridge discards javac's UTF-16 source range.
    .replace(
      lineField,
      lineField +
        ',startPosition:i("startPosition"),endPosition:i("endPosition")',
    )
    .replace(
      sinks,
      'if($1.length>=16000)throw Error("输出超出 16000 字符限制");$&',
    )
    .replace("fetch(p).then", 'Promise.reject(Error("Network disabled")).then');
  writeFileSync(
    `${dir}/worker-java.js`,
    "// DPFE: bounded stdout/stderr and in-memory files only. See THIRD-PARTY-NOTICES.md.\n" +
      worker,
  );
}
javaAssets();
export default defineConfig(({ mode }) => ({
  define: {
    __WEB_API_ORIGIN__: JSON.stringify(
      webOrigin(loadEnv(mode, process.cwd(), "VITE_").VITE_API_BASE_URL),
    ),
    __FCM_CONFIGURED__: JSON.stringify(
      existsSync("android/app/google-services.json"),
    ),
  },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "dpfe-web-shell",
      apply: "build",
      enforce: "post",
      generateBundle(_, bundle) {
        const agreement = readFileSync("agreement/index.html", "utf8");
        const script = agreement.match(/<script>([\s\S]*?)<\/script>/);
        if (!script) throw Error("Missing agreement script");
        this.emitFile({
          type: "asset",
          fileName: "agreement/page.js",
          source: script[1],
        });
        this.emitFile({
          type: "asset",
          fileName: "agreement/index.html",
          source: agreement.replace(
            script[0],
            '<script src="./page.js"></script>',
          ),
        });
        const optional = (file: string) =>
          /^assets\/(codeLab|codemirror|trend|notes|editorCore|editorLang)-/.test(
            file,
          );
        const files = [
          "/",
          "/icon.svg",
          "/theme.js",
          "/app.webmanifest",
          ...Object.keys(bundle)
            .filter(
              (file) =>
                /^assets\/.*\.(js|css|woff2)$/.test(file) && !optional(file),
            )
            .map((file) => "/" + file)
            .sort(),
        ];
        const worker = readFileSync("src/offline-worker.js", "utf8");
        const revision = createHash("sha256")
          .update(JSON.stringify(files))
          .update(worker)
          .update(readFileSync("index.html"))
          .update(readFileSync("public/theme.js"))
          .digest("hex")
          .slice(0, 16);
        this.emitFile({
          type: "asset",
          fileName: "offline-worker.js",
          source: `const SHELL_FILES = ${JSON.stringify(files)};\nconst SHELL_CACHE = "dpfe-shell-${revision}";\n${worker}`,
        });
      },
    },
  ],
  build: {
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id))
            return "react-runtime";
          if (/\/node_modules\/@codemirror\/(state|view)\//.test(id))
            return "editorCore";
          if (/\/node_modules\/(@codemirror|@lezer|codemirror)\//.test(id))
            return "editorLang";
          if (id.includes("/node_modules/katex/")) return "formula";
          if (id.includes("/node_modules/highlight.js/")) return "code";
        },
      },
    },
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { proxy: { "/api": "http://127.0.0.1:8010" } },
}));
