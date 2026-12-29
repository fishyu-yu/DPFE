import type { Q, Run } from "./store";

const labels = "ABCDEFGH";

export function optionOrder(run: Run, question: Q) {
  const order = Array.from(question.options.keys());
  if (run.mode === "随机" && !run.end && run.optionSeed !== undefined) {
    let state = run.optionSeed;
    for (const character of question.id)
      state = Math.imul(state ^ character.charCodeAt(0), 16777619);
    for (let index = order.length - 1; index > 0; index--) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const target = Math.floor((state / 2 ** 32) * (index + 1));
      [order[index], order[target]] = [order[target], order[index]];
    }
  }
  const original = (index: number) => labels[order[index]];
  const letter = (value: string) =>
    labels[order.indexOf(labels.indexOf(value))] || value;
  const answer = (value: string) =>
    order.length ? Array.from(value, letter).sort().join("") : value;
  const reference = (text = "") =>
    text.replace(
      /```[\s\S]*?```|`[^`\n]*`|\$\$[\s\S]*?\$\$|\$[^$\n]+\$|https?:\/\/\S+|\b([A-H]+)\b/g,
      (token, letters?: string) =>
        letters &&
        [...letters].every((value) => labels.indexOf(value) < order.length)
          ? Array.from(letters, letter).join("")
          : token,
    );
  const display = order.every((value, index) => value === index)
    ? question
    : {
        ...question,
        options: order.map((index) => question.options[index]),
        answer: answer(question.answer || ""),
        explanation: reference(question.explanation),
        pitfall: reference(question.pitfall),
      };
  return { original, answer, display };
}
