import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { zipSync } from "fflate";
import { build } from "vite";
import { splitOrigins } from "./edgeone-config.mjs";

const { web, api } = splitOrigins(process.env);
const outDir = ".build/edgeone-dist";
const root = ".build/edgeone-split";
await build({
  build: { outDir, emptyOutDir: true },
  define: {
    __WEB_API_ORIGIN__: JSON.stringify(api),
    "import.meta.env.DPFE_FRONTEND_ORIGIN": JSON.stringify(web),
  },
});
execFileSync(process.execPath, ["scripts/pages.mjs", "edgeone-split", outDir], {
  stdio: "inherit",
});
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
writeFileSync(
  `${root}/site/dpfe-deployment.json`,
  JSON.stringify({ web, api, version }),
);

// Exclude CLI account bindings, local credentials and prior .edgeone build output.
const files = { "edgeone.json": readFileSync(`${root}/edgeone.json`) };
for (const name of readdirSync(`${root}/site`, { recursive: true })) {
  const key = "site/" + name.replaceAll("\\", "/");
  const path = `${root}/${key}`;
  const stat = lstatSync(path);
  if (stat.isDirectory()) continue;
  if (!stat.isFile() || /\/\.|\.(?:pem|key|db|py|map|sqlite|p12)$/i.test(key))
    throw Error(`禁止发布: ${key}`);
  files[key] = readFileSync(path);
}
writeFileSync(".build/dpfe-edgeone-split.zip", zipSync(files));
console.log(`EdgeOne v${version}: ${web} → ${api}/api/`);
