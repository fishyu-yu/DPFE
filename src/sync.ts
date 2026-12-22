import { siteKey } from "./apiClient";
import type { State } from "./store";

export function normalize(state: Partial<State>): State {
  return {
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
    ...state,
  };
}

export function archivePending(user: string, raw: string) {
  const key = siteKey("pending-" + user);
  localStorage.setItem(siteKey(`conflict-${user}-${Date.now()}`), raw);
  if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
}

const equal = (a: unknown, b: unknown) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

export function readPending(user: string, version: number, cloud: State) {
  const key = siteKey("pending-" + user);
  const raw = localStorage.getItem(key);
  if (!raw) return;
  let saved;
  try {
    saved = JSON.parse(raw);
  } catch {
    // A broken snapshot must not prevent loading the account.
  }
  const state = saved?.state;
  if (state?.runs && state.marks && Array.isArray(state.favs)) {
    const local = normalize(state);
    if (equal(local, cloud)) {
      // The server may have committed a save whose response was lost.
      if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
      return;
    }
    if (saved.version === version) return local;
  }
  archivePending(user, raw);
}

// Replay only independent edits. A run, its marks and the daily totals must
// never be stitched together from two divergent attempts at the same time.
export function rebase(base: State, local: State, cloud: State) {
  const merged = { ...cloud };
  const practice = ["runs", "marks", "days", "history"] as const;
  const changed = (s: State) =>
    practice.some((key) => !equal(base[key], s[key]));
  if (
    changed(local) &&
    changed(cloud) &&
    practice.some((key) => !equal(local[key], cloud[key]))
  )
    return;
  for (const key of Object.keys(local) as (keyof State)[]) {
    if (equal(local[key], base[key]) || equal(local[key], cloud[key])) continue;
    if (!equal(cloud[key], base[key])) return;
    Object.assign(merged, { [key]: local[key] });
  }
  return merged;
}
