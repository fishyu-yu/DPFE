import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

test("自编阅读题组预览、离线练习、整组抽题", async ({ page, context }) => {
  await page.request.post("/api/demo", { headers: { "x-study": "1" } });
  await page.goto("/#/import");
  const passage = readFileSync("README.md","utf8").split("【题组】park\n")[1].split("```")[0];
  await page.locator("textarea").fill("【题组】park\n"+passage);
  await page.getByRole("button",{name:"识别题目"}).click();
  await expect(page.locator(".bankstem")).toHaveCount(5);
  await page.getByRole("button",{name:"保存题库"}).click();
  await page.getByRole("button",{name:/开始练习/}).click();
  await expect(page.locator(".examMaterial")).toContainText("ten books");
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".examMaterial")).toContainText("ten books");
  await page.locator(".options button").first().click();
  await expect(page.getByText("答对了")).toBeVisible();
  await context.setOffline(false);
  await page.goto(page.url().replace("/quiz/","/exam/"));
  await page.getByLabel("单选题数量").fill("1");
  await page.getByRole("button",{name:/开始考试/}).click();
  await expect(page.locator(".quizMeta")).toContainText("1 / 5");
});
