import { expect, test } from "@playwright/test";
import { planReminders } from "../src/platform/reminderPlan";
const summary = {
  loggedIn: true,
  day: "2026-12-01",
  done: 12,
  goal: 20,
  wrong: 3,
  exam: "2026-12-31",
};
const now = new Date(2026, 11, 1, 7, 45);
const exams = [{ id: "math", name: "数学", date: summary.exam }];
test("到期任务保留达标后的提醒，未到期不提醒复习", () => {
  const at = new Date("2026-12-01T00:00:00Z");
  const scheduled = planReminders(
    { ...summary, done: 20, due: [1, 3], streak: 2 },
    ["09:00", "21:00"],
    [],
    at,
  );
  expect(scheduled[0].extra.route).toBe("review");
  expect(scheduled[0].body).toContain("1 道错题到期");
  expect(scheduled[0].body).toContain("连续学习 2 天");
  expect(scheduled[2].body).toContain("3 道错题到期");
  expect(
    planReminders({ ...summary, due: [0, 3] }, ["09:00", "21:00"], [], at)[0]
      .extra.route,
  ).toBe("practice");
});
test("multiple local slots, live counts, exam offsets and goal cancellation", () => {
  const plan = planReminders(summary, ["08:00", "20:00", "08:00"], exams, now);
  expect(plan.length).toBeLessThanOrEqual(60);
  expect(new Set(plan.map((n) => n.id)).size).toBe(plan.length);
  expect(
    plan
      .filter((n) => n.extra.route === "setup/math")
      .map((n) => n.schedule.at.getDate()),
  ).toEqual([1, 24, 28, 30]);
  const daily = plan.filter(
    (n) =>
      n.extra.route === "review" &&
      n.schedule.at.getMonth() === 11 &&
      n.schedule.at.getDate() === 1,
  );
  expect(daily).toHaveLength(2);
  expect(daily[0].body).toContain("8 题");
  expect(daily[0].body).toContain("3 道错题");
  const complete = planReminders(
    { ...summary, done: 20 },
    ["08:00", "20:00"],
    exams,
    now,
  );
  expect(
    complete
      .filter((n) => n.schedule.at < new Date(2026, 11, 2))
      .map((n) => n.title),
  ).toEqual(["考试倒计时"]);
  expect(
    planReminders({ ...summary, goal: 0, wrong: 0 }, ["18:00"], [], now)[0]
      .extra.route,
  ).toBe("practice");
});
