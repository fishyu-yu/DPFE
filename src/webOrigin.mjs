// Validate the raw authority before URL normalization can erase paths or userinfo.
export function webOrigin(value = "") {
  if (!value) return "";
  const invalid = () => {
    throw Error("VITE_API_BASE_URL 必须是 HTTPS 根地址（本机调试可用 HTTP）");
  };
  if (!/^https?:\/\/(?:\[[\da-f:]+\]|[a-z\d.-]+)(?::\d+)?\/?$/i.test(value))
    invalid();
  let url;
  try {
    url = new URL(value);
  } catch {
    invalid();
  }
  if (
    url.protocol !== "https:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  )
    invalid();
  return url.origin;
}
