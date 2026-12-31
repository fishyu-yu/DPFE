import { readingKey } from "./reading";
import { preparePack } from "./contentPack";
import {
  advance,
  studyDay,
  remaining,
  type DailyPlan,
  type FocusPlan,
  type Schedule,
  type Source,
} from "./studyLoop";
import { native } from "./platform/storage";
import {
  bindAccount,
  ensureCompatible,
  currentServer,
  offlineUser,
  request,
  siteKey,
} from "./apiClient";
import {
  cacheHome,
  cachedHome,
  cacheProgress,
  cacheBank,
  stagePack,
  cachedBank,
  dropBank,
  clearPractice,
  practiceScope,
} from "./offline";
import { useSyncExternalStore } from "react";
import { choiceAnswer, judgeAnswer } from "./aiImport";
import {
  archivePending,
  backups,
  equal,
  normalize,
  readPending,
  rebase,
  recoverRound,
  restorable,
} from "./sync";
export const kinds = [
  "单选题",
  "多选题",
  "判断题",
  "填空题",
  "简答题",
  "计算题",
  "论述题",
  "编程题",
  "应用题",
  "实验操作题",
  "案例分析题",
  "名词解释题",
  "材料分析题",
  "匹配题",
];
export interface Item {
  groupId?: string;
  groupOrder?: number;
  subject?: string;
  groupSource?: string;
  tags?: Record<string, string>;
  id: string;
  chapter: string;
  kind: string;
}
export interface Q extends Item {
  difficulty?: number;
  year?: number;
  origin?: string;
  explanationSource?: string;
  stem: string;
  material?: string;
  directions?: string;
  level: string;
  options: string[];
  answer: string;
  expected?: string;
  stdin?: string;
  explanation: string;
  ai_explanation?: boolean;
  pitfall: string;
  source: string;
}
export interface Course {
  packId?: string;
  packUpdate?: number;
  ownership?: "official" | "user";
  containsAI?: boolean;
  id: string;
  name: string;
  description: string;
  count: number;
  size_bytes?: number;
  index: Item[];
  code: string;
  mine: boolean;
  public: boolean;
  builtIn: boolean;
  rev: number;
}
export interface Full extends Course {
  packSource?: boolean;
  questions: Q[];
}
export interface Result {
  duration?: number;
  draft: string;
  output?: string;
  done?: boolean;
  ok?: boolean;
  flag?: boolean;
  shown?: boolean;
}
export interface Run {
  selection?: { basis: string; reasons: Record<string, string> };
  finalScore?: number;
  sources?: Record<string, Source>;
  comparison?: { percentile: number | null; samples: number };
  optionSeed?: number;
  cid: string;
  rev: number;
  mode: string;
  ids: string[];
  pos: number;
  res: Record<string, Result>;
  end?: number;
  finished?: boolean;
  points?: Record<string, number>;
  time: number;
}
export type Msg = { role: "user" | "assistant"; content: string };
interface Mark extends Schedule {
  first: boolean;
  ok: boolean;
  tries: number;
  at: number;
}
export interface State {
  focus?: Record<string, FocusPlan>;
  daily?: DailyPlan;
  examDate?: string;
  targets?: { 政治: number; 英语: number };
  events?: Attempt[];
  danmaku?: boolean;
  danmakuOpacity?: number;
  autoFill?: boolean;
  last?: string;
  goal: number;
  marks: Record<string, Mark>;
  dates: Record<string, string>;
  favs: string[];
  notes: Record<string, string>;
  runs: Record<string, Run>;
  days: Record<string, { n: number; right: number }>;
  tasks: Record<string, string[]>;
  chats: Record<string, Msg[]>;
  history: {
    sitting?: number;
    selection?: Run["selection"];
    cid?: string;
    at: number;
    name: string;
    score: number;
    total: number;
  }[];
  attempts?: Record<string, [number, boolean][]>;
  extra: Record<string, Partial<Q>>;
}
export interface Home {
  officialPacks?: boolean;
  officialMode?: boolean;
  offline?: boolean;
  reset?: boolean;
  site: {
    name: string;
    description: string;
    announcement: string;
    logo: string;
  };
  admin: boolean;
  closed: boolean;
  user: string;
  name: string;
  guest: boolean;
  local?: boolean;
  guestPending?: boolean;
  saveProblem?: string;
  pending?: boolean;
  storageProblem?: boolean;
  conflict?: {
    state: State;
    version: number;
    ancestor?: State;
    active?: string;
  };
  canDemo?: boolean;
  login?: boolean;
  version: number;
  ai: {
    ready: boolean;
    base: string;
    model: string;
    used: number;
    limit: number;
    shared: boolean;
  };
  courses: Course[];
  state: State;
}
export const today = (n = 0) => studyDay(Date.now() + n * 86400000);
export const pct = (n: number, d: number) =>
  d ? Math.round((n / d) * 100) + "%" : "—";
