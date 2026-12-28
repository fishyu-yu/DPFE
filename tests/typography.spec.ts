import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
const sample = readFileSync("tests/fixtures/java-stem.txt", "utf8").trim();
const code = sample.split("\n").slice(1, -1).join("\n");
const fenced = sample.replace(code, "\n```java\n" + code + "\n```\n");
const longCode = "```java\n\t// " + "abc".repeat(60) + "\n```";
const questions = [sample, fenced].map((stem, i) => ({
  stem,
  kind: "单选题",
  chapter: "Java 继承",
  options: [
    "Base method",
    "Child methodB",
    "编译错误",
    i ? longCode : "没有输出",
  ],
  answer: "C",
  explanation:
    "变量的声明类型是 Base。\n该类未声明 methodB。\n\n```java\nbase.methodB();\n```\n\n因此无法通过编译。",
}));

async function layout(p: Page) {
  const dimensions = await p.evaluate(() => {
    const ask = document.querySelector(".quizAsk")!.getBoundingClientRect();
    const overlap = [...document.querySelectorAll(".options > button")].some(
      (el) => {
        const b = el.getBoundingClientRect();
        return (
          b.right > ask.left &&
          b.left < ask.right &&
          b.bottom > ask.top &&
          b.top < ask.bottom
        );
      },
    );
    return {
      overflow: document.documentElement.scrollWidth > innerWidth,
      overlap,
    };
  });
  expect(dimensions).toEqual({ overflow: false, overlap: false });
}

for (const [width, height] of [
  [390, 844],
  [320, 568],
  [1280, 900],
]) {
  test("导入 Java 题干、作答与解析 " + width, async ({ page: p }) => {
    await p.setViewportSize({ width, height });
    await p.request.post("/api/demo", { headers: { "x-study": "1" } });
    await p.goto("/#/import");
    await p.locator(".drop input[type=file]").setInputFiles({
      name: "Java 基础.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(questions)),
    });
    await expect(p.locator(".bankstem")).toHaveCount(2);
    await expect(p.locator(".bankstem").first()).toContainText("```java");
    await p.locator(".bankstem").first().click();
    await p.getByRole("button", { name: "移除代码围栏" }).click();
    await expect(
      p.getByRole("textbox", { name: "题干", exact: true }),
    ).toHaveValue(sample);
    await p.keyboard.press("Escape");
    await p.getByRole("button", { name: "保存题库" }).click();
    await p.getByRole("button", { name: /开始练习/ }).click();
    const buttons = p.locator(".options > button");
    const pre = p.locator(".stem pre");
    await expect(pre).toHaveText(code + "\n");
    await expect(pre).toHaveCSS("white-space", "pre");
    await expect(p.locator(".stem")).toHaveClass(/compact/);
    await expect(pre.locator(".hljs-keyword").first()).toBeVisible();
    await layout(p);
    expect((await buttons.first().boundingBox())!.y).toBeLessThan(
      (await p.locator(".quizActions").boundingBox())!.y,
    );
    if (process.env.QUIZ_SHOTS)
      await expect(p.locator(".notice:not([inert])")).toHaveCount(0);
    if (process.env.QUIZ_SHOTS)
      for (const theme of ["light", "dark"] as const) {
        await p.emulateMedia({ colorScheme: theme });
        await p.evaluate((mode) => (window as any).studyTheme.set(mode), theme);
        await p.screenshot({
          path: process.env.QUIZ_SHOTS + "/" + width + "-" + theme + ".png",
          animations: "disabled",
        });
      }
    await p.keyboard.press("3");
    await expect(p.locator(".feedback")).toContainText("答对了");
    await expect(p.locator(".feedback pre")).toContainText("base.methodB();");
    await p.getByRole("button", { name: "下一题" }).click();
    await expect(p.locator(".quizMeta")).toContainText("2 / 2");
    await expect(pre).toHaveCount(1);
    await expect(pre).toHaveText(code + "\n");
    const wide = p.locator(".options pre");
    expect(
      await wide.evaluate(
        (e) => e.scrollWidth > e.clientWidth && e.textContent?.startsWith("\t"),
      ),
    ).toBeTruthy();
    await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await layout(p);
    const last = (await buttons.last().boundingBox())!;
    expect(last.y + last.height).toBeLessThanOrEqual(
      (await p.locator(".quizActions").boundingBox())!.y,
    );
    await buttons.nth(2).click();
    await expect(p.locator(".feedback")).toContainText("答对了");
    await layout(p);
  });
}

