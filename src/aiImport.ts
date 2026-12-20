export const AI_CHUNK_CHARS = 6000;
export const AI_CHUNK_QUESTIONS = 30;
export const AI_WORKERS = 2;

const PART = /^\s*第\s*[一二三四五六七八九十\d]+\s*部分[：:]?[^\n]*$/;
const SECTION_KIND =
  "单项选择题|多项选择题|不定项选择题|选择题|单选题|多选题|判断题|填空题|问答题|简答题|计算题|应用题|论述题|编程题|程序题|程序设计题";
const SECTION = new RegExp(
  "^(?:" +
    "\\s*(?:(?:[（(]?[一二三四五六七八九十]+[）)]?|[（(]\\d+[）)])\\s*[．.、:：]?\\s*)?" +
    "(?:" +
    SECTION_KIND +
    ")\\s*(?:[（(][^\\n]*)?\\s*[:：]?\\s*" +
    "|\\s*第\\s*[^\\n]{1,12}章[^\\n]*" +
    ")$",
);
const QUESTION = /^\s*(?:第\s*)?\d+\s*(?:[.、．)）]|题[:：]?)\s*/;
const ANSWER_KEY = /\n\s*(?:参考答案|答案速查|答案汇总)\s*[:：]?\s*(?:\n|$)/g;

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

function answerTail(text: string) {
  const matches = [...text.matchAll(ANSWER_KEY)];
  const m = matches[matches.length - 1];
  if (!m || m.index === undefined) return null;
  const head = text.slice(0, m.index);
  const tail = text.slice(m.index).trim();
  // With inline answers the trailing summary is redundant; without them it
  // must ride along with every piece so each question can be matched.
  if ((head.match(/答案\s*[:：]/g) || []).length >= 2)
    return { head, tail: "" };
  if (tail.length > 4000) return null;
  return { head, tail };
}

/**
 * Split study material into AI-sized pieces at question and section boundaries,
 * repeating the current part/section heading and any end-of-paper answer key so
 * each piece stays self-contained.
 */
export function splitForAi(text: string): string[] {
  const clean = text.replace(/\r\n?/g, "\n").replace(/\0/g, "").trim();
  if (!clean) return [];
  const key = answerTail(clean);
  const body = key ? key.head : clean;
  const lines = body.split("\n");
  let chunks: string[] = [];
  let cur: string[] = [];
  let size = 0;
  let count = 0;
  let part = "";
  let section = "";
  let hasQuestion = false;

  const start = () => {
    cur = [];
    size = 0;
    count = 0;
    if (chunks.length) {
      const context = [part, section].filter(Boolean);
      if (context.length) {
        cur.push(...context);
        size = context.join("\n").length + 1;
      }
    }
  };
  const flush = () => {
    const value = cur.join("\n").trim();
    if (value) chunks.push(value);
    cur = [];
  };

  start();
  for (const line of lines) {
    const isPart = PART.test(line);
    const isSection = SECTION.test(line);
    if ((isPart || isSection) && (count > 0 || size > 300)) {
      flush();
      cur = [];
      size = 0;
      count = 0;
      if (isSection && !isPart && part) {
        cur.push(part);
        size = part.length + 1;
      }
    }
    if (isPart) {
      part = line.trim();
      section = "";
    } else if (isSection) section = line.trim();
    const isPoint = /问答题/.test(section) && /^\s*\d+[)）]/.test(line);
    const isQuestion =
      !isPoint &&
      !/^\s*\d+[、．.]\s*实现代码如下/.test(line) &&
      QUESTION.test(line);
    if (isQuestion) {
      hasQuestion = true;
      if (count && (size >= AI_CHUNK_CHARS || count >= AI_CHUNK_QUESTIONS)) {
        flush();
        start();
      }
    }
    cur.push(line);
    size += line.length + 1;
    if (isQuestion) count++;
  }
  flush();

  if (!hasQuestion && body.length > AI_CHUNK_CHARS) {
    chunks = [];
    let block: string[] = [];
    let len = 0;
    const push = () => {
      const value = block.join("\n").trim();
      if (value) chunks.push(value);
      block = [];
      len = 0;
    };
    for (const para of body.split(/\n{2,}/)) {
      if (para.length > AI_CHUNK_CHARS) {
        if (len) push();
        for (let i = 0; i < para.length; i += AI_CHUNK_CHARS) {
          block.push(para.slice(i, i + AI_CHUNK_CHARS));
          push();
        }
      } else {
        if (len && len + para.length + 2 > AI_CHUNK_CHARS) push();
        block.push(para);
        len += para.length + 2;
      }
    }
    push();
  }
  if (key?.tail)
    chunks = chunks.map(
      (chunk) => `${chunk}\n\n【全卷参考答案（按题号匹配）】\n${key.tail}`,
    );
  return chunks;
}

/** Extract the JSON array from an AI reply, tolerating fences and extra prose. */
export function parseAiArray(raw: string): unknown[] {
  let source = raw.trim();
  const fence = source.match(/^```(?:json)?\s*([\s\S]*)```/i);
  if (fence) source = fence[1].trim();
  const start = source.indexOf("[");
  const end = source.lastIndexOf("]");
  if (start < 0 || end <= start)
    throw Error("AI 返回内容不是题目 JSON，请重试");
  let value: unknown;
  try {
    value = JSON.parse(source.slice(start, end + 1));
  } catch {
    throw Error("AI 返回内容不是有效的题目 JSON，请重试");
  }
  if (!Array.isArray(value)) throw Error("AI 返回内容不是题目 JSON，请重试");
  return value;
}
