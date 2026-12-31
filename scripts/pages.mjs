import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

const platform = process.argv[2];
if (!["frontend", "cloudflare", "edgeone", "edgeone-split"].includes(platform))
  throw Error("Expected frontend, cloudflare, edgeone or edgeone-split");
const root = ".build/" + platform;
const site = root + "/site";
// A linked Makers project can have CLI credentials outside site/.
rmSync(platform === "edgeone-split" ? site : root, {
  recursive: true,
  force: true,
});
mkdirSync(root, { recursive: true });
cpSync(process.argv[3] ?? "dist", site, { recursive: true });
const worker = site + "/offline-worker.js";
writeFileSync(
  worker,
  "const PAGES_BUILD = true;\n" + readFileSync(worker, "utf8"),
);
const agreement = readFileSync("agreement/index.html", "utf8");
const script = agreement.match(/<script>([\s\S]*?)<\/script>/);
if (!script) throw Error("Missing agreement script");
mkdirSync(site + "/agreement", { recursive: true });
writeFileSync(site + "/agreement/page.js", script[1]);
writeFileSync(
  site + "/agreement/index.html",
  agreement.replace(script[0], '<script src="./page.js"></script>'),
);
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
} else if (platform === "edgeone" || platform === "edgeone-split") {
  // The extracted project is self-contained. Only site/ is publishable.
  writeFileSync(
    root + "/edgeone.json",
    JSON.stringify(
      {
        redirects: config.redirects,
        headers: config.headers,
        outputDirectory: "site",
      },
      null,
      2,
    ) + "\n",
  );
}
