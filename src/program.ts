import type { Q } from "./store";

export type Mode = "Java" | "JSP" | "Servlet" | "JDBC";

export function modeFor({ stem, answer }: Q): Mode | undefined {
  if (
    /\b(?:python|javascript|typescript|php|golang)\b|C\+\+|C语言/i.test(stem) ||
    /^```(?:py(?:thon)?|js|javascript|cpp|c)\b/i.test(answer)
  )
    return;
  if (/jdbc|mysql|DriverManager/i.test(stem)) return "JDBC";
  if (/do(?:Get|Post)\s*\(|HttpServlet|Servlet类|访问.*Servlet/i.test(stem))
    return "Servlet";
  if (/jsp\b|<%/i.test(stem)) return "JSP";
  if (/servlet/i.test(stem)) return "Servlet";
  return "Java";
}

export function initParams(stem: string) {
  return [
    ...stem.matchAll(
      /<param-name>\s*([^<]+?)\s*<\/param-name>\s*<param-value>\s*([^<]+?)\s*<\/param-value>/gi,
    ),
  ].map((m) => [m[1], m[2]]);
}
export function formParams(stem: string) {
  return [...stem.matchAll(/<input\b[^>]*\bname\s*=\s*["']?([\w.-]+)/gi)].map(
    (m, i) => [m[1], `test${i + 1}`],
  );
}
export const counterTask = (stem: string) =>
  /application/i.test(stem) && /[计记]数|访问量/.test(stem);

// Only compare observable results. Reference snippets are untrusted and are never executed.
export function target(q: Q) {
  const mode = modeFor(q);
  if (!mode) return;
  if (q.expected?.trim()) return q.expected;
  const { stem, answer } = q;
  const quoted = stem.match(/输出(?:字符串)?\s*["“]([^"”]+)["”]/)?.[1];
  if (quoted) return quoted;
  if (mode === "Servlet") {
    const jsp = stem.match(/[\w.-]+\.jsp/i)?.[0];
    if (jsp && /forward/i.test(stem)) return `FORWARD /${jsp}`;
    if (jsp && /地址栏|sendRedirect/i.test(stem)) return `REDIRECT /app/${jsp}`;
    const form = formParams(stem);
    if (form.length) return form.map(([k, v]) => `${k}: ${v}`).join("\n");
    const config = initParams(stem);
    if (config.length === 1 && /输出/.test(stem)) return config[0].join("=");
  }
  if (mode === "JSP" && counterTask(stem)) return "COUNT 1\nCOUNT 2";
  if (mode === "JDBC" && /student/i.test(stem)) {
    const rows = stem
      .split("\n")
      .filter((line) => /^\d+\t[^\t]+\t[^\t]+\t[^\t]+$/.test(line));
    if (rows.length) return rows.join("\n");
  }
  return (
    answer.match(/^(?:预期输出|输出结果|输出)[：:]\s*([\s\S]+)/)?.[1] ||
    (/^-?[\d.]+(?:\s+-?[\d.]+)*$/.test(answer) ||
    (mode === "Java" &&
      /输出/.test(stem) &&
      /^[a-zA-Z0-9 .,!?:_-]+$/.test(answer))
      ? answer
      : undefined)
  );
}

function normalized(s: string) {
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .trimEnd();
}
export function checkOutput(q: Q, output?: string) {
  const expected = target(q);
  if (!expected || output === undefined) return;
  const mode = modeFor(q);
  if (q.expected?.trim() || mode === "Java")
    return normalized(output) === normalized(expected);
  if (mode === "JDBC") {
    const rows = output
      .trim()
      .split("\n")
      .map((line) => {
        const values = line.match(
          /^INSERT\s+INTO\s+`?student`?\s+VALUES\s*\((.*)\)\s*;?$/i,
        )?.[1];
        return (
          values
            ?.split(",")
            .map((x) => x.trim().replace(/^(['"])(.*)\1$/, "$2"))
            .join("\t") ?? ""
        );
      });
    return rows.sort().join("\n") === expected.split("\n").sort().join("\n");
  }
  if (/^(?:FORWARD|REDIRECT) /.test(expected))
    return (
      output
        .trim()
        .split("\n")
        .filter((line) => /^(?:FORWARD|REDIRECT) /.test(line))
        .join("\n") === expected
    );
  if (counterTask(q.stem))
    return (
      output
        .split("\n")
        .filter((l) => l.startsWith("COUNT "))
        .join("\n") === expected
    );
  const text = output
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  const config = initParams(q.stem);
  if (config.length === 1 && text === config[0][1]) return true;
  const compact = (s: string) =>
    s.replace(/\s*([:=])\s*/g, "$1").replace(/\s+/g, " ");
  return (
    compact(text) === compact(expected) ||
    (q.answer.toLowerCase().includes(expected.toLowerCase()) &&
      text.toLowerCase() === expected.toLowerCase())
  );
}
