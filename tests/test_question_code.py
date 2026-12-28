from pathlib import Path
import unittest

from backend.questions import fence_import_code, parse, from_items


class ImportCodeTests(unittest.TestCase):
    sample = (
        Path(__file__)
        .with_name("fixtures")
        .joinpath("java-stem.txt")
        .read_text()
        .strip()
    )

    def test_java(self):
        for sample in (self.sample, self.sample.replace("    ", "\t")):
            result = fence_import_code(sample)
            self.assertEqual(result.count("```java"), 1)
            self.assertIn(
                "base.methodB();\n    }\n}".replace(
                    "    ", "\t" if "\t" in sample else "    "
                ),
                result,
            )
            self.assertEqual(
                result.replace("```java\n", "").replace("\n```", ""), sample
            )
            self.assertEqual(fence_import_code(result), result)

    def test_java_web_and_unknown(self):
        for code, lang in [
            (
                '<%\n    String a = request.getParameter("a");\n    out.print(a);\n%>',
                "jsp",
            ),
            (
                "protected void doGet(HttpServletRequest r, HttpServletResponse s) {\n    s.setStatus(200);\n}",
                "java",
            ),
            ("class Test {\n    int a;\n    int b;\n}", ""),
        ]:
            self.assertEqual(fence_import_code(code), f"```{lang}\n{code}\n```")

    def test_prose(self):
        for text in [
            "In class we read about birds.\n    Birds fly;\n    they sing.",
            "x ∈ {1,2}\n    y = x + 3;\n    z = y - 1;",
            "1. 阅读 class 定义\n2. 使用 System.out.println();\n3. 写出结果",
            "Transcript:\nA: When does class begin?\nB: At nine.",
            "class T {\n    int a;\n    int b;",
            "class T {\nint a;\n}",
            "class T {\n    hello\n}",
            "~~~java\n" + self.sample + "\n~~~",
        ]:
            self.assertEqual(fence_import_code(text), text)

    def test_preview_only(self):
        q = parse("单选题\n1. " + self.sample + "\nA. 对\nB. 错\n答案：B")[0]
        self.assertIn("```java", fence_import_code(q["stem"]))
        self.assertEqual(q["options"], ["对", "错"])
        self.assertEqual(q["answer"], "B")
        self.assertEqual(from_items([q])[0]["stem"], self.sample)

    def test_word_text_and_json_preview(self):
        from io import BytesIO
        from json import dumps
        from threading import Lock
        from zipfile import ZipFile
        from backend.import_document import Document

        text = "单选题\n1. " + self.sample + "\nA. 对\nB. 错\n答案：B"
        doc = BytesIO()
        with ZipFile(doc, "w") as archive:
            xml = "".join(f"<p><t>{line}</t></p>" for line in text.splitlines())
            archive.writestr(
                "word/document.xml", f"<document><body>{xml}</body></document>"
            )
        for ext, raw in [
            ("txt", text.encode()),
            ("docx", doc.getvalue()),
            ("json", dumps(parse(text)).encode()),
        ]:
            preview = Document("test." + ext, None)
            preview.read(raw, Lock())
            self.assertEqual(preview.rows[0]["stem"], fence_import_code(self.sample))
            self.assertEqual(preview.rows[0]["answer"], "B")