export function ago(at: number) {
  if (!at) return "未练习";
  const d = Date.now() - at;
  return d < 60000
    ? "刚刚"
    : d < 36e5
      ? `${Math.floor(d / 60000)} 分钟前`
      : d < 864e5
        ? `${Math.floor(d / 36e5)} 小时前`
        : new Date(at).toLocaleDateString("zh-CN", {
            month: "short",
            day: "numeric",
          });
}
export const shortcutPages = new Set([
  "stats",
  "leaderboard",
  "tutor",
  "square",
  "admin",
]);
export function go(path: string) {
  const previous = location.hash;
  location.hash = "/" + path;
  // Mark only entries created by the app. A direct link can have external history.
  if (location.hash !== previous && shortcutPages.has(path.split("/")[0]))
    history.replaceState({ ...history.state, dpfeBack: true }, "");
}
export function backFromShortcut() {
  if (history.state?.dpfeBack && history.length > 1) history.back();
  else location.replace("#/settings");
}
export function notify(msg: unknown) {
  window.dispatchEvent(
    new CustomEvent("notice", {
      detail: msg instanceof Error ? msg.message : String(msg),
    }),
  );
}
class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T = unknown>(
  url: string,
  data?: unknown,
  method?: string,
  options?: Pick<RequestInit, "keepalive" | "signal">,
): Promise<T> {
  const form = data instanceof FormData;
  const r = await request(url, {
    ...options,
    method: method || (data === undefined ? "GET" : "POST"),
    headers: {
      ...(form ? {} : { "Content-Type": "application/json" }),
    },
    body: form ? data : JSON.stringify(data),
  });
  const o = await r.json().catch(() => null);
  if (r.ok && !o && !data && (url === "home" || url.includes("course/")))
    throw new TypeError("未能读取服务器数据");
  if (!r.ok)
    throw new ApiError(
      r.status,
      typeof o?.detail === "string"
        ? o.detail
        : r.status === 413
          ? "文件太大，请分批导入"
          : r.status === 422
            ? "请核对题干、选项数量和答案格式"
            : "操作未完成，请稍后重试",
    );
  return o;
}
let home: Home,
  chain = Promise.resolve(),
  version = 0,
  dirty = false,
  base: State,
  sent: State | undefined,
  pendingRaw: string | undefined;
const syncOptions = () => ({ signal: AbortSignal.timeout(8000) });
const listeners = new Set<() => void>();
function emit() {
  home = { ...home, pending: dirty };
  listeners.forEach((l) => l());
}
export function useHome() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => home,
  );
}
const guestKey = () => siteKey("dppffe-guest-v1");
export function discardAccountData(user: string) {
  clearTimeout(timer);
  dirty = false;
  pendingRaw = undefined;
  try {
    localStorage.removeItem(siteKey("pending-" + user));
    eventKeys(user).forEach((k) => localStorage.removeItem(k));
    localStorage.removeItem(guestKey() + ":retry:" + user);
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(siteKey("conflict-" + user + "-")))
        localStorage.removeItem(key);
      if (key.startsWith(guestKey() + ":pending:" + user + ":")) {
        const slot = localStorage.getItem(key);
        if (slot?.startsWith(guestKey() + ":data:"))
          localStorage.removeItem(slot);
        localStorage.removeItem(key);
      }
    }
  } catch {
    notify("本机存储无法访问，请手动清除本机数据");
  }
}
function saveGuest(state: State) {
  let slot = localStorage.getItem(guestKey());
  if (!slot) {
    slot = guestKey() + ":data:" + Date.now();
    localStorage.setItem(guestKey(), slot);
  }
  localStorage.setItem(slot, JSON.stringify(state));
}
function readGuest(): Partial<State> {
  try {
    const slot = localStorage.getItem(guestKey());
    const raw = slot && localStorage.getItem(slot);
    if (!raw) return {};
    const s: State = JSON.parse(raw);
    if (!s.runs || !s.marks || !Array.isArray(s.favs)) throw Error();
    return s;
  } catch {
    notify("无法读取本机游客记录");
    return {};
  }
}

