import { expect, test, type Page } from "@playwright/test";

const headers = { "x-study": "1" };

async function member(page: Page) {
  await page.route("**/api/home", async (route) => {
    const home = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        ...home,
        local: false,
        guest: false,
        user: "test-member",
        version: 4,
        state: { goal: 42 },
      },
    });
  });
  await page.route("**/api/study/online", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/#/settings");
  await expect(page.getByRole("button", { name: "退出登录" })).toBeVisible();
}

test("a rejected guest snapshot is kept for manual retry, not posted on every reload", async ({
  page,
}) => {
  await member(page);
  await page.evaluate(() => {
    const key = "dppffe-guest-v1";
    localStorage.setItem(key, key + ":data:old");
    localStorage.setItem(
      key + ":data:old",
      JSON.stringify({ runs: { math: { cid: "math" } } }),
    );
  });
  let requests = 0;
  await page.route("**/api/state/guest", (route) => {
    requests++;
    const data = route.request().postDataJSON();
    expect(data).toMatchObject({
      favs: [],
      dates: {},
      notes: {},
      history: [],
      attempts: {},
      user: "test-member",
    });
    return requests === 1
      ? route.fulfill({ status: 422, json: { detail: "格式错误" } })
      : route.fulfill({ json: { synced: ["math"] } });
  });
  await page.reload();
  const retry = page.getByRole("button", { name: "重试同步" });
  await expect(retry).toBeVisible();
  await expect(page.locator(".notice")).toHaveCSS("pointer-events", "none");
  await page.reload();
  await expect(retry).toBeVisible();
  await expect(page.locator(".notice")).toBeHidden();
  expect(requests).toBe(1);
  expect(
    await page.evaluate(() => localStorage.getItem("dppffe-guest-v1:data:old")),
  ).toBeTruthy();
  await retry.click();
  await expect(retry).toHaveCount(0);
  expect(requests).toBe(2);
  expect(
    await page.evaluate(() => localStorage.getItem("dppffe-guest-v1:data:old")),
  ).toBeNull();
});

test("stale and corrupt pending saves are archived; failed saves cannot block logout", async ({
  page,
}) => {
  await member(page);
  for (const raw of [
    JSON.stringify({
      version: 2,
      state: { goal: 33, marks: {}, runs: {}, favs: [] },
    }),
    "{broken",
  ]) {
    await page.evaluate(
      (data) => localStorage.setItem("pending-test-member", data),
      raw,
    );
    await page.reload();
    await expect(page.getByRole("spinbutton")).toHaveValue("42");
    await expect(page.locator(".notice")).toBeHidden();
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage)
          .filter((key) => key.startsWith("conflict-test-member-"))
          .map((key) => localStorage.getItem(key)),
      ),
    ).toContain(raw);
  }
  await page.route("**/api/state", (route) =>
    route.fulfill({ status: 409, json: { detail: "账号已变更，请刷新" } }),
  );
  await page.getByRole("switch", { name: "聊天弹幕" }).click();
  await expect(page.getByRole("button", { name: "重试同步" })).toBeVisible();
  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(page.locator("input[name=name]")).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("pending-test-member")),
  ).toContain('"danmaku":true');
});

test("a slow guest merge leaves the account usable", async ({ page }) => {
  await member(page);
  await page.evaluate(() => {
    localStorage.setItem("dppffe-guest-v1", "dppffe-guest-v1:data:slow");
    localStorage.setItem(
      "dppffe-guest-v1:data:slow",
      JSON.stringify({ runs: { math: { cid: "math" } } }),
    );
  });
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/state/guest", async (route) => {
    await gate.promise;
    await route.fulfill({ json: { synced: ["math"] } });
  });
  const upload = page.waitForRequest("**/api/state/guest");
  await page.reload();
  await upload;
  try {
    await page
      .getByRole("button", { name: "题库", exact: true })
      .click({ timeout: 3000 });
    await expect(page).toHaveURL(/#\/courses$/);
    await page.getByRole("button", { name: "我的", exact: true }).click();
    await expect(page.getByRole("button", { name: "退出登录" })).toBeEnabled();
  } finally {
    gate.resolve();
  }
  await expect(page.locator(".notice")).toContainText("游客记录已同步");
});

test("a hung save does not keep the session open", async ({ page }) => {
  await member(page);
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/state", async (route) => {
    await gate.promise;
    await route.abort();
  });
  const pending = page.waitForRequest("**/api/state");
  await page.getByRole("switch", { name: "聊天弹幕" }).click();
  await pending;
  try {
    const logout = page.waitForResponse("**/api/auth/logout", {
      timeout: 4000,
    });
    await page.getByRole("button", { name: "退出登录" }).click();
    expect((await logout).ok()).toBeTruthy();
    await expect(page.locator("input[name=name]")).toBeVisible();
  } finally {
    gate.resolve();
  }
});

test("another device can save while this tab is open, without freezing subsequent edits", async ({
  page,
}) => {
  expect((await page.request.post("/api/demo", { headers })).ok()).toBeTruthy();
  const home = async () => (await page.request.get("/api/home")).json();
  const otherDevice = async (patch: object) => {
    const { user, version, state } = await home();
    expect(
      (
        await page.request.post("/api/state", {
          headers,
          data: { user, version, state: { ...state, ...patch } },
        })
      ).ok(),
    ).toBeTruthy();
  };
  await page.goto("/#/settings");
  const goal = page.getByRole("spinbutton");
  await expect(goal).toBeVisible();
  await otherDevice({ notes: { q: "另一台设备的笔记" } });
  await goal.fill("55");
  await goal.blur();
  await expect.poll(async () => (await home()).state.goal).toBe(55);
  expect((await home()).state.notes.q).toBe("另一台设备的笔记");
  await otherDevice({ goal: 61 });
  await goal.fill("65");
  await goal.blur();
  const compare = page.getByRole("button", { name: "比较进度" });
  await expect(compare).toBeVisible();
  await expect(goal).toHaveValue("65");
  expect((await home()).state.goal).toBe(61);
  await compare.click();
  await page.getByRole("button", { name: "使用云端" }).click();
  await page.getByRole("button", { name: "确认使用云端记录" }).click();
  await expect(goal).toHaveValue("61");
  await goal.fill("70");
  await goal.blur();
  await expect.poll(async () => (await home()).state.goal).toBe(70);
});
