import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

test("自编阅读题组预览、离线练习、整组抽题", async ({ page, context }) => {
  await page.request.post("/api/demo", { headers: { "x-study": "1" } });
  await page.goto("/");
  await page.getByRole("button", { name: /设置考试日期/ }).click();
  await page.getByLabel("考试日期", { exact: true }).fill("2030-12-20");
  await page.getByLabel("英语每日目标").fill("15");
  await page.getByRole("button", { name: "保存目标" }).click();
  await expect(page.locator(".studyPlan")).toContainText("/ 15 题");
  await page.goto("/#/import");
  const passage = readFileSync("README.md", "utf8")
    .split("【题组】park\n")[1]
    .split("```")[0];
  await page.locator("textarea").fill("【题组】park\n" + passage);
  await page.getByRole("button", { name: "识别题目" }).click();
  await expect(page.locator(".bankstem")).toHaveCount(5);
  await expect(page.locator(".readingPreview")).toHaveCount(1);
  await page.getByRole("button", { name: "保存题库" }).click();
  await page.getByRole("button", { name: /开始练习/ }).click();
  await expect(page.locator(".examMaterial")).toContainText("ten books");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".examMaterial")).toContainText("ten books");
  await expect(page.locator(".readingItem")).toHaveCount(5);
  await expect(page.locator(".examMaterial")).toHaveCount(1);
  await page.locator(".options button").first().click();
  await expect(page.getByText("答对了")).toBeVisible();
  await context.setOffline(false);
  await expect
    .poll(
      async () => (await (await page.request.get("/api/stats")).json()).total,
    )
    .toBe(1);
  await page.goto(page.url().replace("/quiz/", "/exam/"));
  await page.getByLabel("单选题数量").fill("1");
  const packet = page.waitForResponse((r) => r.url().includes("/api/paper/"));
  await page.getByRole("button", { name: /开始考试/ }).click();
  const data = await (await packet).json();
  expect(data.questions.length).toBe(5);
  for (const item of data.questions)
    for (const key of ["answer", "explanation", "expected", "pitfall"])
      expect(item).not.toHaveProperty(key);
  await expect(page.locator(".quizMeta")).toContainText("1 / 1");
  await expect(page.locator(".readingItem")).toHaveCount(5);
  await expect(page.locator(".examMaterial")).toHaveCount(1);
  await page.locator(".options button").first().click();
  await expect(page.locator(".feedback")).toHaveCount(0);
  await page.locator(".quizBar").getByRole("button", { name: "交卷" }).click();
  await page.getByRole("button", { name: "确认交卷" }).click();
  await expect(page.locator(".results .score b")).toHaveText("5");
  await expect(page.locator(".results")).toContainText("样本不足（历史 0 场）");
  await expect(page.locator(".reviewLinks button")).toHaveCount(1);
  await expect(page.locator(".reviewLinks button")).toContainText("错 4 小题");
  await page.locator(".reviewLinks button").first().click();
  await expect(page.locator(".readingItem")).toHaveCount(5);
  await expect(page.locator(".examMaterial")).toContainText("ten books");
  await expect
    .poll(
      async () => (await (await page.request.get("/api/stats")).json()).total,
    )
    .toBe(6);
});

test("中文文章按题型筛选、收藏和复习时保留整篇", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.request.post("/api/demo", { headers: { "x-study": "1" } });
  await page.goto("/#/import");
  await page.locator("textarea").fill(`现代文阅读
阅读下面的文章，回答问题。
清晨，小林来到湖边。
1. 小林去哪儿？
A. 湖边 B. 山顶
答案：A
2. 什么时候？
答案：清晨
二、判断题
3. 独立题。（对）`);
  await page.getByRole("button", { name: "识别题目" }).click();
  await expect(page.locator(".readingPreview")).toHaveCount(1);
  await page.getByRole("button", { name: "保存题库" }).click();
  await page.getByRole("combobox", { name: "题型" }).selectOption("单选题");
  await page.getByRole("button", { name: /开始练习 · 1 题/ }).click();
  await expect(page.locator(".examMaterial")).toContainText(
    "清晨，小林来到湖边。",
  );
  await expect(page.locator(".readingItem")).toHaveCount(2);
  await expect(page.locator(".answerGrid button")).toHaveCount(1);
  await page.getByRole("button", { name: "收藏", exact: true }).first().click();
  await page.getByRole("button", { name: "收藏", exact: true }).first().click();
  await page.locator(".quizBar > button").first().click();
  await page.getByRole("button", { name: "收藏夹", exact: true }).click();
  const entry = page
    .locator(".review")
    .filter({ hasText: "期末复习" })
    .locator("button.listRow");
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("2/2 小题");
  await entry.click();
  await expect(page.locator(".readingItem")).toHaveCount(2);
  await expect(page.locator(".examMaterial")).toHaveCount(1);
});
