import tempfile
import unittest
from registration import verified
import secrets
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

_test_root = tempfile.TemporaryDirectory()
with patch.dict(
    "os.environ",
    DATA_DIR=_test_root.name,
    ADMIN_PASSWORD="",
    ALLOW_GUEST="1",
    AI_KEY="",
    COOKIE_SECURE="0",
):
    from backend import main
from backend.admin import initialize


class AdminTests(unittest.TestCase):
    def setUp(self):
        path = self.enterContext(tempfile.TemporaryDirectory())
        old = main.DATA
        self.enterContext(patch.object(main, "DATA", Path(path)))
        with patch.object(main, "DATA", old), main.db() as source:
            import sqlite3

            dest = sqlite3.connect(Path(path) / "study.db")
            source.backup(dest)
            dest.close()
        self.creds = {"name": "owner-test", "password": secrets.token_urlsafe(24)}
        with (
            patch.dict(
                "os.environ",
                ADMIN_USER=self.creds["name"],
                ADMIN_PASSWORD=self.creds["password"],
            ),
            main.db() as c,
        ):
            c.execute("DELETE FROM people")
            c.execute("DELETE FROM sessions")
            c.execute("DELETE FROM courses WHERE owner != 'system'")
            initialize(c)
            initialize(c)
        self.admin = TestClient(main.app, headers={"x-study": "1"})
        self.peer = TestClient(main.app, headers={"x-study": "1"})
        self.assertTrue(self.admin.post("/api/auth/login", json=self.creds).is_success)
        self.peer_creds = {"name": "peer", "password": secrets.token_urlsafe(16)}
        self.assertTrue(
            self.peer.post(
                "/api/auth/register", json=verified(main, self.peer_creds)
            ).is_success
        )

    def test_retired_distribution_keeps_existing_practice_private(self):
        self.addCleanup(main.attempts.clear)
        self.assertEqual(self.admin.get("/api/admin/packs").status_code, 404)
        self.assertEqual(self.peer.get("/api/packs").status_code, 404)
        self.assertEqual(
            self.peer.get("/api/packs/old/download?version=1").status_code, 404
        )
        self.assertIn(
            self.peer.post("/api/packs/old/install", json={}).status_code, (404, 405)
        )
        self.assertIn(
            self.admin.post("/api/admin/packs/publish", json={}).status_code, (404, 405)
        )
        user = self.peer.get("/api/home").json()["user"]
        archive = {"retired": {"notes": "保留原有笔记"}}
        with main.db() as c:
            bank = main.samples()[0]
            bank.update(id="saved", packId="old", packUpdate=2, packSource=True)
            c.execute(
                "INSERT INTO courses VALUES('saved','pack',NULL,0,?,1)",
                (main.dump(bank),),
            )
            c.execute("INSERT INTO joined VALUES(?,'saved')", (user,))
            c.execute(
                "UPDATE people SET state=? WHERE id=?",
                (main.dump(dict(last="saved", packArchive=archive)), user),
            )
        admin = self.admin.get("/api/admin").json()
        self.assertNotIn("official_packs", admin)
        self.assertNotIn("saved", [course["id"] for course in admin["courses"]])
        self.assertEqual(self.admin.get("/api/admin/bank/saved").status_code, 404)
        self.assertEqual(self.peer.get("/api/course/saved").status_code, 200)
        home = self.peer.get("/api/home").json()
        self.assertNotIn("officialPacks", home)
        self.assertEqual(home["state"], {"last": "saved"})
        saved = self.peer.get("/api/course/saved").json()
        self.assertEqual(saved["questions"], bank["questions"])
        for course in (saved, next(b for b in home["courses"] if b["id"] == "saved")):
            self.assertFalse({"packId", "packSource", "packUpdate"} & course.keys())
        self.peer.post(
            "/api/state",
            json=dict(
                user=user,
                version=home["version"],
                state={"packArchive": {}, "notes": {"current": "新笔记"}},
                studyLoop=True,
            ),
        ).raise_for_status()
        with main.db() as c:
            state = main.load(
                c.execute("SELECT state FROM people WHERE id=?", (user,)).fetchone()[0]
            )
            self.assertEqual(state["packArchive"], archive)
            self.assertEqual(state["notes"], {"current": "新笔记"})

    def test_official(self):
        data = dict(
            name="自编官方样例",
            official=True,
            public=True,
            questions=[
                dict(stem="自编", answer="示例", material="同一篇文章"),
                dict(stem="第二问", material="同一篇文章"),
                dict(stem="独立题"),
            ],
        )
        with patch.object(main, "OFFICIAL", True):
            self.assertEqual(
                self.peer.post("/api/course/new", json=data).status_code, 403
            )
            cid = self.admin.post("/api/admin/bank/new", json=data).json()
            bank = next(
                b
                for b in self.peer.get("/api/home").json()["courses"]
                if b["id"] == cid
            )
            self.assertFalse(bank["code"])
            self.assertFalse(bank["public"])
            self.assertEqual(self.peer.get("/api/course/" + cid).status_code, 403)
            self.assertEqual(self.peer.get("/api/admin/bank/" + cid).status_code, 403)
            self.assertEqual(
                self.peer.get("/api/public/course/" + cid).status_code, 404
            )
            self.assertFalse(self.peer.post("/api/join", json={"id": cid}).is_success)
            key = bank["index"][0]["id"]
            self.assertEqual(
                self.peer.get(f"/api/practice/{cid}/{key}").json()["answer"], "示例"
            )
            group = self.peer.get(f"/api/practice/{cid}/{key}?group=true").json()
            self.assertEqual([q["stem"] for q in group], ["自编", "第二问"])
            self.assertTrue(
                self.peer.post(
                    "/api/corrections",
                    json=dict(course=cid, question=key, kind="答案", detail="自编反馈"),
                ).is_success
            )
            issue = self.admin.get("/api/admin/corrections").json()[0]
            with patch.object(main.push, "notify") as push:
                self.assertTrue(
                    self.admin.post(
                        "/api/admin/corrections/" + str(issue["id"]),
                        json={"result": "已核对"},
                    ).is_success
                )
                push.assert_called_once()
            self.assertEqual(
                self.peer.get("/api/corrections").json()[0]["result"], "已核对"
            )
        with patch.object(main, "OFFICIAL", False):
            self.assertNotIn(cid, self.peer.get("/api/home").text)
            self.assertEqual(
                self.peer.get(f"/api/practice/{cid}/{key}").status_code, 404
            )

    def test_roles(self):
        self.assertEqual(self.peer.get("/api/admin").status_code, 403)
        owner = self.admin.get("/api/home").json()["user"]
        other = self.peer.get("/api/home").json()["user"]
        result = self.admin.get("/api/admin").json()
        self.assertEqual(len(result["users"]), 2)
        self.assertNotIn("password", result["users"][0])
        self.assertNotIn("state", result["users"][0])
        self.assertEqual(
            self.peer.post(
                "/api/admin/user", json={"id": owner, "disabled": True}
            ).status_code,
            403,
        )
        self.assertEqual(
            self.admin.post(
                "/api/admin/user", json={"id": owner, "disabled": True}
            ).status_code,
            403,
        )
        self.assertTrue(
            self.admin.post(
                "/api/admin/user", json={"id": other, "disabled": True}
            ).is_success
        )
        self.assertEqual(self.peer.get("/api/square").status_code, 401)
        self.assertTrue(
            self.admin.post(
                "/api/admin/user", json={"id": other, "disabled": False}
            ).is_success
        )
        self.assertEqual(self.peer.get("/api/square").status_code, 401)
        self.assertEqual(
            self.admin.post(
                "/api/admin/user", json={"id": "missing", "disabled": True}
            ).status_code,
            404,
        )
        self.assertTrue(
            self.admin.post(
                "/api/admin/members/role", json={"id": other, "admin": True}
            ).is_success
        )
        self.assertEqual(self.peer.get("/api/admin").status_code, 401)
        self.assertTrue(
            self.admin.post(
                "/api/admin/user", json={"id": other, "disabled": True}
            ).is_success
        )
        self.assertFalse(
            self.peer.post("/api/auth/login", json=self.peer_creds).is_success
        )
        self.assertTrue(
            self.admin.post(
                "/api/admin/user", json={"id": other, "disabled": False}
            ).is_success
        )
        self.assertTrue(
            self.peer.post("/api/auth/login", json=self.peer_creds).is_success
        )
        self.assertTrue(self.peer.get("/api/admin").is_success)

    def test_policy(self):
        guest = TestClient(main.app, headers={"x-study": "1"})
        guest.post("/api/demo")
        self.assertTrue(
            self.admin.post(
                "/api/admin/settings",
                json=dict(registration=False, quota=0, shared_ai=False),
            ).is_success
        )
        self.assertTrue(guest.get("/api/home").json()["closed"])
        self.assertEqual(
            guest.post(
                "/api/auth/register",
                json={"name": "nope", "password": "test-temporary"},
            ).status_code,
            403,
        )
        self.assertEqual(self.peer.get("/api/home").json()["ai"]["limit"], 0)
        self.assertTrue(
            self.peer.post(
                "/api/config",
                json=dict(base="https://api.openai.com/v1", key="test", model="test"),
            ).is_success
        )
        self.assertEqual(self.peer.post("/api/ai/test", json={}).status_code, 429)

    def test_course_control(self):
        cid = self.peer.post(
            "/api/course/new",
            json={"name": "公开样例", "questions": [], "public": True},
        ).json()
        path = "/api/course/" + cid
        code = self.admin.get(path).json()["code"]
        self.assertTrue(self.admin.post("/api/join", json={"code": code}).is_success)
        self.assertTrue(
            self.admin.post(
                "/api/admin/course", json={"id": cid, "disabled": True}
            ).is_success
        )
        self.assertEqual(self.admin.get(path).status_code, 404)
        self.assertEqual(
            self.admin.post("/api/join", json={"code": code}).status_code, 400
        )
        self.assertTrue(self.peer.get(path).is_success)
        self.assertTrue(
            self.admin.post(
                "/api/admin/course", json={"id": cid, "disabled": False}
            ).is_success
        )
        self.assertTrue(self.admin.get(path).is_success)

    def test_admin_bank_edit_export_and_rotate(self):
        bank = {
            "name": "练习课",
            "public": True,
            "questions": [{"stem": "判断", "kind": "判断题", "answer": "正确"}],
        }
        cid = self.peer.post("/api/course/new", json=bank).json()
        url = "/api/admin/bank/" + cid
        for method in ("GET", "POST", "DELETE"):
            self.assertEqual(self.peer.request(method, url, json=bank).status_code, 403)
        data = self.admin.get(url).json()
        self.assertEqual(data["questions"][0]["answer"], "A")
        code = data["code"]
        data["questions"][0]["explanation"] = "对照定义。"
        self.assertTrue(self.admin.post(url, json=data).is_success)
        self.assertEqual(
            self.peer.get("/api/course/" + cid).json()["questions"][0]["explanation"],
            "对照定义。",
        )
        self.assertTrue(self.admin.post("/api/join", json={"code": code}).is_success)
        self.assertEqual(self.peer.post("/api/admin/rotate/" + cid).status_code, 403)
        self.assertTrue(self.admin.post("/api/admin/rotate/" + cid).is_success)
        self.assertEqual(
            self.admin.post("/api/join", json={"code": code}).status_code, 400
        )
        self.assertEqual(self.admin.get("/api/course/" + cid).status_code, 404)
        self.assertFalse(self.peer.get("/api/course/" + cid).json()["public"])
        self.assertTrue(self.admin.delete(url).is_success)

    def test_admin_builtin_bank_full_control(self):
        url = "/api/admin/bank/math"
        data = self.admin.get(url).json()
        self.assertTrue(data["builtIn"])
        data.update(name="自定义高数", public=False, questions=[])
        self.assertTrue(self.admin.post(url, json=data).is_success)
        updated = self.admin.get(url).json()
        self.assertEqual(updated["name"], "自定义高数")
        self.assertFalse(updated["public"])
        self.assertEqual(updated["questions"], [])
        self.assertTrue(self.admin.post("/api/admin/rotate/math").is_success)
        rotated = self.admin.get(url).json()
        self.assertNotEqual(rotated["code"], updated["code"])
        self.assertFalse(rotated["public"])
        self.assertEqual(self.peer.delete("/api/admin/bank/ds").status_code, 403)
        self.assertEqual(self.peer.delete("/api/course/ds").status_code, 403)
        self.assertTrue(self.admin.delete(url).is_success)
        self.assertEqual(self.admin.get(url).status_code, 404)
        listed = {c["id"] for c in self.admin.get("/api/admin").json()["courses"]}
        self.assertNotIn("math", listed)
        home = {c["id"] for c in self.peer.get("/api/home").json()["courses"]}
        self.assertNotIn("math", home)
        with main.db() as c:
            main.seed(c)
            self.assertIsNone(
                c.execute("SELECT 1 FROM courses WHERE id='math'").fetchone()
            )
            self.assertIsNotNone(
                c.execute("SELECT 1 FROM courses WHERE id='ds'").fetchone()
            )

    def test_shared_config_guest_and_member_privacy(self):
        secret = secrets.token_urlsafe(24)
        config = {
            "base": "https://api.openai.com/v1",
            "model": "mock-model",
            "key": secret,
        }
        self.assertTrue(self.admin.post("/api/admin/config/ai", json=config).is_success)
        member = self.peer.get("/api/home").json()
        self.assertTrue(member["ai"]["ready"] and member["ai"]["shared"])
        self.assertFalse(TestClient(main.app).get("/api/home").json()["ai"]["ready"])
        self.assertTrue(
            self.peer.post(
                "/api/state",
                json={
                    "state": {"notes": {"a": secret}},
                    "user": member["user"],
                    "version": member["version"],
                },
            ).is_success
        )
        for endpoint in (
            "/api/admin",
            "/api/admin/config/ai",
            "/api/audit/logs",
            "/api/audit/overview",
            "/api/home",
        ):
            result = self.admin.get(endpoint)
            self.assertTrue(result.is_success)
            self.assertNotIn(secret, result.text)
        self.assertTrue(
            self.admin.post(
                "/api/admin/settings",
                json=dict(registration=True, quota=12, shared_ai=False),
            ).is_success
        )
        self.assertFalse(self.peer.get("/api/home").json()["ai"]["ready"])
