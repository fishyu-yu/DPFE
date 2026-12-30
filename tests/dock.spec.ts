import { expect, type Page } from "@playwright/test";
import { defaultSite, simulateIOS, test } from "./bridge";

test.use({ hasTouch: true, isMobile: true });

async function expectDockBlur(page: Page, visible: boolean) {
  const layers = await page.locator(".shell").evaluate((shell) =>
    ["::before", "::after"].map((pseudo) => {
      const style = getComputedStyle(shell, pseudo);
      if (style.content === "none") return null;
      return {
        blur: style.backdropFilter,
        mask: style.maskImage,
        events: style.pointerEvents,
        position: style.position,
        bottom: style.bottom,
      };
    }),
  );
  if (!visible) {
    expect(layers).toEqual([null, null]);
    return;
  }
  expect(layers.map((layer) => layer?.blur)).toEqual([
    "blur(2px)",
    "blur(10px)",
  ]);
  for (const layer of layers) {
    expect(layer).toMatchObject({
      mask: expect.stringContaining("linear-gradient"),
      events: "none",
      position: "fixed",
      bottom: "0px",
    });
  }
  expect(layers[0]?.mask).not.toBe(layers[1]?.mask);
}

test("iOS: the lens previews crossed tabs, commits on release and cancels safely", async ({
  page,
  request,
}) => {
  await defaultSite(page, request);
  await simulateIOS(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/#/home");
  const nav = page.locator(".iosDock");
  const bar = nav.getByRole("tablist");
  const tabs = bar.getByRole("tab");
  await expect(tabs).toHaveCount(5);
  await expect(page.locator(".launchCover")).toHaveCount(0);
  await expect(bar).toHaveAttribute("data-ready", "");
  const cdp = await page.context().newCDPSession(page);
  const touch = async (
    type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
    index?: number,
  ) => {
    const box =
      index === undefined ? null : await tabs.nth(index).boundingBox();
    await cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: box
        ? [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }]
        : [],
    });
  };
  await touch("touchStart", 0);
  await expect(bar).toHaveAttribute("data-lifted", "");
  await touch("touchMove", 2);
  await expect(tabs.nth(2)).toHaveAttribute("data-lg-preview", "");
  await expect(page).toHaveURL(/#\/home$/);
  await touch("touchCancel");
  await expect(bar).not.toHaveAttribute("data-lifted", "");
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await touch("touchStart", 0);
  await touch("touchMove", 2);
  await touch("touchMove", 4);
  await expect(tabs.nth(4)).toHaveAttribute("data-lg-preview", "");
  await expect(page).toHaveURL(/#\/home$/);
  await touch("touchEnd");
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(tabs.nth(4)).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "深色模式" }).click();
  await expect(nav.locator(":scope > div")).toHaveAttribute(
    "data-theme",
    "dark",
  );
  await page.locator("header [title=搜索]").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("tablist")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Let the focusout keyboard update finish before simulating an open keyboard.
  await page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      ),
  );
  await page.evaluate(() =>
    document.documentElement.setAttribute("data-keyboard-open", ""),
  );
  await expect(nav).toBeHidden();
  await expectDockBlur(page, false);
  await page.evaluate(() =>
    document.documentElement.removeAttribute("data-keyboard-open"),
  );
  await page.setViewportSize({ width: 320, height: 680 });
  await expect(tabs.last()).toBeInViewport({ ratio: 1 });
  await tabs.nth(2).tap();
  await expect(page.locator(".quizBar")).toBeVisible();
  await expect(nav).toHaveCount(0);
  await expectDockBlur(page, false);
});

test("iOS: liquid switches keep permissions, persistence and parent navigation", async ({
  page,
  request,
}) => {
  await defaultSite(page, request);
  await simulateIOS(page);
  await page.goto("/#/settings");
  const reminders = page.getByRole("switch", { name: "学习提醒" });
  await expect(reminders).toHaveClass(/lg-switch/);
  await reminders.tap();
  await expect(page.getByText(/通知权限未开启/)).toBeVisible();
  await expect(reminders).not.toBeChecked();
  const haptics = page.getByRole("switch", { name: "答题震动" });
  await expect(haptics).toBeChecked();
  await haptics.tap();
  await expect(haptics).not.toBeChecked();
  await page.reload();
  await expect(haptics).toBeVisible();
  await expect(haptics).toHaveClass(/lg-switch/);
  await haptics.scrollIntoViewIfNeeded();
  await expect(haptics).not.toBeChecked();
  const box = (await haptics.boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + 14);
  await page.mouse.down();
  await expect(haptics).toHaveAttribute("data-lifted", "");
  await page.mouse.move(box.x + 48, box.y + 14, { steps: 6 });
  await page.mouse.up();
  await expect(haptics).toBeChecked();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(haptics).toHaveAttribute("switch", "");
  await expect(haptics).toBeChecked();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/#/favorites");
  const review = page.getByRole("tab", { name: "复习", exact: true });
  await expect(review).toHaveAttribute("aria-selected", "true");
  await review.tap();
  await expect(page).toHaveURL(/#\/review$/);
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
      await expect(cover.locator(".loadingMark")).toBeVisible();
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
    await expectDockBlur(page, app);
    await expect(nav.getByRole("tablist")).toHaveCount(
      platform === "ios" ? 1 : 0,
    );
    const tab = (name: string) =>
      nav.getByRole(platform === "ios" ? "tab" : "button", {
        name,
        exact: true,
      });
    await tab("题库").tap();
    await expect(page).toHaveURL(/#\/courses$/);
    await tab("首页").tap();
    await expect(page).toHaveURL(/#\/home$/);
    const expected =
      platform === "ios"
        ? ["launch:svg"]
        : app
          ? ["launch:svg", "dock:svg", "dock:svg"]
          : [];
    expect(await motions()).toEqual(expected);
    await page.emulateMedia({ reducedMotion: "reduce", contrast: "more" });
    await expect(nav).toHaveCSS("backdrop-filter", "none");
    await expectDockBlur(page, false);
    await nav.getByRole("button", { name: "我的", exact: true }).tap();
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
