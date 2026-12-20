import io
import zipfile
import json
import os
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

scratch = tempfile.TemporaryDirectory()
os.environ.update(
    DATA_DIR=scratch.name,
    ALLOW_GUEST="1",
    AI_KEY="",
    COOKIE_SECURE="0",
)
from backend import main
from backend.questions import InvalidQuestions, Question, parse


class ImportTests(unittest.TestCase):
    def setUp(self):
        self.c = TestClient(main.app, headers={"x-study": "1"})
        self.c.post("/api/demo")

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

    def test_parse_section_kinds_for_unanswered_papers(self):
        qs = parse(
            "单项选择题(共20小题，每小题2分,共40分)\n"
            "2、在类的继承关系中，需要遵循以下哪个继承原则（）\n"
            "A、多重     B、单一     C、双重      D、不能继承\n"
            "3、阅读下面代码：\n"
            " public class Test {\n"
            "  int x = 1;\n"
            " }\n"
            "程序的运行结果是（）\n"
            "A、3    B、4     C、5      D、 6\n"
            "多项选择题(共4小题，每小题3分,共12分)\n"
            "1、下列关于main方法的描述中，正确的是（    ）\n"
            "A、在Java程序中，必须要有main方法\n"
            "B、main方法可以保证Java程序独立运行\n"
            "C、一个Java程序的主方法是main方法\n"
            "D、一个Java程序不一定要有main方法\n"
            "三、判断题（每题1分，共10分，对的打勾✔，错的打叉×）\n"
            "2、javac.exe命令文件存放在JDK安装目录的lib目录下。（）\n"
            "4、while、do…while、for循环语句都可以进行嵌套，并且它们之间也可以互相嵌套。(  )\n"
            "四、填空题（每空2分，共10分）\n"
            "1、在类中定义的【            】用于描述对象的行为。\n"
            "五、简答题（共2小题，每题5分，共10分）：\n"
            "1、简述重写和重载的区别。（5分）\n"
            "参考答案:\n"
            "重载：\n"
            "发生在同一个类中\n"
            "六、程序题（第1题5分、第2题3分、第3题10分）\n"
            "1、编写Java程序。（5分）\n"
            "参考答案：\n"
            "public class A {}\n"
        )
        self.assertEqual(
            [q["kind"] for q in qs],
            [
                "单选题",
                "单选题",
                "多选题",
                "判断题",
                "判断题",
                "填空题",
                "简答题",
                "编程题",
            ],
        )
        self.assertEqual(
            [q["chapter"] for q in qs],
            [
                "单项选择题(共20小题，每小题2分,共40分)",
                "单项选择题(共20小题，每小题2分,共40分)",
                "多项选择题(共4小题，每小题3分,共12分)",
                "三、判断题（每题1分，共10分，对的打勾✔，错的打叉×）",
                "三、判断题（每题1分，共10分，对的打勾✔，错的打叉×）",
                "四、填空题（每空2分，共10分）",
                "五、简答题（共2小题，每题5分，共10分）：",
                "六、程序题（第1题5分、第2题3分、第3题10分）",
            ],
        )
        self.assertEqual(qs[0]["options"], ["多重", "单一", "双重", "不能继承"])
        self.assertEqual(qs[1]["options"], ["3", "4", "5", "6"])
        self.assertEqual(qs[2]["options"][0], "在Java程序中，必须要有main方法")
        self.assertEqual(qs[3]["options"], ["正确", "错误"])
        self.assertEqual(qs[5]["options"], [])
        self.assertTrue(all(q["answer"] == "" for q in qs[:6]))
        self.assertTrue(all(q["source"] == "待补充" for q in qs[:6]))
        self.assertEqual(qs[6]["answer"], "重载：\n发生在同一个类中")
        self.assertNotIn("六、程序题", qs[6]["answer"])
        self.assertEqual(qs[7]["answer"], "public class A {}")

    def test_parse_section_aliases_and_inference(self):
        self.assertEqual(Question(stem="写出程序", kind="程序题").kind, "编程题")
        qs = parse(
            "一、选择题\n1. 多选正确项？\nA. 甲\nB. 乙\nC. 丙\n答案：AC\n"
            "（二）判断题\n1. 命题一。\n答案：不正确。\n"
            "2. 命题二。\n答案：√\n"
        )
        self.assertEqual([q["kind"] for q in qs], ["多选题", "判断题", "判断题"])
        self.assertEqual([q["answer"] for q in qs], ["AC", "B", "A"])
        qs = parse("在类中定义的【      】用于描述行为。")
        self.assertEqual(qs[0]["kind"], "填空题")

    def test_docx_web_questions_keep_markup_and_separate_solutions(self):
        doc = io.BytesIO()
        with zipfile.ZipFile(doc, "w") as z:
            z.writestr(
                "word/document.xml",
                """<w:document xmlns:w="urn:word"><w:body>
            <w:p><w:t>选择题</w:t></w:p><w:p><w:t>1. 选出对象。</w:t></w:p>
            <w:p><w:pPr><w:numPr/></w:pPr><w:t>page</w:t><w:tab/><w:t>B. request</w:t><w:tab/><w:t>C. session</w:t><w:tab/><w:t>D. application</w:t></w:p>
            <w:p><w:t>问答题</w:t></w:p><w:p><w:t>1、简述区别？</w:t></w:p>
            <w:p><w:t>1) 要点甲</w:t><w:br/><w:t>2）要点乙</w:t></w:p>
            <w:p><w:t>2、请编写 XML</w:t></w:p><w:p><w:t>&lt;?xml version="1.0"?&gt;</w:t></w:p>
            <w:p><w:t>三、编程题</w:t></w:p><w:p><w:t>编写 JSP</w:t></w:p>
            <w:p><w:t>[提示] 参考程序如下</w:t></w:p><w:p><w:t>&lt;% out.print(2); %&gt;</w:t></w:p>
            <w:p><w:t>2．插入数据库</w:t></w:p>
            <w:tbl><w:tr><w:tc><w:p><w:t>100</w:t></w:p></w:tc><w:tc><w:p><w:t>测试</w:t></w:p></w:tc></w:tr></w:tbl>
            <w:p><w:t>[提示]</w:t></w:p><w:p><w:t>try {}</w:t></w:p>
            </w:body></w:document>""",
            )
        r = self.upload("review.docx", doc.getvalue())
        self.assertEqual(r.status_code, 200)
        choice, brief, xml, jsp, db = r.json()
        self.assertEqual(
            choice["options"], ["page", "request", "session", "application"]
        )
        self.assertEqual(brief["kind"], "简答题")
        self.assertEqual(brief["answer"], "1) 要点甲\n2）要点乙")
        self.assertTrue(xml["answer"].startswith("<?xml"))
        self.assertEqual(
            (jsp["kind"], jsp["stem"], jsp["answer"]),
            ("编程题", "编写 JSP", "<% out.print(2); %>"),
        )
        self.assertIn("100\t测试", db["stem"])
        self.assertEqual(db["answer"], "try {}")

    def test_web_config_is_not_an_answer_and_examples_roundtrip(self):
        qs = parse(
            "问答题\n1、作用？\n1. 甲\n2. 乙\n2、定义？\n答：略\n"
            "编程题\n1、编写 Servlet\nweb.xml文件配置如下：\n<servlet/>\nDemo类如下：\nclass Demo {}\n"
            "2、实现跳转\n3、实现代码如下：\nresponse.sendRedirect(path);\n"
            "3、输出和\n标准输入：5 6\n预期输出：11\n答案：System.out.print(5+6);"
        )
        self.assertEqual(len(qs), 5)
        self.assertEqual(qs[0]["answer"], "1. 甲\n2. 乙")
        self.assertEqual(qs[1]["answer"], "略")
        self.assertIn("<servlet/>", qs[2]["stem"])
        self.assertEqual(qs[2]["answer"], "class Demo {}")
        self.assertEqual(qs[3]["answer"], "response.sendRedirect(path);")
        saved = self.c.post(
            "/api/course/new", json={"name": "testing", "questions": qs}
        ).json()
        q = self.c.get("/api/course/" + saved).json()["questions"][-1]
        self.assertEqual(
            (q["stem"], q["stdin"], q["expected"]), ("输出和", "5 6", "11")
        )
        self.assertEqual(Question(kind="问答", stem="定义？").kind, "简答题")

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
        self.assertIn("程序题归为编程题", prompt)
        self.assertIn("缺少答案时 answer 留空", prompt)
        self.assertIn("data:", r.text)
