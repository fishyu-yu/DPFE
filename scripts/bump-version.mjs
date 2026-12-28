// One release command, with all inputs validated before any file is written.
import { readFileSync, writeFileSync } from "node:fs";

const files = new Map();
function replace(file, pattern, next, count = 1) {
  const original = files.get(file) ?? readFileSync(file, "utf8");
  const matches = original.split(pattern).length - 1;
  if (matches !== count) throw Error(file + " 版本不一致，请核对 " + pattern);
  files.set(file, original.replaceAll(pattern, next));
}

const old = JSON.parse(readFileSync("package.json", "utf8")).version;
if (!/^\d+\.\d+\.\d+$/.test(old)) throw Error("需要三段式版本号");
const [major, minor, patch] = old.split(".");
const version = major + "." + minor + "." + (Number(patch) + 1);
const android = "android/app/build.gradle";
const ios = "ios/App/App.xcodeproj/project.pbxproj";
// A Web/iOS-only release can leave Android on its previous version.
const gradle = readFileSync(android, "utf8");
const androidVersion = gradle.match(/versionName "(\d+\.\d+\.\d+)"/)[1];
const androidCode = Number(gradle.match(/versionCode (\d+)/)[1]);
const code = Number(
  readFileSync(ios, "utf8").match(/CURRENT_PROJECT_VERSION = (\d+);/)[1],
);
const nextCode = Math.max(code, androidCode) + 1;
replace(
  "package.json",
  '"version": "' + old + '"',
  '"version": "' + version + '"',
);
// Only touch the root package. Dependencies can have the same version.
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
if (lock.version !== old || lock.packages[""].version !== old)
  throw Error("package-lock.json 与 package.json 版本不一致");
lock.version = lock.packages[""].version = version;
files.set("package-lock.json", JSON.stringify(lock, null, 2) + "\n");
replace(
  android,
  'versionName "' + androidVersion + '"',
  'versionName "' + version + '"',
);
replace(android, "versionCode " + androidCode, "versionCode " + nextCode);
replace(
  ios,
  "MARKETING_VERSION = " + old + ";",
  "MARKETING_VERSION = " + version + ";",
  6,
);
replace(
  ios,
  "CURRENT_PROJECT_VERSION = " + code + ";",
  "CURRENT_PROJECT_VERSION = " + nextCode + ";",
  6,
);
replace(
  "backend/main.py",
  'version="' + old + '"',
  'version="' + version + '"',
);
replace(
  "Dockerfile",
  'image.version="' + old + '"',
  'image.version="' + version + '"',
);
replace("README.md", "**v" + old + "**", "**v" + version + "**");
replace("docs/mobile.md", "v" + old, "v" + version, 3);
replace(
  "docs/mobile.md",
  `均为 ${old}，iOS 构建号为 ${code}。Android 版本为 ${androidVersion}（${androidCode}）。`,
  `均为 ${version}，iOS 构建号为 ${nextCode}。Android 版本为 ${version}（${nextCode}）。`,
);
replace("docs/store-listing.md", "DPFE v" + old, "DPFE v" + version);
replace(
  "docs/store-listing.md",
  "版本 " + old + "（" + code + "）",
  "版本 " + version + "（" + nextCode + "）",
);
for (const [file, contents] of files) writeFileSync(file, contents);
console.log("DPFE v" + version + " (" + nextCode + ")");