function unavailable(error: unknown) {
  return (
    error instanceof TypeError ||
    error instanceof SyntaxError ||
    (error instanceof DOMException &&
      ["AbortError", "TimeoutError"].includes(error.name)) ||
    (error instanceof ApiError &&
      (error.status >= 500 || [408, 429].includes(error.status)))
  );
}

const scopeFor = (user: string) => practiceScope(currentServer(), user);
let warned = false;
function cacheWarning() {
  if (!warned) notify("离线缓存不可用，请检查本机存储空间");
  warned = true;
}

function markOffline() {
  if (!home || home.login || home.reset || home.offline) return;
  home.offline = true;
  emit();
}

async function loadHome() {
  let next: Home;
  try {
    if (!navigator.onLine) throw new TypeError("当前离线");
    await ensureCompatible();
    next = await api<Home>("home");
  } catch (error) {
    if (!unavailable(error)) throw error;
    if (home) {
      markOffline();
      throw error;
    }
    const user = offlineUser();
    const snapshot = await cachedHome(scopeFor(user)).catch(() => undefined);
    if (!snapshot || snapshot.user !== user || (!user && !snapshot.local))
      throw Error("尚无本机缓存，请先联网打开题库。");
    return snapshot;
  }
  await bindAccount(next.user || "");
  if (next.login || next.reset) {
    await clearPractice(scopeFor(next.user || "")).catch(cacheWarning);
  } else {
    await cacheHome(scopeFor(next.user), next).catch(cacheWarning);
    if (native)
      void import("./platform/packs")
        .then((m) =>
          m.prunePacks(
            scopeFor(next.user),
            new Set(next.courses.map((c) => c.id)),
          ),
        )
        .catch(cacheWarning);
  }
  return next;
}

export async function offlineBank(scope: string, id: string, rev: number) {
  if (native) {
    const pack = await import("./platform/packs")
      .then((m) => m.readPack(scope, id, rev))
      .catch(() => undefined);
    if (pack) return pack;
  }
  return cachedBank(scope, id, rev).catch(() => undefined);
}

export async function installContentPack(
  pack: string,
  release: number,
  count?: number,
) {
  const { user } = home;
  const scope = scopeFor(user);
  const path = "packs/" + encodeURIComponent(pack);
  const full = await api<Full>(
    `${path}/download?version=${release}`,
    undefined,
    "GET",
    { signal: AbortSignal.timeout(60000) },
  );
  const checkAccount = () => {
    if (
      !user ||
      home.user !== user ||
      offlineUser() !== user ||
      scope !== scopeFor(user)
    )
      throw Error("账号或站点已切换");
  };
  checkAccount();
  await preparePack(
    full,
    { pack, release, count },
    home.courses,
    (bank) =>
      native
        ? import("./platform/packs").then((module) =>
            module.savePack(scope, bank),
          )
        : stagePack(scope, bank),
    () => offlineBank(scope, full.id, release),
  );
  await flush();
  checkAccount();
  if (home.conflict || dirty || home.offline)
    throw Error("请先联网同步当前进度");
  const installed = await api<boolean>(
    path + "/install",
    { user, revision: version, version: release, course: full.id },
    undefined,
    { signal: AbortSignal.timeout(30000) },
  );
  if (installed !== true) throw Error("未收到安装确认，请重试");
  checkAccount();
  await refresh();
  checkAccount();
  const snapshot = await cachedHome(scope);
  if (!snapshot?.courses.some((course) => course.id === full.id))
    throw Error("未能确认离线保存，请检查本机空间后重试");
}
export async function loadBank(id: string, admin: boolean) {
  const { user, local, courses } = home;
  const path =
    (admin ? "admin/bank/" : local ? "public/course/" : "course/") +
    encodeURIComponent(id);
  if (admin) return api<Full>(path);
  const scope = scopeFor(user);
  const rev = courses.find((c) => c.id === id)?.rev;
  if (home.offline && rev !== undefined && offlineUser() === user) {
    const cached = await offlineBank(scope, id, rev);
    if (cached && home.user === user) return cached;
  }
  try {
    if (!navigator.onLine) throw new TypeError("当前离线");
    const bank = await api<Full>(path, undefined, undefined, syncOptions());
    if (home.user !== user) throw Error("账号已切换");
    if (rev === bank.rev) await cacheBank(scope, bank).catch(cacheWarning);
    else await dropBank(scope, id).catch(cacheWarning);
    return bank;
  } catch (error) {
    if (!unavailable(error)) {
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        await dropBank(scope, id).catch(cacheWarning);
        if (native && error.status !== 401)
          await import("./platform/packs")
            .then((m) => m.removePack(scope, id))
            .catch(cacheWarning);
      }
      throw error;
    }
    markOffline();
    const bank =
      rev === undefined ? undefined : await offlineBank(scope, id, rev);
    if (bank && home.user === user && offlineUser() === user) return bank;
    throw Error("这份题库尚未缓存，请联网打开一次后再离线练习。");
  }
}

