import { test, expect } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import math, { plugins } from "../src/mathPlugins";
import { Rich, compactStem } from "../src/Rich";

const html = (text: string) =>
  renderToStaticMarkup(createElement(Rich, { text }));
test("纯文本换行、缩进和段落", () => {
  expect(html("一\n    二\n\n\n三")).toContain("<p>一\n    二</p><p>三</p>");
});
test("围栏与行内代码", () => {
  const markup = html("读 `x()`\n\n```java\n\tint x;\n\n    return;\n```");
  expect(markup).toContain("<code>x()</code>");
  expect(markup).toContain(
    '<pre><code class="language-java">\tint x;\n\n    return;',
  );
});
test("题干按字符数和围栏降档", () => {
  expect(compactStem("甲".repeat(160))).toBe(false);
  expect(compactStem("甲".repeat(161))).toBe(true);
  expect(compactStem("题\n~~~java\nx\n~~~")).toBe(true);
});
test("原始 HTML 作为文字，不允许脚本和危险链接", () => {
  const markup = html(
    "**选项** <script>window.bad=1</script> <img src=x onerror='window.bad=1'> [点击](javascript:alert(1))",
  );
  expect(markup).not.toMatch(/<script|<img|href="javascript:/);
});
test("KaTeX 遇到非法输入保留原始 TeX 和相邻正文", () => {
  const result = renderToStaticMarkup(
    createElement(
      Markdown,
      { remarkPlugins: [math], rehypePlugins: plugins },
      "题目 $\\frac{a}{$ 结尾",
    ),
  );
  expect(result).toContain("katex-error");
  expect(result).toContain("\\frac{a}{");
  expect(result).toContain("结尾");
});
