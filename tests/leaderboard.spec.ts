import { expect, test } from "@playwright/test";

test("full member rankings, ties, metric switching and mobile layout", async ({
  page,
}) => {
  const rows = Array.from({ length: 115 }, (_, i) => ({
    name: i === 0 ? "abcdefghijklmnopqrstuvwx" : `同学${i}`,
    me: i === 103,
    questions: i === 1 ? 115 : 115 - i,
    attempts: 120,
    correct: i,
    seconds: i * 3661,
  }));
  await page.route("**/api/home", async (route) => {
    const home = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        ...home,
        guest: false,
        local: false,
        name: "同学103",
        user: "member",
      },
    });
  });
  await page.route("**/api/leaderboard", (route) =>
    route.fulfill({ json: rows }),
  );
  await page.goto("/#/settings");
  await page
    .getByRole("navigation", { name: "快捷入口" })
    .getByText("排行榜")
    .click();
  const entries = page.locator(".leaderboard tbody tr");
  await expect(entries).toHaveCount(115);
  const ranks = page.locator(".rankNumber");
  await expect(ranks.nth(1)).toHaveText("1");
  await expect(ranks.nth(2)).toHaveText("3");
  await page.getByRole("button", { name: /我的排名/ }).click();
  await expect(page.locator(".rankMe")).toBeInViewport();
  for (const width of [320, 375, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
    await expect(entries.last().locator("td").last()).toBeVisible();
    if (width <= 375) {
      const aligned = await entries.evaluateAll((rows) =>
        rows.every((row) => {
          const [rank, ...data] = Array.from(row.children);
          const column = rank.getBoundingClientRect();
          const bounds = row.getBoundingClientRect();
          const text = document.createRange();
          text.selectNodeContents(rank);
          const number = text.getBoundingClientRect();
          return (
            data.every(
              (cell) => cell.getBoundingClientRect().left >= column.right,
            ) &&
            Math.abs(number.left + number.right - column.left - column.right) <
              4 &&
            Math.abs(number.top + number.bottom - bounds.top - bounds.bottom) <
              6
          );
        }),
      );
      expect(aligned).toBe(true);
    }
    if (width === 375) {
      const trigger = page.getByRole("button", { name: /^排名依据/ });
      await trigger.click();
      const menu = page.getByRole("menu");
      await expect(menu.getByRole("menuitemradio")).toHaveCount(5);
      await expect(
        menu.getByRole("menuitemradio", { name: "刷题数" }),
      ).toBeChecked();
      await menu.getByRole("menuitemradio", { name: "刷题时长" }).click();
      await expect(menu).toBeHidden();
      await expect(entries.first()).toContainText("115时55分54秒");
      await trigger.press("Enter");
      await expect(
        menu.getByRole("menuitemradio", { name: "刷题时长" }),
      ).toBeChecked();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await trigger.press("ArrowDown");
      await page.keyboard.press("Home");
      await page.keyboard.press("Enter");
      await expect(trigger).toContainText("刷题数");
    }
  }
  await page.getByRole("button", { name: "正确率", exact: true }).click();
  await expect(entries.first()).toContainText("同学114");
  await expect(entries.first()).toContainText("95%");
  const search = page.getByRole("textbox", { name: "搜索榜单用户" });
  await search.fill("同学107");
  await expect(entries).toHaveCount(1);
  await expect(ranks.first()).toHaveText("8");
  await search.fill("无匹配用户");
  await expect(
    page.getByText("没有匹配的用户。", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: /我的排名/ }).click();
  await expect(page.locator(".rankMe")).toBeInViewport();
  await expect(entries).toHaveCount(115);
  await page.getByRole("button", { name: "按刷题时长排名" }).click();
  await expect(page.getByRole("button", { name: /^排名依据/ })).toContainText(
    "刷题时长",
  );
});

test("practice clock pauses while idle and resumes on input", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T00:00:10Z"));
  await page.route("**/api/home", async (route) => {
    const home = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        ...home,
        guest: false,
        local: false,
        user: "member",
        name: "计时测试",
        state: {
          runs: {
            math: {
              cid: "math",
              rev: 1,
              ids: ["math-0"],
              mode: "顺序",
              pos: 0,
              res: {},
              time: 1,
            },
          },
        },
      },
    });
  });
  await page.route("**/api/course/math", async (route) => {
    const bank = await page.request.get("/api/public/course/math");
    await route.fulfill({ response: bank });
  });
  const ticks: number[] = [];
  await page.route("**/api/state/practice", (route) => {
    ticks.push(route.request().postDataJSON().milliseconds);
    return route.fulfill({ json: true });
  });
  await page.goto("/#/quiz/math");
  // React's lazy route also needs its timers to run before the player mounts.
  await expect
    .poll(async () => {
      await page.clock.runFor(500);
      return ticks.length;
    })
    .toBe(1);
  const elapsed = () => ticks.reduce((a, b) => a + b, 0);
  // Let each request finish before advancing past its network timeout.
  for (let i = 1; i <= 8; i++) {
    await page.clock.runFor(15_000);
    await expect.poll(elapsed).toBe(i * 15_000);
  }
  await page.clock.runFor(60_000);
  await page.keyboard.press("Shift");
  await page.clock.runFor(15_000);
  await expect.poll(elapsed).toBeGreaterThan(120_000);
  expect(elapsed()).toBeLessThanOrEqual(135_000);
});

test("registered quiz saves scores and foreground time before opening rankings", async ({
  page,
}) => {
  const secret = process.env.TEST_ADMIN_PASSWORD;
  test.skip(!secret, "Requires the isolated test administrator");
  const headers = { "x-study": "1" };
  expect(
    (
      await page.request.post("/api/auth/login", {
        headers,
        data: { name: "admin", password: secret },
      })
    ).ok(),
  ).toBeTruthy();
  const before = (
    await (await page.request.get("/api/leaderboard")).json()
  ).find((entry: { me: boolean }) => entry.me);
  const bank = await page.request.post("/api/course/new", {
    headers,
    data: {
      name: "计时练习",
      questions: [{ stem: "1+1=2？", kind: "判断题", answer: "正确" }],
    },
  });
  const cid = await bank.json();
  try {
    await page.goto("/#/setup/" + cid);
    const started = page.waitForResponse("**/api/state/practice");
    await page.getByRole("button", { name: /开始练习/ }).click();
    expect((await started).ok()).toBeTruthy();
    await page.waitForTimeout(1250);
    await page.locator(".options button").first().click();
    await page.getByRole("button", { name: "完成本轮" }).click();
    await page.getByRole("button", { name: "返回首页" }).click();
    await page.getByRole("button", { name: "我的", exact: true }).click();
    await page
      .getByRole("navigation", { name: "快捷入口" })
      .getByText("排行榜")
      .click();
    await expect(page.locator(".rankMe")).toContainText("admin");
    const after = (
      await (await page.request.get("/api/leaderboard")).json()
    ).find((entry: { me: boolean }) => entry.me);
    for (const k of ["questions", "attempts", "correct"])
      expect(after[k]).toBe((before?.[k] || 0) + 1);
    expect(after.seconds).toBeGreaterThan(before?.seconds || 0);
  } finally {
    await page.request.delete("/api/course/" + cid, { headers });
  }
});
