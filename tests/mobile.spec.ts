import { bridge, defaultSite, test } from "./bridge";
import { expect } from "@playwright/test";

test("server health, isolated bearer session, reload, refresh and expiry", async ({
  page,
  request,
}) => {
  await defaultSite(page, request);
  const origin = "https://mobile.example.invalid";
  let homeFailures = 0,
    rotations = 0,
    probes = 0;
  const guest = await (await request.get("/api/home")).json();
  const headers = { "Access-Control-Allow-Origin": "*" };
  await page.route(origin + "/api/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const auth = req.headers().authorization;
    expect(req.headers().cookie).toBeUndefined();
    if (path === "/api/health") {
      probes++;
      expect(auth).toBeUndefined();
      return route.fulfill({
        headers,
        json: {
          ok: probes > 1,
          version: "0.1.1",
          api_version: 1,
          token_auth: true,
        },
      });
    }
    expect(req.headers()["x-study-client"]).toBe("token");
    if (path === "/api/auth/token/login") {
      expect(auth).toBeUndefined();
      return route.fulfill({
        headers,
        json: { access_token: "one", refresh_token: "first", user: "test" },
      });
    }
    if (path === "/api/auth/token/refresh") {
      rotations++;
      expect(auth).toBeUndefined();
      expect(req.postDataJSON().refresh_token).toBe(
        rotations === 1 ? "first" : "second",
      );
      return route.fulfill({
        headers,
        status: rotations === 1 ? 200 : 401,
        json: { access_token: "two", refresh_token: "second", user: "test" },
      });
    }
    if (path === "/api/home") {
      if (homeFailures && auth) {
        homeFailures--;
        return route.fulfill({
          headers,
          status: 401,
          json: { detail: "expired" },
        });
      }
      if (auth) expect(auth).toBe(rotations ? "Bearer two" : "Bearer one");
      return route.fulfill({
        headers,
        json: auth
          ? {
              ...guest,
              local: false,
              user: "test",
              name: "移动测试",
              guest: true,
            }
          : guest,
      });
    }
    return route.fulfill({ headers, json: {} });
  });
  await page.goto("/#/settings");
  await page.locator(".serverSettings summary").click();
  const field = page.getByLabel("站点根地址");
  const save = page.getByRole("button", { name: "检查并保存" });
  await field.fill("http://mobile.example.invalid");
  await save.click();
  await expect(page.getByRole("alert")).toContainText("明文");
  await field.fill(origin);
  await save.click();
  await expect(page.getByRole("alert")).toContainText("health");
  expect(
    await page.evaluate(() => localStorage.getItem("dppffe-server")),
  ).toBeNull();
  await save.click();
  await page.getByLabel("用户名", { exact: true }).fill("test");
  await page.getByLabel(/密码（至少/).fill("test-only");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.locator(".bottomNav")).toBeVisible();
  await page.goto("/#/settings");
  await expect(page.getByText(/移动测试/).last()).toBeVisible();
  homeFailures = 1;
  await page.reload();
  await expect(page.getByText(/移动测试/).last()).toBeVisible();
  expect(rotations).toBe(1);
  homeFailures = 1;
  await page.reload();
  await expect(page.getByRole("heading", { name: "登录" })).toBeVisible();
  expect(rotations).toBe(2);
  expect(
    await page.evaluate(() =>
      Object.keys(sessionStorage).filter((k) => k.endsWith("|session")),
    ),
  ).toEqual([]);
});

