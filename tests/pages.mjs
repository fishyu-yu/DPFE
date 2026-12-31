import { X509Certificate, createHash } from "node:crypto";
import { chromium, expect } from "@playwright/test";
import { readFileSync, renameSync, symlinkSync, cpSync } from "node:fs";
import { resolve } from "node:path";

const cert = new X509Certificate(readFileSync(process.argv[2] + "/tls.crt"));
const pin = createHash("sha256")
  .update(cert.publicKey.export({ type: "spki", format: "der" }))
  .digest("base64");

const browser = await chromium.launch({
  args: [
    "--ignore-certificate-errors-spki-list=" + pin,
    "--host-resolver-rules=MAP *.dpfe.test 127.0.0.1",
    "--proxy-bypass-list=*.dpfe.test;localhost;127.0.0.1",
  ],
});
const root = "https://web.dpfe.test:18443";
const cross = "https://api.dpfe.test:18444";
const directory = process.argv[2];
try {
  const context = await browser.newContext({
    viewport: { width: 375, height: 812 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const call = (base, path, data) =>
    page.evaluate(
      async ({ base, path, data }) => {
        const r = await fetch(base + "/api/" + path, {
          credentials: "include",
          headers: { "X-Study": "1", "Content-Type": "application/json" },
          method: data ? "POST" : "GET",
          body: JSON.stringify(data),
        });
        if (!r.ok) throw Error(path + " " + r.status);
        return r.json();
      },
      { base, path, data },
    );
  for (const base of [root, cross]) {
    if (base === cross) {
      // Atomic release on the same Web host. Retain the previous hashed chunks.
      cpSync("dist/assets", ".build/edgeone-split/site/assets", {
        force: false,
        recursive: true,
      });
      symlinkSync(resolve(".build/edgeone-split/site"), directory + "/next");
      renameSync(directory + "/next", directory + "/site");
      const preview = await context.newPage();
      const requests = [];
      preview.on("request", (r) => {
        if (new URL(r.url()).pathname.startsWith("/api/"))
          requests.push(r.url());
      });
      await preview.goto("https://preview.dpfe.test:18443/");
      await expect(preview.getByRole("alert")).toContainText("当前域名未启用");
      expect(requests).toEqual([]);
      expect(
        await preview.evaluate(
          async () => (await navigator.serviceWorker.getRegistrations()).length,
        ),
      ).toBe(0);
      await preview.close();
      const switched = page.evaluate(
        () =>
          new Promise((resolve) => {
            navigator.serviceWorker.addEventListener(
              "controllerchange",
              () => resolve(true),
              { once: true },
            );
            navigator.serviceWorker.ready.then((reg) => reg.update());
            setTimeout(() => resolve(false), 20000);
          }),
      );
      expect(await switched).toBe(true);
      // The open page must still be able to import its old agreement reader.
      await page.goto(root + "/#/privacy");
      await expect(
        page.getByText("隐私政策", { exact: true }).first(),
      ).toBeVisible();
      await page.goto(root + "/");
      await page.reload();
      await expect(page.locator(".courseRow").first()).toBeVisible();
      expect(
        await page.evaluate(() => localStorage.getItem("pending-old")),
      ).toBe("untouched");
      expect(
        await page.evaluate(() => sessionStorage.getItem("dpfe-tab-user")),
      ).toBe("old");
    }
    for (const path of ["/admin", "/admin/"]) {
      await page.goto(root + path);
      await expect(page).toHaveURL(root + "/#/admin");
      await expect(page.locator("input[name=name]")).toBeVisible();
    }
    await page.locator("input[name=name]").fill("admin");
    await page
      .locator("input[name=password]")
      .fill(process.env.TEST_ADMIN_PASSWORD);
    const login = page.waitForResponse(
      (r) =>
        r.url() === base + "/api/auth/login" && r.request().method() === "POST",
    );
    await page.locator("form button").click();
    expect((await login).status()).toBe(200);
    await expect(page.getByText("正式用户", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("正式用户", { exact: true })).toBeVisible();
    expect((await call(base, "home")).admin).toBeTruthy();
    const sid = (await context.cookies(base)).find((c) => c.name === "sid");
    expect(sid).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      domain: new URL(base).hostname,
    });
    await call(base, "auth/logout", {});
    expect((await call(base, "home")).local).toBeTruthy();
    const user = await call(base, "demo", {});
    await page.goto(root + "/");
    await page.reload();
    await page.locator(".primaryCta").click();
    await expect(page.locator(".quizMeta")).toContainText("6 / 12");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const key = base === root ? "dpfe-tab-user" : base + "|dpfe-tab-user";
    expect(await page.evaluate((key) => sessionStorage.getItem(key), key)).toBe(
      user,
    );
    const before = await page.evaluate(
      () => document.querySelector("script[type=module]").src,
    );
    await context.setOffline(true);
    await page.getByRole("button", { name: "下一题" }).click();
    await expect(page.locator(".quizMeta")).toContainText("7 / 12");
    await page.reload();
    await expect(page.locator(".quizMeta")).toContainText("7 / 12");
    expect(
      await page.evaluate(
        () => document.querySelector("script[type=module]").src,
      ),
    ).toBe(before);
    const saved = page.waitForResponse(
      (r) => r.url() === base + "/api/state" && r.ok(),
    );
    await context.setOffline(false);
    await saved;
    const home = await call(base, "home");
    expect(home.user).toBe(user);
    expect(home.state.runs.math.pos).toBe(6);
    expect((await call(base, "home")).version).toBe(home.version);
    await call(base, "auth/logout", {});
    await page.goto(root + "/agreement/");
    await expect(page).toHaveTitle(/协议中心/);
    await page.locator("#theme").click();
    await page.goto(root + "/");
    await expect(page.locator(".courseRow").first()).toBeVisible();
    if (base === root)
      await page.evaluate(() => {
        sessionStorage.setItem("dpfe-tab-user", "old");
        localStorage.setItem("pending-old", "untouched");
      });
    console.log("Browser passed", base);
  }
} finally {
  await browser.close();
}
