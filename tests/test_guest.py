import importlib.util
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
