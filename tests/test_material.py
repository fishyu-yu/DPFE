from io import BytesIO
from unittest import TestCase

from openpyxl import Workbook

from backend.questions import KINDS, Question, extract, parse


class MaterialTests(TestCase):
    def test_every_kind_keeps_only_its_own_shared_material(self):
        for kind in KINDS:
            with self.subTest(kind=kind):
                options = "\nA. 甲 B. 乙" if kind in KINDS[:2] else ""
                questions = parse(f"""{kind}
作答说明：请认真阅读
材料：第一段
第二段
1. 问题：第一问？{options}
2. 第二问？{options}
【材料】另一篇
3. 第三问？{options}
简答题
4. 独立题？""")
                self.assertEqual(
                    [q["kind"] for q in questions], [kind] * 3 + ["简答题"]
                )
                self.assertEqual(
                    [q["stem"] for q in questions],
                    ["第一问？", "第二问？", "第三问？", "独立题？"],
                )
                self.assertEqual(
                    [q["material"] for q in questions],
                    ["第一段\n第二段"] * 2 + ["另一篇", ""],
                )
                self.assertEqual(
                    [q["directions"] for q in questions], ["请认真阅读"] * 3 + [""]
                )

    def test_spreadsheet_roundtrip(self):
        wb = Workbook()
        wb.active.append(["题型", "题目", "作答说明", "材料", "答案"])
        wb.active.append(["填空题", "填入___", "仅填数字", "共三人", "3"])
        out = BytesIO()
        wb.save(out)
        (q,) = extract("test.xlsx", out.getvalue())
        self.assertEqual(q, Question.model_validate(q).model_dump())
        self.assertEqual(
            (q["stem"], q["directions"], q["material"], q["answer"]),
            ("填入___", "仅填数字", "共三人", "3"),
        )

    def test_english_material_and_wrapped_prompt(self):
        rows = parse("""Reading Comprehension
Directions: Choose one.
Passage A
A short story.
Who was
the author?
A. Ben B. Jen
Which year?
A. 1991 B. 1992
Translation
Directions: Translate.
1. I like
to swim.
A. 游泳 B. 散步""")
        self.assertEqual([q["material"] for q in rows], ["A short story."] * 2 + [""])
        self.assertEqual(rows[0]["stem"], "Who was\nthe author?")
        self.assertIn("I like", rows[2]["stem"])
        self.assertNotIn("Translate", rows[2]["stem"])

    def test_writing_and_listening(self):
        essay, listen = parse("""Writing
Directions: Use 80 words.
Situation: Your friend is ill. Write a letter.
Listening
Instructions: Listen once.
Transcript: The flight lands in Paris.
1. Where?
A. Paris B. Rome""")
        self.assertEqual(essay["stem"], "Write a letter.")
        self.assertEqual(essay["material"], "Situation: Your friend is ill.")
        self.assertIn("80 words", essay["directions"])
        self.assertEqual(listen["material"], "The flight lands in Paris.")
        self.assertEqual(listen["stem"], "1. Where?")
        self.assertIn("Listen once", listen["directions"])

    def test_explicit_fields_in_structured_or_numbered_question(self):
        row = Question(stem="Why?", material="Directions: Explain.\nThe article.")
        self.assertEqual(
            (row.directions, row.material), ("Directions: Explain.", "The article.")
        )
        (row,) = parse(
            "材料分析题\n1. 材料：在某个城市\n问题：发生了什么？\n答案：下雨了"
        )
        self.assertEqual(
            (row["material"], row["stem"], row["answer"]),
            ("在某个城市", "发生了什么？", "下雨了"),
        )
