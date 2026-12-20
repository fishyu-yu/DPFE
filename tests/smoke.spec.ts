import { test, expect, type Page } from "@playwright/test";
const btn = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const fits = async (p: Page) =>
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
test("loading status settles into visible settings shortcuts, including reduced motion", async ({
  page: p,
}) => {
  const gate = Promise.withResolvers<void>();
  await p.route("**/api/home", async (route) => {
    await gate.promise;
    await route.continue();
  });
  await p.goto("/#/settings", { waitUntil: "domcontentloaded" });
  const indicator = p.locator("#root > .loadingRegion > .loadingIndicator");
  await expect(indicator).toHaveCSS("opacity", "1");
  const animation = () =>
    indicator
      .locator(".loadingLine")
      .evaluate((line) => getComputedStyle(line, "::before").animationName);
  await expect.poll(animation).toBe("loadingSweep");
  await p.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(animation).toBe("none");
  await expect(indicator).toBeVisible();
  gate.resolve();
  await expect(indicator).toBeHidden();
  const shortcuts = p.getByRole("navigation", { name: "快捷入口" });
  for (const name of ["学习统计", "问 AI", "题库广场", "切换账号"]) {
    await expect(shortcuts.getByRole("button", { name })).toBeVisible();
  }
  await shortcuts.getByRole("button", { name: "题库广场" }).click();
  await expect(p).toHaveURL(/#\/square$/);
  await fits(p);
});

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

test("mobile admin: import, export, settings, backups and member onboarding", async ({
  page: p,
  browser,
}) => {
  const secret = process.env.TEST_ADMIN_PASSWORD;
  test.skip(
    !secret,
    "Requires an isolated deployment with a temporary administrator",
  );
  test.setTimeout(45000);
  async function login(page: Page, name: string, password: string) {
    await page.goto("/admin");
    await page.locator("input[name=name]").fill(name);
    await page.locator("input[name=password]").fill(password);
    await page.locator("form button").click();
  }
  await login(p, "admin", secret!);
  await expect(p.getByText("正式用户", { exact: true })).toBeVisible();
  await fits(p);
  const username = "person_" + crypto.randomUUID().slice(0, 7);
  const initial = crypto.randomUUID(),
    permanent = crypto.randomUUID();
  await btn(p, "成员").click();
  await btn(p, "新增成员").click();
  const dialog = p.getByRole("dialog");
  await dialog.locator("input[name=name]").fill(username);
  await dialog.locator("[name=password]").fill(initial);
  await dialog.locator("[name=repeat]").fill(initial);
  await dialog.getByRole("button", { name: "新增成员" }).click();
  await expect(p.getByText(username, { exact: true })).toBeVisible();
  const member = p.getByRole("group", { name: username, exact: true });
  await expect(
    member.getByRole("button", { name: "设为管理员" }),
  ).toBeVisible();
  await member.getByRole("button", { name: "重置密码" }).click();
  await expect(dialog).toContainText(username);
  await p.keyboard.press("Escape");
  await fits(p);
  const peer = await browser.newPage({
    baseURL: process.env.TEST_URL || "http://localhost:8010",
    viewport: { width: 375, height: 812 },
  });
  try {
    await login(peer, username, initial);
    await expect(
      peer.getByRole("heading", { name: "设置新密码" }),
    ).toBeVisible();
    await peer.locator("[name=current]").fill(initial);
    await peer.locator("[name=password]").fill(permanent);
    await peer.locator("[name=repeat]").fill(permanent);
    await btn(peer, "修改并重新登录").click();
    await expect(peer.locator("input[name=name]")).toBeVisible();
    await peer.locator("input[name=name]").fill(username);
    await peer.locator("input[name=password]").fill(permanent);
    await peer.locator("form button").click();
    await expect(peer.locator(".primaryCta")).toBeVisible();
    expect((await peer.request.get("/api/admin")).status()).toBe(403);
  } finally {
    await peer.close();
  }
  await btn(p, "导入课程").click();
  const title = "课程_" + username;
  await p.getByPlaceholder("例如：线性代数").fill(title);
  await p.locator("textarea").fill("1. 【判断题】测试导入\n答案：正确");
  await btn(p, "识别题目").click();
  await expect(p.locator(".bankstem")).toHaveCount(1);
  await btn(p, "保存题库").click();
  await expect(p.getByText(title, { exact: true })).toBeVisible();
  await fits(p);
  const actions = p.getByRole("group", { name: title, exact: true });
  await expect(actions.getByRole("button")).toHaveCount(5);
  const downloaded = p.waitForEvent("download");
  await actions.getByRole("button", { name: "导出 JSON 题库" }).click();
  expect((await downloaded).suggestedFilename()).toMatch(/\.json$/);
  p.once("dialog", (dialog) => dialog.accept());
  await actions.getByRole("button", { name: "删除题库" }).click();
  await expect(p.getByText(title, { exact: true })).toHaveCount(0);
  await btn(p, "站点设置").click();
  await p.locator("[name=quota]").fill("17");
  await btn(p, "保存站点设置").click();
  await expect(p.getByText("站点规则已保存")).toBeVisible();
  await p.reload();
  await expect(p.locator("[name=quota]")).toHaveValue("17");
  await fits(p);
  await btn(p, "备份恢复").click();
  await btn(p, "创建加密备份").click();
  await expect(p.getByRole("link", { name: /加密备份/ }).first()).toBeVisible();
  await fits(p);
  await btn(p, "日志").click();
  await expect(p.getByText("审计日志", { exact: true })).toBeVisible();
  await fits(p);
});
