import { expect, test } from "@playwright/test";
import { optionOrder } from "../src/optionOrder";
import type { Q, Run } from "../src/store";

const question = {
  id: "reading-1",
  groupId: "passage",
  kind: "多选题",
  stem: "选择正确项",
  options: ["甲", "乙", "丙", "丁"],
  answer: "AC",
  explanation: "A、C 正确，B 项错误。`A` 和 $B$ 不是选项。",
  pitfall: "不要选 D",
} as Q;

test("only random practice shuffles and restores a separate order per question", () => {
  const run = { mode: "随机", optionSeed: 15 } as Run;
  const before = structuredClone(question);
  const first = optionOrder(run, question);
  const { display, original } = first;
  expect(display.options).not.toEqual(question.options);
  expect(
    optionOrder(JSON.parse(JSON.stringify(run)), question).display,
  ).toEqual(display);
  expect(
    optionOrder({ ...run, optionSeed: 12345 }, question).display.options,
  ).not.toEqual(display.options);
  expect(
    optionOrder(run, { ...question, id: "reading-2" }).display.options,
  ).not.toEqual(display.options);
  for (const [index, text] of display.options.entries()) {
    expect(original(index)).toBe("ABCD"[question.options.indexOf(text)]);
    expect(display.answer.includes("ABCD"[index])).toBe(
      ["甲", "丙"].includes(text),
    );
  }
  expect(display.explanation).toBe(
    `${first.answer("A")}、${first.answer("C")} 正确，${first.answer("B")} 项错误。\u0060A\u0060 和 $B$ 不是选项。`,
  );
  expect(display.pitfall).toBe(`不要选 ${first.answer("D")}`);
  expect(question).toEqual(before);
  for (const mode of ["顺序", "背题", "错题", "收藏", "模考"])
    expect(optionOrder({ ...run, mode }, question).display).toBe(question);
  expect(optionOrder({ ...run, end: 1 }, question).display).toBe(question);
  expect(optionOrder({ ...run, optionSeed: undefined }, question).display).toBe(
    question,
  );
});

test("random reading group grades keyboard, multiple choice and true/false in original coordinates", async ({
  page,
}) => {
  const headers = { "x-study": "1" };
  await page.request.post("/api/demo", { headers });
  const questions = [
    { ...question, kind: "单选题", answer: "A", explanation: "选 A" },
    question,
    { ...question, kind: "判断题", answer: "A", options: ["正确", "错误"] },
  ].map((item, index) => ({
    ...item,
    material: "共用材料",
    groupOrder: index + 1,
  }));
  const response = await page.request.post("/api/course/new", {
    headers,
    data: { name: "随机测试", questions },
  });
  const path = "/api/course/" + (await response.json());
  const bank = await (await page.request.get(path)).json();
  await page.goto(`/#/setup/${bank.id}`);
  await page.getByText("随机", { exact: true }).click();
  await page.getByRole("button", { name: /开始练习/ }).click();
  const groups = page.locator(".readingItem");
  await expect(groups).toHaveCount(3);
  const options = (index: number) =>
    groups.nth(index).locator(".options button");
  const order = await options(0).allTextContents();
  const correct = order.findIndex((text) => text.includes("甲"));
  await page.keyboard.press(String(correct + 1));
  await expect(groups.first().locator(".feedback")).toContainText("答对了");
  await expect(groups.first().locator(".feedback")).toContainText(
    `选 ${"ABCD"[correct]}`,
  );
  for (const text of ["丙", "甲"])
    await options(1).filter({ hasText: text }).click();
  await groups.nth(1).getByText("提交答案").click();
  await expect(groups.nth(1).locator(".good")).toHaveCount(2);
  await options(2).filter({ hasText: "错误" }).click();
  await expect(groups.nth(2).locator(".bad")).toContainText("错误");
  await expect(groups.nth(2).locator(".good")).toContainText("正确");
  const ids = bank.questions.map((item: Q) => item.id);
  await expect
    .poll(async () => {
      const { state } = await (await page.request.get("/api/home")).json();
      return ids.map((id: string) => [
        state.runs[bank.id]?.res[id]?.draft,
        state.marks[id]?.ok,
      ]);
    })
    .toEqual([
      ["A", true],
      ["AC", true],
      ["B", false],
    ]);
  await page.reload();
  await expect(options(0)).toHaveText(order);
  await expect(groups.nth(2).locator(".feedback")).toContainText("答错了");
  expect((await (await page.request.get(path)).json()).questions).toEqual(
    bank.questions,
  );
});
