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
  await page.getByRole("button", { name: "保存题库" }).click();
  await page.getByRole("button", { name: /开始练习/ }).click();
  await expect(page.locator(".examMaterial")).toContainText("ten books");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".examMaterial")).toContainText("ten books");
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
  await expect(page.locator(".quizMeta")).toContainText("1 / 5");
  await page.locator(".options button").first().click();
  await page.locator(".quizBar").getByRole("button", { name: "交卷" }).click();
  await page.getByRole("button", { name: "确认交卷" }).click();
  await expect(page.locator(".results .score b")).toHaveText("5");
  await expect(page.locator(".results")).toContainText("样本积累中");
  await expect(page.locator(".reviewLinks button")).toHaveCount(4);
  await page.locator(".reviewLinks button").first().click();
  await expect(page.locator(".examMaterial")).toContainText("ten books");
  await expect
    .poll(
      async () => (await (await page.request.get("/api/stats")).json()).total,
    )
    .toBe(6);
});
