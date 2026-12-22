import { expect, test, type Page } from "@playwright/test";

async function bridge(page: Page, pair: object) {
  await page.addInitScript((session) => {
    const plugins: Record<string, string[]> = {
      Preferences: ["get", "set"],
      BiometricAuthNative: ["checkBiometry", "internalAuthenticate"],
      SecureStorage: ["internalGetItem"],
      Keyboard: ["addListener"],
      App: ["addListener", "getLaunchUrl"],
      StatusBar: ["setStyle"],
      SplashScreen: ["hide"],
      Haptics: ["impact"],
      LocalNotifications: [
        "getPending",
        "schedule",
        "cancel",
        "addListener",
        "requestPermissions",
        "checkPermissions",
      ],
      Filesystem: [
        "readdir",
        "writeFile",
        "readFile",
        "rename",
        "deleteFile",
        "rmdir",
      ],
      DPFEWidget: ["update", "setBadge"],
      DPFEInbox: ["peek", "discard", "addListener"],
    };
    const prefs = new Map<string, string>(),
      files = new Map<string, string>();
    const calls: { plugin: string; method: string; args: any }[] = [];
    const events: Record<string, (args: any) => void> = {};
    const device = {
      calls,
      events,
      granted: false,
      share: undefined as unknown,
    };
    Object.assign(window, {
      androidBridge: {},
      device,
      Capacitor: {
        PluginHeaders: Object.entries(plugins).map(([name, methods]) => ({
          name,
          methods: methods.map((name) => ({
            name,
            rtype: name === "addListener" ? "callback" : "promise",
          })),
        })),
        nativeCallback(
          _plugin: string,
          _method: string,
          opts: any,
          callback: (args: any) => void,
        ) {
          events[opts.eventName] = callback;
          return "id";
        },
        async nativePromise(plugin: string, method: string, args: any = {}) {
          calls.push({ plugin, method, args });
          if (plugin === "DPFEInbox") {
            if (method === "discard") device.share = undefined;
            return device.share ?? {};
          }
          if (plugin === "BiometricAuthNative") {
            if (method === "checkBiometry")
              return { isAvailable: true, strongBiometryIsAvailable: true };
            if (!device.granted) throw Error("cancelled");
            return {};
          }
          if (
            plugin === "SecureStorage" &&
            String(args.prefixedKey).includes("dpfe-gate:")
          )
            return {
              data: JSON.stringify(Reflect.get(session, "locked") ? "1" : "0"),
            };
          if (plugin === "SecureStorage")
            return { data: JSON.stringify(JSON.stringify(session)) };
          if (plugin === "Preferences") {
            if (method === "set") prefs.set(args.key, args.value);
            return { value: prefs.get(args.key) ?? null };
          }
          if (plugin === "Filesystem") {
            if (method === "writeFile") files.set(args.path, args.data);
            if (method === "rename") {
              files.set(args.to, files.get(args.from)!);
              files.delete(args.from);
            }
            if (method === "deleteFile") files.delete(args.path);
            if (method === "readFile") return { data: files.get(args.path) };
            if (method === "readdir") return { files: [] };
          }
          if (plugin === "LocalNotifications") {
            if (method === "getPending") return { notifications: [] };
            return { display: device.granted ? "granted" : "denied" };
          }
          return {};
        },
      },
    });
  }, pair);
}

