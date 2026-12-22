import { test, expect } from "@playwright/test";

test("partial import survives reload, downloads safe diagnostics and previews once", async ({
  page,
}) => {
  const headers = { "x-study": "1" };
  expect((await page.request.post("/api/demo", { headers })).ok()).toBeTruthy();
  await page.goto("/#/import");
  await page
    .locator("textarea")
    .fill("实验操作题\n1. 私有题干\n答案：私有答案\n二、绘图题\n2. 画图");
  const submitted = page.waitForResponse(
    (r) => r.url().includes("/api/imports?") && r.status() === 202,
  );
  await page.getByRole("button", { name: "识别题目" }).click();
  await submitted;
  await page.reload();
  const history = page.getByRole("region", { name: "导入记录" });
  await expect(history.getByRole("alert")).toContainText("绘图题");
  await expect(history.getByRole("alert")).toHaveCSS(
    "color",
    "rgb(179, 50, 50)",
  );
  await history.getByText("识别日志与题型").click();
  const download = page.waitForEvent("download");
  await history.getByRole("button", { name: "下载 Issue 诊断" }).click();
  const stream = await (await download).createReadStream();
  let text = "";
  stream.setEncoding("utf8");
  for await (const chunk of stream) text += chunk;
  expect(JSON.parse(text).detected).toContain("绘图题");
  expect(text).not.toMatch(/私有|paste.txt/);
  await history.getByRole("button", { name: /加入预览/ }).click();
  await expect(page.locator(".bankstem")).toHaveCount(1);
  await expect(
    history.getByRole("button", { name: "已加入预览" }),
  ).toBeDisabled();
  await expect(page.locator(".bankstem")).toContainText("私有题干");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "保存题库" }).click();
  await expect(page).toHaveURL(/#\/setup\//);
});