async function syncGuest(manual: boolean) {
  const { user } = home;
  const prefix = guestKey() + ":pending:" + user + ":";
  const slot = localStorage.getItem(guestKey());
  if (slot) {
    // Move only a pointer: copying the whole guest snapshot can exhaust storage.
    localStorage.setItem(prefix + slot, slot);
    localStorage.removeItem(guestKey());
  }
  if (home.reset) return false;
  const keys = Object.keys(localStorage).filter((key) =>
    key.startsWith(prefix),
  );
  if (!keys.length) return false;
  const retryKey = guestKey() + ":retry:" + user;
  const previous = slot ? null : localStorage.getItem(retryKey);
  if (!manual && previous === "paused") return true;

  // Show the account even when a guest upload is slow or stalled.
  emit();
  if (dirty) await flush(!manual);
  if (dirty || home.user !== user) return true;
  const before = home.state;
  const options = syncOptions();
  let failed = false,
    skipped = 0,
    permanent = false;
  for (const key of keys) {
    const slot = localStorage.getItem(key);
    const item = slot && localStorage.getItem(slot);
    if (!item || !slot) {
      localStorage.removeItem(key);
      continue;
    }
    try {
      const data = JSON.parse(item);
      if (
        !data?.runs ||
        typeof data.runs !== "object" ||
        Array.isArray(data.runs)
      )
        throw new SyntaxError();
      const {
        runs,
        attempts = {},
        notes,
        favs,
        history,
        dates,
        last,
      } = normalize(data);
      const { synced } = await api<{ synced: string[] }>(
        "state/guest",
        {
          user,
          runs,
          attempts,
          events: data.events,
          notes,
          favs,
          history,
          dates,
          last,
        },
        undefined,
        options,
      );
      if (localStorage.getItem(slot) !== item) continue;
      for (const cid of synced) delete runs[cid];
      const remaining = Object.keys(runs).length;
      if (remaining) {
        skipped += remaining;
        if (synced.length) localStorage.setItem(slot, JSON.stringify(data));
      } else {
        localStorage.removeItem(slot);
        localStorage.removeItem(key);
      }
    } catch (error) {
      failed = true;
      if (
        error instanceof SyntaxError ||
        (error instanceof ApiError && [400, 413, 422].includes(error.status))
      )
        permanent = true;
      if (options.signal.aborted) break;
    }
  }
  // Retry a lost response once on reload, not on every navigation or forever.
  if (failed || skipped) {
    localStorage.setItem(
      retryKey,
      permanent || skipped || previous ? "paused" : "retry",
    );
    if (manual || !previous)
      notify(
        failed
          ? "游客记录同步未完成，已保留在本机，可在设置中重试"
          : `${skipped} 个题库已停止公开，记录保留在本机`,
      );
  } else {
    localStorage.removeItem(retryKey);
  }
  const fresh = await api<Home>(
    "home",
    undefined,
    undefined,
    syncOptions(),
  ).catch(() => null);
  if (
    fresh?.user === user &&
    home.state === before &&
    !dirty &&
    fresh.version >= version
  ) {
    await cacheHome(scopeFor(user), fresh).catch(cacheWarning);
    if (home.state === before && !dirty) applyCloud(fresh);
  }
  if (!failed && !skipped && home.user === user)
    notify("游客记录已同步，已保留较快的进度");
  return failed || !!skipped;
}

function applyCloud(next: Home) {
  const active = activeCourse();
  if (
    home?.user === next.user &&
    next.user &&
    !next.reset &&
    active &&
    home.state.runs[active] &&
    !equal(home.state.runs[active], next.state.runs?.[active])
  ) {
    reconcile(next, home.state, base);
    return;
  }
  home = next;
  version = next.version;
  dirty = false;
  sent = undefined;
  pendingRaw = undefined;
  if (next.login || next.reset) return;
  base = normalize(next.state);
  if (next.local) {
    const guest = readGuest();
    home.state = normalize(guest);
    if (guest.marks && guest.marks !== home.state.marks) {
      try {
        saveGuest(home.state);
      } catch {
        notify("无法保存本机游客记录");
      }
    }
  } else home.state = base;
}

