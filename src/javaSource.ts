import { javaLanguage } from "@codemirror/lang-java";
import { Text } from "@codemirror/state";

export interface Program {
  source: string;
  mainClass: string;
  // A generated wrapper can start *after* user package/import declarations.
  insertion: number;
  prefix: string;
  lineOnly?: boolean;
}

export function javaProgram(code: string): Program {
  const root = javaLanguage.parser.parse(code).topNode;
  const classes = root.getChildren("ClassDeclaration");
  const entry =
    classes.find((c) =>
      c
        .getChild("ClassBody")
        ?.getChildren("MethodDeclaration")
        .some((m) => {
          const id = m.getChild("Definition");
          return (
            id &&
            code.slice(id.from, id.to) === "main" &&
            m.getChild("Modifiers")?.getChild("static")
          );
        }),
    ) ?? classes[0];
  const name = entry?.getChild("Definition");
  const pkg = root.getChild("PackageDeclaration");
  const imports = root.getChildren("ImportDeclaration");
  const qualified = pkg
    ? code
        .slice(pkg.from, pkg.to)
        .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|\s/g, "")
        .replace(/^package/, "")
        .replace(/;$/, "") + "."
    : "";
  const mainClass =
    qualified + (name ? code.slice(name.from, name.to) : "Main");
  if (entry) {
    // javac receives Main.java. Blank the modifier without shifting any offsets.
    const pub = classes
      .map((c) => c.getChild("Modifiers")?.getChild("public"))
      .find(Boolean);
    if (pub)
      code =
        code.slice(0, pub.from) +
        " ".repeat(pub.to - pub.from) +
        code.slice(pub.to);
    return { source: code, mainClass, insertion: 0, prefix: "" };
  }
  const insertion = imports.at(-1)?.to ?? pkg?.to ?? 0;
  const prefix =
    "\nimport java.util.*; import java.io.*;\npublic class Main { public static void main(String[] args) throws Exception {\n";
  return {
    source: code.slice(0, insertion) + prefix + code.slice(insertion) + "\n}}",
    mainClass,
    insertion,
    prefix,
  };
}

export interface Issue {
  from: number;
  to: number;
  message: string;
  severity: "error" | "warning";
  source: string;
  lineOnly?: boolean;
}

interface WorkerDiagnostic {
  severity: string;
  message: string;
  lineNumber?: number;
  startPosition?: number;
  endPosition?: number;
}

// Older cached workers only send line numbers. Web exercises also rewrite
// individual expressions, so don't pretend their column offsets are exact.
export function report(
  program: Program,
  draft: string,
  diagnostics: WorkerDiagnostic[],
  stderr: string,
) {
  const doc = Text.of(draft.split("\n"));
  const { insertion, prefix } = program;
  const headerLine = doc.lineAt(insertion).number;
  const addedLines = prefix.split("\n").length - 1;
  function originalLine(line: number) {
    return Math.min(
      doc.lines,
      line < headerLine ? line : Math.max(headerLine, line - addedLines),
    );
  }
  function originalPosition(pos: number) {
    return Math.min(
      doc.length,
      pos <= insertion ? pos : Math.max(insertion, pos - prefix.length),
    );
  }
  const issues: Issue[] = [];
  const errors: string[] = [];
  for (const d of diagnostics.slice(0, 100)) {
    const { severity, startPosition: start, endPosition: end } = d;
    if (severity !== "error" && severity !== "warning") continue;
    const message = String(d.message || "编译失败").slice(0, 2000);
    let location = "";
    if (d.lineNumber && d.lineNumber > 0) {
      const line = doc.line(originalLine(d.lineNumber));
      const precise =
        !program.lineOnly && typeof start === "number" && start >= 0;
      const from = precise ? originalPosition(start) : line.from;
      const to = precise
        ? originalPosition(end != null && end >= start ? end : start)
        : line.to;
      const at = doc.lineAt(from);
      location =
        "第 " +
        at.number +
        " 行" +
        (precise ? "，第 " + (from - at.from + 1) + " 列" : "") +
        "：";
      issues.push({
        from,
        to,
        message,
        severity,
        source: "编译",
        lineOnly: !precise,
      });
    }
    if (severity === "error") errors.push(location + message);
  }
  let error =
    errors.join("\n") ||
    stderr.replace(
      /Main\.java:(\d+):/g,
      (_, n) => "第 " + originalLine(+n) + " 行：",
    );
  if (/package .* does not exist|class .* was not found/i.test(error))
    error =
      "请检查包名。本地 Java 仅支持部分标准库，不能加载第三方 JAR。\n" + error;
  return { issues, error: error.slice(0, 4000) };
}
