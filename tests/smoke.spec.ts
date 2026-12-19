import { test, expect, type Page } from "@playwright/test";
const btn = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const fits = async (p: Page) =>
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
test("375px: resume, grade, ask, save notes and review", async ({
  page: p,
}) => {
  await p.goto("/");
  await btn(p, "继续刷题").click();
  await expect(p.locator(".quizMeta")).toContainText("6 / 12");
  await expect(p.locator(".katex").first()).toBeVisible();
  await fits(p);
  await p.locator(".options button").first().click();
  await expect(p.getByText("答错了")).toBeVisible();
  await expect(p.locator(".options button").last()).toBeDisabled();
  await btn(p, "问 AI").click();
  await expect(p.locator(".context")).toContainText("第 6 题");
  await fits(p);
  await btn(p, "关闭问 AI").click();
  await btn(p, "笔记").click();
  await p.locator(".editor").fill("试试链式法则");
  await btn(p, "保存笔记").click();
  await btn(p, "下一题").click();
  await p.waitForTimeout(550);
  await p.reload();
  await expect(p.locator(".quizMeta")).toContainText("7 / 12");
  await p.locator(".quizBar > button").first().click();
  await btn(p, "复习").click();
  await expect(p.getByText("试试链式法则")).toBeVisible();
  await fits(p);
});
test("paste import, matching, quiz and share", async ({ page: p }) => {
  await p.goto("/");
  await btn(p, "课程").click();
  await btn(p, "导入题库").click();
  await fits(p);
  await p.getByPlaceholder("例如：线性代数").fill("期末练习");
  await p
    .locator("textarea")
    .fill(
      "1. 2 + 2 = ?\nA. 3\nB. 4\n2. 5 + 5 = ?\nA. 10\nB. 12\n参考答案：\n1.B 2.A",
    );
  await btn(p, "识别题目").click();
  await expect(p.locator(".bankstem")).toHaveCount(2);
  await fits(p);
  await btn(p, "保存题库").click();
  await expect(p).toHaveURL(/#\/setup\//);
  await expect(p.locator(".settingsBlock .listRow strong")).toContainText(
    "期末练习",
  );
  await p.getByTitle("分享").click();
  await expect(p.locator("input[readonly]")).toHaveValue(/^[a-f0-9]{16}$/);
  await p.keyboard.press("Escape");
  await btn(p, "开始练习 · 2 题").click();
  await p.locator(".options button").nth(1).click();
  await expect(p.getByText("答对了")).toBeVisible();
  await btn(p, "下一题").click();
  await p.locator(".options button").first().click();
  await btn(p, "完成本轮").click();
  await expect(p.locator(".results")).toContainText("100%");
});
test("exam hides feedback until submission", async ({ page: p }) => {
  await p.goto("/#/exam/math");
  await p.getByRole("button", { name: /开始考试/ }).click();
  await expect(p.locator(".quizBar")).toContainText("交卷");
  await fits(p);
  await p.locator(".options button").first().click();
  await expect(p.locator(".feedback")).toHaveCount(0);
  await btn(p, "交卷").click();
  await btn(p, "确认交卷").click();
  await expect(p.locator(".results")).toContainText("已交卷");
  await btn(p, "查看解析").click();
  await expect(p.locator(".feedback")).toBeVisible();
});
test("desktop and phone pages in both themes", async ({ page: p }) => {
  let errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto("/");
  await expect(p.locator("h1")).toBeVisible();
  await btn(p, "深色模式").click();
  for (const w of [375, 1280]) {
    await p.setViewportSize({ width: w, height: 900 });
    for (const path of [
      "home",
      "courses",
      "setup/math",
      "tutor",
      "review",
      "exam/eng",
      "square",
      "settings",
      "stats",
      "import",
    ]) {
      await p.goto("/#/" + path);
      await p.waitForTimeout(250);
      await expect(p.locator("main")).toBeVisible();
      await fits(p);
    }
  }
  await p.goto("/#/home");
  await expect(p.locator("button.brand:visible")).toHaveCount(1);
  await expect(p.locator("html")).toHaveClass(/dark/);
  expect(errors).toEqual([]);
});
test("register and sign in again without losing position", async ({
  page: p,
}) => {
  const name = "test_" + Math.random().toString(36).slice(2),
    pwd = crypto.randomUUID();
  async function submit() {
    await p.locator("input[name=name]").fill(name);
    await p.locator("input[name=password]").fill(pwd);
    await p.locator("form button").click();
    await expect(p.locator(".primaryCta")).toBeVisible();
  }
  await p.goto("/#/login");
  await p.getByText("注册新账号").click();
  await submit();
  await expect(p.locator(".score b")).toHaveText("0");
  await p.locator(".primaryCta").click();
  await p.locator(".options button").first().click();
  await expect(p.locator(".yes")).toBeVisible();
  await btn(p, "下一题").click();
  await p.locator(".quizBar > button").first().click();
  await btn(p, "我的").click();
  await btn(p, "退出登录").click();
  await expect(p.getByText("注册新账号")).toBeVisible();
  await submit();
  await p.locator(".primaryCta").click();
  await expect(p.locator(".quizMeta")).toContainText("2 / 12");
});