function activeCourse() {
  return location.hash.startsWith("#/quiz/")
    ? location.hash.split("/")[2]
    : undefined;
}

function reconcile(
  next: Home,
  local: State,
  ancestor?: State,
  hold = false,
  active = activeCourse(),
) {
  const cloud = normalize(next.state);
  const merged = equal(local, cloud)
    ? cloud
    : hold
      ? undefined
      : equal(ancestor, cloud)
        ? local
        : ancestor && rebase(ancestor, local, cloud, active);
  base = cloud;
  version = next.version;
  sent = undefined;
  home = {
    ...next,
    state: merged ?? local,
    guestPending: home.guestPending,
    conflict: merged ? undefined : { state: cloud, version, ancestor, active },
  };
  if (merged && equal(merged, cloud)) clearPending(home.user);
  else {
    dirty = true;
    saveLocal();
  }
}

export async function refresh(retryGuest = false) {
  await flush();
  const before = home?.state;
  const wasOffline = home?.offline;
  const next = await loadHome();
  const initial = !home || home.user !== next.user;
  if (initial || next.login || next.reset) {
    applyCloud(next);
    if (next.user && !next.reset) {
      try {
        const pending = readPending(next.user, version, base);
        if (pending) {
          const { saved, raw } = pending;
          pendingRaw = raw;
          const ancestor =
            !saved.conflict &&
            (saved.version === version || equal(saved.sent, base))
              ? base
              : saved.base;
          reconcile(next, saved.state, ancestor, saved.conflict, saved.active);
        }
      } catch {
        home.saveProblem = "无法读取本机进度，已载入云端记录";
      }
    }
  } else {
    // Course-list refreshes may race edits or an in-flight save.
    next.guestPending = home.guestPending;
    if (dirty || home.state !== before || next.version < version)
      home = {
        ...home,
        courses: next.courses,
        officialPacks: next.officialPacks,
        ai: next.ai,
        site: next.site,
        offline: next.offline,
        admin: next.admin,
      };
    else applyCloud(next);
  }
  if (
    !next.offline &&
    next.user &&
    !next.reset &&
    !next.guest &&
    (initial || retryGuest || wasOffline)
  ) {
    try {
      const pending = await syncGuest(retryGuest);
      if (home.user === next.user) home.guestPending = pending;
    } catch {
      home.guestPending = true;
      if (retryGuest) notify("无法合并本机记录，请检查网络和浏览器存储");
    }
  }
  emit();
  if (!next.offline && initial && dirty && !home.saveProblem) void flush(true);
}
export function change(p: Partial<State>) {
  home.state = { ...home.state, ...p };
  if (home.local) {
    try {
      saveGuest(home.state);
    } catch {
      notify("浏览器存储不可用，本次进度未保存");
    }
    emit();
    return;
  }
  dirty = true;
  saveLocal();
  emit();
  clearTimeout(timer);
  if (home.conflict) return;
  // Save a scored round before a quick restart can replace its answers.
  if (p.marks && !home.guest) void flush();
  else saveSoon();
}
let timer: number;
function saveSoon() {
  clearTimeout(timer);
  timer = window.setTimeout(() => void flush(), 230);
}
function saveLocal() {
  const key = siteKey("pending-" + home.user);
  const snapshot = { version, state: home.state, conflict: !!home.conflict };
  // A later edit can arrive before the reply to the previous POST. On reload
  // we need both the common base and that unconfirmed intermediate snapshot.
  try {
    const old = localStorage.getItem(key);
    if (old && old !== pendingRaw) archivePending(home.user, old);
    let raw = JSON.stringify({
      ...snapshot,
      base: home.conflict ? home.conflict.ancestor : base,
      active: home.conflict?.active,
      sent: sent !== home.state ? sent : undefined,
    });
    try {
      localStorage.setItem(key, raw);
    } catch {
      // Keep the user's edits even when storage cannot fit the merge metadata.
      raw = JSON.stringify(snapshot);
      localStorage.setItem(key, raw);
    }
    pendingRaw = raw;
    home.storageProblem = false;
  } catch {
    pendingRaw = undefined;
    home.storageProblem = true;
  }
}
function clearPending(user: string) {
  dirty = false;
  const key = siteKey("pending-" + user);
  try {
    if (pendingRaw && localStorage.getItem(key) === pendingRaw)
      localStorage.removeItem(key);
  } catch {
    // Storage access can be revoked after a successful server write.
  }
  pendingRaw = undefined;
}
async function latestFor(user: string) {
  const latest = await api<Home>("home", undefined, undefined, syncOptions());
  if (home.user !== user || latest.user !== user || latest.reset)
    throw new ApiError(409, "账号已变更，请重新登录");
  if (latest.version < version)
    throw new ApiError(409, "云端版本过旧，已暂停同步");
  return latest;
}

