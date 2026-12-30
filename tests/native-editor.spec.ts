import { expect } from "@playwright/test";
import { defaultSite, simulateIOS, test } from "./bridge";

test.use({ hasTouch: true, isMobile: true });

for (const platform of ["ios", "android"]) {
  test(`${platform}: code input stays readable and fits through keyboard resize`, async ({
    page,
    request,
  }) => {
    await request.post("/api/demo", { headers: { "x-study": "1" } });
    await defaultSite(page, request);
    if (platform === "ios") await simulateIOS(page);
    const bank = await (await request.get("/api/course/math")).json();
    Object.assign(bank.questions[5], {
      kind: "编程题",
      options: [],
      stem: "用 Java 输出验证码",
      answer: "",
    });
    await page.route("**/api/course/math", (route) =>
      route.fulfill({
        json: bank,
        headers: { "Access-Control-Allow-Origin": "*" },
      }),
    );
    await page.goto("/#/quiz/math");
    const root = page.locator("html");
    await expect(root).toHaveAttribute("data-native", platform);
    const editor = page.getByRole("textbox", { name: "代码编辑器" });
    // WebKit checks the font when focus starts, before :focus rules can help.
    await expect(editor).toHaveCSS("font-size", "16px");
    await editor.tap();
    await expect(editor).toBeFocused();
    await page.setViewportSize({ width: 375, height: 440 });
    await expect(root).toHaveAttribute("data-keyboard-open", "");
    await page.keyboard.press("Control+a");
    const code = 'System.out.println("' + "x".repeat(100) + '");';
    await page.keyboard.insertText(code);
    await expect(editor.locator(".cm-line")).toHaveText([code]);
    expect(
      await page
        .locator(".cm-scroller")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await editor.blur();
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(root).not.toHaveAttribute("data-keyboard-open", "");
    await page.locator(".codeLab summary").tap();
    const stdin = page.getByLabel("标准输入", { exact: true });
    await expect(stdin).toHaveCSS("font-size", "16px");
    await stdin.tap();
    await expect(stdin).toBeFocused();
    await editor.tap();
    await expect(editor).toHaveText(code);
    await expect(editor).toBeFocused();
    const cdp = await page.context().newCDPSession(page);
    const scale = () => page.evaluate(() => visualViewport!.scale);
    expect(await scale()).toBe(1);
    await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1.5 });
    await expect.poll(scale).toBeCloseTo(1.5);
    await expect(root).not.toHaveAttribute("data-keyboard-open", "");
    await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
    await expect.poll(scale).toBe(1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}
