import { useSyncExternalStore } from "react";
import { choiceAnswer, judgeAnswer } from "./aiImport";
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
];
export interface Item {
  id: string;
  chapter: string;
  kind: string;
}
export interface Q extends Item {
  stem: string;
  level: string;
  options: string[];
  answer: string;
  expected?: string;
  stdin?: string;
  explanation: string;
  pitfall: string;
  source: string;
}
export interface Course {
  id: string;
  name: string;
  description: string;
  count: number;
  index: Item[];
  code: string;
  mine: boolean;
  public: boolean;
  builtIn: boolean;
  rev: number;
}
export interface Full extends Course {
  questions: Q[];
}
export interface Result {
  draft: string;
  output?: string;
  done?: boolean;
  ok?: boolean;
  flag?: boolean;
  shown?: boolean;
}
export interface Run {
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
interface Mark {
  first: boolean;
  ok: boolean;
  tries: number;
  at: number;
}
interface State {
  danmaku?: boolean;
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
    cid?: string;
    at: number;
    name: string;
    score: number;
    total: number;
  }[];
  attempts?: Record<string, [number, boolean][]>;
  extra: Record<string, Partial<Q>>;
}
interface Home {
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
export const today = (n = 0) =>
  new Date(Date.now() + 28800000 + n * 86400000).toISOString().slice(0, 10);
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
export function go(path: string) {
  location.hash = "/" + path;
}
export function notify(msg: unknown) {
  window.dispatchEvent(
    new CustomEvent("notice", {
      detail: msg instanceof Error ? msg.message : String(msg),
    }),
  );
}
export async function api<T = unknown>(
  url: string,
  data?: unknown,
  method?: string,
  options?: Pick<RequestInit, "keepalive" | "signal">,
): Promise<T> {
  const form = data instanceof FormData;
  const r = await fetch("/api/" + url, {
    ...options,
    method: method || (data === undefined ? "GET" : "POST"),
    headers: {
      "x-study": "1",
      ...(form ? {} : { "Content-Type": "application/json" }),
    },
    body: form ? data : JSON.stringify(data),
  });
  const o = await r.json().catch(() => null);
  if (!r.ok)
    throw Error(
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
  conflict = false;
const listeners = new Set<() => void>();
function emit() {
  home = { ...home };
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
const guestKey = "dppffe-guest-v1";
function saveGuest(state: State) {
  let slot = localStorage.getItem(guestKey);
  if (!slot) {
    slot = guestKey + ":data:" + Date.now();
    localStorage.setItem(guestKey, slot);
  }
  localStorage.setItem(slot, JSON.stringify(state));
}
function readGuest(): Partial<State> {
  try {
    const slot = localStorage.getItem(guestKey);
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

async function syncGuest(next: Home) {
  const prefix = guestKey + ":pending:" + next.user + ":";
  const slot = localStorage.getItem(guestKey);
  if (slot) {
    // Move only a pointer: copying the whole guest snapshot can exhaust storage.
    localStorage.setItem(prefix + slot, slot);
    localStorage.removeItem(guestKey);
  }
  if (next.reset) return next;
  const pending = Object.keys(localStorage).filter((key) =>
    key.startsWith(prefix),
  );
  if (!pending.length) return next;
  const memberKey = "pending-" + next.user;
  const member = localStorage.getItem(memberKey);
  const saved = member && JSON.parse(member);
  if (saved && saved.version === next.version) {
    await api("state", { ...saved, user: next.user });
    if (localStorage.getItem(memberKey) === member)
      localStorage.removeItem(memberKey);
  }
  let skipped = 0;
  for (const key of pending) {
    const slot = localStorage.getItem(key);
    if (!slot) continue;
    const item = localStorage.getItem(slot);
    if (!item) {
      localStorage.removeItem(key);
      continue;
    }
    const {
      runs,
      attempts = {},
      notes,
      favs,
      history,
      dates,
      last,
    }: State = JSON.parse(item);
    const { synced } = await api<{ synced: string[] }>("state/guest", {
      user: next.user,
      runs,
      attempts,
      notes,
      favs,
      history,
      dates,
      last,
    });
    for (const cid of synced) delete runs[cid];
    const remaining = Object.keys(runs).length;
    if (remaining) {
      skipped += remaining;
      if (synced.length)
        localStorage.setItem(
          slot,
          JSON.stringify({ runs, attempts, notes, favs, history, dates, last }),
        );
    } else {
      localStorage.removeItem(slot);
      localStorage.removeItem(key);
    }
  }
  const fresh = await api<Home>("home");
  notify(
    skipped
      ? `${skipped} 门课程已停止公开，记录保留在本机`
      : "游客记录已同步，已保留较快的进度",
  );
  return fresh;
}

export async function refresh() {
  await flush();
  let next = await api<Home>("home");
  if (next.user && !next.guest) {
    try {
      next = await syncGuest(next);
    } catch {
      notify("游客记录同步未完成，已保留在本机，刷新后重试");
      next = await api<Home>("home").catch(() => next);
    }
  }
  version = next.version;
  conflict = false;
  if (!next.login && !next.reset) {
    if (next.local) next.state = { ...next.state, ...readGuest() };
    const local = !next.local && localStorage.getItem("pending-" + next.user);
    if (local) {
      const p = JSON.parse(local);
      if (p.version === version) {
        next.state = p.state;
        dirty = true;
      } else notify("云端记录已更新，本机未同步记录已保留在浏览器中");
    }
    next.state = {
      ...{
        goal: 30,
        dates: {},
        marks: {},
        runs: {},
        days: {},
        notes: {},
        tasks: {},
        favs: [],
        chats: {},
        history: [],
        extra: {},
      },
      ...next.state,
    };
  }
  home = next;
  emit();
  if (dirty) void flush().catch(notify);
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
  emit();
  saveLocal();
  clearTimeout(timer);
  // Save a scored round before a quick restart can replace its answers.
  if (p.marks && !home.guest) void flush().catch(notify);
  else timer = window.setTimeout(() => void flush().catch(notify), 230);
}
let timer: number;
function saveLocal() {
  try {
    localStorage.setItem(
      "pending-" + home.user,
      JSON.stringify({ version, state: home.state }),
    );
  } catch {
    notify("浏览器存储不足，请保持联网");
  }
}
export function flush() {
  chain = chain
    .catch(() => {})
    .then(async () => {
      if (!dirty || !home?.user) return;
      if (conflict) throw Error("进度已在别处更新，请刷新页面");
      const state = home.state;
      try {
        version = await api<number>("state", {
          state,
          user: home.user,
          version,
        });
        if (state === home.state) {
          dirty = false;
          localStorage.removeItem("pending-" + home.user);
        } else saveLocal();
      } catch (e) {
        if (String(e).includes("另一台") || String(e).includes("账号已"))
          conflict = true;
        throw e;
      }
    });
  return chain;
}
window.addEventListener("storage", (event) => {
  if (!home?.local) return;
  if (event.key === guestKey && !event.newValue) location.reload();
  else if (event.key === localStorage.getItem(guestKey) && event.newValue) {
    home.state = { ...home.state, ...readGuest() };
    emit();
  }
});
window.addEventListener("online", () => void flush().catch(notify));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) void flush().catch(notify);
});
export function stat(c: Course, s: State) {
  const list = c.index.map((i) => s.marks[i.id]).filter(Boolean);
  return {
    n: list.length,
    at: Math.max(0, ...list.map((m) => m.at)),
    right: list.filter((m) => m.ok).length,
    wrong: list.filter((m) => !m.ok).length,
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
  return {
    cid: c.id,
    rev: c.rev,
    mode,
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
export function start(c: Course, run?: Run) {
  const s = home.state;
  let r = run || current(c, s);
  if (!r) {
    r = build(c);
    r.pos = Math.max(
      0,
      c.index.findIndex((q) => !s.marks[q.id]),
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
  change({ last: c.id, runs: { ...s.runs, [c.id]: r } });
  go("quiz/" + c.id);
}
export function record(s: State, entries: [string, boolean][]) {
  const marks = { ...s.marks },
    days = { ...s.days };
  const attempts = home.local ? { ...s.attempts } : undefined;
  const at = Date.now();
  const d = { ...(days[today()] || { n: 0, right: 0 }) };
  for (const [id, ok] of entries) {
    if (attempts) attempts[id] = [...(attempts[id] || []), [at, ok]];
    const m = marks[id];
    marks[id] = {
      first: m?.first ?? ok,
      ok,
      tries: (m?.tries || 0) + 1,
      at,
    };
    d.n++;
    if (ok) d.right++;
  }
  days[today()] = d;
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
  const r = await fetch("/api/ai/" + action, {
    method: "POST",
    headers: { "x-study": "1", "Content-Type": "application/json" },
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
    explanation: q.explanation || String(v.explanation || ""),
    pitfall: q.pitfall || String(v.pitfall || ""),
  };
}
