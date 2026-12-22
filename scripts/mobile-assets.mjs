import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const pkg = require.resolve("@capacitor/assets/package.json");
const { bin } = require(pkg);
const source = readFileSync("public/icon.svg", "utf8");
const color = source.match(/<rect[^>]+fill="(#[0-9a-f]{6})"/i)?.[1];
if (!color) throw Error("Expected a solid background in public/icon.svg");
const assets = ".build/mobile-assets";
mkdirSync(assets, { recursive: true });
writeFileSync(
  `${assets}/logo.svg`,
  source.replace("<svg ", '<svg width="1024" height="1024" '),
);
execFileSync(
  process.execPath,
  [
    join(dirname(pkg), typeof bin === "string" ? bin : Object.values(bin)[0]),
    "generate",
    "--assetPath",
    assets,
    "--android",
    "--ios",
    "--iconBackgroundColor",
    color,
    "--iconBackgroundColorDark",
    color,
    "--splashBackgroundColor",
    color,
    "--splashBackgroundColorDark",
    color,
  ],
  { stdio: "inherit" },
);
