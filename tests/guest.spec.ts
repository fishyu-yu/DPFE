import { expect, test } from "@playwright/test";

test("guest progress survives a reload without a session or server writes", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(r.url());
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "公开题库" })).toBeVisible();
  await page.getByLabel("搜索公开题库").fill("高等数学");
  await page
    .locator(".courseRow")
    .getByRole("button", { name: "开始" })
    .click();
  await page.locator(".options button").last().click();
  await expect(page.locator(".feedback")).toContainText("答错了");
  await page.getByRole("button", { name: "笔记" }).click();
  await page.locator(".editor").fill("极限题笔记");
  await page.getByRole("button", { name: "保存笔记" }).click();
  await page.getByRole("button", { name: "下一题" }).click();
  await page.reload();
  await expect(page.locator(".quizMeta")).toContainText("2 / 12");
  await page.locator(".quizBar > button").click();
  await expect(page.locator(".guestStart")).toContainText("第 2 / 12 题");
  await page.getByRole("button", { name: "复习", exact: true }).click();
  await expect(page.getByText("极限题笔记")).toBeVisible();
  expect(writes).toEqual([]);
  expect((await page.context().cookies()).some((c) => c.name === "sid")).toBe(
    false,
  );
});

test("published bank: guest login retries a lost response without double counting", async ({
  page,
  request,
}) => {
  const secret = process.env.TEST_ADMIN_PASSWORD;
  test.skip(!secret, "Requires the isolated test administrator");
  const headers = { "x-study": "1" };
  const credentials = { name: "admin", password: secret! };
  expect(
    (
      await request.post("/api/auth/login", { headers, data: credentials })
    ).ok(),
  ).toBeTruthy();
  const name = "公开练习" + crypto.randomUUID().slice(0, 6);
  const bank = await request.post("/api/course/new", {
    headers,
    data: {
      name,
      public: true,
      questions: [1, 2, 3].map((n) => ({
        stem: `测试 ${n}`,
        kind: "判断题",
        answer: "正确",
      })),
    },
  });
  const cid = await bank.json();
  try {
    await page.goto("/");
    const target = page.locator(".courseRow").filter({ hasText: name });
    await target.getByRole("button", { name: "开始" }).click();
    await page.locator(".options button").first().click();
    await page.getByRole("button", { name: "下一题" }).click();
    await page.getByRole("button", { name: "登录同步" }).click();
    await page.locator("[name=name]").fill(credentials.name);
    await page.locator("[name=password]").fill(credentials.password);
    await page.route(
      "**/api/state/guest",
      async (route) => {
        await route.fetch();
        await route.abort();
      },
      { times: 1 },
    );
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await expect(page.getByText(/游客记录同步未完成/)).toBeVisible();
    const saved = await (await request.get("/api/home")).json();
    expect(saved.state.runs[cid].pos).toBe(1);
    const attempts: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/api/state/guest"))
        attempts.push(r.postDataJSON().user);
    });
    await page.route(
      "**/api/home",
      (route) =>
        route.fulfill({
          json: {
            ...saved,
            user: "different-member",
            name: "其他账号",
            state: {},
          },
        }),
      { times: 1 },
    );
    await page.reload();
    await expect(page.locator("h1")).toContainText("其他账号");
    expect(attempts).toEqual([]);
    await page.reload();
    await expect(page.getByText(/游客记录已同步/)).toBeVisible();
    expect(attempts).toEqual([saved.user]);
    const retry = await (await request.get("/api/home")).json();
    expect(retry.state.days).toEqual(saved.state.days);
    expect(retry.version).toEqual(saved.version);
    await page.locator(".primaryCta").click();
    await expect(page.locator(".quizMeta")).toContainText("2 / 3");
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).filter((k) => k.startsWith("dppffe-guest")),
      ),
    ).toEqual([]);
  } finally {
    await request.delete(`/api/course/${cid}`, { headers });
  }
});
