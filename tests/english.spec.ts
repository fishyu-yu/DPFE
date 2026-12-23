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