async function save(retry = true): Promise<void> {
  if (!dirty || !home?.user || home.conflict) return;
  const { state, user } = home;
  const previous = sent;
  sent = state;
  try {
    const keys = eventKeys(user),
      events = keys.flatMap((k) => JSON.parse(localStorage.getItem(k) || "[]"));
    const saved = await api<number>(
      "state",
      { state, user, version, events, studyLoop: true },
      undefined,
      syncOptions(),
    );
    if (home.user !== user) return;
    if (saved !== version + 1) throw Error("未收到保存确认");
    keys.forEach((k) => localStorage.removeItem(k));
    await cacheProgress(scopeFor(user), saved, state).catch(cacheWarning);
    if (home.user !== user) return;
    version = saved;
    base = state;
    sent = undefined;
    if (state === home.state) clearPending(user);
    else saveLocal();
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    sent = previous;
    if (!retry) throw error;
    const latest = await latestFor(user);
    if (latest.version === version) throw error;
    const cloud = normalize(latest.state);
    // A lost reply is not a concurrent edit. Replay only changes since the
    // already committed snapshot, including edits made during the GET.
    const confirmed = equal(cloud, previous) || equal(cloud, state);
    reconcile(latest, home.state, confirmed ? cloud : base);
    emit();
    if (dirty && !home.conflict) await save(false);
  }
}
export function flush(silent = false) {
  chain = chain.then(async () => {
    if (!dirty || home.conflict) return;
    if (!navigator.onLine) {
      markOffline();
      return;
    }
    const user = home.user;
    try {
      await save();
      if (home.user !== user || home.conflict) return;
      home.saveProblem = undefined;
      if (!dirty) home.storageProblem = false;
      emit();
    } catch (error) {
      if (home.user !== user || home.saveProblem) return;
      home.saveProblem =
        error instanceof ApiError ? error.message : "暂时无法连接云端";
      if (!silent && !pendingRaw) notify("暂时无法保存，请勿关闭页面");
      emit();
    }
  });
  return chain;
}
function backupBeforeReplace(state: State) {
  try {
    archivePending(home.user, JSON.stringify({ version, state }));
  } catch {
    throw Error("无法创建恢复前备份，未替换进度。请检查浏览器存储空间。");
  }
}

export async function resolveConflict(choice: "local" | "cloud") {
  const { user, state, conflict } = home;
  if (!conflict) throw Error("冲突已处理");
  const latest = await latestFor(user);
  if (home.conflict !== conflict || home.state !== state)
    throw Error("本机记录已变化，请重新确认");
  if (
    latest.version !== conflict.version ||
    !equal(normalize(latest.state), conflict.state)
  ) {
    reconcile(latest, state, conflict.ancestor, true, conflict.active);
    emit();
    throw Error("云端记录已变化，请重新比较后选择");
  }
  const selected =
    conflict.ancestor &&
    rebase(conflict.ancestor, state, conflict.state, conflict.active, choice);
  backupBeforeReplace(choice === "cloud" ? state : conflict.state);
  home.conflict = undefined;
  home.state = selected ?? (choice === "local" ? state : conflict.state);
  if (equal(home.state, base)) {
    clearPending(user);
    home.storageProblem = false;
    emit();
  } else {
    saveLocal();
    emit();
    await flush();
  }
}

export async function restoreRound(key: string, cid: string) {
  const { user, state } = home;
  if (!user || home.conflict) throw Error("请先处理同步冲突");
  await flush();
  if (dirty || home.user !== user || home.state !== state)
    throw Error("当前记录未同步或已变化，请重新确认");
  const backup = backups(user).find((b) => b.key === key);
  const course = home.courses.find((c) => c.id === cid);
  if (!backup || !course || !restorable(backup.state.runs[cid], course))
    throw Error("备份不可用或题库已更新");
  const run = state.runs[cid];
  if (run?.end && !run.finished)
    throw Error("请先完成该题库正在进行的模拟考试");
  const latest = await latestFor(user);
  if (
    latest.version !== version ||
    home.state !== state ||
    dirty ||
    latest.courses.find((c) => c.id === cid)?.rev !== course.rev
  )
    throw Error("题库或进度已更新，请刷新后重新确认");
  backupBeforeReplace(state);
  change(recoverRound(state, backup.state, cid));
  await flush();
}

