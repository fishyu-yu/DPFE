import type { Q } from "./store";

// Read older saved and offline questions without rewriting the user's bank.
export function questionParts(q: Q): Q {
  const guide =
    /^(?:directions?|instructions?|作答说明|答题说明|答题要求)\s*[:：]/i;
  let material = q.material || "";
  let stem = q.stem;
  const directions: string[] = q.directions ? [q.directions] : [];
  function separate(text: string, keepPrompt: boolean) {
    const lines = text.split("\n");
    let i = 0;
    while (i < lines.length && guide.test(lines[i].trim())) i++;
    if (!i || (keepPrompt && !lines.slice(i).join("").trim())) return text;
    for (const line of lines.slice(0, i))
      if (!directions.includes(line)) directions.push(line);
    return lines.slice(i).join("\n").trim();
  }
  if (!q.chapter.includes("听力")) material = separate(material, false);
  stem = separate(stem, true);
  if (
    !material &&
    q.kind === "论述题" &&
    /^(?:situation|background|情景|背景)[:：]/i.test(stem)
  ) {
    const split = stem.search(
      /(?<=[.!?。])\s+(?=(?:write|compose|draft)\b)|\n(?=[•·])/i,
    );
    if (split > 0) {
      material = stem.slice(0, split);
      stem = stem.slice(split).trim();
    }
  }
  if (
    !material &&
    /^(?:材料|阅读材料|题目材料|背景资料|案例材料|原文)[:：]/.test(stem)
  ) {
    const parts = stem.split(/\n(?:问题|题干|小题)[:：]/);
    if (parts.length === 2 && parts[1].trim()) {
      material = parts[0].replace(/^[^:：]+[:：]/, "").trim();
      stem = parts[1].trim();
    }
  }
  return material !== (q.material || "") || stem !== q.stem
    ? { ...q, stem, material, directions: directions.join("\n") }
    : q;
}
