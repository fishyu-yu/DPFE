import assert from "node:assert/strict";
import { splitOrigins } from "./edgeone-config.mjs";

const { web, api } = splitOrigins(process.env);
const allow = "access-control-allow-";
async function check(url, status, headers, method = "GET") {
  const response = await fetch(url, {
    method,
    headers,
    redirect: "manual",
    credentials: "omit",
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(
    response.status,
    status,
    `${method} ${url}: ${response.status}, expected ${status}`,
  );
  console.log(method, url, status);
  return response;
}

const meta = await (await check(web + "/dpfe-deployment.json", 200)).json();
assert.equal(meta.web, web, "前端域名与部署版本不一致");
assert.equal(meta.api, api, "API 域名与部署版本不一致");
for (const [url, destination] of [
  [web + "/admin", web + "/#/admin"],
  [api + "/", web + "/"],
  [api + "/admin", web + "/#/admin"],
]) {
  const response = await check(url, 302);
  assert.equal(
    new URL(response.headers.get("location"), url).href,
    destination,
  );
}
await check(web + "/assets/dpfe-missing.js", 404);
await check(web + "/api/health", 404);
const health = await check(api + "/api/health", 200, { Origin: web });
assert.match(health.headers.get("cache-control") || "", /no-store/i);
const info = await health.json();
assert.ok(info.ok && info.api_version >= 1 && info.token_auth);
for (const mobile of [false, true]) {
  const origin = mobile ? "capacitor://localhost" : web;
  const requested = mobile
    ? "content-type,x-study,x-study-client,authorization"
    : "content-type,x-study";
  const path = mobile ? "/api/auth/token/login" : "/api/auth/login";
  const { headers } = await check(
    api + path,
    200,
    {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": requested,
    },
    "OPTIONS",
  );
  assert.equal(headers.get(allow + "origin"), mobile ? "*" : origin);
  assert.equal(headers.get(allow + "credentials"), mobile ? null : "true");
  assert.match(headers.get(allow + "methods") || "", /\bPOST\b/);
  const allowed = (headers.get(allow + "headers") || "")
    .toLowerCase()
    .split(/,\s*/);
  for (const name of requested.split(","))
    assert.ok(allowed.includes(name), name);
}
console.log(`EdgeOne Web ${meta.version} / API ${info.version} 只读检查通过`);
