import { native, storage } from "./platform/storage";
import { secureStorage } from "./platform/secureStorage";

export const defaultServer = native
  ? "https://exam.f1shyu.com"
  : location.origin;
const serverKey = "dppffe-server";
let server = defaultServer;
export const apiBase = (origin = server) => origin + "/api/";
export const usesTokens = () => native || server !== location.origin;
export const siteKey = (key: string) =>
  usesTokens() ? `${server}|${key}` : key;
export const currentServer = () => server;

function originFor(input: string) {
  if (!input.trim() || input.trim() === defaultServer) return defaultServer;
  if (/^http:/i.test(input.trim()))
    throw Error(
      "HTTP 会明文传输密码与学习记录，已禁止连接。请为自建站启用 HTTPS。",
    );
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw Error("请输入完整的 HTTPS 地址");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.href !== url.origin + "/"
  )
    throw Error("请只填写 HTTPS 站点根地址，不含账号、路径或参数");
  return url.origin;
}

interface Tokens {
  access_token: string;
  refresh_token: string;
  user: string;
}
let tokens: Tokens | null = null;
let refreshing: Promise<void> | undefined;
const tokenKey = () => siteKey("session");

export async function initClient() {
  server = originFor((await storage.get(serverKey).catch(() => null)) || "");
  if (usesTokens())
    tokens = JSON.parse((await secureStorage.get(tokenKey())) || "null");
  if (native && !tokens && !location.hash) location.replace("#/login");
}

export async function switchServer(input: string) {
  const origin = originFor(input);
  const response = await fetch(apiBase(origin) + "health", {
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!response?.ok || (await response.json().catch(() => null))?.ok !== true)
    throw Error("无法通过 /api/health 检查，请检查地址、证书和服务器版本");
  if (origin !== server && usesTokens()) await clearSession();
  await storage.set(serverKey, origin === defaultServer ? "" : origin);
  history.replaceState(null, "", "/#/login");
  location.reload();
}

async function remember(next: Tokens) {
  if (!next.access_token || !next.refresh_token || !next.user)
    throw Error("服务器未返回有效的登录凭据");
  await secureStorage.set(tokenKey(), JSON.stringify(next));
  tokens = next;
}

export async function clearSession() {
  tokens = null;
  if (usesTokens()) await secureStorage.remove(tokenKey());
}

function send(path: string, init: RequestInit, session: Tokens | null) {
  const headers = new Headers(init.headers);
  headers.set("x-study", "1");
  if (usesTokens()) headers.set("x-study-client", "token");
  if (session) headers.set("Authorization", `Bearer ${session.access_token}`);
  return fetch(apiBase() + path, {
    ...(path === "home" ? { signal: AbortSignal.timeout(15000) } : {}),
    ...init,
    headers,
    redirect: "error",
    credentials: usesTokens() ? "omit" : "same-origin",
  });
}

function tokenAction(action: string, session: Tokens) {
  return send(
    "auth/token/" + action,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: session.refresh_token }),
      signal: AbortSignal.timeout(10000),
    },
    null,
  );
}

async function expire(session: Tokens) {
  if (tokens !== session) return;
  await clearSession();
  history.replaceState(null, "", "/#/login");
  location.reload();
}

async function rotate(session: Tokens) {
  try {
    const response = await tokenAction("refresh", session);
    if (!response.ok) throw Error();
    const next: Tokens = await response.json();
    if (session.user !== next.user) throw Error();
    if (tokens === session) await remember(next);
  } catch {
    await expire(session);
    throw Error("会话已过期，请重新登录");
  }
}

export async function request(path: string, init: RequestInit = {}) {
  if (!usesTokens()) return send(path, init, null);
  if (refreshing) await refreshing;
  if (path === "auth/logout") {
    const result = tokens
      ? await tokenAction("logout", tokens)
      : Response.json({ ok: true });
    if (result.ok || result.status === 401) {
      await clearSession();
      return Response.json({ ok: true });
    }
    return result;
  }
  const login = ["auth/login", "auth/register", "demo"].includes(path);
  const route = login ? "auth/token/" + path.split("/").pop() : path;
  const session = tokens;
  let response = await send(route, init, session);
  if (response.status === 401 && session) {
    if (tokens === session) {
      refreshing ??= rotate(session).finally(() => {
        refreshing = undefined;
      });
      await refreshing;
    }
    const renewed = tokens;
    if (!renewed || renewed.user !== session.user)
      throw Error("账号已切换，请重试");
    response = await send(route, init, renewed);
    if (response.status === 401) await expire(renewed);
  }
  if (response.ok && login) await remember(await response.clone().json());
  if (response.ok && path === "password") await clearSession();
  return response;
}
