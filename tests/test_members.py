import secrets
import sqlite3
import tempfile
import unittest
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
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
from backend import admin, members

BASE = "/api/admin/members"


def account(name):
    return {"name": name, "password": secrets.token_urlsafe(18)}


class MemberTests(unittest.TestCase):
    def client(self):
        return self.enterContext(TestClient(main.app, headers={"x-study": "1"}))

    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        with main.db() as source, closing(sqlite3.connect(root / "study.db")) as dest:
            source.backup(dest)
        self.enterContext(patch.object(main, "DATA", root))
        self.enterContext(patch.object(main, "INVITE", ""))
        self.enterContext(patch.object(main, "attempts", defaultdict(list)))
        owner = account("owner-test")
        with (
            patch.dict(
                "os.environ", ADMIN_USER=owner["name"], ADMIN_PASSWORD=owner["password"]
            ),
            main.db() as c,
        ):
            c.execute("DELETE FROM people")
            c.execute("DELETE FROM sessions")
            c.execute("DELETE FROM member_settings")
            c.execute("UPDATE settings SET registration=1")
            admin.initialize(c)
            members.initialize(c)
        self.admin = self.client()
        self.peer = self.client()
        self.creds = account("student-test")
        self.assertTrue(self.admin.post("/api/auth/login", json=owner).is_success)
        self.assertTrue(
            self.peer.post("/api/auth/register", json=self.creds).is_success
        )
        self.owner = self.admin.get("/api/home").json()["user"]
        self.other = self.peer.get("/api/home").json()["user"]

    def post(self, action, **data):
        return self.admin.post(BASE + "/" + action, json=data)

    def test_permissions_and_targets(self):
        guest = self.client()
        self.assertEqual(guest.get(BASE).status_code, 401)
        guest_id = guest.get("/api/home").json()["user"]
        self.assertEqual(
            guest.post("/api/password", json=account("guest")).status_code, 403
        )
        self.assertEqual(self.peer.get(BASE).status_code, 403)
        for action in ("create", "reset", "role", "limit", "invite"):
            with self.subTest(action=action):
                self.assertEqual(
                    self.peer.post(BASE + "/" + action, json={}).status_code, 403
                )
        for user, status in [(self.owner, 403), (guest_id, 404), ("missing", 404)]:
            self.assertEqual(
                self.post("role", id=user, admin=False).status_code, status
            )
            self.assertEqual(
                self.post(
                    "reset", id=user, password=secrets.token_urlsafe()
                ).status_code,
                status,
            )
        self.assertTrue(self.admin.get(BASE).is_success)
        self.assertTrue(
            self.admin.post(
                "/api/admin/user", json={"id": self.other, "disabled": True}
            ).is_success
        )
        self.assertEqual(self.post("role", id=self.other, admin=True).status_code, 400)

    def test_create_and_password_change(self):
        data = account("new-student")
        for name, password in [
            (" x ", data["password"]),
            (data["name"], "short"),
            (data["name"], 123456789),
        ]:
            response = self.post("create", name=name, password=password)
            self.assertEqual(response.status_code, 400)
            self.assertNotIn(str(password), response.text)
        response = self.post("create", **data, admin=True)
        self.assertTrue(response.is_success)
        self.assertEqual(set(response.json()), {"id"})
        self.assertEqual(self.post("create", **data).status_code, 409)
        first, second = self.client(), self.client()
        for client in (first, second):
            self.assertTrue(client.post("/api/auth/login", json=data).is_success)
        self.assertFalse(first.get("/api/home").json()["admin"])
        new = secrets.token_urlsafe(16)
        for current in ("", secrets.token_urlsafe()):
            result = first.post(
                "/api/password", json={"current": current, "password": new}
            )
            self.assertEqual(result.status_code, 400)
            self.assertNotIn(new, result.text)
        self.assertTrue(
            first.post(
                "/api/password",
                json={"current": data["password"], "password": new, "id": self.owner},
            ).is_success
        )
        for client in (first, second):
            self.assertEqual(client.get("/api/square").status_code, 401)
        self.assertTrue(first.get("/api/home").json()["login"])
        self.assertFalse(first.post("/api/auth/login", json=data).is_success)
        self.assertTrue(
            first.post(
                "/api/auth/login", json={"name": data["name"], "password": new}
            ).is_success
        )
        self.assertEqual(first.get("/api/password").json(), {"reset": False})
        self.assertTrue(self.admin.get(BASE).is_success)

    def test_reset_preserves_data_and_revokes_sessions(self):
        another = self.client()
        self.assertTrue(another.post("/api/auth/login", json=self.creds).is_success)
        self.assertTrue(
            self.peer.post(
                "/api/state",
                json={"user": self.other, "version": 0, "state": {"goal": 45}},
            ).is_success
        )
        new = secrets.token_urlsafe(16)
        response = self.post("reset", id=self.other, password=new)
        self.assertTrue(response.is_success)
        for device in (another, self.peer):
            self.assertEqual(device.get("/api/square").status_code, 401)
        self.assertFalse(self.peer.post("/api/auth/login", json=self.creds).is_success)
        self.assertTrue(
            self.peer.post(
                "/api/auth/login", json={"name": self.creds["name"], "password": new}
            ).is_success
        )
        pending = self.peer.get("/api/home").json()
        self.assertTrue(pending["reset"])
        self.assertFalse(pending["admin"])
        self.assertEqual(pending["state"], {})
        self.assertEqual(self.peer.get("/api/square").status_code, 403)
        self.assertEqual(self.peer.get("/api/password").json(), {"reset": True})
        with main.db() as c:
            digest = c.execute(
                "SELECT password FROM people WHERE id=?", (self.other,)
            ).fetchone()[0]
        self.assertEqual(digest, admin.digest_password(new, self.other))
        for result in (
            response,
            self.admin.get("/api/admin"),
            self.admin.get(BASE),
            self.peer.get("/api/password"),
        ):
            self.assertNotIn(new, result.text)
            self.assertNotIn(digest, result.text)
        permanent = secrets.token_urlsafe(18)
        self.assertTrue(
            self.peer.post(
                "/api/password",
                json={"current": new, "password": permanent},
            ).is_success
        )
        self.assertEqual(self.peer.get("/api/password").status_code, 401)
        self.assertFalse(
            self.peer.post(
                "/api/auth/login", json={**self.creds, "password": new}
            ).is_success
        )
        self.assertTrue(
            self.peer.post(
                "/api/auth/login", json={**self.creds, "password": permanent}
            ).is_success
        )
        self.assertEqual(self.peer.get("/api/home").json()["state"], {"goal": 45})

    def test_admin_with_reset_password_must_change_it_before_admin_access(self):
        self.assertTrue(self.post("role", id=self.other, admin=True).is_success)
        temporary = secrets.token_urlsafe(18)
        self.assertTrue(
            self.post("reset", id=self.other, password=temporary).is_success
        )
        self.assertTrue(
            self.peer.post(
                "/api/auth/login", json={**self.creds, "password": temporary}
            ).is_success
        )
        self.assertEqual(self.peer.get("/api/admin").status_code, 403)
        self.assertEqual(self.peer.post(BASE + "/invite", json={}).status_code, 403)
        new = secrets.token_urlsafe(18)
        self.assertTrue(
            self.peer.post(
                "/api/password", json={"current": temporary, "password": new}
            ).is_success
        )
        self.assertEqual(self.peer.get(BASE).status_code, 401)
        self.assertTrue(
            self.peer.post(
                "/api/auth/login", json={**self.creds, "password": new}
            ).is_success
        )
        self.assertTrue(self.peer.get(BASE).is_success)

    def test_role_changes_require_fresh_login(self):
        self.assertEqual(
            self.post("role", id=self.other, admin="false").status_code, 400
        )
        for promote in (True, False):
            self.assertTrue(self.post("role", id=self.other, admin=promote).is_success)
            self.assertEqual(self.peer.get(BASE).status_code, 401)
            self.assertTrue(
                self.peer.post("/api/auth/login", json=self.creds).is_success
            )
            self.assertEqual(self.peer.get(BASE).status_code, 200 if promote else 403)
        self.assertTrue(self.admin.get(BASE).is_success)

    def test_invite_rotation_and_environment_fallback(self):
        guest = self.client()
        guest.get("/api/home")
        env = secrets.token_urlsafe()
        with patch.object(main, "INVITE", env):
            data = account("invited")
            self.assertEqual(
                guest.post("/api/auth/register", json=data).status_code, 400
            )
            self.assertTrue(
                self.client()
                .post("/api/auth/register", json=dict(**data, invite=env))
                .is_success
            )
            first = self.post("invite").json()["invite"]
            second = self.post("invite").json()["invite"]
            self.assertNotEqual(first, second)
            with main.db() as c:
                members.initialize(c)
                self.assertTrue(members.invite_required(c, ""))
                dump = "\n".join(c.iterdump())
                self.assertNotIn(first, dump)
                self.assertNotIn(second, dump)
            for old in (env, first, None):
                self.assertEqual(
                    guest.post(
                        "/api/auth/register",
                        json=dict(**account("rejected"), invite=old),
                    ).status_code,
                    400,
                )
        self.assertTrue(guest.get("/api/home").json()["invite"])
        self.assertEqual(guest.get("/api/square").status_code, 401)
        self.assertEqual(self.admin.get(BASE).json(), {"generated": True, "limit": 0})
        self.assertTrue(
            guest.post(
                "/api/auth/register", json=dict(**account("allowed"), invite=second)
            ).is_success
        )
        self.assertTrue(self.peer.get("/api/square").is_success)

    def test_registration_limit(self):
        for limit in (-1, True, 1.2, 1_000_001):
            self.assertEqual(self.post("limit", limit=limit).status_code, 400)
        self.assertTrue(self.post("limit", limit=3).is_success)
        with main.db() as c:
            members.initialize(c)
        self.assertEqual(self.admin.get(BASE).json()["limit"], 3)
        guests = [self.client(), self.client()]
        for guest in guests:
            guest.get("/api/home")

        def register(i):
            return (
                guests[i]
                .post("/api/auth/register", json=account(f"student-{i}"))
                .status_code
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(register, range(2))), [200, 403])
        self.assertTrue(
            self.admin.post(
                "/api/admin/user", json={"id": self.other, "disabled": True}
            ).is_success
        )
        self.assertEqual(
            self.client().post("/api/auth/register", json=account("full")).status_code,
            403,
        )
        self.assertTrue(self.post("create", **account("manual")).is_success)
        self.assertTrue(self.post("limit", limit=0).is_success)
        self.assertTrue(
            self.client()
            .post("/api/auth/register", json=account("unlimited"))
            .is_success
        )
