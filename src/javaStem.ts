import rules from "../backend/java.json" with { type: "json" };

const declaration = new RegExp(rules.declaration);
const prefix = new RegExp(rules.prefix);
const java = new RegExp(rules.java);
const close = new RegExp(rules.close);
const literalOrComment = new RegExp(rules.literalOrComment, "g");
const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/;

type Fragment = { start: number; end: number; fenced: boolean };

// Old banks can have a fence around just the second declaration. Treat
// complete Java fences as units, never look for code inside other Markdown.
function fragments(lines: string[], clean: string[]) {
  const parts: Fragment[] = [];
  for (let i = 0; i < lines.length; i++) {
    const opening = lines[i].match(fence);
    if (opening) {
      const [, marker, info] = opening;
      const start = i;
      while (++i < lines.length) {
        const line = lines[i].trim();
        if (line.startsWith(marker) && /^(`+|~+)$/.test(line)) break;
      }
      if (i === lines.length) break;
      if (/^(java)?$/i.test(info.trim())) {
        const first = clean.slice(start + 1, i).find(Boolean);
        if (first && (declaration.test(first) || prefix.test(first)))
          parts.push({ start, end: i + 1, fenced: true });
      }
      continue;
    }
    if (!declaration.test(clean[i]) && !prefix.test(clean[i])) continue;
    const start = i;
    while (i < lines.length && (!clean[i] || prefix.test(clean[i]))) i++;
    if (i === lines.length) break;
    if (!declaration.test(clean[i])) {
      i--;
      continue;
    }
    let depth = 0;
    for (; i < lines.length; i++) {
      if (fence.test(lines[i])) {
        i--;
        break;
      }
      for (const c of clean[i]) {
        if (c === "{") depth++;
        if (c === "}") depth--;
      }
      if (depth < 0) break;
      if (depth === 0 && close.test(clean[i])) {
        parts.push({ start, end: i + 1, fenced: false });
        break;
      }
    }
  }
  return parts;
}

// A read-only projection for old and offline questions. No mutation of the
// stored stem, quiz state, exports, or the user's editable Markdown.
export function displayStem(stem: string) {
  if (!stem.includes("\n") || !java.test(stem)) return stem;
  const text = stem.replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  const clean = text
    .replace(literalOrComment, (s) =>
      s.startsWith("/") ? s.replace(/[^\n]/g, "") : "x",
    )
    .split("\n")
    .map((line) => line.trim());
  const parts = fragments(lines, clean);
  const result: string[] = [];
  let cursor = 0;
  for (let i = 0; i < parts.length; i++) {
    const first = parts[i];
    let last = first;
    const body: string[] = [];
    for (;;) {
      const inset = last.fenced ? 1 : 0;
      body.push(...lines.slice(last.start + inset, last.end - inset));
      const next = parts[i + 1];
      if (!next || clean.slice(last.end, next.start).some(Boolean)) break;
      body.push(...lines.slice(last.end, next.start));
      last = parts[++i];
    }
    if (first === last && first.fenced) continue;
    const block = clean.slice(first.start, last.end).filter(Boolean);
    if (
      !java.test(block.join("\n")) ||
      block.length < 3 ||
      !block.some((s) => s.endsWith(";")) ||
      body.some((s) => fence.test(s))
    )
      continue;
    result.push(...lines.slice(cursor, first.start), "```java", ...body, "```");
    cursor = last.end;
  }
  return cursor ? result.concat(lines.slice(cursor)).join("\n") : stem;
}
