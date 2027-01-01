import csv
import json
import re
import shutil
import subprocess
import unittest
from io import BytesIO, StringIO
from zipfile import ZipFile

from openpyxl import load_workbook
from PIL import Image
from pypdf import PdfReader

from backend.course_files import render, safe_name, supplement_format
from backend.questions import Question, extract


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
        self.assertEqual(len(checked), 2)
        text = "\n".join(self.pages)
        for phrase in (
            "极限与连续性：Which statement is correct? [表情]",
            "def square(value):\n    return value ** 2",
            "A 甲 B 乙",
            "√(9) + (1)/(2) ≤ 4",
            "易错点 注意取值范围。",
            "解析 · AI 生成",
        ):
            self.assertIn(phrase, text)
        self.assertNotRegex(text, r"[\x00�]|```|\\frac|\*\*极限")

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
