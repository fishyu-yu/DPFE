import csv
import json
import re
import shutil
import sqlite3
import subprocess
import tempfile
import unittest
from contextlib import closing, contextmanager
from io import BytesIO, StringIO
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from fastapi import HTTPException
from openpyxl import load_workbook
from PIL import Image
from pypdf import PdfReader

from backend import course_files
from backend.course_files import render, safe_name, supplement_format
from backend.course_pdf import Box, Supplement
from backend.questions import Question, extract


class CourseDownloadTests(unittest.TestCase):
    @contextmanager
    def db(self):
        with closing(sqlite3.connect(self.path)) as connection, connection:
            connection.row_factory = sqlite3.Row
            yield connection

    def setUp(self):
        root = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(root) / "study.db"
        self.actor = {"id": "owner"}
        with self.db() as connection:
            connection.executescript("""
                CREATE TABLE courses(id TEXT, owner TEXT, body TEXT);
                CREATE TABLE course_files(course TEXT, id TEXT, filename TEXT, data BLOB);
                INSERT INTO courses VALUES('bank', 'owner', NULL);
                INSERT INTO course_files VALUES('bank', 'source', 'test.txt', X'4142');
            """)
        self.update_body("原题")

        def accessible(connection, user, cid):
            course = connection.execute(
                "SELECT body FROM courses WHERE id=? AND owner=?", (cid, user)
            ).fetchone()
            if not course:
                raise HTTPException(404, "未找到题库")
            return course

        def viewer():
            return self.actor

        router = course_files.routes(self.db, viewer, accessible)
        download = next(
            route for route in router.routes if route.name == "download"
        ).endpoint
        self.get = lambda: download("bank", "ai", viewer()).body.decode()
        self.spy = self.enterContext(patch.object(course_files, "render", wraps=render))

    def update_body(self, stem):
        body = {"name": "高数", "questions": [{"kind": "计算题", "stem": stem}]}
        with self.db() as connection:
            connection.execute("UPDATE courses SET body=?", (json.dumps(body),))

    def test_repeat_download(self):
        first = self.get()
        second = self.get()
        self.assertIn("原题", first)
        self.assertEqual(second, first)
        self.spy.assert_called_once()

    def test_body_change(self):
        self.assertIn("原题", self.get())
        self.update_body("新题")
        response = self.get()
        self.assertIn("新题", response)
        self.assertNotIn("原题", response)
        self.assertEqual(self.spy.call_count, 2)

    def test_cached_download_requires_access(self):
        self.assertIn("原题", self.get())
        self.actor = {"id": "peer"}
        with self.assertRaises(HTTPException) as denied:
            self.get()
        self.assertEqual(denied.exception.status_code, 404)
        self.assertEqual(denied.exception.detail, "未找到题库")
        self.spy.assert_called_once()


