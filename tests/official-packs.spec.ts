import { expect, test } from "@playwright/test";
import { preparePack } from "../src/contentPack";
import { schedule, queue } from "../src/studyLoop";
import type { Full, State } from "../src/store";

const headers = { "x-study": "1" };

test("内容包校验：截断、串包、存储失败保留旧版，再次下载进入复习与题单", async () => {
  const questions = ["keep", "add"].map((key) => ({
    id: `sample-${key}`,
    subject: "英语",
    stem: key,
    options: ["正确", "错误"],
    answer: "B",
    kind: "判断题",
    chapter: "英语示例",
  }));
  const next = {
    id: "1234567890abcdef",
    packId: "sample",
    ownership: "user",
    rev: 2,
    count: 2,
    index: questions,
    questions,
  } as unknown as Full;
  const previous = { ...next, id: "fedcba0987654321", rev: 1 };
  const storage = new Map([[previous.id, previous]]);
  const expected = { pack: "sample", release: 2, count: 2 };
  const run = (bank: Full) =>
    preparePack(
      bank,
      expected,
      [previous],
      async (item) => storage.set(item.id, item),
      async () => storage.get(bank.id),
    );
  for (const broken of [
    { ...next, questions: questions.slice(1) },
    { ...next, packId: "other" },
    { ...next, id: previous.id },
  ])
    await expect(run(broken as Full)).rejects.toThrow("不完整");
  await expect(
    preparePack(
      next,
      expected,
      [previous],
      async () => {
        throw Error("空间不足");
      },
      async () => undefined,
    ),
  ).rejects.toThrow("空间不足");
  await expect(
    preparePack(
      next,
      expected,
      [previous],
      async () => {},
      async () => undefined,
    ),
  ).rejects.toThrow("校验失败");
  expect(Array.from(storage.values())).toEqual([previous]);
  await run(next);
  const bank = storage.get(next.id)!;
  const day = "2026-12-30";
  const state = {
    marks: { "sample-keep": { at: 1, review: { step: 1, due: day } } },
  } as unknown as State;
  expect(queue([bank], state, day).due).toBe(1);
  expect(schedule([bank], state, day).items.map((item) => item.source)).toEqual(
    ["到期复习", "今日新题"],
  );
});

test("官方内容包：游客隐藏，整包下载后可断网重开", async ({
  page,
  context,
}) => {
  await page.goto("/#/courses");
  await expect(page.getByRole("heading", { name: "公开题库" })).toBeVisible();
  await expect(page.getByText("官方内容包")).toHaveCount(0);
  expect((await page.request.post("/api/demo", { headers })).ok()).toBeTruthy();
  await page.reload();
  await page.getByRole("button", { name: "官方内容包" }).click();
  const row = page
    .locator(".listRow")
    .filter({ hasText: "英语小练习 · 自编示例" });
  await row.getByRole("button", { name: "详情" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("更新说明");
  await dialog.getByRole("button", { name: "整包下载" }).click();
  await expect(row).toContainText("已下载到本机");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page
    .getByRole("button", { name: "我的题库", exact: true })
    .last()
    .click();
  await context.setOffline(true);
  await page.reload();
  await page
    .locator(".courseRow")
    .filter({ hasText: "内容包 v1" })
    .locator(".actions button")
    .first()
    .click();
  await expect(page.locator(".quizMeta")).toBeVisible();
  await expect(page.getByText(/The little bell/)).toBeVisible();
  await page.locator(".options button").first().click();
  await expect(page.locator(".feedback")).toContainText("答错了");
});

test("官方内容包：后台发布与一键更新，下载中断后保留旧版并重试", async ({
  page,
  request,
}) => {
  const password = process.env.TEST_ADMIN_PASSWORD;
  test.skip(!password, "需要隔离测试站点的管理员");
  expect(
    (
      await request.post("/api/auth/login", {
        headers,
        data: { name: "admin", password },
      })
    ).ok(),
  ).toBeTruthy();
  const source = (await (await request.get("/api/admin/packs")).json())[0]
    .source;
  const name = "自编示例测试" + crypto.randomUUID().slice(0, 8);
  const release = {
    source,
    name,
    description: "自编示例",
    tags: ["英语"],
    version: 1,
    enabled: true,
    notes: "第一版",
  };
  const published = await request.post("/api/admin/packs/publish", {
    headers,
    data: release,
  });
  expect(published.ok()).toBeTruthy();
  const pack = await published.json();
  try {
    expect(
      (await page.request.post("/api/demo", { headers })).ok(),
    ).toBeTruthy();
    await page.goto("/#/packs");
    const row = page.locator(".listRow").filter({ hasText: name });
    await row.getByRole("button", { name: "整包下载" }).click();
    await expect(row).toContainText("已下载到本机");
    expect(
      (
        await request.post("/api/admin/packs/publish", {
          headers,
          data: { ...release, pack, version: 2, notes: "第二版" },
        })
      ).ok(),
    ).toBeTruthy();
    await page.reload();
    await expect(row).toContainText("有新版本");
    await page.route(
      `**/packs/${pack}/download?version=2`,
      (route) => route.fulfill({ json: {} }),
      { times: 1 },
    );
    await row.getByRole("button", { name: "更新到 v2" }).click();
    await expect(row.getByRole("alert")).toContainText("不完整");
    await page
      .locator(".pageHead")
      .getByRole("button", { name: "我的题库" })
      .click();
    const course = page.locator(".courseRow").filter({ hasText: name });
    await expect(course).toContainText("内容包 v1");
    await course.getByRole("button", { name: /更新到 v2/ }).click();
    await expect(course).toContainText("内容包 v2");
    await expect(course).toHaveCount(1);
  } finally {
    await request.post(`/api/admin/packs/${pack}/select`, {
      headers,
      data: { enabled: false, version: 1 },
    });
  }
});
