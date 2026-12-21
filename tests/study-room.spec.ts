import { expect, test, type Page } from "@playwright/test";

const headers = { "x-study": "1" };
async function login(page: Page, name: string, password: string) {
  const r = await page.request.post("/api/auth/login", {
    headers,
    data: { name, password },
  });
  expect(r.ok()).toBeTruthy();
}
async function toggle(page: Page, enabled: boolean) {
  await page.goto("/#/settings");
  const control = page.getByRole("switch", { name: "聊天弹幕" });
  await expect(control).toBeVisible();
  if ((await control.isChecked()) !== enabled) {
    const save = page.waitForResponse("**/api/state");
    await control.click();
    expect((await save).ok()).toBeTruthy();
  }
  await expect(control).toBeChecked({ checked: enabled });
}
async function practice(page: Page, cid: string) {
  await page.goto("/#/setup/" + cid);
  const pulse = page.waitForResponse("**/api/state/practice");
  await page.getByRole("button", { name: /开始练习/ }).click();
  expect((await pulse).ok()).toBeTruthy();
}

test("two members see active study, cross-course messages and opt out", async ({
  page,
  browser,
}) => {
  const secret = process.env.TEST_ADMIN_PASSWORD;
  test.skip(!secret, "Requires the isolated test administrator");
  test.setTimeout(45000);
  const peer = await browser.newPage({
    baseURL: process.env.TEST_URL || "http://localhost:8010",
    viewport: { width: 1280, height: 830 },
    reducedMotion: "reduce",
  });
  try {
    await login(page, "admin", secret!);
    const name = "study_" + crypto.randomUUID().slice(0, 7);
    const initial = crypto.randomUUID(),
      password = crypto.randomUUID();
    expect(
      (
        await page.request.post("/api/admin/members/create", {
          headers,
          data: { name, password: initial },
        })
      ).ok(),
    ).toBeTruthy();
    await login(peer, name, initial);
    expect(
      (
        await peer.request.post("/api/password", {
          headers,
          data: { current: initial, password },
        })
      ).ok(),
    ).toBeTruthy();
    await login(peer, name, password);
    await peer.goto("/#/settings");
    await expect(
      peer.getByRole("switch", { name: "聊天弹幕" }),
    ).not.toBeChecked();
    await toggle(page, true);
    const opacity = page.getByRole("slider", { name: "弹幕透明度" });
    const saved = page.waitForResponse("**/api/state");
    await opacity.press("End");
    await opacity.press("Home");
    expect((await saved).ok()).toBeTruthy();
    await page.reload();
    await expect(opacity).toHaveValue("10");
    await practice(page, "eng");
    await expect(page.locator(".studyChat")).toBeVisible();
    const badge = peer.getByRole("button", { name: /在线学习/ });
    await badge.hover();
    const list = peer.getByRole("dialog", { name: "正在学习的同学" });
    await expect(list).toContainText("admin");
    await expect(list).toContainText("大学英语");
    await peer.keyboard.press("Escape");
    await toggle(peer, true);
    await peer.reload();
    await expect(peer.getByRole("switch", { name: "聊天弹幕" })).toBeChecked();
    const baseline = peer.waitForResponse("**/api/study/messages");
    await practice(peer, "ds");
    expect((await baseline).ok()).toBeTruthy();
    const text = "一起复习，冲刺 123 <b>加油</b>";
    await page.getByLabel("聊天内容").fill(text);
    await page.getByRole("button", { name: "发送消息" }).click();
    const log = page.getByRole("log", { name: "聊天消息" });
    await expect(peer.locator(".chatLine")).toContainText(text, {
      timeout: 8500,
    });
    await expect(peer.locator(".chatLine")).toHaveCSS(
      "transition-duration",
      "0s",
    );
    await expect(log).toContainText(text);
    await expect(log).toHaveCSS("opacity", "0.1");
    await expect(log).toHaveCSS("pointer-events", "none");
    const flight = log.locator(".chatLine").first();
    await expect(flight).toHaveCSS("animation-name", "danmaku");
    const x = () => flight.evaluate((el) => el.getBoundingClientRect().x);
    const start = await x();
    await expect.poll(x).toBeLessThan(start);
    await expect(peer.locator(".chatLine")).toHaveCSS("animation-name", "none");
    await peer.getByLabel("聊天内容").fill("我在复习数据结构");
    await peer.getByLabel("聊天内容").press("Enter");
    const lines = log.locator(".chatLine");
    await expect(lines).toHaveCount(2, { timeout: 8500 });
    await expect(lines.last()).toContainText("我在复习数据结构");
    expect(
      await lines.evaluateAll(
        ([a, b]) =>
          a.getBoundingClientRect().bottom <= b.getBoundingClientRect().top + 1,
      ),
    ).toBe(true);
    const room = page.locator(".studyChat");
    expect(
      await room.evaluate((el) => {
        const bounds = el.getBoundingClientRect();
        const actions = el.nextElementSibling!.getBoundingClientRect();
        return (
          Math.abs(bounds.right - actions.right) < 1 &&
          bounds.bottom <= actions.top
        );
      }),
    ).toBe(true);
    await page.getByRole("button", { name: "全站聊天" }).click();
    await expect(log).toBeHidden();
    await page.getByRole("button", { name: "全站聊天" }).click();
    await expect(lines).toHaveCount(2);
    await page.getByRole("button", { name: "查看最近弹幕" }).click();
    const history = page.getByRole("dialog", { name: "最近弹幕" });
    await expect(history).toContainText(text);
    await expect(history).toContainText("我在复习数据结构");
    await page.keyboard.press("Escape");
    await expect(page.locator(".options button").first()).toBeEnabled();
    await page.locator(".quizBar > button").click();
    await page.getByRole("button", { name: /在线学习/ }).click();
    const mobileList = page.getByRole("dialog", { name: "正在学习的同学" });
    await expect(mobileList).toContainText(name);
    await expect(mobileList).toContainText("数据结构");
    await expect(mobileList).not.toContainText("admin");
    await page.keyboard.press("Escape");
    await peer.locator(".quizBar > button").click();
    await toggle(peer, false);
    await practice(peer, "math");
    await expect(peer.locator(".studyChat")).toHaveCount(0);
    expect((await peer.request.get("/api/study/messages")).status()).toBe(403);
    await toggle(page, false);
  } finally {
    await peer.close();
  }
});
