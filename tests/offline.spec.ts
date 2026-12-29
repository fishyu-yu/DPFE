import { bridge, defaultSite } from "./bridge";
import { expect, test, type Page } from "@playwright/test";

async function waitForShell(page: Page) {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  expect(
    await page.evaluate(async () => {
      const paths = await Promise.all(
        (await caches.keys())
          .filter((k) => k.startsWith("dpfe-shell-"))
          .map(async (k) =>
            (await (await caches.open(k)).keys()).map(
              (r) => new URL(r.url).pathname,
            ),
          ),
      );
      return paths.flat().some((path) => path.startsWith("/api/"));
    }),
  ).toBe(false);
}

async function openMath(page: Page) {
  const row = page
    .locator(".courseRow")
    .filter({ hasText: "高等数学" })
    .first();
  await row.locator(".actions button").first().click();
  await expect(page.locator(".quizMeta")).toBeVisible();
}

test("offline capsule leaves the quiz in place and stays quiet on re-entry", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await openMath(page);
  await waitForShell(page);
  const top = () =>
    page.locator(".quizMeta").evaluate((el) => el.getBoundingClientRect().top);
  const before = await top();
  const capsule = page.locator(".quizSaveNotice");
  await context.setOffline(true);
  await expect(capsule).toContainText("进度保存在本机");
  await expect(capsule).toHaveCSS("pointer-events", "none");
  expect(await top()).toBe(before);
  await page.locator(".options button").first().click();
  await page.getByRole("button", { name: "下一题" }).click();
  await expect(page.locator(".quizMeta")).toContainText("2 / 12");
  await expect(capsule).toHaveCount(0);
  await page.locator(".quizBar > button").click();
  await openMath(page);
  await expect(page.locator(".quizMeta")).toContainText("2 / 12");
  await expect(capsule).toHaveCount(0);
});

test("guest can reopen a cached bank after full disconnect and page reload", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await openMath(page);
  await waitForShell(page);
  await context.setOffline(true);
  await page.locator(".options button").last().click();
  await page.getByRole("button", { name: "下一题" }).click();
  await page.locator(".quizBar > button").click();
  await expect(page.getByText("离线", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "继续刷题" }).click();
  await expect(page.locator(".quizMeta")).toContainText("2 / 12");
  await expect(page.getByText(/离线练习/)).toBeVisible();
  await page.locator(".quizBar > button").click();
  await page
    .locator(".courseRow")
    .filter({ hasText: "大学英语" })
    .locator(".actions button")
    .first()
    .click();
  await expect(page.getByRole("alert")).toContainText("尚未缓存");
  await page.getByRole("button", { name: "返回题库" }).click();
  await openMath(page);
  await expect(page.locator(".quizMeta")).toContainText("2 / 12");
});

test("signed-in Web session keeps pending answers across offline restart and syncs on reconnect", async ({
  page,
  context,
}) => {
  const result = await page.request.post("/api/demo", {
    headers: { "x-study": "1" },
  });
  expect(result.ok()).toBeTruthy();
  await page.goto("/");
  await page.locator(".primaryCta").click();
  await expect(page.locator(".quizMeta")).toContainText("6 / 12");
  await waitForShell(page);
  await context.setOffline(true);
  await page.getByRole("button", { name: "下一题" }).click();
  await expect(page.locator(".quizMeta")).toContainText("7 / 12");
  await page.locator(".quizBar > button").click();
  await page.reload();
  await page.locator(".primaryCta").click();
  await expect(page.locator(".quizMeta")).toContainText("7 / 12");
  const saved = page.waitForResponse(
    (r) => r.url().endsWith("/api/state") && r.ok(),
  );
  await context.setOffline(false);
  await saved;
  await expect(page.getByText(/离线练习/)).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".quizMeta")).toContainText("7 / 12");
  await page.goto("/#/settings");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "退出体验账号" }).click();
  await expect(page.getByRole("heading", { name: "公开题库" })).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await page
    .locator(".courseRow")
    .filter({ hasText: "高等数学" })
    .locator(".actions button")
    .first()
    .click();
  await expect(page.getByRole("alert")).toContainText("尚未缓存");
});

test("token rotation outage preserves account and cache; explicit revocation does not", async ({
  page,
  request,
}) => {
  test.setTimeout(45000);
  await defaultSite(page, request);
  const origin = "https://practice.example.invalid";
  const guest = await (await request.get("/api/home")).json();
  const bank = await (await request.get("/api/public/course/math")).json();
  const headers = { "Access-Control-Allow-Origin": "*" };
  const member = {
    ...guest,
    user: "offline-member",
    local: false,
    guest: false,
    name: "离线同学",
    state: {},
    version: 0,
  };
  let mode: "ok" | "unreachable" | "refresh-failed" | "revoked" = "ok";
  let rotations = 0;
  await page.route(origin + "/**", async (route) => {
    const r = route.request();
    const path = new URL(r.url()).pathname;
    if (mode === "unreachable") return route.abort("internetdisconnected");
    if (path === "/api/auth/token/refresh") {
      rotations++;
      return route.fulfill({
        headers,
        status: mode === "revoked" ? 401 : 503,
        json: { detail: "unavailable" },
      });
    }
    if (path === "/api/health")
      return route.fulfill({
        headers,
        json: { ok: true, version: "0.1.1", api_version: 1, token_auth: true },
      });
    if (path === "/api/auth/token/login")
      return route.fulfill({
        headers,
        json: { user: member.user, access_token: "one", refresh_token: "keep" },
      });
    if (!r.headers().authorization)
      return route.fulfill({ headers, json: guest });
    if (mode !== "ok")
      return route.fulfill({
        headers,
        status: 401,
        json: { detail: "expired" },
      });
    if (path === "/api/home") return route.fulfill({ headers, json: member });
    if (path === "/api/course/math")
      return route.fulfill({ headers, json: bank });
    if (path === "/api/state") {
      member.state = r.postDataJSON().state;
      return route.fulfill({ headers, json: ++member.version });
    }
    return route.fulfill({ headers, json: [] });
  });
  await page.goto("/#/login");
  await page.getByText("使用自建服务器").click();
  await page.getByLabel("站点根地址").fill(origin);
  await page.getByText("检查并保存").click();
  await expect(page.getByText("当前服务器：" + origin)).toBeVisible();
  await page.getByLabel("用户名", { exact: true }).fill("user");
  await page.getByLabel(/密码（至少/).fill("test-only");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: /离线同学/ })).toBeVisible();
  await openMath(page);
  await page.locator(".quizBar > button").click();
  mode = "unreachable";
  await page.reload();
  await expect(page.getByRole("heading", { name: /离线同学/ })).toBeVisible();
  await openMath(page);
  await page.locator(".options button").last().click();
  await page.getByRole("button", { name: "下一题" }).click();
  await page.locator(".quizBar > button").click();
  mode = "refresh-failed";
  await page.reload();
  await expect(page.getByRole("heading", { name: /离线同学/ })).toBeVisible();
  expect(rotations).toBeGreaterThan(0);
  await openMath(page);
  await expect(page.locator(".quizMeta")).toContainText("2 / 12");
  const session = () =>
    page.evaluate(() =>
      Object.keys(sessionStorage).filter((k) => k.endsWith("|session")),
    );
  expect(await session()).toHaveLength(1);
  mode = "revoked";
  await page.reload();
  await expect(page.getByRole("heading", { name: "登录" })).toBeVisible();
  expect(await session()).toHaveLength(0);
});
