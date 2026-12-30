import importlib.util
import json
import secrets
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import guest
from registration import verified


class GuestTests(unittest.TestCase):
    def setUp(self):
        password = secrets.token_urlsafe(20)
        self.enterContext(
            patch.dict(
                "os.environ",
                DATA_DIR=self.enterContext(tempfile.TemporaryDirectory()),
                ADMIN_USER="admin",
                ADMIN_PASSWORD=password,
                COOKIE_SECURE="0",
                ALLOW_GUEST="0",
                ALLOW_PUBLIC_PRACTICE="1",
            )
        )
        spec = importlib.util.spec_from_file_location(
            "backend._guest_test", Path(guest.__file__).with_name("main.py")
        )
        self.site = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.site)
        self.owner, self.student, self.visitor = [
            self.enterContext(TestClient(self.site.app, headers={"x-study": "1"}))
            for _ in range(3)
        ]
        self.owner.post(
            "/api/auth/login", json=dict(name="admin", password=password)
        ).raise_for_status()
        creds = dict(name="member", password=secrets.token_urlsafe(18))
        self.student.post(
            "/api/auth/register", json=verified(self.site, creds)
        ).raise_for_status()
        self.user = self.student.get("/api/home").json()["user"]
        self.cid = self.owner.post(
            "/api/course/new",
            json=dict(
                name="公开课",
                public=True,
                questions=[dict(stem=str(i)) for i in range(4)],
            ),
        ).json()
        self.url = "/api/public/course/" + self.cid
        self.bank = self.visitor.get(self.url).json()
        self.ids = [q["id"] for q in self.bank["index"]]

    def progress(self, count):
        attempts = {k: [[1704067200000, True]] for k in self.ids[:count]}
        run = dict(
            cid=self.cid,
            rev=1,
            ids=self.ids,
            time=1,
            mode="顺序",
            pos=count,
            res={k: dict(draft="我的答案", done=True, ok=True) for k in attempts},
        )
        return dict(
            user=self.user,
            runs={self.cid: run},
            attempts=attempts,
            notes={},
            favs=[],
            dates={},
            history=[],
            last=self.cid,
        )

    def test_public_join_rechecks_visibility(self):
        path = "/api/join"
        data = {"id": self.cid}
        self.assertEqual(self.visitor.post(path, json=data).status_code, 401)
        for _ in range(2):
            self.assertEqual(self.student.post(path, json=data).json(), self.cid)
        ids = [b["id"] for b in self.student.get("/api/home").json()["courses"]]
        self.assertEqual(ids.count(self.cid), 1)
        with self.site.db() as c:
            c.execute("UPDATE courses SET visible=0 WHERE id=?", (self.cid,))
        self.assertEqual(self.student.post(path, json=data).status_code, 404)
        code = self.owner.get("/api/course/" + self.cid).json()["code"]
        self.student.post(path, json={"code": code}).raise_for_status()

    def test_guest_ai_policy_privacy_and_shared_cap(self):
        site = self.site
        client = self.visitor
        cfg = dict(
            base="https://private.example/v1", model="private-model", key="private-key"
        )
        self.owner.post("/api/admin/config/ai", json=cfg).raise_for_status()
        policy = dict(
            registration=True, quota=17, shared_ai=False, guest_ai=True, guest_quota=2
        )
        chat = dict(
            messages=[dict(role="user", content="提示")],
            q=dict(
                stem="问题",
                kind="判断题",
                options=["错误", "正确"],
                answer="B",
                explanation="隐藏答案",
            ),
        )
        url = "/api/ai/chat"
        self.assertFalse(self.owner.get("/api/admin").json()["guest_ai"])
        self.assertEqual(client.post(url, json=chat).status_code, 403)
        self.assertEqual(
            self.student.post("/api/admin/settings", json=policy).status_code, 403
        )
        self.owner.post("/api/admin/settings", json=policy).raise_for_status()
        self.assertFalse(self.student.get("/api/home").json()["ai"]["ready"])
        home = client.get("/api/home")
        self.assertTrue(home.json()["ai"]["ready"])
        self.assertNotIn("private", home.text)
        self.assertFalse(client.cookies)
        with patch.object(site, "PUBLIC_PRACTICE", False):
            self.assertEqual(client.post(url, json=chat).status_code, 401)
        for action in ["parse", "test"]:
            self.assertEqual(client.post("/api/ai/" + action, json={}).status_code, 403)
        self.assertEqual(client.post(url, json={"messages": [None]}).status_code, 400)
        self.assertEqual(client.post("/api/ai/solve", json={}).status_code, 400)
        calls = []

        def answer(request):
            calls.append(request.read().decode())
            self.assertEqual(request.headers["authorization"], "Bearer private-key")
            content = "提示" if len(calls) == 1 else '{"answer":"A"}'
            event = site.dump({"choices": [{"delta": {"content": content}}]})
            return site.httpx.Response(200, text=f"data: {event}\n\ndata: [DONE]\n\n")

        constructor = site.httpx.AsyncClient
        transport = site.httpx.MockTransport(answer)
        with patch.object(
            site.httpx,
            "AsyncClient",
            side_effect=lambda **k: constructor(transport=transport, **k),
        ):
            blocked = {"messages": [{"role": "user", "content": "写一个网站"}]}
            blocked_response = client.post(url, json=blocked)
            self.assertEqual(blocked_response.status_code, 200)
            self.assertIn(site.ai_guard.REFUSAL, blocked_response.text)
            self.assertIn("data: [DONE]", blocked_response.text)
            self.assertFalse(calls)
            self.assertIn("[DONE]", client.post(url, json=chat).text)
            self.assertNotIn("隐藏答案", calls[0])
            messages = json.loads(calls[0])["messages"]
            self.assertTrue(messages[0]["content"].startswith(site.ai_guard.SYSTEM))
            question = json.loads(messages[1]["content"])["当前题目"]
            self.assertEqual(question["options"], ["错误", "正确"])
            self.assertEqual(question["answer"], "")
            self.assertIn(
                "[DONE]",
                client.post("/api/ai/solve", json={"q": {"stem": "问题"}}).text,
            )
            other = self.enterContext(TestClient(site.app, headers={"x-study": "1"}))
            self.assertEqual(other.post(url, json=chat).status_code, 429)
            self.assertEqual(other.get("/api/home").json()["ai"]["used"], 2)
            self.owner.post(
                "/api/admin/settings", json={**policy, "guest_ai": False}
            ).raise_for_status()
            self.assertEqual(client.post(url, json=chat).status_code, 403)
            self.assertFalse(client.get("/api/home").json()["ai"]["ready"])
        self.assertEqual(len(calls), 2)

    def test_no_account_or_code_and_revocation(self):
        with self.site.db() as c:
            c.execute("UPDATE settings SET registration=0")
        v = self.visitor
        home = v.get("/api/home").json()
        self.assertTrue(home["local"])
        self.assertFalse(home["canDemo"])
        self.assertEqual(home["state"], {})
        self.assertFalse(v.cookies)
        self.assertEqual(home["courses"][0]["id"], self.cid)
        self.assertFalse(self.bank["code"])
        self.assertFalse(any(c["code"] or c["mine"] for c in home["courses"]))
        self.assertEqual(v.post("/api/demo").status_code, 403)
        self.assertEqual(
            v.post("/api/state/guest", json=self.progress(2)).status_code, 401
        )
        self.assertEqual(v.post("/api/state", json={}).status_code, 401)
        with self.site.db() as c:
            self.assertEqual(c.execute("SELECT count(*) FROM people").fetchone()[0], 2)
        with patch.object(self.site, "PUBLIC_PRACTICE", False):
            self.assertTrue(v.get("/api/home").json()["login"])
            self.assertEqual(v.get(self.url).status_code, 404)
        for action in ["course", "rotate/" + self.cid]:
            self.owner.post(
                "/api/admin/" + action, json={"id": self.cid, "disabled": True}
            ).raise_for_status()
            self.assertEqual(v.get(self.url).status_code, 404)
            self.assertNotIn(self.cid, v.get("/api/home").text)
            self.assertEqual(
                self.student.post("/api/state/guest", json=self.progress(2)).json()[
                    "synced"
                ],
                [],
            )
            self.assertNotIn(self.cid, self.student.get("/api/home").text)
            with self.site.db() as c:
                self.assertFalse(
                    c.execute(
                        "SELECT * FROM joined WHERE user=?", (self.user,)
                    ).fetchall()
                )

    def test_random_run_keeps_its_order_after_guest_sync(self):
        data = self.progress(2)
        data["runs"][self.cid].update(mode="随机", optionSeed=12345)
        self.student.post("/api/state/guest", json=data).raise_for_status()
        state = self.student.get("/api/home").json()["state"]
        self.assertEqual(state["runs"][self.cid]["optionSeed"], 12345)

    def test_incremental_merge_both_directions(self):
        first, second, third, _ = self.ids
        api = self.student
        url = "/api/state/guest"
        data = self.progress(2)
        self.assertEqual(api.post(url, json={**data, "user": "other"}).status_code, 409)
        state = dict(
            goal=45, notes={first: "云端"}, chats={"general": []}, favs=[third]
        )
        api.post(
            "/api/state", json=dict(state=state, user=self.user, version=0)
        ).raise_for_status()
        api.post(url, json=data).raise_for_status()
        snapshot = api.get("/api/home").json()
        self.assertIn(self.cid, [c["id"] for c in snapshot["courses"]])
        api.post(url, json=self.progress(1)).raise_for_status()
        self.assertEqual(api.get("/api/home").json(), snapshot)
        data = self.progress(3)
        data["attempts"][first][0][1] = False
        data["runs"][self.cid]["res"][first]["ok"] = False
        data["attempts"][second].append([1704153600000, False])
        data["runs"][self.cid]["res"][second]["ok"] = False
        data["notes"] = {first: "本地", second: "新笔记", "other": "无关课程"}
        data["favs"] = [first, "other"]
        data["history"] = [dict(cid=self.cid, at=123, name="公开课", score=5, total=10)]
        api.post(url, json=data).raise_for_status()
        merged = api.get("/api/home").json()
        s = merged["state"]
        self.assertEqual(s["runs"][self.cid]["pos"], 3)
        self.assertTrue(s["runs"][self.cid]["res"][first]["ok"])
        self.assertTrue(s["marks"][first]["ok"])
        self.assertTrue(s["marks"][second]["first"])
        self.assertFalse(s["marks"][second]["ok"])
        self.assertEqual(s["marks"][second]["tries"], 2)
        self.assertEqual(
            s["days"],
            {"2024-01-01": dict(n=3, right=3), "2024-01-02": dict(n=1, right=0)},
        )
        self.assertEqual(s["favs"], [third, first])
        self.assertEqual(s["notes"], {first: "云端", second: "新笔记"})
        self.assertEqual(s["chats"], state["chats"])
        self.assertEqual(s["goal"], 45)
        self.assertEqual(s["history"], data["history"])
        api.post(url, json=data).raise_for_status()
        self.assertEqual(api.get("/api/home").json(), merged)
        self.assertEqual(api.post("/api/state", json=snapshot).status_code, 409)

    def test_cloud_exam_and_disjoint_answers(self):
        data = self.progress(1)
        run = data["runs"][self.cid]
        run["end"] = 1900000000000
        run["mode"] = "模拟考试"
        self.student.post("/api/state/guest", json=data).raise_for_status()
        newer = self.progress(2)
        self.student.post("/api/state/guest", json=newer).raise_for_status()
        state = self.student.get("/api/home").json()["state"]
        self.assertEqual(state["runs"][self.cid], run)
        self.assertEqual(len(state["marks"]), 2)

    def test_revised_bank_ignores_stale_run_and_removed_questions(self):
        data = self.progress(2)
        self.bank["questions"].pop(0)
        self.owner.post("/api/course/" + self.cid, json=self.bank).raise_for_status()
        self.student.post("/api/state/guest", json=data).raise_for_status()
        state = self.student.get("/api/home").json()["state"]
        self.assertNotIn(self.cid, state["runs"])
        self.assertEqual(list(state["marks"]), [self.ids[1]])
