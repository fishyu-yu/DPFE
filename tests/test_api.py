import io
import os
import tempfile
import unittest
from registration import verified
import zipfile
from unittest.mock import patch

from fastapi.testclient import TestClient
from openpyxl import Workbook

scratch = tempfile.TemporaryDirectory()
os.environ.update(
    DATA_DIR=scratch.name,
    ALLOW_GUEST="1",
    AI_KEY="",
    COOKIE_SECURE="0",
)
from backend import main
from backend.questions import parse, extract


class Tests(unittest.TestCase):
    def setUp(self):
        self.c = TestClient(main.app, headers={"x-study": "1"})
        self.c.post("/api/demo")
        self.home = self.c.get("/api/home").json()

    def post(self, path, **data):
        return self.c.post("/api/" + path, json=data)

    def test_state(self):
        self.assertEqual(self.home["state"]["runs"]["math"]["pos"], 5)
        data = dict(user=self.home["user"], version=0, state={"goal": 50})
        self.assertEqual(self.post("state", **data).status_code, 200)
        self.assertEqual(self.post("state", **data).status_code, 409)
        self.assertEqual(self.c.get("/api/home").json()["state"]["goal"], 50)
        self.assertEqual(
            TestClient(main.app).post("/api/state", json=data).status_code, 403
        )

    def test_accounts(self):
        login = dict(name="student", password="only-for-tests")
        self.assertEqual(self.post("auth/register", **login).status_code, 400)
        self.assertTrue(self.post("auth/register", **verified(main, login)).is_success)
        self.assertEqual(self.c.get("/api/home").json()["state"], {})
        self.post("auth/logout")
        self.assertTrue(self.c.get("/api/home").json()["local"])
        self.assertTrue(self.post("auth/login", **login).is_success)
        self.assertEqual(self.c.get("/api/home").json()["name"], "student")

    def test_bank(self):
        qs = parse(
            "1. 题目一\nA. 春\nB. 秋\n2. 题目二\nA. 甲\nB. 乙\n参考答案：\n1.B 2.A"
        )
        self.assertEqual([x["answer"] for x in qs], ["B", "A"])
        cid = self.post("course/new", name="练习", questions=qs).json()
        row = self.c.get("/api/course/" + cid).json()
        peer = TestClient(main.app, headers={"x-study": "1"})
        peer.post("/api/demo")
        url = "/api/course/" + cid
        self.assertEqual(peer.get(url).status_code, 404)
        self.assertTrue(peer.post("/api/join", json={"code": row["code"]}).is_success)
        self.assertEqual(peer.get(url).json()["count"], 2)
        self.assertEqual(peer.post(url, json=row).status_code, 403)
        self.assertEqual(peer.delete(url).status_code, 403)
        self.assertTrue(self.c.post(url, json=row).is_success)
        self.assertEqual(self.c.post(url, json=row).status_code, 409)

    def test_files(self):
        f = io.BytesIO()
        w = Workbook()
        w.active.append(["题目", "A", "B", "答案"])
        w.active.append(["一加一", "2", "1", "A"])
        w.save(f)
        self.assertEqual(extract("q.xlsx", f.getvalue())[0]["answer"], "A")
        f = io.BytesIO()
        with zipfile.ZipFile(f, "w") as z:
            z.writestr(
                "word/document.xml",
                "<body><p><t>1. 【判断题】示例</t></p><p><t>答案：正确</t></p></body>",
            )
        self.assertEqual(parse(extract("q.docx", f.getvalue()))[0]["answer"], "A")
        self.assertEqual(
            self.c.post(
                "/api/import", files={"file": ("q.pdf", b"not a pdf")}
            ).status_code,
            422,
        )

    def test_stream(self):
        self.assertFalse(self.post("ai/chat", messages=[]).is_success)
        self.assertNotIn("hosts", self.home["ai"])
        cfg = dict(key="dummy-test-key", model="model", base="https://localhost/v1")
        self.assertTrue(self.post("config", **cfg).is_success)
        for base in (
            "http://192.168.1.20:11434/v1",
            "https://api.moonshot.cn/v1",
        ):
            self.assertTrue(self.post("config", **{**cfg, "base": base}).is_success)
        for base in (
            "ftp://api.openai.com/v1",
            "https://user:pass@api.openai.com/v1",
            "api.openai.com/v1",
        ):
            self.assertEqual(
                self.post("config", **{**cfg, "base": base}).status_code, 400
            )
        cfg["base"] = "https://api.openai.com/v1"
        self.assertTrue(self.post("config", **cfg).is_success)
        self.assertNotIn(cfg["key"], self.c.get("/api/home").text)

        def answer(request):
            self.assertNotIn("PRIVATE_ANSWER", request.content.decode())
            return main.httpx.Response(
                200,
                text='data: {"choices":[{"delta":{"content":"测试通过"}}]}\n\ndata: [DONE]\n\n',
            )

        transport = main.httpx.MockTransport(answer)
        constructor = main.httpx.AsyncClient
        with patch.object(
            main.httpx,
            "AsyncClient",
            side_effect=lambda **k: constructor(transport=transport, **k),
        ):
            self.assertIn(
                "测试通过",
                self.post(
                    "ai/chat",
                    q={"stem": "测试", "answer": "PRIVATE_ANSWER"},
                    messages=[{"role": "user", "content": "提示"}],
                ).text,
            )

    def test_paper(self):
        q = dict(
            kind="单选题",
            stem="自编检索样例",
            answer="B",
            options=["一", "二"],
            explanation="示例解析",
            year=2026,
            difficulty=2,
        )
        cid = self.post("course/new", name="测试", questions=[q]).json()
        items = self.c.get(
            "/api/catalog/" + cid + "?year=2026&difficulty=2&search=检索样"
        ).json()["items"]
        key = items[0]["question"]
        data = dict(ids=[key], rev=1, points={"单选题": 5}, sitting=1)
        url = "paper/" + cid
        question = self.post(url, **data).json()["questions"][0]
        self.assertFalse(
            {"answer", "expected", "pitfall", "explanation"} & question.keys()
        )
        result = self.post(
            url, **data, responses={key: {"draft": "B", "ok": False}}
        ).json()
        self.assertEqual(result["score"], 5)
        self.assertEqual(result["samples"], 0)
        self.assertIsNone(result["percentile"])
        retry = self.post(url, **data, responses={key: {"draft": "B"}}).json()
        self.assertEqual(retry["samples"], 0)
        again = self.post(url, **{**data, "sitting": 2}, responses={}).json()
        self.assertEqual(again["samples"], 1)
        self.assertEqual(result["questions"][0]["explanation"], "示例解析")
