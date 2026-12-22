import { expect, test } from "@playwright/test";

test("follow system live, remember both manual modes and restore automatic mode", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/#/settings");
  const theme = page.getByRole("combobox", { name: "外观" });
  const html = page.locator("html");
  await expect(theme).toHaveValue("system");
  await expect(html).toHaveClass(/dark/);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(html).not.toHaveClass(/dark/);
  await page.getByRole("button", { name: "深色模式" }).click();
  await page.reload();
  await expect(theme).toHaveValue("dark");
  await expect(html).toHaveClass(/dark/);
  await page.getByRole("button", { name: "浅色模式" }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await expect(theme).toHaveValue("light");
  await expect(html).not.toHaveClass(/dark/);
  await theme.selectOption("system");
  await expect(html).toHaveClass(/dark/);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    "content",
    "#111110",
  );
  await page.reload();
  await expect(theme).toHaveValue("system");
  await page.getByRole("button", { name: "排行榜" }).click();
  await expect(page.getByText(/用户名已隐藏/)).toBeVisible();
  await expect(page.getByRole("button", { name: /我的排名/ })).toHaveCount(0);
});

test("guest chat and question help appear only with site AI access", async ({
  page,
}) => {
  await page.goto("/#/settings");
  await expect(page.getByRole("heading", { name: "设置" })).toBeVisible();
  await expect(page.getByRole("button", { name: "问 AI" })).toHaveCount(0);
  await page.route("**/api/home", async (route) => {
    const home = await (await route.fetch()).json();
    await route.fulfill({
      json: { ...home, ai: { ...home.ai, ready: true, shared: true } },
    });
  });
  await page.route("**/api/ai/chat", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body: 'data: {"text":"先看定义。"}\n\ndata: [DONE]\n\n',
    }),
  );
  await page.reload();
  await page
    .getByRole("navigation", { name: "快捷入口" })
    .getByRole("button", { name: "问 AI" })
    .click();
  await page.getByPlaceholder("输入你的问题…").fill("什么是极限？");
  await page.getByRole("button", { name: "发送" }).click();
  await expect(page.getByText("先看定义。")).toBeVisible();
  await expect(
    page.getByText("AI 生成，仅供参考", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByText("先看定义。")).toBeVisible();
  await page.getByRole("button", { name: "刷题", exact: true }).click();
  const ask = page.getByRole("button", { name: "问 AI", exact: true });
  await expect(ask).toHaveCSS("position", "fixed");
  await expect(ask).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(ask).not.toHaveCSS("position", "fixed");
  await page.setViewportSize({ width: 375, height: 812 });
  await ask.click();
  await expect(ask).toBeHidden();
  await expect(page.locator(".context")).toContainText("第 1 题");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});

test("my banks can search and join a public bank without a share code", async ({
  page,
  request,
}) => {
  const password = process.env.TEST_ADMIN_PASSWORD;
  test.skip(!password, "Requires the isolated test administrator");
  const headers = { "x-study": "1" };
  expect(
    (
      await request.post("/api/auth/login", {
        headers,
        data: { name: "admin", password },
      })
    ).ok(),
  ).toBeTruthy();
  const name = "广场选取" + crypto.randomUUID().slice(0, 8);
  const bank = await request.post("/api/course/new", {
    headers,
    data: {
      name,
      public: true,
      questions: [{ stem: "测试", kind: "判断题", answer: "正确" }],
    },
  });
  const id = await bank.json();
  try {
    expect(
      (await page.request.post("/api/demo", { headers })).ok(),
    ).toBeTruthy();
    await page.goto("/#/courses");
    const add = page.getByRole("button", { name: "添加题库" });
    await add.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "分享码" }).click();
    await expect(dialog.getByLabel("分享码")).toBeVisible();
    await dialog.getByRole("button", { name: "新建题库" }).click();
    await expect(dialog.getByLabel("题库名称")).toBeVisible();
    await dialog.getByRole("button", { name: "题库广场" }).click();
    await dialog.getByLabel("搜索广场题库").fill(name);
    await dialog.getByRole("button", { name: "加入题库" }).click();
    await expect(page).toHaveURL(new RegExp("#/setup/" + id + "$"));
    await page.goto("/#/courses");
    await expect(
      page.locator(".courseRow").filter({ hasText: name }),
    ).toHaveCount(1);
    await add.click();
    await expect(
      dialog.locator(".listRow").filter({ hasText: name }),
    ).toContainText("已加入");
  } finally {
    await request.delete("/api/course/" + id, { headers });
  }
});
