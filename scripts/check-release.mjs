import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = (file) => readFileSync(file, "utf8");
const { version } = JSON.parse(read("package.json"));
assert.match(version, /^\d+\.\d+\.\d+$/);
const lock = JSON.parse(read("package-lock.json"));
assert.equal(lock.version, version);
assert.equal(lock.packages[""].version, version);

const gradle = read("android/app/build.gradle");
const code = gradle.match(/versionCode (\d+)/)[1];
assert.equal(gradle.match(/versionName "([^"]+)"/)[1], version);
const project = read("ios/App/App.xcodeproj/project.pbxproj");
for (const [key, expected] of [
  ["MARKETING_VERSION", version],
  ["CURRENT_PROJECT_VERSION", code],
]) {
  const values = [...project.matchAll(new RegExp(`${key} = ([^;]+);`, "g"))];
  assert.equal(values.length, 6, key);
  for (const match of values) assert.equal(match[1], expected, key);
}

for (const [file, marker, count = 1] of [
  ["backend/main.py", `version="${version}"`],
  ["Dockerfile", `image.version="${version}"`],
  ["README.md", `**v${version}**`],
  ["docs/mobile.md", `v${version}`, 3],
  [
    "docs/mobile.md",
    `均为 ${version}，iOS 构建号为 ${code}。Android 版本为 ${version}（${code}）。`,
  ],
  ["docs/store-listing.md", `DPFE v${version}`],
  ["docs/store-listing.md", `版本 ${version}（${code}）`],
]) {
  assert.equal(read(file).split(marker).length - 1, count, file);
}
console.log(`v${version}`);