export async function flushBeforeAuth() {
  if (!dirty) return;
  // A slow save must not hold the session open. Pending records are account-scoped.
  await Promise.race([
    flush(),
    new Promise((resolve) => setTimeout(resolve, 1200)),
  ]);
}
window.addEventListener("storage", (event) => {
  if (!home?.local) return;
  if (event.key === guestKey() && !event.newValue) location.reload();
  else if (event.key === localStorage.getItem(guestKey()) && event.newValue) {
    home.state = { ...home.state, ...readGuest() };
    emit();
  }
});
let reconnecting = false;
export async function reconnect() {
  if (!navigator.onLine || reconnecting || !home) return;
  reconnecting = true;
  try {
    if (home.offline) {
      await ensureCompatible();
      await refresh();
    } else await flush();
  } catch {
    // Stay on the current question if the network is up but the site isn't.
  } finally {
    reconnecting = false;
  }
}
window.addEventListener("offline", markOffline);
window.addEventListener("online", reconnect);
window.setInterval(() => {
  if (home?.offline && !document.hidden) void reconnect();
}, 30000);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) void flush().catch(notify);
  else if (home?.offline) void reconnect();
});
export function stat(c: Course, s: State) {
  const list = c.index.map((i) => s.marks[i.id]).filter(Boolean);
  return {
    n: list.length,
    at: Math.max(0, ...list.map((m) => m.at)),
    right: list.filter((m) => m.ok).length,
    wrong: list.filter((m) => m.review).length,
    first: list.filter((m) => m.first).length,
  };
}
export function current(c: Course, s: State) {
  const run = s.runs[c.id];
  return run?.rev === c.rev && !run.finished ? run : undefined;
}
export function build(
  c: Course,
  mode = "顺序",
  ids = c.index.map((i) => i.id),
  minutes = 0,
  points?: Record<string, number>,
): Run {
  const selected = new Set(ids),
    groups = new Map<string, Item[]>(),
    byId = new Map(c.index.map((i) => [i.id, i]));
  for (const q of c.index) {
    if (
      !q.groupId ||
      q.groupId === "-" ||
      (!minutes &&
        (mode === "今日题单" || !readingKey(q)) &&
        !selected.has(q.id))
    )
      continue;
    if (!groups.has(q.groupId)) groups.set(q.groupId, []);
    groups.get(q.groupId)!.push(q);
  }
  ids = ids.flatMap((id) => {
    const key = byId.get(id)?.groupId;
    if (!key || key === "-") return [id];
    const items = groups.get(key) || [];
    groups.delete(key);
    return items
      .sort((a, b) => (a.groupOrder || 0) - (b.groupOrder || 0))
      .map((q) => q.id);
  });
  return {
    cid: c.id,
    rev: c.rev,
    mode,
    optionSeed:
      mode === "随机" && !minutes
        ? Math.floor(Math.random() * 2 ** 32)
        : undefined,
    ids,
    pos: 0,
    res: {},
    time: Date.now(),
    end: minutes ? Date.now() + minutes * 60000 : undefined,
    points,
  };
}
export function shuffle<T>(xs: T[]) {
  let a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export function startDaily(plan: DailyPlan) {
  const pending = remaining(plan, home.courses, home.state);
  const course = home.courses.find((bank) => bank.id === pending[0]?.cid);
  if (!course) return;
  const end = pending.findIndex((item) => item.cid !== course.id);
  const batch = end < 0 ? pending : pending.slice(0, end);
  const run = build(
    course,
    "今日题单",
    batch.map((item) => item.id),
  );
  run.sources = Object.fromEntries(batch.map((item) => [item.id, item.source]));
  start(course, run, plan);
}
export function start(c: Course, run?: Run, daily?: DailyPlan) {
  const s = home.state;
  let r = run || current(c, s);
  if (!r) {
    r = build(c);
    r.pos = Math.max(
      0,
      r.ids.findIndex((id) => !s.marks[id]),
    );
  }
  if (!r.ids.length) {
    if (c.mine && !c.count) go("import/" + c.id);
    else notify("当前筛选下没有可练习的题目");
    return;
  }
  if (
    run &&
    current(c, s)?.end &&
    !confirm("开始新练习将替换进行中的模拟考试，确定继续？")
  )
    return;
  change({
    ...(daily && { daily }),
    last: c.id,
    runs: { ...s.runs, [c.id]: r },
  });
  go("quiz/" + c.id);
}
export function record(
  s: State,
  entries: [string, boolean][],
  sources?: Run["sources"],
) {
  const marks = { ...s.marks },
    days = { ...s.days };
  const attempts = home.local ? { ...s.attempts } : undefined;
  const at = Date.now();
  const day = studyDay(at);
  const d = { ...(days[day] || { n: 0, right: 0 }) };
  for (const [id, ok] of entries) {
    if (attempts) attempts[id] = [...(attempts[id] || []), [at, ok]];
    const m = marks[id];
    marks[id] = {
      ...advance(m, ok, day, sources?.[id] === "模考专项"),
      first: m?.first ?? ok,
      ok,
      tries: (m?.tries || 0) + 1,
      at,
    };
    d.n++;
    if (ok) d.right++;
  }
  days[day] = d;
  return { marks, days, attempts };
}
export function getState() {
  return home.state;
}
export async function stream(
  action: string,
  body: unknown,
  show?: (v: string) => void,
  signal?: AbortSignal,
) {
  const r = await request("ai/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!r.ok) throw Error((await r.json()).detail || "AI 暂不可用");
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  let t = "",
    pending = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    pending += value;
    let lines = pending.split("\n");
    pending = lines.pop()!;
    for (let line of lines) {
      if (!line.startsWith("data: ")) continue;
      let data = line.slice(6).trim();
      if (data === "[DONE]") {
        if (!t) throw Error("模型未返回内容");
        show?.(t);
        return t;
      }
      const v = JSON.parse(data);
      if (v.error) throw Error(v.error);
      t += v.text;
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) show?.(t);
    }
  }
  throw Error("连接已中断，请重新发送");
}
export async function solve(q: Q) {
  const text = await stream("solve", { q });
  const v = JSON.parse(
    text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1),
  );
  const raw = String(v.answer ?? "").trim();
  let answer = q.answer || raw;
  if (!q.answer && q.options.length) {
    answer = q.kind === "判断题" ? judgeAnswer(raw) : choiceAnswer(raw);
  }
  if (
    !answer ||
    (q.options.length &&
      (!/^[A-H]+$/.test(answer) ||
        Array.from(answer as string).some(
          (a) => !q.options[a.charCodeAt(0) - 65],
        ) ||
        (q.kind !== "多选题" && answer.length !== 1)))
  )
    throw Error("无法确定答案，请手动核对");
  return {
    ...q,
    answer: q.options.length
      ? [...new Set(answer)].sort().join("")
      : q.answer || raw,
    source: q.answer ? q.source : "AI 生成",
    ai_explanation: !!(
      q.ai_explanation ||
      (!q.explanation && v.explanation) ||
      (!q.pitfall && v.pitfall)
    ),
    explanation: q.explanation || String(v.explanation || ""),
    pitfall: q.pitfall || String(v.pitfall || ""),
  };
}

type Attempt = {
  id: string;
  course: string;
  question: string;
  answer: string;
  ok: boolean | null;
  duration: number;
  mode: string;
  device: string;
  at: number;
};
function eventKeys(user: string) {
  return Object.keys(localStorage).filter((key) =>
    key.startsWith(siteKey("event-" + user + "-")),
  );
}
export function enqueue(
  r: Run,
  entries: [string, string, boolean | undefined, number][],
) {
  const batch: Attempt[] = entries.map(([question, answer, ok, duration]) => ({
    id: Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"),
    course: r.cid,
    question,
    answer,
    ok: ok ?? null,
    duration: Math.max(0, Math.round(duration)),
    mode: r.end
      ? "模考"
      : r.mode.includes("错题") || r.sources?.[question] === "到期复习"
        ? "错题复习"
        : "练习",
    device: native ? "app" : "web",
    at: Date.now(),
  }));
  if (!batch.length) return {};
  if (home.local) return { events: [...(home.state.events || []), ...batch] };
  try {
    localStorage.setItem(
      siteKey("event-" + home.user + "-" + batch[0].id),
      JSON.stringify(batch),
    );
  } catch {
    notify("无法保存作答事件，请检查本机存储");
  }
  return {};
}