class CourseFilesTests(unittest.TestCase):
    def test_formats(self):
        question = Question(
            stem="=1+1",
            kind="多选题",
            options=["甲", "乙", "丙", "丁", "戊"],
            answer="AE",
            material="材料<&>",
            explanation="解析正文",
            source="AI 生成",
            ai_explanation=True,
        ).model_dump()
        body = dict(name="测试", questions=[question])
        for extension in ("txt", "md", "json", "csv", "xlsx", "docx", "pdf"):
            with self.subTest(extension=extension):
                self.assertEqual(supplement_format([dict(format=extension)]), extension)
                raw = render(body, extension)
                if extension == "xlsx":
                    workbook = load_workbook(BytesIO(raw))
                    self.assertEqual(workbook.active["E2"].data_type, "s")
                    self.assertEqual(workbook.active["E2"].value, "=1+1")
                    text = str(list(workbook.active.values))
                elif extension == "csv":
                    header, row = csv.reader(StringIO(raw.decode("utf-8-sig")))
                    self.assertEqual(len(header), len(row))
                    self.assertEqual(row[header.index("题目")], "'=1+1")
                    text = str(row)
                elif extension == "docx":
                    text = extract("test.docx", raw)
                    self.assertIn("材料<&>", text)
                elif extension == "pdf":
                    text = PdfReader(BytesIO(raw)).pages[0].extract_text()
                else:
                    text = raw.decode()
                    if extension == "json":
                        self.assertEqual(json.loads(text), body)
                for word in ("AE", "戊", "解析正文", "AI 生成"):
                    self.assertIn(word, text)
                if extension in ("xlsx", "docx"):
                    with ZipFile(BytesIO(raw)) as archive:
                        self.assertNotIn("vba", str(archive.namelist()).lower())
        for extension in ("jpeg", "png", "unknown"):
            self.assertEqual(supplement_format([dict(format=extension)]), "pdf")
        self.assertNotRegex(safe_name("../x\r\n:bad", "txt"), r"[/\r\n:]")
        self.assertEqual(safe_name("CON", "csv"), "_CON.csv")
        body["questions"] *= 20
        pages = PdfReader(BytesIO(render(body, "pdf"))).pages
        self.assertGreater(len(pages), 1)
        self.assertIn("20 多选题", pages[-1].extract_text())


FORMULAS = (
    r"$\lim_{x\to0}\frac{\sin x}{x}=1$",
    r"$\lim_{x\to\infty}(1+\frac1x)^x=e$",
    r"$\int_0^1x^2dx=\frac13$",
    r"$\int_{-\infty}^{+\infty}e^{-x^2}dx=\sqrt\pi$",
    r"$\sum_{n=1}^{\infty}\frac1{n^2}=\frac{\pi^2}6$",
    r"$\frac{dy}{dx}+x^2y=0,\ y|_{x=0}=1$",
    r"$f(x)=\begin{cases}x^2,&x\ge0\\-x,&x<0\end{cases}$",
    r"$\begin{pmatrix}1&2\\3&4\end{pmatrix}$",
    r"$\sqrt[3]{\frac{250}{\pi}}$",
    r"$\Phi(x)=\int_0^x\sin2t\,dt$",
    r"$a_{n+1}=a_n+\frac1{n(n+1)}$",
    r"$\forall\varepsilon>0,\exists\delta>0$",
    r"\sin^2x+\cos^2x=1",
    "x²+xⁿ、aₙ、∛8、a∼b",
    r"$\frac12mv_0^2$ m/s²、Ω、℃、μF、E_k、v₀、F₁",
    r"$\mathrm{H_2SO_4}$、H₂SO₄、CaCO₃、mol/L",
    r"$\mathrm{SO_4^{2-}}$、SO₄²⁻、Fe³⁺",
    r"$\mathrm{CaCO_3\to CaO+CO_2\uparrow}$",
    r"$^{14}_{6}\mathrm{C}$、¹⁴₆C",
    r"$\ce{CaCO3 -> CaO + CO2 ^}$、$\ce{SO4^2-}$、⇌、↓",
)


def formula_bank():
    return dict(
        name=r"跨学科练习 $x_0^2$",
        description=r"说明：\lim_{x\to 0}\frac{\sin x}{x}，已知 \frac{dy}{dx}。",
        questions=[
            dict(
                kind="计算题",
                chapter=r"数学 $\Phi$" if index < 12 else r"科学 $\Omega$",
                directions=r"化简 \(\frac{1}{\sqrt{2}}\)" if not index else "",
                material="```python\nprice = $x_1 ^ 2\n```" if not index else "",
                stem="求解：" + expression,
                options=[expression, r"$\frac12$"],
                answer=expression,
                explanation=expression,
                pitfall=r"注意 \[\left|\frac{a}{b}\right|\Rightarrow b\ne0\]"
                if not index
                else "",
            )
            for index, expression in enumerate(FORMULAS)
        ],
    )


class FormulaPDFTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.document = Supplement()
        cls.document.layout(formula_bank())
        cls.raw = cls.document.output()
        cls.reader = PdfReader(BytesIO(cls.raw))
        cls.text = "\n".join(page.extract_text() for page in cls.reader.pages)

    def test_cross_subject_text_layer(self):
        self.assertIn("price = $x_1 ^ 2", self.text)
        clean = self.text.replace("price = $x_1 ^ 2", "")
        self.assertNotRegex(
            clean, r"\[U\+|\\|begin\(|frac|Phi|Rightarrow|\^|_|\$|&|未识别|生僻|�"
        )
        for char in "ΦΩ∑∫π∞∀∃ϵδ∼≥√↑↓⇌→":
            self.assertGreaterEqual(clean.count(char), 4, char)
        for phrase in ("250", "sin", "cos", "lim", "⇒", "℃", "mol/L"):
            self.assertIn(phrase, clean)
        self.assertNotRegex(self.reader.metadata.title, r"\$|\^|_")
        for rows in self.document.pages:
            self.assertLessEqual(
                sum(row.height for row in rows), self.document.capacity
            )
            for row in rows:
                for field in (row.text, row.right):
                    if isinstance(field, Box):
                        self.assertLessEqual(field.width, self.document.width)
                        self.assertLessEqual(field.height, row.height)

    def test_geometry(self):
        def positions(box, left=0, base=0):
            if box.text:
                yield box.text, (left, base, box.size)
            for offset, shift, child in box.parts:
                yield from positions(child, left + offset, base + shift)

        def layout(source):
            (row,) = self.document.block("stem", source)
            return dict(positions(row.text))

        for source in (r"$x_1^2$", "x₁²", "x_1^2"):
            parts = layout(source)
            self.assertLess(parts["2"][1], parts["x"][1])
            self.assertGreater(parts["1"][1], parts["x"][1])
            self.assertEqual(parts["1"][0], parts["2"][0])
            self.assertLess(parts["1"][2], parts["x"][2])
        for source in (r"$\frac12$", r"\dfrac{1}{2}", r"\(\tfrac12\)"):
            parts = layout(source)
            self.assertAlmostEqual(parts["1"][0], parts["2"][0])
            self.assertLess(parts["1"][1], parts["2"][1])
        root = layout(r"$\sqrt[3]{\frac{1}{\frac{2}{4}}}$")
        self.assertLess(root["3"][1], root["√"][1])
        self.assertLess(root["2"][1], root["4"][1])
        for env in ("matrix", "bmatrix", "pmatrix", "aligned", "cases"):
            grid = layout(r"\begin{" + env + r"}1&2\\3&4\end{" + env + "}")
            self.assertLess(grid["1"][1], grid["3"][1])
            self.assertEqual(grid["1"][0], grid["3"][0])
            self.assertEqual(grid["1"][1], grid["2"][1])

    def test_pdf_baselines_and_rules(self):
        raw = render(
            dict(
                name="算式",
                questions=[dict(kind="题", stem=r"$\frac{p}{q}+z_k^j=\sqrt7$")],
            ),
            "pdf",
        )
        page = PdfReader(BytesIO(raw)).pages[0]
        positions = {}

        def visit(text, transform, matrix, font, size):
            if text.strip():
                positions[text.strip()] = (*matrix[4:], size)

        page.extract_text(visitor_text=visit)
        numerator, denominator = positions["p"], positions["q"]
        self.assertAlmostEqual(numerator[0], denominator[0], delta=1)
        self.assertGreater(positions["j"][1], positions["z"][1])
        self.assertLess(positions["k"][1], positions["z"][1])
        self.assertLess(positions["k"][2], positions["z"][2])
        rules = []
        for coords, operator in page.get_contents().operations:
            if operator == b"m":
                start, level = coords
            elif operator == b"l" and coords[1] == level:
                rules.append((start, level, coords[0]))
        self.assertTrue(
            any(
                start < numerator[0] < end and denominator[1] < level < numerator[1]
                for start, level, end in rules
            )
        )
        self.assertTrue(
            any(
                start < positions["7"][0] < end and level > positions["7"][1]
                for start, level, end in rules
            )
        )

    def test_symbols_accents_and_escapes(self):
        source = (
            r"$\phi\varphi\epsilon\varepsilon\xi\zeta\kappa\nu\rho\tau\upsilon\chi\psi\Gamma\Theta\Lambda\Xi\Pi\Phi\Psi$"
            r"$\to\Rightarrow\iff\forall\exists\cup\cap\subset\subseteq\nsubset\emptyset\equiv\propto\perp\parallel\angle\triangle\degree\prime\cdot\times\div\pm\mp\le\ge\ne\approx\sim\in\notin\infty\partial\nabla\sum\prod\int\iint\oint$"
            r"$\left\{\vec{v}\hat{x}\bar{y}\dot{z}\overline{AB}\right\}\quad\mathbb{RZNQC}\qquad\text{单位}\;\mathbf{B}\,\mathit{V}\pmod{7}\%\$\{\}$"
            r" **$x^2$** + $y$"
        )
        text = "".join(row.text.plain() for row in self.document.block("stem", source))
        for phrase in (
            "φϕεϵξζκνρτυχψΓΘΛΞΠΦΨ",
            "→⇒⇔∀∃∪∩⊂⊆⊄∅≡∝⊥∥∠△°′·×÷±∓≤≥≠≈∼∈∉∞∂∇∑∏∫∬∮",
            "{vxyzAB}",
            "ℝℤℕℚℂ",
            "单位BV",
            "(mod 7)%${}",
            "x2 + y",
        ):
            self.assertIn(phrase, text)

    def test_code_fallback_and_display(self):
        content = (
            r"文件 file_name.txt、user_id，https://example.org/a_b?x=1 与 `a_b^2 $x$`"
            + "\n"
            r"| 数学 | 记号 |"
            + "\n|---|---|\n"
            + r"| $\unknown{\frac12}$ | $\missing$ |"
            + "\n"
            r"前文$$\frac12$$后文"
            + "\n\\[\n"
            + r"\begin{aligned}a&=b\\"
            + "\n"
            + r"c&=d\end{aligned}"
            + "\n\\]"
        )
        rows = list(self.document.block("analysis", content))
        text = "\n".join(row.text.plain() for row in rows)
        for phrase in (
            "file_name.txt",
            "user_id",
            "https://example.org/a_b?x=1",
            "a_b^2 $x$",
            "12",
            "未识别符号",
        ):
            self.assertIn(phrase, text)
        self.assertNotRegex(text, r"unknown|missing|\\|\||---|\$\$|&")
        displays = [row for row in rows if row.display]
        self.assertEqual(len(displays), 2)
        for row in displays:
            self.assertGreater(row.text.parts[0][0], 100)
            self.assertGreater(row.height, row.text.height + 8)
        long = list(self.document.block("answer", "$" + r"\frac12+" * 120 + "x$"))
        self.assertGreater(len(long), 2)
        self.assertTrue(all(row.text.width <= self.document.width for row in long))


class SupplementPDFTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        question = dict(
            kind="单选题",
            stem="**极限与连续性**：Which statement is correct? 🧠\n"
            "```python\ndef square(value):\n    return value ** 2\n```",
            options=["甲", "乙", "丙", "丁"],
            answer="B",
            explanation=r"计算 $\sqrt{9} + \frac{1}{2} \leq 4$。",
            pitfall="注意取值范围。",
            ai_explanation=True,
        )
        cls.body = dict(
            name="高等数学期末复习",
            description="中英文与代码",
            questions=[
                dict(
                    question,
                    chapter=f"单元 {index:02d}",
                    material=f"材料编号 {index:02d}",
                )
                for index in range(1, 34)
            ],
        )
        cls.raw = render(cls.body, "pdf")
        cls.reader = PdfReader(BytesIO(cls.raw))
        cls.pages = [page.extract_text() for page in cls.reader.pages]

    def test_embedded_subsets_and_unicode(self):
        self.assertEqual(self.reader.metadata.title, "高等数学期末复习 · AI 补充版")
        self.assertEqual(self.reader.root_object["/Lang"], "zh-CN")
        checked = set()
        for page in self.reader.pages:
            fonts = page["/Resources"]["/Font"]
            self.assertTrue(fonts)
            for reference in fonts.values():
                if reference.idnum in checked:
                    continue
                checked.add(reference.idnum)
                font = reference.get_object()
                self.assertRegex(font["/BaseFont"], r"^/[A-Z]{6}\+")
                self.assertEqual(font["/Encoding"], "/Identity-H")
                self.assertIn(b"beginbfchar", font["/ToUnicode"].get_data())
                descendant = font["/DescendantFonts"][0].get_object()
                data = descendant["/FontDescriptor"]["/FontFile2"].get_data()
                self.assertTrue(data.startswith(b"\x00\x01\x00\x00"))
                self.assertLess(len(data), 500_000)
        self.assertEqual(len(checked), 3)
        text = "\n".join(self.pages)
        for phrase in (
            "极限与连续性：Which statement is correct? [表情]",
            "def square(value):\n    return value ** 2",
            "A 甲 B 乙",
            "√9",
            "≤ 4",
            "易错点 注意取值范围。",
            "解析 · AI 生成",
        ):
            self.assertIn(phrase, text)
        self.assertNotRegex(text, r"[\x00�]|```|\\frac|\*\*极限|\(1\)/\(2\)|\[U\+")

    def test_contents_and_whole_questions(self):
        first = next(
            index for index, page in enumerate(self.pages) if "材料编号" in page
        )
        self.assertGreaterEqual(first, 2)
        directory = "\n".join(self.pages[:first])
        for index in range(1, 34):
            entry = re.search(rf"单元 {index:02d}\s+(\d+)", directory)
            self.assertIsNotNone(entry)
            page = self.pages[int(entry[1]) - 1]
            self.assertIn(f"单元 {index:02d}\n{index} 单选题", page)
            self.assertIn(f"材料编号 {index:02d}", page)
        for number, page in enumerate(self.pages, 1):
            self.assertIn(f"第 {number} / {len(self.pages)} 页", page)
            self.assertEqual(page.count("材料编号"), page.count("来源："))

    def test_long_question_no_chapter(self):
        identifier = "LongName_" * 120
        question = dict(
            kind="编程题",
            stem="开头\n```\n" + identifier + "\n```\n结尾",
            material="这是一段很长的中文材料。" * 280,
            chapter="综合练习",
        )
        body = dict(name="长题", questions=[question])
        pages = PdfReader(BytesIO(render(body, "pdf"))).pages
        self.assertGreater(len(pages), 2)
        text = "".join(page.extract_text() for page in pages)
        self.assertNotIn("目录", text)
        self.assertNotIn("综合练习", text)
        self.assertEqual(text.count("这是一段".replace("这是一段", "这")), 280)
        self.assertIn(identifier, text.replace("\n", ""))
        self.assertIn("结尾", text)
        self.assertIn("解析 待补充", text)

    @unittest.skipUnless(
        shutil.which("pdftoppm") and shutil.which("pdftotext"), "需要 Poppler"
    )
    def test_poppler_renders_body_text(self):
        number = str(
            next(
                index for index, page in enumerate(self.pages, 1) if "材料编号" in page
            )
        )
        args = ["-f", number, "-l", number]
        text = subprocess.check_output(["pdftotext", *args, "-", "-"], input=self.raw)
        self.assertIn("极限与连续性：Which statement is correct?", text.decode())
        png = subprocess.check_output(
            ["pdftoppm", *args, "-singlefile", "-r", "72", "-png", "-"], input=self.raw
        )
        image = Image.open(BytesIO(png)).convert("L")
        body = image.crop((95, 100, 545, 720))
        self.assertGreater(sum(body.histogram()[:100]), 1000)
