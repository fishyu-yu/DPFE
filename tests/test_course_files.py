import csv
import json
import unittest
from io import BytesIO, StringIO
from zipfile import ZipFile

from openpyxl import load_workbook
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
        self.assertTrue(any("20. " in page.extract_text() for page in pages))
