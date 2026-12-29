import { expect, test } from "@playwright/test";
import { bridge, defaultSite } from "./bridge";

const latest = "https://api.github.com/repos/fishyu-yu/DPFE/releases/latest";
const releases = "https://github.com/fishyu-yu/DPFE/releases/latest";
const headers = { "Access-Control-Allow-Origin": "*" };
test.use({ hasTouch: true, isMobile: true });

test("Android manual check joins startup check before login and retries without credentials", async ({
  page,
  request,
}) => {
  await defaultSite(page, request);
  const gate = Promise.withResolvers<void>();
  let checks = 0;
  await page.route(latest, async (route) => {
    checks++;
    expect(route.request().headers().authorization).toBeUndefined();
    expect(route.request().headers().cookie).toBeUndefined();
    await gate.promise;
    await route.fulfill({
      headers,
      json: {
        tag_name: "v2.0.0",
        assets: checks === 1 ? [] : [{ name: "DPFE-v2.0.0.apk" }],
      },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "检查更新" }).click();
  await expect(page.getByText("正在检查更新…")).toBeVisible();
  gate.resolve();
  await expect(page.getByText("无法检查更新")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "GitHub Releases" }),
  ).toHaveAttribute("href", releases);
  await page.getByText("重新检查").click();
  await page.getByText("下载更新").click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          Reflect.get(window, "device").calls.find(
            (c: any) => c.plugin === "DPFEUpdate",
          )?.args,
      ),
    )
    .toEqual({ version: "2.0.0" });
  expect(checks).toBe(2);
  await expect(page.locator('input[name="password"]')).toHaveValue("");
});

test("a broken study server cannot block the public release page", async ({
  page,
}) => {
  await bridge(page);
  await page.route("https://exam.f1shyu.com/**", (r) => r.abort());
  await page.route(latest, (r) =>
    r.fulfill({ headers, json: { tag_name: "v0.0.1" } }),
  );
  await page.goto("/");
  await page.getByText("检查更新").click();
  await expect(page.getByText("当前已是最新可用版本")).toBeVisible();
  await page.getByRole("link", { name: "GitHub Releases" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          Reflect.get(window, "device").calls.find(
            (c: any) => c.plugin === "AppLauncher",
          )?.args.url,
      ),
    )
    .toBe(releases);
});

test("iOS registration offers release information without Android installation", async ({
  page,
  request,
}) => {
  await defaultSite(page, request);
  await page.addInitScript(() =>
    Object.assign(window, {
      androidBridge: undefined,
      webkit: { messageHandlers: { bridge: {} } },
    }),
  );
  await page.route(latest, (r) =>
    r.fulfill({ headers, json: { tag_name: "v2.0.0", assets: [] } }),
  );
  await page.goto("/");
  await page.getByText("注册新账号").click();
  await page.getByText("检查更新").click();
  await expect(page.getByRole("dialog")).toContainText("未签名的 IPA");
  await expect(page.getByText("下载更新")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "GitHub Releases" }),
  ).toHaveAttribute("href", releases);
});

test("App import keeps the camera and album next to file upload", async ({
  page,
  request,
}) => {
  await request.post("/api/demo", { headers: { "x-study": "1" } });
  const home = await (await request.get("/api/home")).json();
  await defaultSite(page, request);
  await page.route("https://exam.f1shyu.com/api/home", (r) =>
    r.fulfill({
      headers,
      json: { ...home, ai: { ...home.ai, ready: true, shared: false } },
    }),
  );
  await page.goto("/#/import");
  const toggle = page.getByLabel(/AI 识别/);
  await expect(toggle).toBeVisible();
  await expect(page.getByText(/拍照识题|从相册选择/)).toHaveCount(0);
  await toggle.check();
  await expect(page.getByRole("button", { name: "拍照识题" })).toBeVisible();
  await expect(page.getByRole("button", { name: "从相册选择" })).toBeVisible();
});

for (const app of [true, false])
  test(`${app ? "App" : "Mobile Web"}: platform-specific layout, footer and quiz gestures`, async ({
    page,
    request,
  }) => {
    const response = await (app ? request : page.request).post("/api/demo", {
      headers: { "x-study": "1" },
    });
    expect(response.ok()).toBeTruthy();
    if (app) await defaultSite(page, request);
    const github: string[] = [];
    page.on("request", (req) => {
      if (req.url() === latest) github.push(req.url());
    });
    await page.goto("/#/login");
    await expect(page.locator(".loginEntry")).toBeVisible();
    await expect(page.locator(".checkUpdate")).toHaveCount(app ? 1 : 0);
    await page.goto("/#/settings");
    await expect(
      page.getByRole("heading", { name: "设置", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("检查更新")).toHaveCount(app ? 1 : 0);
    await expect(page.locator(".serverSettings")).toHaveCount(app ? 1 : 0);
    await expect(page.locator(".deviceSettings")).toHaveCount(app ? 1 : 0);
    await expect(page.getByRole("button", { name: "问 AI" })).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: /登录|切换账号/ }),
    ).toHaveCount(1);
    expect(
      (await page.locator("body").innerText()).match(/Whale Network Inc\./g),
    ).toHaveLength(1);
    await page.goto("/#/home");
    await expect(page.locator(".studyPlan")).toBeVisible();
    await expect(page.locator(".pullIndicator")).toHaveCount(app ? 1 : 0);
    await expect
      .poll(() =>
        page.evaluate(() =>
          Math.round(
            document.querySelector(".studyPlan")!.getBoundingClientRect().top -
              document.querySelector("header")!.getBoundingClientRect().bottom,
          ),
        ),
      )
      .toBe(app ? 14 : 40);
    const blur = await page
      .locator(".shell")
      .evaluate((el) => getComputedStyle(el, "::after").backdropFilter);
    expect(blur).toBe(app ? "blur(10px)" : "none");
    await page.getByText("继续刷题", { exact: true }).click();
    const ask = page.locator(".quizAsk");
    await expect(ask).toBeInViewport();
    await expect(ask).toHaveCSS("touch-action", app ? "none" : "manipulation");
    if (!app) {
      expect(github).toHaveLength(0);
      return;
    }
    const box = (await ask.boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const touch = (
      type: "touchStart" | "touchMove" | "touchEnd",
      x = 0,
      y = 0,
    ) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      });
    await touch("touchStart", box.x + 28, box.y + 28);
    await touch("touchMove", 120, 410);
    await touch("touchMove", 1, 340);
    await touch("touchEnd");
    await expect(ask).toBeVisible();
    expect((await ask.boundingBox())!.x).toBe(10);
    await expect(page.locator(".chat.attached")).toHaveCount(0);
    await expect(page.locator(".quizMeta")).toContainText("6 / 12");
    await ask.tap();
    await expect(page.locator(".chat.attached")).toBeVisible();
    await page.getByRole("button", { name: "关闭问 AI" }).click();
    await page.getByRole("button", { name: "下一题" }).click();
    await expect(page.locator(".quizMeta")).toContainText("7 / 12");
    expect((await ask.boundingBox())!.x).toBe(10);
    await page.setViewportSize({ width: 812, height: 375 });
    await expect(ask).toBeInViewport({ ratio: 1 });
    await expect(ask).not.toHaveCSS("position", "static");
  });
