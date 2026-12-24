import { test, expect } from "@playwright/test";

test("English material survives preview, save and practice", async ({
  page,
}) => {
  expect(
    (
      await page.request.post("/api/demo", { headers: { "x-study": "1" } })
    ).ok(),
  ).toBeTruthy();
  await page.goto("/#/import");
  await page.locator("textarea").fill(`Reading Comprehension
Passage A
Lena left by train.
1. How did Lena travel?
A. By car. B. By train.
Cloze
The dog __2__.
2. A. runs B. run
Listening
Transcript: The next stop is London.
3. Where are we going?
A. London B. Paris
Answer Key
1.B 2.A 3.A`);
  await page.getByRole("button", { name: "识别题目" }).click();
  await expect(page.locator(".bankstem")).toHaveCount(3);
  await page.getByRole("button", { name: "保存题库" }).click();
  await page.getByRole("button", { name: /开始练习/ }).click();
  await expect(page.locator(".examMaterial")).toContainText(
    "Lena left by train.",
  );
  await page.locator(".options button").nth(1).click();
  await expect(page.getByText("答对了")).toBeVisible();
  await page.getByRole("button", { name: "下一题" }).click();
  await expect(page.locator(".examMaterial mark")).toHaveText("__2__");
  await page.locator(".options button").first().click();
  await page.getByRole("button", { name: "下一题" }).click();
  await expect(
    page.getByText("The next stop is London.", { exact: true }),
  ).toBeHidden();
  await page.getByText("查看听力原文").click();
  await expect(page.locator(".examMaterial details")).toContainText(
    "The next stop is London.",
  );
  const wav = Buffer.alloc(1644);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(1600, 40);
  await page
    .locator(".examMaterial input")
    .setInputFiles({ name: "clip.wav", mimeType: "audio/wav", buffer: wav });
  await expect(page.locator("audio")).toHaveJSProperty("duration", 0.1);
});

test("mobile practice keeps just one current prompt, guide and passage across submissions", async ({
  page,
}) => {
  const headers = { "x-study": "1" };
  expect((await page.request.post("/api/demo", { headers })).ok()).toBeTruthy();
  const article = "The birds returned to their old nest. ".repeat(55);
  const questions = [
    {
      kind: "单选题",
      stem: "Which birds?",
      material: "Directions: Choose one.\n" + article,
      chapter: "英语 · 阅读理解",
      options: ["Swans", "Eagles"],
      answer: "A",
    },
    {
      kind: "单选题",
      stem: "Which name?",
      material: "Directions: Choose a name.",
      chapter: "英语 · 词汇与语法",
      options: ["Ann", "Ben"],
      answer: "B",
    },
    {
      kind: "填空题",
      stem: "第 15 空",
      material: article + " __15__ (fly).",
      directions: "Use the correct form.",
      answer: "flew",
    },
    { kind: "案例分析题", stem: "材料：一段案例\n问题：你的观点？" },
  ];
  const saved = await page.request.post("/api/course/new", {
    headers,
    data: { name: "阅读分区", questions },
  });
  expect(saved.ok()).toBeTruthy();
  const cid = await saved.json();
  // Simulate the older saved format without passing through current import validation.
  await page.route("**/api/course/" + cid, async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    for (const i of [0, 1, 3]) {
      Object.assign(
        data.questions[i],
        { directions: undefined, material: "" },
        questions[i],
      );
    }
    await route.fulfill({ response, json: data });
  });
  await page.goto("/#/setup/" + cid);
  await page.getByRole("button", { name: /开始练习/ }).click();
  const stem = page.locator(".stem"),
    guide = page.locator(".examDirections"),
    body = page.locator(".passageBody");
  await expect(stem).toContainText("Which birds?");
  await expect(stem).toBeInViewport();
  await expect(body).toBeInViewport({ ratio: 0.95 });
  await expect(body).not.toContainText("Directions");
  await expect(guide).toContainText("Choose one.");
  await page.getByRole("button", { name: "展开全文" }).click();
  await expect(body).toHaveClass(/expanded/);
  await page.getByRole("button", { name: "恢复分区阅读" }).click();
  await page.locator(".options button").first().click();
  await page.getByRole("button", { name: "下一题" }).click();
  await expect(guide).toHaveCount(1);
  await expect(guide).toContainText("Choose a name.");
  await expect(body).toHaveCount(0);
  await page.locator(".options button").last().click();
  await page.getByRole("button", { name: "下一题" }).click();
  await expect(guide).toHaveCount(1);
  await expect(body.locator("mark")).toBeInViewport();
  await page.getByLabel("作答", { exact: true }).fill("flew");
  await page.getByRole("button", { name: "提交答案" }).click();
  await page.getByRole("button", { name: "下一题" }).click();
  await expect(guide).toHaveCount(0);
  await expect(stem).toContainText("你的观点？");
  await expect(stem).not.toContainText("一段案例");
  await expect(body).toHaveText("一段案例");
});

test("阅读按篇预览、修改和翻页，混合题型独立作答", async ({ page }) => {
  await page.request.post("/api/demo", { headers: { "x-study": "1" } });
  await page.goto("/#/import");
  await page.locator("textarea").fill(`Reading Comprehension
Directions: Read each passage.
A
We went by bus.
1. How did we go?
A. Bus B. Car
2. We went by ___.
B
The bag was red.
3. What color was it?
A. Blue B. Red
4. What was red?
A. Bag B. Car
Answer Key
1.A 2.bus 3.B 4.A`);
  await page.getByRole("button", { name: "识别题目" }).click();
  await expect(page.locator(".readingPreview")).toHaveCount(2);
  await expect(page.getByText("预览 · 2 题")).toBeVisible();
  await page.locator(".bankstem").nth(1).click();
  await page
    .getByLabel(/阅读原文（修改将应用到整组/)
    .fill("We went by bus today.");
  await page.getByRole("button", { name: "确认题目" }).click();
  await expect(page.locator(".readingPreview").first()).toContainText("today.");
  await page.getByRole("button", { name: "保存题库" }).click();
  await page.getByRole("button", { name: /开始练习 · 2 题/ }).click();
  const items = page.locator(".readingItem");
  await expect(items).toHaveCount(2);
  await expect(page.locator(".examDirections")).toHaveCount(1);
  await expect(page.locator(".examMaterial")).toHaveCount(1);
  await expect(page.locator(".examMaterial")).toContainText("today.");
  await expect(page.locator(".quizMeta")).toContainText("1 / 2");
  await items.last().getByLabel("作答", { exact: true }).fill("bus");
  await items.last().getByRole("button", { name: "提交答案" }).click();
  await expect(items.last()).toContainText("答对了");
  await expect(items.first().locator(".feedback")).toHaveCount(0);
  await items.first().locator(".options button").last().click();
  await expect(items.first()).toContainText("答错了");
  await page.getByRole("button", { name: "下一题" }).click();
  await expect(page.locator(".quizMeta")).toContainText("2 / 2");
  await expect(page.locator(".examMaterial")).toContainText("bag was red");
  await expect(page.locator(".feedback")).toHaveCount(0);
  await page.getByTitle("答题卡").click();
  const grid = page.getByRole("dialog").locator(".answerGrid button");
  await expect(grid).toHaveCount(2);
  await expect(grid.first()).toContainText("2/2");
  await grid.first().click();
  await expect(items.last()).toContainText("答对了");
  await expect(items.first()).toContainText("答错了");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});
