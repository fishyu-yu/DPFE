import { expect, test, type Page } from "@playwright/test";
import { defaultSite } from "./bridge";

test.use({ hasTouch: true, isMobile: true });

async function simulateIOS(page: Page, glass = false) {
  await page.addInitScript((glass) => {
    Object.assign(window, {
      androidBridge: undefined,
      webkit: { messageHandlers: { bridge: {} } },
    });
    if (!glass) return;
    const cap = Reflect.get(window, "Capacitor");
    cap.PluginHeaders.push({
      name: "DPFEGlassDock",
      methods: [{ name: "sync", rtype: "promise" }],
    });
    const call = cap.nativePromise;
    cap.nativePromise = async (plugin: string, method: string, args: any) => {
      const result = await call(plugin, method, args);
      return plugin === "DPFEGlassDock" ? { visible: args.visible } : result;
    };
  }, glass);
}

test("iOS glass follows the route, theme, overlays and keyboard", async ({
  page,
  request,
}) => {
  await defaultSite(page, request);
  await simulateIOS(page, true);
  await page.emulateMedia({ colorScheme: "light" });
  const last = () =>
    page.evaluate(
      () =>
        Reflect.get(window, "device").calls.findLast(
          (c: any) => c.plugin === "DPFEGlassDock",
        )?.args,
    );
  const select = (index: number) =>
    page.evaluate(
      (index) =>
        window.dispatchEvent(Object.assign(new Event("dpfe-dock"), { index })),
      index,
    );
  await page.goto("/#/home");
  const nav = page.locator(".bottomNav");
  await expect.poll(last).toMatchObject({
    visible: true,
    selected: 0,
    dark: false,
    labels: ["首页", "题库", "刷题", "复习", "我的"],
    width: 351,
    height: 62,
  });
  await expect(nav).toHaveCSS("visibility", "hidden");
  await page.emulateMedia({ contrast: "more" });
  await expect.poll(last).toEqual({ visible: false });
  await expect(nav).toBeVisible();
  await expect(nav).toHaveCSS("backdrop-filter", "none");
  await page.emulateMedia({ contrast: "no-preference" });
  await expect.poll(last).toMatchObject({ visible: true });
  await select(1);
  await expect(page).toHaveURL(/#\/courses$/);
  await expect.poll(last).toMatchObject({ selected: 1 });
  await page.getByRole("button", { name: "深色模式" }).click();
  await expect.poll(last).toMatchObject({ dark: true });
  await page.locator("header [title=搜索]").click();
  await expect.poll(last).toEqual({ visible: false });
  await select(0);
  await expect(page).toHaveURL(/#\/courses$/);
  await page.keyboard.press("Escape");
  await expect.poll(last).toMatchObject({ visible: true });
  await page.evaluate(() =>
    document.documentElement.setAttribute("data-keyboard-open", ""),
  );
  await expect.poll(last).toEqual({ visible: false });
  await page.evaluate(() =>
    document.documentElement.removeAttribute("data-keyboard-open"),
  );
  await expect.poll(last).toMatchObject({ visible: true });
  await select(2);
  await expect(page.locator(".quizBar")).toBeVisible();
  await expect.poll(last).toEqual({ visible: false });
});

for (const platform of ["ios", "android", "web"]) {
  test(`${platform}: launch handoff and icon-only motion`, async ({
    page,
    request,
  }) => {
    const app = platform !== "web";
    if (app) await defaultSite(page, request);
    if (platform === "ios") await simulateIOS(page);
    const gate = Promise.withResolvers<void>();
    await page.route("**/api/home", async (route) => {
      await gate.promise;
      await route.fallback();
    });
    await page.addInitScript(() => {
      const animate = Element.prototype.animate;
      const motions: string[] = [];
      Object.assign(window, { motions });
      Element.prototype.animate = function (frames, options) {
        if (JSON.stringify(frames).includes("transform")) {
          if (this.closest(".launchCover"))
            motions.push("launch:" + this.localName);
          if (this.closest(".bottomNav"))
            motions.push("dock:" + this.localName);
        }
        return animate.call(this, frames, options);
      };
    });
    const motions = () => page.evaluate(() => Reflect.get(window, "motions"));
    await page.goto("/#/home", { waitUntil: "domcontentloaded" });
    const cover = page.locator(".launchCover");
    const loading = page.locator("#root > .loadingRegion > .loadingIndicator");
    if (app) {
      await expect(cover.locator("img")).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              Reflect.get(window, "device").calls.filter(
                (c: any) => c.plugin === "SplashScreen",
              ).length,
          ),
        )
        .toBe(1);
      await expect(loading).toBeHidden();
    } else {
      await expect(loading).toBeVisible();
      await expect(cover).toHaveCount(0);
    }
    gate.resolve();
    const nav = page.locator(".bottomNav");
    await expect(nav).toBeVisible();
    await expect(cover).toHaveCount(0);
    await expect(nav).toHaveCSS(
      "backdrop-filter",
      platform === "ios" ? /blur\(/ : "none",
    );
    await nav.getByText("题库").tap();
    await expect(page).toHaveURL(/#\/courses$/);
    await nav.getByText("首页").tap();
    await expect(page).toHaveURL(/#\/home$/);
    const expected = app ? ["launch:img", "dock:svg", "dock:svg"] : [];
    expect(await motions()).toEqual(expected);
    await page.emulateMedia({ reducedMotion: "reduce", contrast: "more" });
    await expect(nav).toHaveCSS("backdrop-filter", "none");
    await nav.getByText("我的").tap();
    await expect(page).toHaveURL(/#\/settings$/);
    expect(await motions()).toEqual(expected);
    if (app) {
      await page.reload();
      await expect(nav).toBeVisible();
      await expect(cover).toHaveCount(0);
      expect(await motions()).toEqual([]);
    }
  });
}
