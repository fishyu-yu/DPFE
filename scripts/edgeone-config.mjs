import { getDomain } from "tldts";
import { webOrigin } from "../src/webOrigin.mjs";

function httpsOrigin(name, value) {
  const error = new Error(
    `${name} 必须填小写 HTTPS 根地址，不含路径、尾斜线或默认端口`,
  );
  if (!value?.startsWith("https://")) throw error;
  try {
    const url = new URL(value);
    if (
      webOrigin(value) !== value ||
      url.port === "0" ||
      url.hostname.endsWith(".")
    )
      throw error;
  } catch {
    throw error;
  }
  return value;
}

export function splitOrigins(env) {
  const api = httpsOrigin("VITE_API_BASE_URL", env.VITE_API_BASE_URL);
  const web = httpsOrigin("WEB_FRONTEND_ORIGIN", env.WEB_FRONTEND_ORIGIN);
  // SameSite=Lax requires the same registrable domain, including private suffixes.
  const site = (origin) =>
    getDomain(new URL(origin).hostname, { allowPrivateDomains: true });
  const domain = site(web);
  if (
    !domain ||
    domain !== site(api) ||
    new URL(web).hostname === new URL(api).hostname
  )
    throw Error("EdgeOne 前端和 API 必须使用同一站点下的两个不同 HTTPS 主机");
  return { web, api };
}
