import unittest
from io import BytesIO
from threading import Lock

from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from backend.import_document import Document
from backend.pdf_math import Equation, Run, _lines
from backend.questions import extract, parse


def worksheet():
    writer = PdfWriter()
    page = writer.add_blank_page(400, 400)
    cmap = DecodedStreamObject()
    cmap.set_data(
        b"4 beginbfchar\n<01> <89E3>\n<02> <7B54>\n<03> <9898>\n<04> <F02B>\nendbfchar"
    )
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Test+SymbolMT"),
            NameObject("/Encoding"): NameObject("/WinAnsiEncoding"),
            NameObject("/ToUnicode"): cmap,
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F"): font})}
    )
    stream = DecodedStreamObject()
    # The number and the numerator are painted right-to-left inside clips.
    stream.set_data(b"""1 0 0 -1 0 400 cm
BT /F 14 Tf 1 0 0 -1 20 30 Tm <010203> Tj ET
q 20 60 16 16 re W* n
BT /F 12 Tf 1 0 0 -1 30 72 Tm (.) Tj ET
BT /F 12 Tf 1 0 0 -1 22 72 Tm (1) Tj ET Q
q 40 50 60 34 re W* n
45 67 m 85 67 l S
BT /F 12 Tf 1 0 0 -1 74 63 Tm (1) Tj ET
BT /F 12 Tf 1 0 0 -1 65 63 Tm <04> Tj ET
BT /F 7 Tf 1 0 0 -1 57 58 Tm (2) Tj ET
BT /F 12 Tf 1 0 0 -1 50 63 Tm (x) Tj ET
BT /F 12 Tf 1 0 0 -1 60 80 Tm (x) Tj ET Q
q 140 60 16 16 re W* n
BT /F 12 Tf 1 0 0 -1 150 72 Tm (.) Tj ET
BT /F 12 Tf 1 0 0 -1 142 72 Tm (2) Tj ET Q
BT /F 12 Tf 1 0 0 -1 160 72 Tm (abc) Tj ET""")
    page[NameObject("/Contents")] = stream
    writer.add_blank_page(400, 400)
    pdf = BytesIO()
    writer.write(pdf)
    return pdf.getvalue()


class MathPDFTests(unittest.TestCase):
    def test_pdf_reorders_clipped_glyphs_and_same_line_numbers(self):
        raw = worksheet()
        for layout in (False, True):
            text = extract("test.pdf", raw, layout=layout)
            self.assertEqual(text.strip(), "解答题\n1.$\\frac{x^{2}+1}{x}$\n2.abc")
        doc = Document("test.pdf", None)
        doc.read(raw, Lock())
        self.assertEqual(doc.report()["kinds"], {"计算题": 2})
        self.assertEqual(doc.warnings, [])

    def test_subquestions_keep_original_number_and_chapter(self):
        doc = Document("review.txt", None)
        doc.read(
            (
                "一、简单计算题\n1.(1)求极限 $\\lim_{x\\to 1}x$ (2)求导 $f(1)$\n"
                "（3）若 $y=x$，求 $dy$\n2.(1)已知参数方程，求导(2)计算积分\n"
                "二、解答题\n1.计算定积分 $\\int_0^1 xdx$\n2.求微分方程的通解"
            ).encode(),
            Lock(),
        )
        self.assertEqual(doc.report()["pageCount"], 4)
        self.assertEqual(doc.report()["kinds"], {"计算题": 7})
        self.assertEqual([q["groupOrder"] for q in doc.rows], [1, 2, 3, 1, 2, 0, 0])
        self.assertEqual(doc.rows[0]["groupId"], doc.rows[2]["groupId"])
        self.assertNotEqual(doc.rows[2]["groupId"], doc.rows[3]["groupId"])
        self.assertEqual(doc.rows[1]["stem"], "求导 $f(1)$")
        self.assertEqual(doc.rows[3]["material"], "原卷第 2 题")
        self.assertEqual(doc.rows[5]["chapter"], "二、解答题")
        self.assertTrue(
            all(not q["answer"] and q["source"] == "待补充" for q in doc.rows)
        )

    def test_ai_keeps_the_title_with_the_first_section(self):
        doc = Document("review.txt", True)
        chunks = doc.read(
            "数学复习题\n简单计算题\n1.求导\n解答题\n1.求积分".encode(), Lock()
        )
        self.assertEqual(
            [c["text"] for c in chunks],
            ["数学复习题\n简单计算题\n1.求导", "解答题\n1.求积分"],
        )
        self.assertEqual(doc.warnings, [])

    def test_keep_shared_prompt_answers_and_nonconsecutive_markers(self):
        rows = parse(
            "计算题\n1.已知 $a=1$，(1)求a (2)求b\n"
            "2.(1)求甲 (2)求乙\n参考答案：(1)一 (2)二\n"
            "3.(1)求甲 (3)求乙\n4.(1)求甲 (2)求乙\n解析：略"
        )
        self.assertEqual(len(rows), 4)
        self.assertEqual(rows[1]["answer"], "(1)一 (2)二")
        self.assertTrue(all(not q["groupId"] for q in rows))

    def test_floating_diagram_labels_do_not_join_the_last_formula(self):
        text = _lines(
            [
                Run(0, 10, 12, "1.求面积"),
                Run(0, 100, 12, "2.求导"),
                Run(0, 130, 12, "3.求导"),
                Equation(126, [Run(40, 130, 12, "u")]),
                Equation(40, [Run(50, 42, 18, "z")]),
                Equation(115, [Run(40, 123, 18, "s")]),
            ]
        )
        self.assertEqual(text, "1.求面积\n[pic]\n2.求导\n3.求导$u$")

    def test_operator_limits_and_fractional_evaluation_point(self):
        limit = Equation(
            20,
            [
                Run(9, 27, 7, "x"),
                Run(10, 20, 12, "\\lim "),
                Run(14, 27, 7, "\\to "),
                Run(20, 27, 7, "0"),
                Run(30, 20, 12, "x"),
            ],
        )
        self.assertEqual(limit.tex(), r"\lim_{x\to 0}x")
        integral = Equation(
            20,
            [
                Run(0, 24, 18, "\\int "),
                Run(4, 27, 7, "-"),
                Run(5, 11, 7, "1"),
                Run(8, 27, 7, "2"),
                Run(12, 20, 12, "dx"),
            ],
        )
        self.assertEqual(integral.tex(), r"\int _{-2}^{1}dx")
        derivative = Equation(
            20,
            [
                Run(1, 12, 12, "dy"),
                Run(1, 28, 12, "dx"),
                Run(17, 32, 7, "t="),
                Run(24, 28, 7, "\\pi "),
                Run(24, 37, 7, "4"),
            ],
            [(0, 14, 17), (23, 29, 30)],
            15,
        )
        self.assertEqual(
            derivative.tex(), r"\left.\frac{dy}{dx}\right|_{t=\frac{\pi}{4}}"
        )
        cases = Equation(
            20,
            [
                Run(0, 20, 12, "\uf0ed"),
                Run(10, 11, 12, "x=t"),
                Run(10, 28, 12, "y=t"),
                Run(30, 23, 7, "2"),
            ],
        )
        self.assertEqual(cases.tex(), r"\begin{cases}x=t\\y=t^{2}\end{cases}")
