import type { Course, State } from "./store";
import type { Summary } from "./stats";

const dayMs = 86400000;
const intervals = [1, 3, 7, 15];
export const studyDay = (at = Date.now()) =>
  new Date(at + 28800000).toISOString().slice(0, 10);
export const shiftDay = (day: string, count: number) =>
  new Date(Date.parse(day) + count * dayMs).toISOString().slice(0, 10);
const monday = (day: string) =>
  shiftDay(day, -((new Date(day).getUTCDay() + 6) % 7));

export interface Schedule {
  review?: { step: number; due: string };
  reviewed?: string[];
}

export function advance(
  old: Schedule | undefined,
  ok: boolean,
  day: string,
  focus = false,
): Schedule {
  const review = old?.review;
  const due = review && review.due <= day;
  const reviewed = old?.reviewed?.filter((date) => date >= monday(day)) ?? [];
  if (due) reviewed.push(day);
  const step = ok && review ? review.step + 1 : 0;
  return {
    review:
      ok && !due && (!focus || review)
        ? review
        : step < intervals.length
          ? { step, due: shiftDay(day, intervals[step]) }
          : undefined,
    reviewed: reviewed.length ? reviewed : undefined,
  };
}

export function queue(courses: Course[], state: State, day: string) {
  const dates: Record<string, number> = {};
  let done = 0,
    due = 0,
    total = 0;
  const start = monday(day);
  for (const course of courses) {
    for (const { id } of course.index) {
      const mark = state.marks[id];
      const date = mark?.review?.due;
      if (date) {
        dates[date] = (dates[date] || 0) + 1;
        total++;
        if (date <= day) due++;
      }
      done +=
        mark?.reviewed?.filter((stamp) => stamp >= start && stamp <= day)
          .length ?? 0;
    }
  }
  const next = Object.keys(dates)
    .sort()
    .find((date) => date > day);
  return { dates, next, due, total, done };
}

export function weekly(days: State["days"], day: string) {
  let streak = 0,
    count = 0,
    right = 0;
  const checked = !!days[day]?.n;
  for (
    let cursor = checked ? day : shiftDay(day, -1);
    days[cursor]?.n;
    cursor = shiftDay(cursor, -1)
  )
    streak++;
  for (let cursor = monday(day); cursor <= day; cursor = shiftDay(cursor, 1)) {
    count += days[cursor]?.n ?? 0;
    right += days[cursor]?.right ?? 0;
  }
  return { streak, count, right, checked };
}

export type Source = "到期复习" | "薄弱补强" | "今日新题" | "模考专项";
export interface DailyPlan {
  day: string;
  items: { cid: string; id: string; source: Source; since?: number }[];
}
export interface FocusPlan {
  cid: string;
  created: number;
  tasks: { day: string; target: string; ids: string[]; done?: boolean }[];
}

export function focusDraft(
  course: Course,
  weak: { name: string; ids: string[] }[],
  limit: number,
  created = Date.now(),
): FocusPlan {
  const available = new Set(course.index.map((item) => item.id));
  const tasks: FocusPlan["tasks"] = [];
  for (const topic of weak) {
    const ids = topic.ids.filter((id) => available.delete(id));
    for (let offset = 0; offset < ids.length; offset += limit)
      tasks.push({
        day: shiftDay(studyDay(created), tasks.length),
        target: topic.name,
        ids: ids.slice(offset, offset + limit),
      });
  }
  return { cid: course.id, created, tasks };
}

export function saveFocus(state: State, plan: FocusPlan) {
  let key = plan.created;
  while (state.focus?.[key]) key++;
  return { focus: { ...state.focus, [key]: plan } };
}

function withFocus(
  plan: DailyPlan,
  state: State,
  courses: Course[],
): DailyPlan {
  if (!state.focus) return plan;
  const available = new Map(
    courses.map((course) => [
      course.id,
      new Set(course.index.map((item) => item.id)),
    ]),
  );
  const additions = new Map<string, DailyPlan["items"][number]>();
  for (const { cid, created, tasks } of Object.values(state.focus))
    for (const task of tasks) {
      if (task.done || task.day > plan.day) continue;
      for (const id of task.ids)
        if (
          available.get(cid)?.has(id) &&
          (!state.marks[id] || state.marks[id].at < created)
        )
          additions.set(id, { cid, id, source: "模考专项", since: created });
    }
  const items = plan.items.filter((item) => item.source !== "模考专项");
  return {
    day: plan.day,
    items: [
      ...items.filter(
        (item) => item.source === "到期复习" && !additions.has(item.id),
      ),
      ...additions.values(),
      ...items.filter(
        (item) => item.source !== "到期复习" && !additions.has(item.id),
      ),
    ],
  };
}
export const subjects = ["政治", "英语"] as const;
export const defaultGoals = { 政治: 20, 英语: 10 };
export const weakTopics = (stats?: Summary) =>
  stats && stats.total >= 50
    ? stats.topics
        .filter((topic) => topic.n >= 10 && topic.correct < topic.n)
        .slice(0, 3)
    : [];

export function schedule(
  courses: Course[],
  state: State,
  day: string,
  stats?: Summary,
): DailyPlan {
  if (state.daily?.day === day) return withFocus(state.daily, state, courses);
  const items: DailyPlan["items"] = [];
  const weak = weakTopics(stats).map((topic) => topic.topic);
  const left = { ...(state.targets ?? defaultGoals) };
  for (const subject of subjects)
    left[subject] -=
      stats?.subjects.find((row) => row.subject === subject)?.today ?? 0;
  const candidates = courses.flatMap((course) =>
    course.index.flatMap((question) => {
      const { id } = question;
      const mark = state.marks[id];
      const due = mark?.review?.due;
      if (due && due > day) return [];
      const rank = weak.findIndex(
        (key) => question.tags?.[key] && question.tags[key] !== "pending",
      );
      const subject = subjects.find((name) =>
        question.subject
          ? question.subject === name
          : question.chapter.includes(name) || course.name.includes(name),
      );
      if (!due && rank < 0 && (mark || !subject)) return [];
      if (!due && mark && studyDay(mark.at) === day) return [];
      return [
        {
          cid: course.id,
          id,
          subject,
          due,
          priority: due ? -1 : rank < 0 ? weak.length : rank,
        },
      ];
    }),
  );
  candidates.sort(
    (first, second) =>
      first.priority - second.priority ||
      (first.due ?? "").localeCompare(second.due ?? "") ||
      first.cid.localeCompare(second.cid),
  );
  for (const { cid, id, due, priority, subject } of candidates) {
    const source = due
      ? "到期复习"
      : priority < weak.length
        ? "薄弱补强"
        : "今日新题";
    if (!due && subject && left[subject] <= 0) continue;
    if (!due && !subject && items.length >= state.goal) continue;
    if (subject) left[subject]--;
    items.push({ cid, id, source });
  }
  return withFocus({ day, items }, state, courses);
}

export function remaining(plan: DailyPlan, courses: Course[], state: State) {
  const available = new Map(
    courses.map((course) => [
      course.id,
      new Set(course.index.map((item) => item.id)),
    ]),
  );
  return plan.items.filter(
    ({ cid, id, since }) =>
      available.get(cid)?.has(id) &&
      (!state.marks[id] ||
        (since
          ? state.marks[id].at < since
          : studyDay(state.marks[id].at) < plan.day)),
  );
}
