import { expect, test, type Page } from "@playwright/test";

const headers = { "x-study": "1" };
async function home(page: Page) {
  return (await page.request.get("/api/home")).json();
}
async function start(page: Page) {
  expect((await page.request.post("/api/demo", { headers })).ok()).toBeTruthy();
  await page.goto("/#/quiz/math");
  await expect(page.locator(".quizMeta")).toContainText("6 / 12");
  return home(page);
}
async function saveElsewhere(page: Page, modify: (s: any) => void) {
  const { user, version, state } = await home(page);
  modify(state);
  expect(
    (
      await page.request.post("/api/state", {
        headers,
        data: { user, version, state },
      })
    ).ok(),
  ).toBeTruthy();
}
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });

for (const reload of [true, false])
  test(`lost score acknowledgement keeps the next question ${reload ? "after reload" : "on retry"}`, async ({
    page,
  }) => {
    const initial = await start(page);
    const count = (days: Record<string, { n: number }>) =>
      Object.values(days).reduce((n, d) => n + d.n, 0);
    await page.route(
      "**/api/state",
      async (route) => {
        const response = await route.fetch();
        expect(response.ok()).toBeTruthy();
        await route.abort();
      },
      { times: 1 },
    );
    await page.locator(".options button").first().click();
    await expect(page.locator(".quizSaveNotice")).toContainText("暂存本机");
    await button(page, "下一题").click();
    if (reload) await page.reload();
    await expect
      .poll(async () => (await home(page)).state.runs.math.pos)
      .toBe(6);
    await expect(page.locator(".quizMeta")).toContainText("7 / 12");
    await expect(page.locator(".quizSaveNotice, .syncAlert")).toHaveCount(0);
    const after = await home(page);
    expect(after.state.marks["math-5"].tries).toBe(1);
    expect(count(after.state.days)).toBe(count(initial.state.days) + 1);
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).filter((k) => /^(pending|conflict)-/.test(k)),
      ),
    ).toEqual([]);
  });

test("independent course answers from the same day merge without moving the current quiz", async ({
  page,
}) => {
  const before = await start(page);
  const day = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
  await saveElsewhere(page, (s) => {
    s.runs.eng.pos = 3;
    s.runs.eng.res["eng-2"] = { draft: "A", done: true, ok: true };
    s.marks["eng-2"] = { at: Date.now(), ok: true, first: true, tries: 1 };
    s.days[day].n++;
    s.days[day].right++;
    s.last = "eng";
  });
  await page.locator(".options button").first().click();
  await expect
    .poll(async () => (await home(page)).state.marks["math-5"]?.tries)
    .toBe(1);
  const { state } = await home(page);
  expect(state.runs.eng.pos).toBe(3);
  expect(state.marks["eng-2"].tries).toBe(1);
  expect(state.days[day].n).toBe(before.state.days[day].n + 2);
  expect(state.days[day].right).toBe(before.state.days[day].right + 1);
  expect(state.last).toBe("math");
  await expect(page.locator(".quizMeta")).toContainText("6 / 12");
  await expect(page.locator(".syncAlert")).toHaveCount(0);
});

