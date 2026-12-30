import { test, expect } from "@playwright/test";
import {
  advance,
  focusDraft,
  saveFocus,
  queue,
  remaining,
  schedule,
  studyDay,
  weekly,
} from "../src/studyLoop";
import type { Course, State } from "../src/store";
import type { Summary } from "../src/stats";

const day = "2026-12-29";
const yesterday = Date.parse("2026-12-28T08:00:00Z");
const courses = [
  {
    id: "bank",
    name: "英语",
    index: [
      { id: "pending", tags: { weak: "pending" } },
      { id: "new" },
      { id: "weak", tags: { weak: "manual" } },
      { id: "due", tags: { weak: "import" } },
      { id: "later", tags: { weak: "manual" } },
    ].map((item) => ({ ...item, chapter: "英语", kind: "单选题" })),
  },
] as Course[];
const state = {
  marks: {
    due: { at: yesterday, review: { due: day, step: 0 } },
    later: { at: yesterday, review: { due: "2026-12-30", step: 0 } },
  },
  targets: { 英语: 4, 政治: 1 },
} as State;
const stats = {
  total: 50,
  subjects: [{ subject: "英语", today: 1 }],
  topics: [{ topic: "weak", n: 10, correct: 4 }],
} as Summary;

test("模考专项先预览再追加，保留原计划、固定题单与到期进度", () => {
  const created = Date.parse("2026-12-29T02:00:00Z");
  const previous = {
    cid: "bank",
    created: yesterday,
    tasks: [{ day, target: "原计划", ids: ["later"], done: true }],
  };
  const before: State = {
    ...state,
    focus: { old: previous },
    daily: { day, items: [{ id: "new", cid: "bank", source: "今日新题" }] },
  };
  const plan = focusDraft(
    courses[0],
    [
      { name: "重点", ids: ["due", "weak", "missing"] },
      { name: "另一个", ids: ["weak", "pending"] },
    ],
    2,
    created,
  );
  expect(Object.keys(before.focus!)).toEqual(["old"]);
  expect(plan.tasks).toEqual([
    { day, target: "重点", ids: ["due", "weak"] },
    { day: "2026-12-30", target: "另一个", ids: ["pending"] },
  ]);
  const saved = { ...before, ...saveFocus(before, plan) };
  expect(saved.focus.old).toEqual(previous);
  expect(saved.daily).toEqual(before.daily);
  expect(saved.marks.due).toEqual(state.marks.due);
  expect(saved.marks.weak).toBeUndefined();
  expect(advance(undefined, true, day, true).review).toEqual({
    step: 0,
    due: "2026-12-30",
  });
  expect(advance(undefined, true, day).review).toBeUndefined();
  const today = schedule(courses, saved, day);
  expect(today.items.map((item) => item.id)).toEqual(["due", "weak", "new"]);
  expect(today.items[0].source).toBe("模考专项");
  expect(remaining(today, courses, saved)).toHaveLength(3);
  expect(Object.keys(saveFocus(saved, plan).focus)).toHaveLength(3);
  saved.focus[created].tasks[0].done = true;
  expect(schedule(courses, { ...saved, daily: today }, day)).toEqual(
    before.daily,
  );
});

test("模考当天错题可立即重做，已重做的专项不会挡住次日间隔复习", () => {
  const created = Date.parse("2026-12-29T02:00:00Z");
  const old = structuredClone(state);
  old.marks.due.at = created - 100;
  old.marks.due.review = { step: 0, due: "2026-12-30" };
  const plan = focusDraft(
    courses[0],
    [{ name: "重点", ids: ["due"] }],
    1,
    created,
  );
  const saved = { ...old, ...saveFocus(old, plan) };
  const today = schedule(courses, saved, day);
  expect(remaining(today, courses, saved).map((item) => item.id)).toContain(
    "due",
  );
  saved.marks.due.at = created + 100;
  expect(remaining(today, courses, saved).map((item) => item.id)).not.toContain(
    "due",
  );
  expect(
    schedule(courses, saved, "2026-12-30").items.find(
      (item) => item.id === "due",
    )?.source,
  ).toBe("到期复习");
});

test("到期才推进，错答重置，完成 15 天后毕业", () => {
  let mark = advance(undefined, false, day);
  expect(mark.review).toEqual({ step: 0, due: "2026-12-30" });
  expect(advance(mark, true, day)).toEqual(mark);
  mark = advance(mark, true, "2026-12-30");
  expect(mark.review).toEqual({ step: 1, due: "2027-01-02" });
  expect(advance(mark, false, "2026-12-31").review).toEqual({
    step: 0,
    due: "2027-01-01",
  });
  mark = advance(mark, true, "2027-01-03");
  expect(mark.review).toEqual({ step: 2, due: "2027-01-10" });
  mark = advance(mark, true, "2027-01-10");
  expect(mark.review).toEqual({ step: 3, due: "2027-01-25" });
  expect(advance(mark, true, "2027-01-25").review).toBeUndefined();
});

test("题单按来源去重、扣除科目进度，刷新与作答都不换题", () => {
  const plan = schedule(courses, state, day, stats);
  expect(plan.items.map(({ id, source }) => [id, source])).toEqual([
    ["due", "到期复习"],
    ["weak", "薄弱补强"],
    ["pending", "今日新题"],
  ]);
  const saved = JSON.parse(JSON.stringify({ ...state, daily: plan }));
  saved.marks.due.at = Date.parse(day);
  expect(schedule(courses, saved, day)).toEqual(plan);
  expect(remaining(plan, courses, saved)).toEqual(plan.items.slice(1));
  expect(schedule(courses, saved, "2026-12-30").items[1].id).toBe("later");
  for (const low of [
    { ...stats, total: 49 },
    { ...stats, topics: [{ ...stats.topics[0], n: 9 }] },
  ])
    expect(
      schedule(courses, state, day, low).items.some(
        (item) => item.source === "薄弱补强",
      ),
    ).toBe(false);
});

test("北京时间跨日打卡、周一重算、断签和复习分母", () => {
  expect(studyDay(Date.parse("2026-12-28T15:59:59Z"))).toBe("2026-12-28");
  expect(studyDay(Date.parse("2026-12-28T16:00:00Z"))).toBe(day);
  const days = {
    "2026-12-27": { n: 10, right: 5 },
    "2026-12-28": { n: 2, right: 1 },
  };
  expect(weekly(days, day)).toEqual({
    checked: false,
    streak: 2,
    count: 2,
    right: 1,
  });
  expect(weekly(days, "2026-12-30").streak).toBe(0);
  expect(weekly({ ...days, [day]: { n: 1, right: 1 } }, day).streak).toBe(3);
  expect(queue(courses, state, day)).toMatchObject({
    due: 1,
    done: 0,
    next: "2026-12-30",
  });
  const scored = structuredClone(state);
  Object.assign(scored.marks.due, advance(scored.marks.due, false, day));
  expect(queue(courses, scored, day)).toMatchObject({ due: 0, done: 1 });
  expect(queue(courses, scored, "2026-12-30")).toMatchObject({
    due: 2,
    done: 1,
  });
});
