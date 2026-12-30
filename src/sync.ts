import { siteKey } from "./apiClient";
import type { Course, Run, State } from "./store";
import { advance, studyDay } from "./studyLoop";

export function normalize(state: Partial<State>): State {
  let marks = state.marks ?? {};
  for (const [id, mark] of Object.entries(marks)) {
    if (mark?.ok === false && !mark.review) {
      if (marks === state.marks) marks = { ...marks };
      marks[id] = { ...mark, ...advance(undefined, false, studyDay()) };
    }
  }
  return {
    goal: 30,
    dates: {},
    runs: {},
    days: {},
    notes: {},
    tasks: {},
    favs: [],
    chats: {},
    history: [],
    extra: {},
    ...state,
    marks,
  };
}

export const equal = (a: unknown, b: unknown) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

interface Snapshot {
  version: number;
  state: State;
  base?: State;
  sent?: State;
  conflict?: boolean;
  active?: string;
}

function validRun(run: Run, id: string) {
  return (
    run?.cid === id &&
    Number.isInteger(run.rev) &&
    typeof run.mode === "string" &&
    Number.isFinite(run.time) &&
    Array.isArray(run.ids) &&
    run.ids.every((q) => typeof q === "string") &&
    Number.isInteger(run.pos) &&
    run.pos >= 0 &&
    run.pos < run.ids.length &&
    run.res &&
    Object.values(run.res).every((r) => typeof r?.draft === "string")
  );
}

function validState(s: State) {
  return (
    s?.runs &&
    typeof s.runs === "object" &&
    !Array.isArray(s.runs) &&
    Object.entries(s.runs).every(([id, r]) => validRun(r, id)) &&
    s.marks &&
    typeof s.marks === "object" &&
    !Array.isArray(s.marks) &&
    Array.isArray(s.favs)
  );
}

function parseSnapshot(raw: string): Snapshot | undefined {
  try {
    const s = JSON.parse(raw);
    if (Number.isSafeInteger(s?.version) && validState(s.state)) {
      return {
        version: s.version,
        state: normalize(s.state),
        conflict: s.conflict === true,
        active: typeof s.active === "string" ? s.active : undefined,
        base: validState(s.base) ? normalize(s.base) : undefined,
        sent: validState(s.sent) ? normalize(s.sent) : undefined,
      };
    }
  } catch {
    // One damaged browser entry must not hide the other backups.
  }
}

export function archivePending(user: string, raw: string) {
  const prefix = siteKey(`conflict-${user}-`);
  let at = Date.now();
  while (localStorage.getItem(prefix + at) !== null) at++;
  localStorage.setItem(prefix + at, raw);
}

export function readPending(user: string, version: number, cloud: State) {
  const key = siteKey("pending-" + user);
  const raw = localStorage.getItem(key);
  if (!raw) return;
  const saved = parseSnapshot(raw);
  if (saved && !equal(saved.state, cloud)) {
    if (
      saved.version === version ||
      saved.base ||
      Object.keys(saved.state.runs).length
    )
      return { raw, saved };
  }
  if (!saved || !equal(saved.state, cloud)) archivePending(user, raw);
  if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
}

export function backups(user: string) {
  const prefix = siteKey(`conflict-${user}-`);
  return Object.keys(localStorage)
    .filter(
      (key) => key.startsWith(prefix) && /^\d+$/.test(key.slice(prefix.length)),
    )
    .sort(
      (a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length)),
    )
    .flatMap((key) => {
      const saved = parseSnapshot(localStorage.getItem(key) || "");
      return saved
        ? [{ key, at: Number(key.slice(prefix.length)), state: saved.state }]
        : [];
    });
}

export function restorable(run: Run, course: Course) {
  const ids = new Set(course.index.map((q) => q.id));
  return (
    validRun(run, course.id) &&
    run.rev === course.rev &&
    new Set(run.ids).size === run.ids.length &&
    run.ids.every((id) => ids.has(id))
  );
}

// Restore just this round. Historical totals cannot be reconstructed from the
// latest mark per question, so don't replay answers or reset unrelated history.
export function recoverRound(
  current: State,
  backup: State,
  cid: string,
): State {
  const run = backup.runs[cid];
  const marks = { ...current.marks };
  for (const id of run.ids) {
    const mark = backup.marks[id];
    if (
      mark &&
      (!marks[id] || (mark.at > marks[id].at && mark.tries >= marks[id].tries))
    )
      marks[id] = mark;
  }
  return {
    ...current,
    last: cid,
    runs: { ...current.runs, [cid]: run },
    marks,
  };
}

