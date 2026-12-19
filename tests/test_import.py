import json
import os
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

scratch = tempfile.TemporaryDirectory()
os.environ.update(
    DATA_DIR=scratch.name,
    INVITE_CODE="",
    AI_KEY="",
    COOKIE_SECURE="0",
)
from backend import main
from backend.questions import InvalidQuestions, Question, parse


class ImportTests(unittest.TestCase):
    def setUp(self):
        self.c = TestClient(main.app, headers={"x-study": "1"})
        self.c.get("/api/home")

    def upload(self, name, data, query=""):
        return self.c.post("/api/import" + query, files={"file": (name, data)})

    def test_normalization(self):
        q = Question(
            stem="1+1=?",
            kind="单项选择题",
            options=["A. 1", "B. 2", "C. 3", "D. 4"],
            answer="B。",
        )
        self.assertEqual(
            (q.kind, q.options, q.answer),
            ("单选题", ["1", "2", "3", "4"], "B"),
        )
        q = Question(stem="命题", kind="判断", answer="✓")
        self.assertEqual(
            (q.kind, q.options, q.answer), ("判断题", ["正确", "错误"], "A")
        )
        self.assertEqual(
            Question(stem="命题", kind="判断题", answer="错误。").answer, "B"
        )
        q = Question(
            stem="多选",
            kind="多项选择题",
            options=["（A）甲", "B、乙", "C：丙"],
            answer="a、c",
        )
        self.assertEqual(
            (q.kind, q.options, q.answer), ("多选题", ["甲", "乙", "丙"], "AC")
        )
        self.assertEqual(Question(stem="填", kind="填空题", answer="2。").answer, "2")

    def test_parse_sections_and_answers(self):
        qs = parse(
            "第一部分：基础题\n一．选择题\n1. 极限值？\nA. 1\nB. 2\nC. 3\nD. 4\n答案：B。\n"
            "二．判断题\n1. 连续一定可导。（　）\n解析：连续不一定可导。答案：×。\n"
            "三．填空题\n1. 计算 1+1=___。\n答案：2。"
        )
        self.assertEqual(
            [q["chapter"] for q in qs],
            ["一．选择题", "二．判断题", "三．填空题"],
        )
        self.assertEqual([q["kind"] for q in qs], ["单选题", "判断题", "填空题"])
        self.assertEqual([q["answer"] for q in qs], ["B", "B", "2"])
        self.assertEqual(qs[0]["options"], ["1", "2", "3", "4"])
        self.assertEqual(qs[1]["options"], ["正确", "错误"])
        self.assertIn("连续不一定可导", qs[1]["explanation"])

    def test_missing_options_is_explained(self):
        with self.assertRaisesRegex(InvalidQuestions, "AI 识别"):
            parse("1. 下列函数极限中，（　）的值不为 0。\n解答过程……\n答案：A。")
        r = self.upload(
            "q.txt",
            "1. 下列函数极限中，（　）的值不为 0。\n解答过程……\n答案：A。".encode(),
        )
        self.assertEqual(r.status_code, 422)
        self.assertIn("AI 识别", r.json()["detail"])

    def test_json_import_cleans_ai_output_and_reports_item(self):
        rows = [
            {
                "stem": "1+1=?",
                "kind": "单选题",
                "options": ["A. 1", "B. 2"],
                "answer": "B。",
                "source": "AI 生成",
            }
        ]
        r = self.upload("parse.json", json.dumps(rows).encode())
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()[0]["options"], ["1", "2"])
        self.assertEqual(r.json()[0]["answer"], "B")
        self.assertEqual(r.json()[0]["source"], "AI 生成")
        r = self.upload("parse.json", json.dumps({"questions": rows}).encode())
        self.assertEqual(r.status_code, 200)
        bad = rows + [{"stem": "缺选项", "kind": "单选题", "answer": "A"}]
        r = self.upload("parse.json", json.dumps(bad).encode())
        self.assertEqual(r.status_code, 422)
        self.assertIn("第 2 题", r.json()["detail"])
        self.assertIn("选项不足", r.json()["detail"])

    def test_ai_text_export_uses_layout_and_allows_long_documents(self):
        seen = {}

        def fake(name, raw, layout=False):
            seen["layout"] = layout
            return "题目文字" * 10000 if layout else "1. 题目\n答案：略"

        with patch.object(main, "extract", fake):
            r = self.upload("q.pdf", b"%PDF-fake", "?raw_text=true")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(seen["layout"])
        self.assertEqual(len(r.json()["text"]), 40000)
        with patch.object(main, "extract", fake):
            r = self.upload("q.pdf", b"%PDF-fake")
        self.assertEqual(r.status_code, 200)
        self.assertFalse(seen["layout"])
        with patch.object(main, "extract", lambda n, r, layout=False: "字" * 300001):
            r = self.upload("q.pdf", b"%PDF-fake", "?raw_text=true")
        self.assertEqual(r.status_code, 400)
        self.assertIn("30 万", r.json()["detail"])

    def test_parse_prompt_completes_options(self):
        cfg = dict(
            key="dummy-test-key", model="model", base="https://api.openai.com/v1"
        )
        self.assertTrue(self.c.post("/api/config", json=cfg).is_success)
        captured = {}

        def answer(request):
            captured["body"] = json.loads(request.content)
            return main.httpx.Response(
                200,
                text='data: {"choices":[{"delta":{"content":"[]"}}]}\n\ndata: [DONE]\n\n',
            )

        transport = main.httpx.MockTransport(answer)
        constructor = main.httpx.AsyncClient
        with patch.object(
            main.httpx,
            "AsyncClient",
            side_effect=lambda **k: constructor(transport=transport, **k),
        ):
            r = self.c.post("/api/ai/parse", json={"text": "1. 题目"})
        self.assertEqual(r.status_code, 200)
        prompt = captured["body"]["messages"][0]["content"]
        self.assertIn("JSON 数组", prompt)
        self.assertIn("补全 4 个", prompt)
        self.assertIn("AI 生成", prompt)
        self.assertIn("data:", r.text)
