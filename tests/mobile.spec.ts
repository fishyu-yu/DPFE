import { expect, test } from "@playwright/test";

test("server health, isolated bearer session, reload, refresh and expiry", async ({
  page,
  request,
}) => {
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
      return route.fulfill({ headers, json: { ok: probes > 1 } });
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