test("App keeps the three agreements local until the online original is requested", async ({
  page,
  request,
}) => {
  await defaultSite(page, request);
  await page.goto("/#/login");
  await page.getByRole("link", { name: "隐私政策", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("2026 年 12 月 27 日");
  await expect(dialog.locator("script,iframe")).toHaveCount(0);
  await dialog.getByText("查看年龄和监护规则").click();
  await expect(dialog.locator("#terms-age")).toBeInViewport();
  await expect(dialog).toContainText("阅读与确认");
  await dialog
    .locator(".agreementTabs")
    .getByRole("link", { name: "账号删除说明", exact: true })
    .click();
  await expect(dialog).toContainText("无法登录时如何申请");
  await expect(page).toHaveURL(/#\/login$/);
  const launched = () =>
    page.evaluate(() =>
      (window as any).device.calls
        .filter(
          (c: any) => c.plugin === "AppLauncher" && c.method === "openUrl",
        )
        .map((c: any) => c.args.url),
    );
  expect(await launched()).toEqual([]);
  await dialog.getByRole("link", { name: "账号删除说明网页版" }).click();
  await expect
    .poll(launched)
    .toEqual(["https://dpfe-agreement.f1shyu.com/#delete"]);
  await dialog.getByRole("button", { name: "完成" }).click();
  await expect(dialog).toHaveCount(0);
});

test("Web agreements use local routes, native history and offline content", async ({
  page,
  context,
}) => {
  await page.goto("/#/login");
  await expect(page.locator(".lg-switch")).toHaveCount(0);
  await page.getByRole("link", { name: "服务条款", exact: true }).click();
  await expect(page).toHaveURL(/#\/terms$/);
  await expect(page.locator("#terms-changes")).toBeVisible();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#terms-contact")).toBeVisible();
  await page.locator(".agreementTabs").getByText("隐私政策").click();
  await expect(page.locator("#privacy-rights")).toBeVisible();
  await expect(page.locator(".agreementTable")).toHaveCount(2);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page.goBack();
  await expect(page).toHaveURL(/#\/terms$/);
});
test("privacy and account deletion require the current password", async ({
  page,
  request,
}) => {
  const secret = process.env.TEST_ADMIN_PASSWORD;
  test.skip(!secret, "Requires the isolated test administrator");
  const name = "mobile_" + crypto.randomUUID().slice(0, 7);
  const password = crypto.randomUUID(),
    initial = crypto.randomUUID();
  const headers = { "x-study": "1" };
  expect(
    (
      await request.post("/api/auth/login", {
        headers,
        data: { name: "admin", password: secret },
      })
    ).ok(),
  ).toBeTruthy();
  expect(
    (
      await request.post("/api/admin/members/create", {
        headers,
        data: { name, password: initial },
      })
    ).ok(),
  ).toBeTruthy();
  const login = (pwd: string) =>
    page.request.post("/api/auth/login", {
      headers,
      data: { name, password: pwd },
    });
  expect((await login(initial)).ok()).toBeTruthy();
  expect(
    (
      await page.request.post("/api/password", {
        headers,
        data: { current: initial, password },
      })
    ).ok(),
  ).toBeTruthy();
  expect((await login(password)).ok()).toBeTruthy();
  await page.goto("/#/settings");
  await page.getByRole("link", { name: "隐私政策" }).click();
  await expect(
    page.getByText("support@f1shyu.com", { exact: true }).first(),
  ).toHaveAttribute("href", "mailto:support@f1shyu.com");
  await expect(
    page.getByText("abuse@f1shyu.com", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText(/Connect_DPFE/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "隐私政策网页版" }),
  ).toHaveAttribute("href", "https://dpfe-agreement.f1shyu.com/#privacy");
  await page.getByRole("button", { name: "返回", exact: true }).click();
  await page.getByRole("button", { name: "删除账号" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("分享码");
  await dialog.getByLabel("当前密码").fill(initial);
  await dialog.getByText("确认永久删除").click();
  await expect(dialog.getByRole("alert")).toContainText("当前密码有误");
  await dialog.getByLabel("当前密码").fill(password);
  await dialog.getByText("确认永久删除").click();
  await expect(page.getByRole("heading", { name: "登录" })).toBeVisible();
  expect((await login(password)).status()).toBe(400);
});

test("Web imports images as files and shares by code without device actions", async ({
  page,
}) => {
  expect(
    (
      await page.request.post("/api/demo", { headers: { "x-study": "1" } })
    ).ok(),
  ).toBeTruthy();
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "share", {
      value: async ({ text }: { text: string }) =>
        sessionStorage.setItem("shared", text),
    }),
  );
  await page.route("**/api/home", async (route) => {
    const home = await (await route.fetch()).json();
    await route.fulfill({
      json: { ...home, ai: { ...home.ai, ready: true, shared: false } },
    });
  });
  const job = {
    id: "photo",
    filename: "测试照片.png",
    created: Date.now() / 1000,
    status: "completed",
    report: {
      format: "png",
      ai: true,
      total: 1,
      done: 1,
      count: 1,
      kinds: { 单选题: 1 },
      detected: [],
      warnings: [],
      logs: [],
    },
  };
  let submitted = false;
  await page.route("**/api/imports**", async (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      expect(req.url()).toMatch(/imports\?ai=true$/);
      expect(
        req.postDataBuffer()?.includes(Buffer.from("image/png")),
      ).toBeTruthy();
      submitted = true;
      return route.fulfill({ status: 202, json: { ...job, status: "queued" } });
    }
    if (req.url().endsWith("/photo"))
      return route.fulfill({
        json: {
          ...job,
          questions: [
            {
              id: "sample",
              kind: "单选题",
              chapter: "综合练习",
              level: "基础",
              stem: "图片中的问题",
              options: ["蓝", "绿"],
              answer: "A",
              explanation: "",
              pitfall: "",
              source: "",
            },
          ],
        },
      });
    return route.fulfill({ json: submitted ? [job] : [] });
  });
  await page.goto("/#/import");
  await page.getByLabel(/AI 识别/).check();
  await expect(page.getByText(/拍照识题|从相册选择/)).toHaveCount(0);
  await expect(page.locator("input[capture]")).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator(".drop input[type=file]").setInputFiles({
    name: "测试照片.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await page.getByRole("button", { name: /加入预览/ }).click();
  await expect(page.locator(".bankstem")).toContainText("图片中的问题");
  await page.getByRole("button", { name: "保存题库" }).click();
  await page.getByTitle("分享").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "复制" })).toBeVisible();
  await expect(dialog.locator("input[readonly]")).toHaveValue(/^[a-f0-9]{16}$/);
  await expect(dialog.getByRole("button", { name: "分享题库" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /开始练习/ }).click();
  await expect(page.locator(".bottomNav")).toHaveCount(0);
  await page.locator(".options button").first().click();
  await page.getByRole("button", { name: "完成本轮" }).click();
  await expect(page.locator(".results")).toContainText("100%");
  await expect(page.getByText("分享成绩")).toHaveCount(0);
  expect(
    await page.evaluate(() => sessionStorage.getItem("shared")),
  ).toBeNull();
});

test("simulated Android bridge: launch, system bars, haptics and back actions", async ({
  page,
  request,
}) => {
  await page.route("https://api.github.com/**", (r) => r.abort());
  await page.addInitScript(() => {
    const methods: Record<string, string[]> = {
      Preferences: ["get"],
      SecureStorage: ["internalGetItem"],
      Keyboard: ["addListener"],
      App: ["addListener", "exitApp"],
      Haptics: ["impact"],
      StatusBar: ["setStyle"],
      SplashScreen: ["hide"],
    };
    const calls: string[] = [];
    Object.assign(window, {
      androidBridge: {},
      calls,
      Capacitor: {
        PluginHeaders: Object.entries(methods).map(([name, keys]) => ({
          name,
          methods: keys.map((name) => ({
            name,
            rtype: name === "addListener" ? "callback" : "promise",
          })),
        })),
        nativeCallback(
          _plugin: string,
          _method: string,
          { eventName }: { eventName: string },
          cb: () => void,
        ) {
          if (eventName === "backButton")
            Object.assign(window, { backButton: cb });
          return "1";
        },
        async nativePromise(
          plugin: string,
          method: string,
          options?: { style: string },
        ) {
          calls.push(
            plugin + "." + method + (options?.style ? ":" + options.style : ""),
          );
          return { value: null, data: null };
        },
      },
    });
  });
  await page.route("https://exam.f1shyu.com/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const response = await request.get(path);
    await route.fulfill({
      status: response.status(),
      json: await response.json(),
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  const back = () =>
    page.evaluate(() => Reflect.get(window, "backButton")({ canGoBack: true }));
  const calls = () =>
    page.evaluate(() => Reflect.get(window, "calls") as string[]);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(page.getByLabel("站点根地址")).toHaveCount(0);
  await page.getByText("使用自建服务器").click();
  await expect(page.getByLabel("站点根地址")).toHaveValue("");
  await page.getByText("使用自建服务器").click();
  await page.getByRole("button", { name: "以游客身份使用" }).click();
  await page.getByRole("button", { name: "深色模式" }).click();
  await expect.poll(calls).toContain("StatusBar.setStyle:DARK");
  expect(await calls()).toEqual(
    expect.arrayContaining([
      "SecureStorage.internalGetItem",
      "SplashScreen.hide",
      "StatusBar.setStyle:LIGHT",
    ]),
  );
  await page.getByLabel("搜索公开题库").fill("高等数学");
  await page
    .locator(".courseRow")
    .getByRole("button", { name: "开始" })
    .click();
  await page.locator(".options button").last().click();
  await expect.poll(calls).toContain("Haptics.impact:HEAVY");
  page.once("dialog", (dialog) => dialog.dismiss());
  await back();
  await expect(page.locator(".quizBar")).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await back();
  await expect(page.locator(".bottomNav")).toBeVisible();
  await back();
  await expect(page.getByText("再按一次返回键退出")).toBeVisible();
  expect(await calls()).not.toContain("App.exitApp");
  await back();
  await expect.poll(calls).toContain("App.exitApp");
});

test("old servers cannot receive credentials; minimum client version is advisory", async ({
  page,
  request,
}) => {
  const guest = await (await request.get("/api/home")).json();
  await bridge(page);
  const origin = "https://legacy.example.invalid";
  const headers = { "Access-Control-Allow-Origin": "*" };
  let info: Record<string, unknown> = { ok: true };
  let otherRequests = 0;
  await page.route(origin + "/**", async (route) => {
    if (route.request().url() === origin + "/api/health")
      return route.fulfill({ headers, json: info });
    otherRequests++;
    return route.fulfill({ headers, json: guest });
  });
  await page.addInitScript(
    (site) => localStorage.setItem("dppffe-server", site),
    origin,
  );
  await page.goto("/#/login");
  await expect(
    page.getByText("该站点版本过旧，请联系站点管理员升级"),
  ).toBeVisible();
  await expect(page.getByLabel("站点根地址")).toBeVisible();
  await expect(page.locator("input[name=password]")).toHaveCount(0);
  info = { ok: true, version: "0.1.0", api_version: 0, token_auth: true };
  await page.reload();
  await expect(
    page.getByText("该站点版本过旧，请联系站点管理员升级"),
  ).toBeVisible();
  info = { ...info, api_version: 1, token_auth: false };
  await page.reload();
  await expect(
    page.getByText("该站点版本过旧，请联系站点管理员升级"),
  ).toBeVisible();
  expect(otherRequests).toBe(0);
  info = { ...info, token_auth: true, min_client_version: "0.10.0" };
  await page.reload();
  await page.getByRole("button", { name: "继续使用" }).click();
  await expect(page.locator("input[name=password]")).toBeVisible();
});

test("Web ignores saved app sites, including during connection errors", async ({
  page,
}) => {
  let leaks = 0;
  await page.route("https://old.example.invalid/**", (route) => {
    leaks++;
    return route.abort();
  });
  await page.addInitScript(() =>
    localStorage.setItem("dppffe-server", "https://old.example.invalid"),
  );
  await page.goto("/#/login");
  await expect(page.locator("input[name=password]")).toBeVisible();
  await expect(page.locator(".serverSettings,.serverIdentity")).toHaveCount(0);
  await page.goto("/#/settings");
  await expect(
    page.getByRole("heading", { name: "设置", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("检查更新")).toHaveCount(0);
  await expect(page.locator(".serverSettings")).toHaveCount(0);
  await page.route("**/api/home", (r) =>
    r.fulfill({ status: 403, json: { detail: "访问受限" } }),
  );
  await page.reload();
  await expect(page.getByText("重新连接")).toBeVisible();
  await expect(
    page.locator(".serverSettings,.checkUpdate,.updateDetails"),
  ).toHaveCount(0);
  expect(leaks).toBe(0);
});

test("Android discovers a stable APK and hands only the version to the installer", async ({
  page,
  request,
}) => {
  await defaultSite(page, request);
  await page.route(
    "https://api.github.com/repos/fishyu-yu/DPFE/releases/latest",
    (route) => {
      expect(route.request().headers().authorization).toBeUndefined();
      return route.fulfill({
        headers: { "Access-Control-Allow-Origin": "*" },
        json: {
          tag_name: "v2.10.0",
          assets: [
            {
              name: "DPFE-v2.10.0.apk",
              browser_download_url: "https://ignored.invalid/",
            },
          ],
        },
      });
    },
  );
  await page.goto("/");
  await expect(page.getByText("发现新版本 v2.10.0")).toBeVisible();
  await page.getByText("下载更新").click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Reflect.get(window, "device").calls.find(
          (c: any) => c.plugin === "DPFEUpdate",
        ),
      ),
    )
    .toEqual({
      plugin: "DPFEUpdate",
      method: "install",
      args: { version: "2.10.0" },
    });
});

for (const width of [375, 1280]) {
  test(`Web at ${width}px: no client update checks or duplicate settings actions`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    const probes: string[] = [];
    await page.route(/\/api\/health$|\/releases\/latest$/, (route) => {
      probes.push(route.request().url());
      return route.fulfill({
        json: {
          ok: true,
          version: "9.0.0",
          tag_name: "v9.0.0",
          min_client_version: "9.0.0",
        },
      });
    });
    const appOnly = page.locator(
      ".checkUpdate,.appUpdateRow,.updateDetails,.serverSettings,.serverIdentity,.deviceSettings,.packRow,.iosDock,.launchCover",
    );
    await page.goto("/#/login");
    await expect(page.locator(".loginEntry")).toBeVisible();
    await expect(appOnly).toHaveCount(0);
    await page.getByRole("button", { name: "注册新账号" }).click();
    await expect(page.getByRole("heading", { name: "创建账号" })).toBeVisible();
    await expect(appOnly).toHaveCount(0);
    await page.goto("/#/courses");
    await expect(page.locator(".courseRow").first()).toBeVisible();
    await expect(appOnly).toHaveCount(0);
    await page.goto("/#/settings");
    await expect(
      page.getByRole("heading", { name: "设置", exact: true }),
    ).toBeVisible();
    await page.evaluate(() => {
      window.dispatchEvent(new Event("online"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(
      page.getByRole("button", { name: /登录|切换账号/ }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: "排行榜", exact: true }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: "学习统计", exact: true }),
    ).toHaveCount(1);
    await expect(
      page.getByText(/检查更新|刷新更新|建议升级 App|发现新版本|下载更新/),
    ).toHaveCount(0);
    await expect(appOnly).toHaveCount(0);
    expect(
      (await page.locator("body").innerText()).match(/Whale Network Inc\./g),
    ).toHaveLength(1);
    await page.getByRole("button", { name: "学习统计", exact: true }).click();
    await expect(page.getByRole("heading", { name: "学习统计" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "排行榜", exact: true }),
    ).toHaveCount(1);
    await page.goto("/#/review");
    await expect(page.getByRole("heading", { name: "我的复习" })).toBeVisible();
    const notes = page.getByRole("button", { name: "笔记", exact: true });
    await expect(notes).toHaveCount(1);
    if (width === 1280) await page.getByTitle("切换侧边栏").click();
    await notes.click();
    await expect(page).toHaveURL(/#\/notes$/);
    await expect(notes).toHaveAttribute("aria-pressed", "true");
    if (width === 1280) {
      await page.getByTitle("切换侧边栏").click();
      await expect(notes).toHaveCount(1);
      await expect(notes).toHaveClass(/active/);
    }
    expect(probes).toEqual([]);
  });
}
