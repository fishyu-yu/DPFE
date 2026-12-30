import { devices, expect, type Page } from "@playwright/test";
import { defaultSite, simulateIOS, test } from "./bridge";

test.use({
  userAgent: devices["iPhone 14 Pro"].userAgent,
  viewport: { width: 393, height: 852 },
  isMobile: true,
  hasTouch: true,
});

async function setSafeTop(page: Page, height: number) {
  await page.evaluate((inset) => {
    document.documentElement.style.setProperty("--safe-top", `${inset}px`);
  }, height);
  await expect(page.locator(".canvas")).toHaveCSS("padding-top", `${height}px`);
}

for (const platform of ["web", "android", "ios"]) {
  test(`${platform}: branding requires a native iPhone with an island inset`, async ({
    page,
    request,
  }) => {
    if (platform !== "web") await defaultSite(page, request);
    if (platform === "ios") await simulateIOS(page);
    await page.goto("/#/home");
    await setSafeTop(page, platform === "ios" ? 47 : 59);
    await expect(page.locator(".launchCover")).toHaveCount(0);
    await expect(page.locator(".dynamicIslandBrand")).toHaveCount(0);
    if (platform !== "ios")
      await expect(page.locator(".iosStatusArea")).toHaveCount(0);
  });
}

test("iOS: one fixed island brand follows the theme and stays clear of the quiz", async ({
  page,
  request,
}) => {
  await defaultSite(page, request);
  await simulateIOS(page);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/#/home");
  await setSafeTop(page, 59);
  await expect(page.locator(".launchCover")).toHaveCount(0);
  const brand = page.locator(".dynamicIslandBrand");
  await expect(brand).toHaveText("DPFE");
  await expect(brand).toHaveCSS("pointer-events", "none");
  await expect(brand).toHaveCSS("color", "rgb(23, 23, 23)");
  await expect(brand.locator("path").last()).toHaveCSS(
    "fill",
    "rgb(15, 118, 110)",
  );
  const box = await brand.boundingBox();
  expect(box!.x + box!.width / 2).toBeCloseTo(393 / 2, 0);
  expect(box!.y + box!.height / 2).toBeCloseTo(59 / 2, 0);
  expect(box!.width).toBeLessThan(80);
  await page.getByRole("button", { name: "深色模式" }).click();
  await expect(brand).toHaveCSS("color", "rgb(237, 237, 235)");
  await page
    .locator(".courseRow")
    .filter({ hasText: "高等数学" })
    .first()
    .locator(".actions button")
    .first()
    .click();
  const back = page.locator(".quizBar > button");
  await expect(back).toBeVisible();
  expect((await back.boundingBox())!.y).toBeGreaterThanOrEqual(59);
  await page.evaluate(() => window.scrollTo(0, 200));
  expect(await brand.boundingBox()).toEqual(box);
  await back.click();
  await expect(page.locator("header")).toBeVisible();
  for (const inset of [0, 20, 44, 50, 54, 59, 62, 68, 80]) {
    await setSafeTop(page, inset);
    await expect(brand).toHaveCount([59, 62, 68].includes(inset) ? 1 : 0);
  }
});
