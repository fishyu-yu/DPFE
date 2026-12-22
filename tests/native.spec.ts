import { expect, test, type Page } from "@playwright/test";

async function bridge(page: Page, pair: object) {
  await page.addInitScript((session) => {
    const plugins: Record<string, string[]> = {
      Preferences: ["get", "set"],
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
    };
    const prefs = new Map<string, string>(),
      files = new Map<string, string>();
    const calls: { plugin: string; method: string; args: any }[] = [];
    const events: Record<string, (args: any) => void> = {};
    const device = { calls, events, granted: false };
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
