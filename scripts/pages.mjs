import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

const platform = process.argv[2];
if (!["frontend", "cloudflare", "edgeone"].includes(platform))
  throw Error("Expected frontend, cloudflare or edgeone");
const root = ".build/" + platform;
const site = root + "/site";
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
cpSync("dist", site, { recursive: true });
writeFileSync(site + "/404.html", "<!doctype html><title>404</title>404");
const config = JSON.parse(readFileSync("edgeone.json", "utf8"));
if (platform === "cloudflare") {
  for (const name of ["_worker.js", "_routes.json", "_redirects"])
    cpSync("deploy/cloudflare/" + name, site + "/" + name);
  cpSync(
    "deploy/cloudflare/wrangler.toml.example",
    root + "/wrangler.toml.example",
  );
  writeFileSync(
    site + "/_headers",
    config.headers
      .map(({ source, headers }) =>
        [
          source,
          ...headers.map(({ key, value }) => "  " + key + ": " + value),
        ].join("\n"),
      )
      .join("\n\n") + "\n",
  );
} else if (platform === "edgeone") {
  // The extracted project is self-contained. Only site/ is publishable.
  writeFileSync(
    root + "/edgeone.json",
    JSON.stringify({ ...config, outputDirectory: "site" }, null, 2) + "\n",
  );
}
