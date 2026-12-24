import io
import subprocess
import unittest
import zipfile
from pathlib import Path
from threading import Lock
from unittest.mock import patch

from openpyxl import Workbook

from backend.import_document import Document
from backend.questions import InvalidQuestions, extract, parse

OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"


class WordImportTests(unittest.TestCase):
    def test_quiz_collection_with_bracketed_answers(self):
        rows = parse(
            "标记说明：使用【答案】标注答案。\n测验 01｜第一节\n满分 100 分\n"
            "一、单选题（1 题，共 20 分）\n1．选一个\nA．甲\nB．乙\n【答案】B\n"
            "二、多选题\n2．选多个\nA．甲\nB．乙\nC．丙\n【正确答案】：A、C\n"
            "三、判断题\n3．陈述一\n【答案】正确\n"
            "测验 02｜第二节\n满分 100 分　｜　共 1 题\n一、判断题\n"
            "1．陈述二\n【答案】错误\n【解析】说明\n"
            "第二部分　期末课程考核\n课程考核2（满分 100 分，共 1 题）\n"
            "一、简答题\n1．问题\n【参考答案】示例"
        )
        self.assertEqual([r["answer"] for r in rows], ["B", "AC", "A", "B", "示例"])
        self.assertEqual(rows[0]["options"], ["甲", "乙"])
        self.assertEqual(rows[2]["stem"], "陈述一")
        self.assertEqual(rows[3]["explanation"], "说明")
        self.assertEqual(
            [r["chapter"] for r in rows],
            ["测验 01｜第一节"] * 3
            + ["测验 02｜第二节", "课程考核2（满分 100 分，共 1 题）"],
        )

    def test_cover_count_is_checked_without_inventing_missing_questions(self):
        doc = Document("quiz.txt", None)
        doc.read("共 2 份测评　3 道题目\n判断题\n1．甲\n【答案】正确".encode(), Lock())
        self.assertEqual(len(doc.rows), 1)
        self.assertIn("文档标注 3 题，实际识别 1 题", doc.warnings[0])

    def test_legacy_word_uses_isolated_path_and_utf8(self):
        paths = []

        def run(argv, **options):
            source = Path(argv[-1])
            paths.append(source)
            self.assertEqual(source.name, "source.doc")
            self.assertEqual(source.read_bytes(), OLE)
            self.assertEqual(argv[:-1], ["antiword", "-m", "UTF-8.txt", "-w", "0"])
            self.assertTrue(options["timeout"])
            options["stdout"].write("题干\r\n[pic]".encode())

        with patch("backend.questions.subprocess.run", run):
            self.assertEqual(extract("../--test.DOC", OLE), "题干\n[pic]")
        self.assertFalse(paths[0].parent.exists())

    def test_doc_rejects_bad_files_and_reports_converter_errors(self):
        with patch("backend.questions.subprocess.run") as run:
            with self.assertRaisesRegex(InvalidQuestions, "DOCX"):
                extract("file.doc", b"not a doc")
            run.assert_not_called()
            run.side_effect = FileNotFoundError()
            with self.assertRaisesRegex(InvalidQuestions, "antiword"):
                extract("file.doc", OLE)
            run.side_effect = subprocess.TimeoutExpired("antiword", 12)
            with self.assertRaisesRegex(InvalidQuestions, "超时"):
                extract("file.doc", OLE)

    def test_docx_saved_as_doc_keeps_image_placeholders(self):
        doc = io.BytesIO()
        with zipfile.ZipFile(doc, "w") as z:
            z.writestr(
                "word/document.xml",
                '<w:body xmlns:w="urn:word"><w:p><w:t>看图回答</w:t>'
                "<w:drawing/></w:p><w:p><w:pict/></w:p></w:body>",
            )
        self.assertEqual(extract("q.doc", doc.getvalue()), "看图回答[pic]\n[pic]")

    def test_inline_answers_and_lost_list_markers(self):
        rows = parse(
            "单选题\n1. 颜色（ A）是什么？\nA、红 B、白\n"
            "形状是（  B  ）。\n方\t\tB. 圆\nC. 三角 D. 其他\n"
            "（讲）3. 方向（C）\nA. 东 B. 西 C. 南 D. 北\n"
            "多选题\n(讲)1. 指定项（ A B D）\nA. 甲 B. 乙 C. 丙 D. 丁\n"
            "判断题\n5. 一样吗 (  A   )\nA. 对\nB. 错\n6. 不同吗（ 错 ）\n"
            "填空题\n1. 动物（animal）包括（ 猫 ）和（ 狗 ）。"
        )
        self.assertEqual(
            [q["answer"] for q in rows], ["A", "B", "C", "ABD", "A", "B", "猫；狗"]
        )
        self.assertTrue(all("（  ）" in q["stem"] for q in rows))
        self.assertEqual(rows[1]["options"], ["方", "圆", "三角", "其他"])
        self.assertNotIn("A. 对", rows[4]["stem"])
        self.assertIn("animal", rows[-1]["stem"])
        self.assertNotIn("猫", rows[-1]["stem"])

    def test_answer_line_is_not_a_new_unnumbered_question(self):
        rows = parse("选择题\n1. 术语（ABC）指的是？\nA. 甲 B. 乙\n答案：（B）")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["answer"], "B")
        self.assertIn("ABC", rows[0]["stem"])

    def test_numbered_answer_points_do_not_consume_later_sections(self):
        rows = parse(
            "简答题\n说明理由。（5分）\n参考答案：1. 甲\n2. 乙\n3. 丙\n"
            "24. 将结果写在横线处\n1. ____ ② ____\n参考答案：甲、乙\n"
            "5. 实验操作题\n25. 执行并记录。\n参考答案：成功\n"
            "六、案例分析题\n26. 看图分析\n[pic]\n（1）谁？\n（2）何时？\n"
            "名词解释\n27. 术语\n材料题\n28. 读材料\n连线题\n29. 配对"
        )
        self.assertEqual(
            [q["kind"] for q in rows],
            [
                "简答题",
                "简答题",
                "实验操作题",
                "案例分析题",
                "名词解释题",
                "材料分析题",
                "匹配题",
            ],
        )
        self.assertEqual(rows[0]["answer"], "1. 甲\n2. 乙\n3. 丙")
        self.assertIn("②", rows[1]["stem"])
        self.assertEqual(rows[2]["answer"], "成功")
        self.assertIn("（2）何时？", rows[3]["stem"])
        self.assertIn("[pic]", rows[3]["stem"])

    def test_tolerant_text_import_reports_raw_kind_and_skips_invalid(self):
        errors = []
        text = (
            "一、简答题\n1. 测试题\n二、绘图题\n2. 不应出现在诊断中的题干\n"
            "三、单项选择题\n3. 缺选项\n4. 【排序题】排序\n5. 选出颜色\nA. 红 B. 蓝\n"
        )
        rows = parse(text, on_invalid=lambda *v: errors.append(v))
        self.assertEqual([q["stem"] for q in rows], ["测试题", "选出颜色"])
        self.assertEqual(
            errors,
            [
                (2, "绘图题", "不支持的题型"),
                (3, "单项选择题", "选项不足"),
                (4, "排序题", "不支持的题型"),
            ],
        )
        with self.assertRaises(ValueError):
            parse(text)

    def test_tolerant_table_import_preserves_other_rows(self):
        wb = Workbook()
        wb.active.append(["题型", "题目"])
        wb.active.append(["材料分析题", "甲"])
        wb.active.append(["作图题", "乙"])
        wb.active.append(["匹配题", "丙"])
        doc = io.BytesIO()
        wb.save(doc)
        errors = []
        rows = extract("q.xlsx", doc.getvalue(), on_invalid=lambda *v: errors.append(v))
        self.assertEqual([q["stem"] for q in rows], ["甲", "丙"])
        self.assertEqual(errors, [(2, "作图题", "不支持的题型")])