test("a conflicting round stays local until confirmed, including after reload and a second cloud change", async ({
  page,
}) => {
  await start(page);
  await saveElsewhere(page, (s) => {
    s.runs.math.pos = 2;
    s.notes = { "eng-1": "来自另一台设备" };
    s.goal = 55;
  });
  await button(page, "下一题").click();
  await expect(page.locator(".syncAlert")).toContainText("同步冲突");
  await expect(page.locator(".quizMeta")).toContainText("7 / 12");
  await page.getByLabel("作答").fill("8");
  await button(page, "提交答案").click();
  await button(page, "下一题").click();
  await page.reload();
  await expect(page.locator(".quizMeta")).toContainText("8 / 12");
  expect((await home(page)).state.runs.math.pos).toBe(2);
  await page.locator(".syncAlert").click();
  await button(page, "比较进度").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("第 8 / 12 题");
  await expect(dialog).toContainText("第 3 / 12 题");
  await button(page, "保留本机").click();
  await saveElsewhere(page, (s) => {
    s.runs.math.pos = 3;
  });
  await button(page, "确认使用本机记录").click();
  await expect(dialog).toContainText("请重新比较");
  expect((await home(page)).state.runs.math.pos).toBe(3);
  await button(page, "保留本机").click();
  await button(page, "确认使用本机记录").click();
  await expect(dialog).toBeHidden();
  const restored = (await home(page)).state;
  expect(restored.runs.math.pos).toBe(7);
  expect(restored.runs.math.res["math-6"].draft).toBe("8");
  expect(restored.notes["eng-1"]).toBe("来自另一台设备");
  expect(restored.goal).toBe(55);
  await button(page, "恢复本机进度").click();
  await expect(dialog).toContainText("第 4 / 12 题");
});

test("old conflict backups are account scoped, previewed, and restored one course at a time", async ({
  page,
}) => {
  const { user, state, version } = await start(page);
  await page.evaluate(
    ({ user, state, version }) => {
      state.runs.math.pos = 9;
      state.goal = 90;
      state.notes = { q: "old" };
      state.favs = [];
      const write = (key: string) =>
        localStorage.setItem(key, JSON.stringify({ version, state }));
      write(`conflict-${user}-1700000000000`);
      state.runs.math.pos = 11;
      write(`conflict-${user}-other-1700000000001`);
      state.runs.math.rev++;
      write(`conflict-${user}-1700000000002`);
      localStorage.setItem(`conflict-${user}-1700000000003`, "broken");
    },
    { user, state, version },
  );
  await page.goto("/#/settings");
  await button(page, "恢复本机进度").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("题库已更新");
  await expect(button(page, "预览恢复")).toHaveCount(1);
  await button(page, "预览恢复").click();
  await expect(dialog).toContainText("第 10 / 12 题");
  await expect(dialog).toContainText("第 6 / 12 题");
  expect((await home(page)).version).toBe(version);
  await button(page, "确认恢复").click();
  await expect(dialog).toBeHidden();
  const after = await home(page);
  expect(after.state.runs.math.pos).toBe(9);
  expect(after.state.runs.eng).toEqual(state.runs.eng);
  expect(after.state.days).toEqual(state.days);
  expect(after.state.goal).toBe(state.goal);
  expect(after.state.notes).toEqual({});
  expect(after.state.favs).toEqual(state.favs);
  await page.reload();
  await button(page, "恢复本机进度").click();
  await expect(dialog).toContainText("第 6 / 12 题");
  await page.keyboard.press("Escape");
  await button(page, "刷题").click();
  await expect(page.locator(".quizMeta")).toContainText("10 / 12");
});

test("offline divergence requires an explicit choice before replacing a remote round", async ({
  page,
  context,
}) => {
  await start(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await button(page, "下一题").click();
  await expect(page.locator(".quizMeta")).toContainText("7 / 12");
  await page.reload();
  await expect(page.locator(".quizMeta")).toContainText("7 / 12");
  await saveElsewhere(page, (state) => {
    state.runs.math.pos = 1;
    state.notes = { "eng-2": "其他设备的新笔记" };
  });
  await context.setOffline(false);
  await expect(page.locator(".syncAlert")).toContainText("同步冲突");
  expect((await home(page)).state.runs.math.pos).toBe(1);
  await page.locator(".syncAlert").click();
  await button(page, "比较进度").click();
  await expect(page.getByRole("dialog")).toContainText("第 7 / 12 题");
  await expect(page.getByRole("dialog")).toContainText("第 2 / 12 题");
  await button(page, "保留本机").click();
  await button(page, "确认使用本机记录").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const result = await home(page);
  expect(result.state.runs.math.pos).toBe(6);
  expect(result.state.notes["eng-2"]).toBe("其他设备的新笔记");
});
