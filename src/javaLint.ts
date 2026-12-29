import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { Issue } from "./javaSource";

const expected: Record<string, string> = {
  LocalVariableDeclaration: ";",
  FieldDeclaration: ";",
  ExpressionStatement: ";",
  ReturnStatement: ";",
  ImportDeclaration: ";",
  PackageDeclaration: ";",
  Block: "}",
  ClassBody: "}",
  ArgumentList: ")",
  FormalParameters: ")",
  ParenthesizedExpression: ")",
  ArrayAccess: "]",
};

// Java's grammar accepts both a compilation unit and loose statements.
// Walk the editor's incremental tree, never run the user's code while typing.
export function syntaxIssues(state: EditorState) {
  const issues: Issue[] = [];
  const { doc } = state;
  const tree = ensureSyntaxTree(state, doc.length, 50);
  tree?.iterate({
    enter(node) {
      if (!node.type.isError || issues.length >= 50) return;
      let { from, to } = node;
      const parent = node.node.parent?.name ?? "";
      const token = doc.sliceString(from, Math.min(to, from + 24));
      const missing = expected[parent];
      // Lezer may place a missing semicolon at the next statement, after
      // whitespace and comments. Point to the last token of this statement.
      if (from === to && missing === ";") {
        const prev = node.node.cursor();
        while (prev.prev()) {
          if (prev.node.firstChild || prev.name.endsWith("Comment")) continue;
          from = to = prev.to;
          break;
        }
      }
      const message =
        token === '"'
          ? "字符串未闭合"
          : token === "'"
            ? "字符未闭合"
            : token
              ? "请检查 “" + token + "” 附近的语法"
              : missing
                ? "可能缺少 “" + missing + "”"
                : parent === "VariableDeclarator"
                  ? "请检查变量声明或赋值表达式"
                  : "语法不完整，请检查此处";
      issues.push({ from, to, message, severity: "error", source: "语法" });
      return false;
    },
  });
  return issues;
}
