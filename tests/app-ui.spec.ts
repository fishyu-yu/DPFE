import { expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { bridge, defaultSite, simulateIOS, test } from "./bridge";

const latest = "https://api.github.com/repos/fishyu-yu/DPFE/releases/latest";
const releases = "https://github.com/fishyu-yu/DPFE/releases/latest";
const headers = { "Access-Control-Allow-Origin": "*" };
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
test.use({ hasTouch: true, isMobile: true });

for (const platform of ["ios", "android"]) {
  test(`${platform} shortcuts return to My without leaving the app`, async ({
    page,
    request,
  }) => {
    const password = process.env.TEST_ADMIN_PASSWORD;
    test.skip(!password, "Requires the isolated test administrator");
    const login = await request.post("/api/auth/login", {
      headers: { "x-study": "1" },
      data: { name: "admin", password },
    });
    expect(login.ok()).toBeTruthy();
    await defaultSite(page, request);
    if (platform === "ios") await simulateIOS(page);
    await page.goto("/#/settings");
    const shortcuts = page.getByRole("navigation", { name: "快捷入口" });
    const back = page.getByRole("button", { name: "返回上一页" });
    for (const name of [
      "学习统计",
      "排行榜",
      "问 AI",
      "题库广场",
      "管理后台",
    ]) {
      await shortcuts.getByRole("button", { name }).tap();
      await expect(back).toBeInViewport();
      await back.tap();
      await expect(page).toHaveURL(/#\/settings$/);
      await expect(shortcuts).toBeVisible();
    }
    if (platform === "android") {
      await shortcuts.getByRole("button", { name: "学习统计" }).tap();
      await expect(back).toBeVisible();
      await page.evaluate(() =>
        Reflect.get(window, "device").events.backButton({ canGoBack: true }),
      );
      await expect(page).toHaveURL(/#\/settings$/);
    }
  });

  test(`${platform} theme, reduced-motion launch and system file export`, async ({
    page,
    request,
  }) => {
    await defaultSite(page, request);
    if (platform === "ios") await simulateIOS(page);
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    const gate = Promise.withResolvers<void>();
    await page.route("**/api/home", async (route) => {
      await gate.promise;
      await route.fallback();
    });
    await page.goto("/#/settings", { waitUntil: "domcontentloaded" });
    const mark = page.locator(".launchCover .loadingMark path").first();
    await expect(mark).toBeVisible();
    await expect(mark).toHaveCSS("animation-name", "none");
    await expect(page.locator(".launchBackdrop")).toHaveCSS(
      "background-color",
      "rgb(17, 17, 16)",
    );
    await expect(page.getByText("正在连接…")).toBeVisible();
    gate.resolve();
    await expect(mark).toHaveCount(0);
    const theme = page.getByRole("combobox", { name: "外观" });
    await expect(theme).toHaveValue("system");
    await expect(page.getByRole("link", { name: "下载 App" })).toHaveCount(0);
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).not.toHaveClass(/dark/);
    await page.getByRole("button", { name: "深色模式" }).click();
    await expect(theme).toHaveValue("dark");
    await theme.selectOption("light");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).not.toHaveClass(/dark/);
    await theme.selectOption("system");
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
      "content",
      "#111110",
    );
    await page.goto("/#/setup/math");
    await page.route("**/api/course/math/files/ai", (route) =>
      route.fulfill({
        headers,
        contentType: "application/pdf",
        body: "%PDF-1.4",
      }),
    );
    await page.getByRole("button", { name: "下载题库" }).click();
    await expect(page.getByText(/原始版不可用/)).toBeVisible();
    await page.getByRole("button", { name: /下载 AI 补充版 · PDF/ }).click();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            Reflect.get(window, "device").calls.find(
              (call: any) => call.plugin === "Share",
            )?.args.files[0],
        ),
      )
      .toMatch(/AI补充版\.pdf$/);
  });
}

test("web release shortcut stays out of practice", async ({ page }) => {
  for (const path of ["login", "settings"]) {
    await page.goto(`/#/${path}`);
    const download = page.getByRole("link", { name: "下载 App" });
    await expect(download).toHaveAttribute("target", "_blank");
    await expect(download).toHaveAttribute("href", releases);
  }
  await page.goto("/#/setup/math");
  await page.getByRole("button", { name: /开始练习/ }).click();
  await expect(page.locator(".quizBar")).toBeVisible();
  await expect(page.getByRole("link", { name: "下载 App" })).toHaveCount(0);
});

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
  await expect(page.getByText("本版暂无安卓安装包")).toBeVisible();
  await expect(
    page.getByText(/无法检查更新|检查网络连接|下载更新/),
  ).toHaveCount(0);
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

test("Android reports a same-version release without an APK", async ({
  page,
  request,
}) => {
  await defaultSite(page, request);
  await page.route(latest, (route) =>
    route.fulfill({
      headers,
      json: { tag_name: `v${version}`, assets: [{ name: "unsigned.ipa" }] },
    }),
  );
  await page.goto("/");
  await page.getByText("检查更新").click();
  await expect(page.getByText("本版暂无安卓安装包")).toBeVisible();
  await expect(page.getByText(/下载更新|检查网络连接/)).toHaveCount(0);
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
    const download = page.getByRole("link", { name: "下载 App" });
    await expect(download).toHaveCount(app ? 0 : 1);
    if (!app) {
      await expect(download).toHaveAttribute("href", releases);
      await expect(download).toHaveAttribute("target", "_blank");
    }
    await page.goto("/#/settings");
    await expect(
      page.getByRole("heading", { name: "设置", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("检查更新")).toHaveCount(app ? 1 : 0);
    await expect(download).toHaveCount(app ? 0 : 1);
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