type Choice = "local" | "cloud";

function mergeMap<T>(
  base: Record<string, T>,
  local: Record<string, T>,
  cloud: Record<string, T>,
  choice?: Choice,
) {
  const result = { ...cloud };
  for (const id of new Set([...Object.keys(base), ...Object.keys(local)])) {
    if (equal(local[id], base[id]) || equal(local[id], cloud[id])) continue;
    if (!equal(cloud[id], base[id])) {
      if (!choice) return;
      if (choice === "cloud") continue;
    }
    if (Object.hasOwn(local, id)) result[id] = local[id];
    else delete result[id];
  }
  return result;
}

function practice({ runs, marks, days, history, last }: State) {
  return { runs, marks, days, history, last };
}

function mergePractice(
  base: State,
  local: State,
  cloud: State,
  active?: string,
) {
  if (
    active &&
    local.runs[active] &&
    !equal(local.runs[active], cloud.runs[active]) &&
    !equal(base.runs[active], cloud.runs[active])
  )
    return;
  const runs = mergeMap(base.runs, local.runs, cloud.runs);
  const marks = mergeMap(base.marks, local.marks, cloud.marks);
  if (!runs || !marks) return;
  const merged = { ...practice(cloud), runs, marks };
  // Shared answers can represent one acknowledged save. Never add their daily
  // counters twice or infer an answer order when both devices scored the same item.
  const overlap = Object.keys(local.marks).some(
    (id) =>
      !equal(local.marks[id], base.marks[id]) &&
      !equal(cloud.marks[id], base.marks[id]),
  );
  if (overlap && !equal(local.marks, cloud.marks)) return;
  if (!equal(local.days, base.days) && !overlap) {
    const days = { ...cloud.days };
    for (const [day, counts] of Object.entries(local.days)) {
      const n = counts.n - (base.days[day]?.n ?? 0);
      const right = counts.right - (base.days[day]?.right ?? 0);
      if (n < 0 || right < 0 || right > n) return;
      if (n)
        days[day] = {
          n: (days[day]?.n ?? 0) + n,
          right: (days[day]?.right ?? 0) + right,
        };
    }
    merged.days = days;
  }
  if (!equal(local.history, base.history)) {
    const records = new Map(cloud.history.map((row) => [row.at, row]));
    for (const row of local.history) {
      if (records.has(row.at) && !equal(row, records.get(row.at))) return;
      records.set(row.at, row);
    }
    merged.history = [...records.values()]
      .sort((a, b) => b.at - a.at)
      .slice(0, 80);
  }
  if (
    local.last !== base.last ||
    (local.last && !equal(local.runs[local.last], base.runs[local.last]))
  )
    merged.last = local.last;
  return merged;
}

export function rebase(
  base: State,
  local: State,
  cloud: State,
  active?: string,
  choice?: Choice,
): State | undefined {
  const progress = mergePractice(base, local, cloud, active);
  if (!progress && !choice) return;
  // The daily counters are shared between courses. If progress truly diverged,
  // keep the chosen practice snapshot coherent, but merge unrelated edits.
  const merged = {
    ...cloud,
    ...(progress ?? practice(choice === "local" ? local : cloud)),
  };
  if (local.focus || cloud.focus) {
    const focus = mergeMap(
      base.focus ?? {},
      local.focus ?? {},
      cloud.focus ?? {},
      choice,
    );
    if (!focus) return;
    merged.focus = focus;
  }
  if (
    local.daily &&
    (!cloud.daily ||
      local.daily.day > cloud.daily.day ||
      equal(base.daily, cloud.daily))
  )
    merged.daily = local.daily;
  for (const key of ["notes", "dates", "tasks", "chats", "extra"] as const) {
    const map = mergeMap<unknown>(base[key], local[key], cloud[key], choice);
    if (!map) return;
    Object.assign(merged, { [key]: map });
  }
  const favs = new Set(cloud.favs);
  const original = new Set(base.favs),
    selected = new Set(local.favs);
  for (const id of original) if (!selected.has(id)) favs.delete(id);
  for (const id of selected) if (!original.has(id)) favs.add(id);
  merged.favs = [...favs];
  for (const key of [
    "goal",
    "examDate",
    "targets",
    "danmaku",
    "danmakuOpacity",
    "autoFill",
  ] as const) {
    if (equal(local[key], base[key])) continue;
    if (!equal(cloud[key], base[key]) && !equal(cloud[key], local[key])) {
      if (!choice) return;
      if (choice === "cloud") continue;
    }
    Object.assign(merged, { [key]: local[key] });
  }
  return merged;
}
