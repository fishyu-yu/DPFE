const JUDGE_TRUE = new Set([
  "A",
  "对",
  "正确",
  "对的",
  "正确的",
  "√",
  "✓",
  "✔",
  "是",
  "T",
  "TRUE",
]);
const JUDGE_FALSE = new Set([
  "B",
  "错",
  "错误",
  "错的",
  "错误的",
  "不对",
  "不正确",
  "×",
  "✗",
  "✘",
  "否",
  "F",
  "FALSE",
]);

/** Map an AI true/false reply to A (true) or B (false), or "" if unclear. */
export function judgeAnswer(raw: string): string {
  const s = String(raw ?? "")
    .trim()
    .replace(/^[（(【\[]+\s*/, "")
    .replace(/\s*[）)】\]]+$/, "")
    .replace(/[。．.；;，,\s]+$/g, "")
    .trim();
  if (!s) return "";
  const compact = s.replace(/[\s。．.、，,；;:：]+/g, "");
  const upper = compact.toUpperCase();
  if (JUDGE_TRUE.has(upper)) return "A";
  if (JUDGE_FALSE.has(upper)) return "B";
  if (/^(?:不正确|不对|错误|错|×|✗|✘|否|F)/i.test(compact)) return "B";
  if (/^(?:正确|对|√|✓|✔|是|T)/i.test(compact)) return "A";
  if (/^A(?![A-H])/.test(compact)) return "A";
  if (/^B(?![A-H])/.test(compact)) return "B";
  const labeled = s.match(
    /^(?:正确)?(?:选项|答案|选择)?\s*(?:应?选|为|是)?\s*[:：]?\s*[（(【\[]?\s*([AB])\s*(?:[）)】\]]|[.．、:：\s]|$)/i,
  );
  return labeled ? labeled[1].toUpperCase() : "";
}

/** Normalize an AI choice reply such as "a、c" or "答案：B" to letters. */
export function choiceAnswer(raw: string): string {
  const upper = String(raw ?? "")
    .toUpperCase()
    .trim();
  const direct = upper
    .replace(/[（(【\[]/g, "")
    .replace(/[）)】\]]/g, "")
    .replace(/[\s、,，;；/|＋+和及与]+/g, "")
    .replace(/^[:：.．]+|[。．.]+$/g, "");
  if (/^[A-H]+$/.test(direct)) return direct;
  const lead = upper.match(
    /^[^A-Z]*?([A-H](?:[\s、,，;；/|]*[A-H])*)(?![A-Z])/,
  );
  if (lead) return lead[1].replace(/[^A-H]/g, "");
  const labeled = upper.match(
    /(?:答案|选项|选择|应选|选|为|是)\s*(?:为|是|选)?\s*[:：]?\s*[（(【\[]?\s*([A-H](?:[\s、,，;；/|]*[A-H])*)(?![A-Z])/,
  );
  return labeled ? labeled[1].replace(/[^A-H]/g, "") : "";
}
