import type { Course, Full } from "./store";

export async function preparePack(
  full: Full,
  expected: { pack: string; release: number; count?: number },
  courses: Course[],
  save: (bank: Full) => Promise<unknown>,
  read: () => Promise<Full | undefined>,
) {
  const valid = (bank?: Full) =>
    bank &&
    bank.packId === expected.pack &&
    bank.rev === expected.release &&
    /^[a-f0-9]{16}$/.test(bank.id) &&
    bank.id === full.id &&
    !bank.mine &&
    !bank.public &&
    !bank.code &&
    bank.ownership === "user" &&
    bank.count > 0 &&
    bank.count === full.count &&
    (expected.count === undefined || expected.count === bank.count) &&
    Array.isArray(bank.questions) &&
    Array.isArray(bank.index) &&
    bank.count === bank.questions.length &&
    bank.count === bank.index.length &&
    new Set(bank.questions.map((question) => question?.id)).size ===
      bank.count &&
    bank.questions.every(
      (question, index) =>
        question?.id?.startsWith(expected.pack + "-") &&
        question.id === bank.index[index]?.id &&
        question.stem &&
        Array.isArray(question.options) &&
        typeof question.answer === "string",
    );
  if (
    !valid(full) ||
    courses.some(
      (course) =>
        course.id === full.id &&
        (course.packId !== expected.pack || course.rev !== expected.release),
    )
  )
    throw Error("内容包不完整，请重新下载");
  await save(full);
  if (!valid(await read()))
    throw Error("本机题包校验失败，请检查存储空间后重试");
}