test("390px 题面安全、公式回退和表格局部滚动", async ({ page: p }) => {
  await p.setViewportSize({ width: 390, height: 844 });
  await p.request.post("/api/demo", { headers: { "x-study": "1" } });
  let fetched = false;
  await p.route("https://example.org/test.png", (r) => {
    fetched = true;
    return r.abort();
  });
  await p.route("**/api/course/math", async (r) => {
    const bank = await (await r.fetch()).json();
    bank.questions[5].stem = [
      "正文与 $x^2$\n下一行 `fn`",
      "$$" + "x+".repeat(100) + "y$$",
      "错误 $\\frac{a}{$ 仍可见",
      "|A|B|C|D|E|\n|---|---|---|---|---|\n|a|b|c|d|e|",
      "> 一段引用\n\n- 第一项",
      "![插图](https://example.org/test.png)",
      '<script>window.pwn=1</script><img src=x onerror="window.pwn=1">',
    ].join("\n\n");
    await r.fulfill({ json: bank });
  });
  await p.goto("/#/quiz/math");
  await expect(p.locator(".stem .katex-error")).toContainText("\\frac{a}{");
  await expect(p.locator(".stem script,.stem [onerror]")).toHaveCount(0);
  expect(await p.evaluate(() => Reflect.get(window, "pwn"))).toBeUndefined();
  await expect(p.locator(".stem li")).toHaveText("第一项");
  await expect(p.locator(".stem blockquote")).toHaveText("一段引用");
  await expect(p.locator(".stem p code")).toHaveText("fn");
  for (const target of [".tableScroll", ".katex-display"]) {
    expect(
      await p.locator(target).evaluate((e) => e.scrollWidth > e.clientWidth),
    ).toBeTruthy();
  }
  await layout(p);
  expect(fetched).toBe(false);
  await p.getByText("加载外部图片 · 插图").click();
  await expect(p.getByText("查看原图 · 插图")).toHaveAttribute(
    "rel",
    "noopener noreferrer",
  );
  expect(fetched).toBe(true);
});

test("填空聚焦后模拟键盘缩小可视区", async ({ page: p }) => {
  await p.setViewportSize({ width: 390, height: 844 });
  await p.request.post("/api/demo", { headers: { "x-study": "1" } });
  await p.route("**/api/course/math", async (r) => {
    const bank = await (await r.fetch()).json();
    Object.assign(bank.questions[5], {
      kind: "填空题",
      options: [],
      stem: "请填入数值：1 + 1 = ____",
      answer: "2",
    });
    await r.fulfill({ json: bank });
  });
  const heavy: string[] = [];
  p.on("request", (request) => {
    if (
      /\/assets\/(formula|code|mathPlugins|rehype-highlight|katex)-/.test(
        request.url(),
      )
    )
      heavy.push(request.url());
  });
  await p.goto("/#/quiz/math");
  const field = p.locator(".fillAnswer");
  await field.fill("2");
  await p.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", {
      configurable: true,
      value: 500,
    });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect(p.locator("html")).toHaveAttribute("data-keyboard-open", "");
  await expect(field).toHaveCSS("font-size", "16px");
  await expect(p.locator(".quizAsk")).toBeHidden();
  const nav = (await p.locator(".quizActions").boundingBox())!;
  const input = (await field.boundingBox())!;
  const stem = (await p.locator(".stem").boundingBox())!;
  expect(nav.y + nav.height).toBeLessThanOrEqual(500);
  expect(input.y + input.height).toBeLessThanOrEqual(nav.y + 1);
  expect(stem.y).toBeGreaterThanOrEqual(0);
  expect(heavy).toEqual([]);
  expect(stem.y + stem.height).toBeLessThan(input.y);
});