test("device storage: offline round, wrong answers, automatic upload, permission gating and removal", async ({
  page,
  request,
}) => {
  const origin = "https://exam.f1shyu.com";
  const headers = { "x-study": "1", "x-study-client": "token" };
  const login = await request.post("/api/auth/token/demo", {
    headers,
    data: {},
  });
  expect(login.ok()).toBeTruthy();
  const pair = await login.json();
  const auth = { ...headers, authorization: `Bearer ${pair.access_token}` };
  const course = await request.post("/api/course/new", {
    headers: auth,
    data: {
      name: "单题离线练习",
      questions: [{ kind: "判断题", stem: "离线题目正文", answer: "正确" }],
    },
  });
  expect(course.ok()).toBeTruthy();
  const id = await course.json();
  let offline = false;
  await bridge(page, pair);
  await page.route(origin + "/**", async (route) => {
    if (offline) return route.abort("internetdisconnected");
    const r = route.request(),
      url = new URL(r.url());
    const response = await request.fetch(url.pathname + url.search, {
      method: r.method(),
      headers: r.headers(),
      data: r.postDataBuffer() ?? undefined,
    });
    await route.fulfill({
      status: response.status(),
      body: await response.body(),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });
  await page.goto("/#/courses");
  const row = page.locator(".courseRow").filter({ hasText: "单题离线练习" });
  await row.getByRole("button", { name: "下载到本机" }).click();
  await expect(row).toContainText("已下载");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    "离线题目正文",
  );
  offline = true;
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await row.getByRole("button", { name: "开始" }).click();
  await expect(page.locator(".stem")).toContainText("离线题目正文");
  await page.locator(".options button").last().click();
  await page.getByRole("button", { name: "完成本轮" }).click();
  await expect(page.locator(".results")).toContainText("答错 1 题");
  await page.getByRole("button", { name: "返回首页" }).click();
  await page.getByRole("button", { name: "复习", exact: true }).click();
  await expect(page.locator("main")).toContainText("单题离线练习");
  offline = false;
  const saved = page.waitForResponse(
    (r) => r.url().endsWith("/api/state") && r.ok(),
  );
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await saved;
  const home = await (await request.get("/api/home", { headers: auth })).json();
  expect(home.state.runs[id].finished).toBe(true);
  expect(Object.values(home.state.runs[id].res)[0]).toMatchObject({
    ok: false,
  });
  await page.getByRole("button", { name: "题库", exact: true }).click();
  page.once("dialog", (d) => d.accept());
  await row.getByText("删除题包").click();
  await expect(row.getByText("下载到本机")).toBeVisible();
  await page.getByRole("button", { name: "我的", exact: true }).click();
  const calls = () =>
    page.evaluate(() =>
      Reflect.get(window, "device").calls.map((x: any) => x.method),
    );
  expect(await calls()).not.toContain("requestPermissions");
  const toggle = page.getByRole("switch", { name: "学习提醒" });
  await toggle.click();
  await expect(page.getByText(/通知权限未开启/)).toBeVisible();
  await page.evaluate(() => {
    Reflect.get(window, "device").granted = true;
  });
  await toggle.click();
  await expect.poll(calls).toContain("schedule");
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  expect(await calls()).toContain("readFile");
});

test("native gate protects cold start and five minute resume without losing the question", async ({
  page,
  request,
}) => {
  const home = await (await request.get("/api/home")).json();
  const bank = await (await request.get("/api/public/course/math")).json();
  const account = {
    ...home,
    user: "gate-member",
    local: false,
    guest: false,
    name: "门禁测试",
    state: {},
    version: 0,
  };
  const headers = { "Access-Control-Allow-Origin": "*" };
  let reads = 0;
  await bridge(page, {
    user: account.user,
    access_token: "test-only",
    refresh_token: "mock-only",
    locked: true,
  });
  await page.route("https://exam.f1shyu.com/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/home") reads++;
    const json =
      path === "/api/health"
        ? { ok: true, version: "0.1.2", api_version: 1, token_auth: true }
        : path === "/api/home"
          ? account
          : path === "/api/course/math"
            ? bank
            : path === "/api/state"
              ? ++account.version
              : [];
    return route.fulfill({ headers, json });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "解锁 DPFE" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("未能验证");
  expect(reads).toBe(0);
  await page.getByRole("button", { name: "使用账号密码" }).click();
  await expect(page.getByLabel("用户名")).toBeVisible();
  await page.evaluate(() => {
    Reflect.get(window, "device").granted = true;
  });
  await page.getByText("使用面容或指纹").click();
  await page.getByRole("button", { name: "题库", exact: true }).click();
  await page
    .locator(".courseRow")
    .filter({ hasText: "高等数学" })
    .first()
    .locator(".actions button")
    .first()
    .click();
  await expect(page.locator(".quizMeta")).toContainText("1 / 12");
  async function swipe(target: string, dx: number, dy: number) {
    await page
      .locator(target)
      .first()
      .evaluate(
        (el, [dx, dy]) => {
          const touch = (x: number, y: number) =>
            new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
          for (const [type, touches] of [
            ["touchstart", [touch(200, 270)]],
            ["touchmove", [touch(200 + dx, 270 + dy)]],
            ["touchend", []],
          ] as const)
            el.dispatchEvent(
              new TouchEvent(type, {
                bubbles: true,
                cancelable: true,
                touches: [...touches],
              }),
            );
        },
        [dx, dy],
      );
  }
  await swipe(".stem", -20, 125);
  await swipe(".options button", -120, 5);
  await expect(page.locator(".quizMeta")).toContainText("1 / 12");
  await swipe(".stem", -115, 3);
  await expect(page.locator(".quizMeta")).toContainText("2 / 12");
  await page.evaluate(() => {
    const device = Reflect.get(window, "device");
    device.granted = false;
    document.dispatchEvent(new Event("visibilitychange"));
    const now = Date.now;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    Date.now = () => now() + 301000;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    Date.now = now;
  });
  await expect(page.getByRole("heading", { name: "解锁 DPFE" })).toBeVisible();
  await expect(page.locator(".quizMeta")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("未能验证");
  await page.evaluate(() => {
    Reflect.get(window, "device").granted = true;
  });
  await page.getByText("使用面容或指纹").click();
  await expect(page.locator(".quizMeta")).toContainText("2 / 12");
});

test("external text is staged, then previewed and saved only after explicit confirmation", async ({
  page,
  request,
}) => {
  const origin = "https://exam.f1shyu.com";
  const login = await request.post("/api/auth/token/demo", {
    headers: { "x-study": "1", "x-study-client": "token" },
    data: {},
  });
  const pair = await login.json();
  await bridge(page, pair);
  let uploads = 0;
  await page.route(origin + "/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.pathname === "/api/imports" && req.method() === "POST") uploads++;
    const response = await request.fetch(url.pathname + url.search, {
      method: req.method(),
      headers: req.headers(),
      data: req.postDataBuffer() ?? undefined,
    });
    return route.fulfill({
      status: response.status(),
      body: await response.body(),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });
  await page.goto("/");
  await page.waitForFunction(
    () => !!Reflect.get(window, "device").events.available,
  );
  await page.evaluate(() => {
    const d = Reflect.get(window, "device");
    d.share = { id: "shared-1", text: "1. 【判断题】分享导入题目\n答案：正确" };
    d.events.available({});
  });
  await page.getByRole("button", { name: "预览分享内容" }).click();
  const preview = page.getByRole("region", { name: "分享内容预览" });
  await expect(preview).toContainText("分享导入题目");
  await preview.getByRole("button", { name: "加入文本框" }).click();
  await expect(page.locator("textarea")).toHaveValue(/分享导入题目/);
  expect(uploads).toBe(0);
  await page.getByRole("button", { name: "识别题目" }).click();
  await expect(page.locator(".bankstem")).toContainText("分享导入题目");
  expect(uploads).toBe(1);
  await page.getByRole("button", { name: "保存题库" }).click();
  await expect(page).toHaveURL(/#\/setup\//);
});

test("widget receives only a summary; native pull, badge, deep links and disabled haptics", async ({
  page,
  request,
}) => {
  const home = await (await request.get("/api/home")).json();
  const bank = await (await request.get("/api/public/course/math")).json();
  const account = {
    ...home,
    user: "device-test",
    local: false,
    guest: false,
    name: "测试用户",
    state: {
      goal: 12,
      marks: {
        [bank.questions[0].id]: { ok: false, at: 1, tries: 1, first: false },
      },
    },
    version: 0,
  };
  await bridge(page, {
    user: account.user,
    access_token: "test-only",
    refresh_token: "mock-only",
  });
  let reads = 0;
  await page.route("https://exam.f1shyu.com/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/home") reads++;
    const json =
      path === "/api/health"
        ? { ok: true, version: "0.1.2", api_version: 1, token_auth: true }
        : path === "/api/home"
          ? account
          : path === "/api/course/math"
            ? bank
            : path === "/api/state"
              ? ++account.version
              : [];
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json,
    });
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/courses");
  await page.getByRole("heading", { name: "我的题库" }).waitFor();
  const args = (method: string) =>
    page.evaluate(
      (m) =>
        Reflect.get(window, "device")
          .calls.filter((c: any) => c.method === m)
          .at(-1)?.args,
      method,
    );
  await expect.poll(() => args("setBadge")).toEqual({ count: 1 });
  expect(Object.keys(await args("update")).sort()).toEqual([
    "day",
    "done",
    "exam",
    "goal",
    "loggedIn",
    "wrong",
  ]);
  expect(
    await page
      .locator("main > .loadingRegion > .regionContent")
      .evaluate((e) => getComputedStyle(e).transitionDuration),
  ).toBe("0s");
  await page.locator("main h1").evaluate((el) => {
    const touch = (y: number) =>
      new Touch({ identifier: 1, target: el, clientX: 122, clientY: y });
    for (const [type, touches] of [
      ["touchstart", [touch(100)]],
      ["touchmove", [touch(210)]],
      ["touchend", []],
    ] as const)
      el.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          cancelable: true,
          touches: [...touches],
        }),
      );
  });
  await expect.poll(() => reads).toBe(2);
  await page.evaluate(() =>
    Reflect.get(window, "device").events.appUrlOpen({
      url: "dpfe://open/review",
    }),
  );
  await expect(page).toHaveURL(/#\/review$/);
  await page.getByRole("button", { name: "我的", exact: true }).click();
  await page.getByRole("switch", { name: "待复习角标" }).click();
  await expect.poll(() => args("setBadge")).toEqual({ count: 0 });
  await page.getByRole("switch", { name: "答题震动" }).click();
  await expect(
    page.getByRole("switch", { name: "答题震动" }),
  ).not.toBeChecked();
  await page.getByRole("button", { name: "题库", exact: true }).click();
  await page
    .locator(".courseRow")
    .filter({ hasText: "高等数学" })
    .locator(".actions button")
    .first()
    .click();
  await page.locator(".options button").first().click();
  await expect(page.locator(".feedback")).toBeVisible();
  expect(await args("impact")).toBeUndefined();
});
