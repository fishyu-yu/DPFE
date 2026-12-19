import tempfile
import unittest
import secrets
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

_test_root = tempfile.TemporaryDirectory()
with patch.dict(
    "os.environ",
    DATA_DIR=_test_root.name,
    ADMIN_PASSWORD="",
    INVITE_CODE="",
    AI_KEY="",
    COOKIE_SECURE="0",
    AI_HOSTS="api.openai.com",
):
    from backend import main
from backend.admin import initialize


class AdminTests(unittest.TestCase):
    def setUp(self):
        path = self.enterContext(tempfile.TemporaryDirectory())
        old = main.DATA
        self.enterContext(patch.object(main, "DATA", Path(path)))
        self.enterContext(patch.object(main, "INVITE", ""))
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
        self.assertTrue(
            self.peer.post(
                "/api/auth/register",
                json={"name": "peer", "password": secrets.token_urlsafe(16)},
            ).is_success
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

    def test_policy(self):
        guest = TestClient(main.app, headers={"x-study": "1"})
        guest.get("/api/home")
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
