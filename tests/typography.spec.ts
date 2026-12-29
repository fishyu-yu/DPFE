import { displayStem } from "../src/javaStem";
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

const faceStem = readFileSync(
  "tests/fixtures/java-interface.txt",
  "utf8",
).trim();
const program = faceStem.split("\n").slice(1, -1).join("\n");
const [face, implementation] = program.split("\n\n");
const javaBlock = (s: string) => "```java\n" + s + "\n```";
const legacyStem = faceStem.replace(implementation, javaBlock(implementation));

test("旧题库仅实现类有围栏，离线重开后接口与类仍在同一代码块", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.request.post("/api/demo", { headers: { "x-study": "1" } });
  await page.route("**/api/course/math", async (route) => {
    const bank = await (await route.fetch()).json();
    bank.questions[5].stem = legacyStem;
    await route.fulfill({ json: bank });
  });
  await page.goto("/#/quiz/math");
  const check = async () => {
    const pre = page.locator(".stem pre");
    await expect(pre).toHaveCount(1);
    expect(await pre.textContent()).toBe(program + "\n");
    await expect(page.locator(".stem p")).toHaveText([
      "阅读下面代码：",
      "Test.java 的编译运行结果是（）。",
    ]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  };
  await check();
  await layout(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText(/离线练习/)).toBeVisible();
  await check();
});

test("新导入的接口与实现类从预览到刷题都是一个代码块", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.request.post("/api/demo", { headers: { "x-study": "1" } });
  await page.goto("/#/import");
  await page.locator(".drop input[type=file]").setInputFiles({
    name: "Java接口.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify([
        {
          ...questions[0],
          stem: faceStem,
          options: ["40", "41", "0", "1"],
          answer: "D",
        },
      ]),
    ),
  });
  await page.locator(".bankstem").first().click();
  await expect(
    page.getByRole("textbox", { name: "题干", exact: true }),
  ).toHaveValue(faceStem.replace(program, javaBlock(program)));
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "保存题库" }).click();
  await page.getByRole("button", { name: /开始练习/ }).click();
  await expect(page.locator(".stem pre")).toHaveCount(1);
  expect(await page.locator(".stem pre").textContent()).toBe(program + "\n");
  await page.keyboard.press("4");
  await expect(page.locator(".feedback")).toContainText("答对了");
});

test("显示修复兼容无围栏、两侧局部围栏、双围栏和注释，不吞掉提问或其他语言", () => {
  const expected = faceStem.replace(program, javaBlock(program));
  for (const stem of [
    faceStem,
    legacyStem,
    legacyStem.replaceAll("```", "~~~"),
    legacyStem.replaceAll("\n", "\r\n"),
    faceStem.replace(face, javaBlock(face)),
    legacyStem.replace(face, javaBlock(face)),
    expected,
  ]) {
    expect(displayStem(stem)).toBe(expected);
  }
  const comment = "\n// }\n/* { */\n";
  expect(displayStem(legacyStem.replace("\n\n", comment))).toBe(
    expected.replace("\n\n", comment),
  );
  const split = legacyStem.replace("\n\n", "\n下面是第二个示例：\n");
  expect(displayStem(split)).toBe(split.replace(face, javaBlock(face)));
  for (const text of [
    javaBlock(program).replace("java", "python"),
    "公共接口 interface\n应满足以下条件：\n1. ...",
    "public interface Face{\nint value;\n",
    "```\n" + program,
  ]) {
    expect(displayStem(text)).toBe(text);
  }
});
