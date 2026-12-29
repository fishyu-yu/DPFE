import { version as clientVersion } from "../package.json";
import { clearPractice, practiceScope } from "./offline";
import { native, storage } from "./platform/storage";
import { secureStorage } from "./platform/secureStorage";

export const defaultServer = native
  ? "https://exam.f1shyu.com"
  : __WEB_API_ORIGIN__ || location.origin;
const serverKey = "dppffe-server";
let server = defaultServer;
export const apiBase = (origin = server) => origin + "/api/";
export const usesTokens = () => native;
export const siteKey = (key: string) =>
  usesTokens() || server !== location.origin ? `${server}|${key}` : key;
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

// A cookie is HttpOnly. Bind its offline snapshot to the tab that saw the account.
const cookieOwner = siteKey("dpfe-tab-user");
export function offlineUser() {
  if (usesTokens()) return tokens?.user ?? "";
  try {
    return sessionStorage.getItem(cookieOwner) || "";
  } catch {
    return "";
  }
}

export async function bindAccount(user: string) {
  if (usesTokens()) return;
  const previous = offlineUser();
  if (previous && previous !== user) await forgetAccount(previous);
  try {
    if (user) sessionStorage.setItem(cookieOwner, user);
    else sessionStorage.removeItem(cookieOwner);
  } catch {
    /* Cache access is optional on Web. */
  }
}

async function forgetAccount(user: string) {
  if (user) await clearPractice(practiceScope(server, user)).catch(() => {});
}

export function chooseGuest() {
  if (native) {
    try {
      localStorage.setItem(siteKey("dpfe-guest-mode"), "1");
    } catch {
      /* Session only. */
    }
  }
  location.hash = "/home";
}

export async function initClient() {
  if (!native) return;
  server = originFor((await storage.get(serverKey).catch(() => null)) || "");
  tokens = JSON.parse((await secureStorage.get(tokenKey())) || "null");
  if (!tokens)
    void import("./platform/widget")
      .then((m) => m.updateWidget())
      .catch(() => {});
  if (!tokens && !location.hash) {
    let guest = false;
    try {
      guest = localStorage.getItem(siteKey("dpfe-guest-mode")) === "1";
    } catch {
      /* First launch. */
    }
    if (!guest) location.replace("#/login");
  }
}

export const outdated = "该站点版本过旧，请联系站点管理员升级";
const minimumApi = 1;
interface Health {
  ok: boolean;
  version: string;
  api_version: number;
  token_auth: boolean;
  min_client_version?: string;
  push_platforms?: string[];
}
let health: Health | undefined;
export const capabilities = () => health;
export function needsUpgrade(minimum?: string) {
  if (!minimum || !/^\d+(?:\.\d+){0,2}$/.test(minimum)) return false;
  const installed = clientVersion.split(".").map(Number);
  const required = minimum.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const delta = (required[i] || 0) - (installed[i] || 0);
    if (delta) return delta > 0;
  }
  return false;
}
async function checkSite(origin: string): Promise<Health> {
  const response = await fetch(apiBase(origin) + "health", {
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  const info: Health | null = response?.ok
    ? await response.json().catch(() => null)
    : null;
  if (!info || info.ok !== true)
    throw new TypeError(
      "无法通过 /api/health 检查，请检查地址、证书和服务器版本",
    );
  if (
    !Number.isInteger(info.api_version) ||
    info.api_version < minimumApi ||
    typeof info.version !== "string" ||
    !info.version ||
    info.token_auth !== true
  )
    throw Error(outdated);
  return info;
}
export async function ensureCompatible() {
  if (usesTokens() && !health) health = await checkSite(server);
}
export async function switchServer(input: string) {
  if (!native) throw Error("仅手机 App 支持切换站点");
  const origin = originFor(input);
  await checkSite(origin);
  if (origin !== server) await clearSession();
  await storage.set(serverKey, origin === defaultServer ? "" : origin);
  history.replaceState(null, "", "/#/login");
  location.reload();
}

async function remember(next: Tokens) {
  if (!next.access_token || !next.refresh_token || !next.user)
    throw Error("服务器未返回有效的登录凭据");
  if (tokens && tokens.user !== next.user) {
    await releaseDevice(tokens);
    await forgetAccount(tokens.user);
  }
  await secureStorage.set(tokenKey(), JSON.stringify(next));
  tokens = next;
}

async function releaseDevice(session: Tokens) {
  if (!native || server !== "https://exam.f1shyu.com") return;
  const push = await import("./platform/push");
  if (
    !push.canPush(server, health?.push_platforms) ||
    !(await storage.get("dpfe-installation"))
  )
    return;
  await push.stopPush();
  await send(
    "push/unregister",
    {
      method: "POST",
      body: JSON.stringify(await push.deviceId()),
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(2500),
    },
    session,
  ).catch(() => {});
}
export async function clearSession() {
  const previous = offlineUser();
  if (native)
    await import("./platform/widget")
      .then((m) => m.updateWidget())
      .catch(() => {});
  if (tokens) await releaseDevice(tokens).catch(() => {});
  if (native)
    await import("./platform/reminders")
      .then((m) => m.replaceReminders([]))
      .catch(() => {});
  tokens = null;
  if (usesTokens()) await secureStorage.remove(tokenKey());
  else {
    await bindAccount("");
    return;
  }
  await forgetAccount(previous);
  try {
    localStorage.removeItem(siteKey("dpfe-guest-mode"));
  } catch {
    /* No persistent guest choice. */
  }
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
    credentials: usesTokens()
      ? "omit"
      : server === location.origin
        ? "same-origin"
        : "include",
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

export async function verifyPassword(name: string, password: string) {
  if (!native || !tokens || !navigator.onLine)
    throw Error("密码验证需要联网，请连接网络后重试");
  const current = tokens;
  await ensureCompatible();
  const response = await send(
    "auth/token/login",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, password }),
      signal: AbortSignal.timeout(10000),
    },
    null,
  );
  if (!response.ok) throw Error("请核对当前账号和密码后重试");
  const verified: Tokens = await response.json();
  if (verified.user !== current.user || tokens !== current) {
    await tokenAction("logout", verified).catch(() => {});
    throw Error("请使用原账号解锁");
  }
  await remember(verified);
  await tokenAction("logout", current).catch(() => {});
}

async function expire(session: Tokens) {
  if (tokens !== session) return;
  await clearSession();
  history.replaceState(null, "", "/#/login");
  location.reload();
}

async function rotate(session: Tokens) {
  const response = await tokenAction("refresh", session);
  if (response.status === 401) {
    await expire(session);
    throw Error("会话已过期，请重新登录");
  }
  if (!response.ok) throw new TypeError("暂时无法刷新会话，请稍后重试");
  const next: Tokens = await response.json();
  if (session.user !== next.user) throw Error("账号已切换，请重试");
  if (tokens === session) await remember(next);
}

export async function request(path: string, init: RequestInit = {}) {
  if (!usesTokens()) {
    const response = await send(path, init, null);
    if (
      (response.ok &&
        [
          "auth/login",
          "auth/register",
          "demo",
          "auth/logout",
          "password",
          "account",
          "admin/backup/restore",
        ].includes(path)) ||
      response.status === 401
    )
      await bindAccount("");
    return response;
  }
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
  if (response.ok && (path === "password" || path === "admin/backup/restore"))
    await clearSession();
  return response;
}
