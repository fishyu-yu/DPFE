import importlib.util
import io
import secrets
import sqlite3
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from registration import verified

from backend import backup

TOKEN = "/api/auth/token/"
ORIGINS = (
    "capacitor://localhost",
    "https://localhost",
    "http://localhost",
    "https://study.example",
)


def bearer(pair):
    return {"Authorization": "Bearer " + pair["access_token"]}


def refresh(pair):
    return {"refresh_token": pair["refresh_token"]}


class MobileAuthTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.owner = dict(name="owner", password=secrets.token_urlsafe(20))
        self.member = dict(name="student", password=secrets.token_urlsafe(20))
        self.enterContext(
            patch.dict(
                "os.environ",
                DATA_DIR=str(self.root),
                ADMIN_USER=self.owner["name"],
                ADMIN_PASSWORD=self.owner["password"],
                COOKIE_SECURE="0",
                ALLOW_GUEST="1",
                ALLOW_PUBLIC_PRACTICE="1",
            )
        )
        spec = importlib.util.spec_from_file_location(
            "backend._mobile_test", Path(backup.__file__).with_name("main.py")
        )
        self.site = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.site)
        self.web = self.client()
        self.app = self.client(**{"x-study-client": "token", "origin": ORIGINS[0]})

    def client(self, **headers):
        return self.enterContext(
            TestClient(self.site.app, headers={"x-study": "1", **headers})
        )

    def assert_cors(self, response):
        self.assertEqual(response.headers["access-control-allow-origin"], "*")
        self.assertNotIn("access-control-allow-credentials", response.headers)
        self.assertNotIn("set-cookie", response.headers)

    def issue(self, action, body, **kwargs):
        result = self.app.post(TOKEN + action, json=body, **kwargs)
        result.raise_for_status()
        self.assert_cors(result)
        self.assertEqual(result.headers["cache-control"], "no-store")
        pair = result.json()
        self.assertEqual(set(pair), {"access_token", "refresh_token", "user"})
        self.assertNotEqual(pair["access_token"], pair["refresh_token"])
        return pair

    def assert_revoked(self, pair):
        home = self.app.get("/api/home", headers=bearer(pair))
        self.assertEqual(home.status_code, 401)
        self.assert_cors(home)
        response = self.app.post(TOKEN + "refresh", json=refresh(pair))
        self.assertEqual(response.status_code, 401)
        self.assert_cors(response)

    def test_cross_origin_preflight_health_and_public_access(self):
        client = self.enterContext(TestClient(self.site.app))
        for origin in ORIGINS:
            with self.subTest(origin=origin):
                health = client.get("/api/health", headers={"origin": origin})
                self.assert_cors(health)
                info = health.json()
                self.assertTrue(info["ok"] and info["token_auth"])
                self.assertEqual(info["version"], self.site.app.version)
                self.assertEqual(info["api_version"], 1)
                self.assertIn(
                    "connect-src 'self' https:",
                    health.headers["content-security-policy"],
                )
                for path in (TOKEN + "login", "/api/auth/send-code", "/api/state"):
                    required = {
                        "authorization",
                        "content-type",
                        "x-study-client",
                        "x-study",
                    }
                    result = client.options(
                        path,
                        headers={
                            "origin": origin,
                            "access-control-request-method": "POST",
                            "access-control-request-headers": ", ".join(required),
                        },
                    )
                    result.raise_for_status()
                    self.assert_cors(result)
                    self.assertTrue(
                        required
                        <= set(
                            result.headers["access-control-allow-headers"]
                            .lower()
                            .split(", ")
                        )
                    )
                home = self.app.get("/api/home", headers={"origin": origin})
                self.assert_cors(home)
                self.assertTrue(home.json()["local"])
        self.assertEqual(client.post(TOKEN + "login", json=self.owner).status_code, 403)
        result = self.app.post("/api/auth/send-code", json={"email": "invalid"})
        self.assert_cors(result)
        self.assertEqual(result.status_code, 400)

    def test_cookie_and_bearer_are_not_interchangeable(self):
        self.assertTrue(self.web.post("/api/auth/login", json=self.owner).json())
        sid = self.web.cookies["sid"]
        pair = self.issue("register", verified(self.site, self.member))
        self.assertFalse(self.app.cookies)
        self.assertFalse(
            self.web.get("/api/home", headers=bearer(pair)).json()["admin"]
        )
        self.assertTrue(
            self.web.get("/api/home", headers={"x-study-client": "token"}).json()[
                "local"
            ]
        )
        for value in (sid, pair["refresh_token"], "invalid"):
            response = self.web.get(
                "/api/home", headers={"authorization": "Bearer " + value}
            )
            self.assertEqual(response.status_code, 401)
        for value in (pair["access_token"], pair["refresh_token"]):
            other = self.client()
            other.cookies.set("sid", value)
            self.assertEqual(other.get("/api/square").status_code, 401)
        for headers in ({}, {"x-study-client": "token"}, bearer(pair)):
            for path in ("/api/auth/logout", "/api/admin/members/limit"):
                result = self.web.post(
                    path, headers={"origin": ORIGINS[0], **headers}, json={"limit": 1}
                )
                self.assertEqual(result.status_code, 403)
                self.assertNotIn("access-control-allow-origin", result.headers)
        blocked = self.web.get("/api/home", headers={"origin": ORIGINS[-1]})
        self.assertEqual(blocked.status_code, 403)
        self.assertNotIn("access-control-allow-origin", blocked.headers)
        for path in ("/api/auth/login", "/api/auth/logout", "/api/demo"):
            result = self.app.post(path, json=self.owner)
            self.assertEqual(result.status_code, 403)
            self.assertNotIn("set-cookie", result.headers)
        self.assertEqual(self.web.cookies["sid"], sid)
        self.assertTrue(self.web.get("/api/home").json()["admin"])
        self.assertTrue(self.web.post("/api/auth/logout", json={}).json())
        self.assertNotIn("sid", self.web.cookies)
        self.assertEqual(
            self.app.get("/api/home", headers=bearer(pair)).json()["user"], pair["user"]
        )

    def test_login_refresh_rotation_expiration_and_device_logout(self):
        pair = self.issue("login", self.owner)
        with self.site.db() as c:
            stored = "\n".join(c.iterdump())
            for secret in (
                pair["access_token"],
                pair["refresh_token"],
                self.owner["password"],
            ):
                self.assertNotIn(secret, stored)
            c.execute("UPDATE sessions SET expire=0")
        # Cleanup during a separate login must not discard the live refresh grant.
        other = self.issue("login", self.owner)
        self.assertEqual(
            self.app.get("/api/home", headers=bearer(pair)).status_code, 401
        )
        self.assertEqual(
            self.app.post(
                TOKEN + "refresh", json={"refresh_token": pair["access_token"]}
            ).status_code,
            401,
        )
        rotated = self.issue("refresh", refresh(pair))
        self.assertEqual(rotated["user"], pair["user"])
        for field in ("access_token", "refresh_token"):
            self.assertNotEqual(rotated[field], pair[field])
        self.assert_revoked(pair)
        pulse = dict(user=rotated["user"], tab="one", course="math", milliseconds=0)
        self.app.post(
            "/api/state/practice", headers=bearer(rotated), json=pulse
        ).raise_for_status()
        online = "/api/study/online"
        self.assertTrue(self.app.get(online, headers=bearer(other)).json()[0]["me"])
        for _ in range(2):
            response = self.app.post(TOKEN + "logout", json=refresh(rotated))
            self.assert_cors(response)
            self.assertEqual(response.json(), {"ok": True})
        self.assert_revoked(rotated)
        self.assertEqual(self.app.get(online, headers=bearer(other)).json(), [])
        self.assertTrue(self.app.get("/api/admin", headers=bearer(other)).is_success)
        with self.site.db() as c:
            c.execute("UPDATE mobile_sessions SET expire=0")
        self.assertEqual(
            self.app.post(TOKEN + "refresh", json=refresh(other)).status_code, 401
        )

    def test_only_one_concurrent_refresh_succeeds(self):
        original = self.issue("login", self.owner)
        clients = [self.client(), self.client()]
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(
                pool.map(
                    lambda c: c.post(TOKEN + "refresh", json=refresh(original)), clients
                )
            )
        self.assertEqual(sorted(r.status_code for r in responses), [200, 401])
        self.assert_revoked(original)
        winner = next(r.json() for r in responses if r.is_success)
        self.assertTrue(self.app.get("/api/admin", headers=bearer(winner)).is_success)

    def test_demo_registration_and_policy(self):
        demo = self.issue("demo", {})
        self.assertTrue(self.app.get("/api/home", headers=bearer(demo)).json()["guest"])
        self.assertEqual(
            self.app.get("/api/admin", headers=bearer(demo)).status_code, 403
        )
        self.assertEqual(
            self.app.post(TOKEN + "register", json=self.member).status_code, 400
        )
        member = self.issue(
            "register", verified(self.site, self.member), headers=bearer(demo)
        )
        self.assertEqual(member["user"], demo["user"])
        self.assert_revoked(demo)
        self.assertEqual(
            self.app.get("/api/admin", headers=bearer(member)).status_code, 403
        )
        another = self.issue("demo", {})
        admin = self.issue("login", self.owner)
        self.app.post(
            "/api/admin/settings",
            headers=bearer(admin),
            json=dict(registration=False, shared_ai=False, quota=0),
        ).raise_for_status()
        self.assert_revoked(another)
        for path in ("demo", "register"):
            self.assertEqual(
                self.app.post(TOKEN + path, json=self.member).status_code, 403
            )
        self.assertEqual(self.issue("refresh", refresh(member))["user"], member["user"])

    def test_role_disable_and_password_reset_revoke_both_channels(self):
        admin = self.issue("login", self.owner)
        member = self.issue("register", verified(self.site, self.member))
        self.web.post("/api/auth/login", json=self.member).raise_for_status()
        target = {"id": member["user"]}
        for path, params in (
            ("members/role", {"admin": True}),
            ("user", {"disabled": True}),
            ("user", {"disabled": False}),
        ):
            self.app.post(
                "/api/admin/" + path, headers=bearer(admin), json={**target, **params}
            ).raise_for_status()
            self.assert_revoked(member)
            if path == "members/role":
                self.assertEqual(self.web.get("/api/square").status_code, 401)
                member = self.issue("login", self.member)
            elif params["disabled"]:
                self.assertEqual(
                    self.app.post(TOKEN + "login", json=self.member).status_code, 400
                )
        member = self.issue("login", self.member)
        temporary = secrets.token_urlsafe(20)
        self.app.post(
            "/api/admin/members/reset",
            headers=bearer(admin),
            json={**target, "password": temporary},
        ).raise_for_status()
        self.assert_revoked(member)
        pending = self.issue("login", {**self.member, "password": temporary})
        self.assertTrue(
            self.app.get("/api/home", headers=bearer(pending)).json()["reset"]
        )
        self.assertEqual(
            self.app.get("/api/admin", headers=bearer(pending)).status_code, 403
        )
        changed = self.app.post(
            "/api/password",
            headers=bearer(pending),
            json={"current": temporary, "password": self.member["password"]},
        )
        changed.raise_for_status()
        self.assert_cors(changed)
        self.assert_revoked(pending)

    def test_backup_omits_grants_and_legacy_restore_revokes_every_session(self):
        admin = self.issue("login", self.owner)
        self.web.post("/api/auth/login", json=self.owner).raise_for_status()
        url = "/api/admin/backup"
        snapshot = self.app.post(url, headers=bearer(admin)).raise_for_status().json()
        data = (
            self.app.get(url + "/" + snapshot["id"], headers=bearer(admin))
            .raise_for_status()
            .content
        )
        raw = self.root / "old.db"
        backup._decrypt(io.BytesIO(data), raw, self.site.cipher)
        with closing(sqlite3.connect(raw)) as c, c:
            for table in ("sessions", "mobile_sessions"):
                self.assertFalse(c.execute(f"SELECT 1 FROM {table}").fetchone())
            c.execute("DROP TABLE mobile_sessions")
        old = io.BytesIO()
        backup._encrypt(raw, old, self.site.cipher)
        result = self.app.post(
            url + "/restore",
            headers=bearer(admin),
            data={"password": self.owner["password"], "confirm": "恢复数据库"},
            files={"file": ("old.dppffe", old.getvalue())},
        )
        result.raise_for_status()
        self.assert_cors(result)
        self.assertTrue(result.json()["sessions_revoked"])
        self.assert_revoked(admin)
        self.assertEqual(self.web.get("/api/admin").status_code, 401)

    def test_delete_account_revokes_grants_and_preserves_banks(self):
        data = verified(self.site, self.member)
        pair = self.issue("register", data)
        user = pair["user"]
        self.web.post("/api/auth/login", json=self.member).raise_for_status()
        headers = bearer(pair)

        def remove(**values):
            return self.app.request(
                "DELETE", "/api/account", headers=headers, json={"user": user, **values}
            )

        self.assertEqual(remove(password="incorrect").status_code, 400)
        self.assertEqual(
            remove(user="other", password=data["password"]).status_code, 403
        )
        self.site.room.post(user, "private message")
        upload = self.app.post(
            "/api/imports",
            headers=headers,
            files={"file": ("mine.txt", b"private upload")},
        )
        self.assertEqual(upload.status_code, 202, upload.text)
        with self.site.db() as c:
            c.execute("INSERT INTO courses VALUES('mine',?,'share',0,'{}',1)", (user,))
            c.execute("INSERT INTO course_files VALUES('mine','doc','a.txt',x'4142')")
            c.execute("INSERT INTO joined VALUES('other','mine')")
            c.execute("INSERT INTO joined VALUES(?,'another')", (user,))
            c.execute("INSERT INTO chat_blocks VALUES(?, 'someone')", (user,))
            c.execute("INSERT INTO chat_blocks VALUES('someone', ?)", (user,))
            c.execute("INSERT INTO chat_mutes VALUES(?,0)", (user,))
            c.execute(
                "INSERT INTO chat_reports(reporter,author,message_id,snapshot,reason,created) VALUES('someone',?,1,'private message','其他',0)",
                (user,),
            )
            c.execute("INSERT INTO practice(user) VALUES(?)", (user,))
            c.execute("INSERT INTO usage VALUES(?,'2026-01-01',1)", (user,))
            c.execute("INSERT INTO mail_requests VALUES(?,0)", (data["email"],))
        result = remove(password=data["password"])
        result.raise_for_status()
        self.assert_cors(result)
        self.assert_revoked(pair)
        self.assertEqual(self.web.get("/api/square").status_code, 401)
        self.assertFalse(self.site.room.messages)
        with self.site.db() as connection:
            self.assertEqual(
                connection.execute(
                    "SELECT data FROM course_files WHERE course='mine'"
                ).fetchone()[0],
                b"AB",
            )
        with self.site.imports.db() as c:
            self.assertFalse(
                c.execute("SELECT 1 FROM jobs WHERE owner=?", (user,)).fetchone()
            )
        with self.site.db() as c:
            for table in ("sessions", "joined", "practice", "usage"):
                self.assertFalse(
                    c.execute(f"SELECT * FROM {table} WHERE user=?", (user,)).fetchone()
                )
            self.assertFalse(
                c.execute("SELECT * FROM people WHERE id=?", (user,)).fetchone()
            )
            self.assertFalse(c.execute("SELECT * FROM mobile_sessions").fetchone())
            for table in ("chat_blocks", "chat_mutes", "chat_reports"):
                self.assertFalse(c.execute(f"SELECT 1 FROM {table}").fetchone())
            self.assertFalse(
                c.execute(
                    "SELECT * FROM mail_requests WHERE email=?", (data["email"],)
                ).fetchone()
            )
            self.assertFalse(
                c.execute(
                    "SELECT * FROM audit WHERE actor=?", (data["name"],)
                ).fetchone()
            )
            self.assertIsNotNone(
                c.execute(
                    "SELECT * FROM courses WHERE id='mine' AND owner='deleted' AND code='share' AND visible=0"
                ).fetchone()
            )
            self.assertIsNotNone(
                c.execute(
                    "SELECT * FROM joined WHERE user='other' AND course='mine'"
                ).fetchone()
            )

    def test_cannot_delete_last_usable_admin(self):
        pair = self.issue("login", self.owner)
        result = self.app.request(
            "DELETE",
            "/api/account",
            headers=bearer(pair),
            json={"user": pair["user"], "password": self.owner["password"]},
        )
        self.assertEqual(result.status_code, 403)
        self.assertTrue(self.app.get("/api/home", headers=bearer(pair)).json()["admin"])

    def test_rate_limit_shared_with_web(self):
        self.site.attempts["testclient"] = [time.time()] * 19
        wrong = self.app.post(TOKEN + "login", json=self.member)
        self.assertEqual(wrong.status_code, 400)
        self.assertNotIn(self.member["password"], wrong.text)
        self.assertEqual(
            self.web.post("/api/auth/login", json=self.owner).status_code, 429
        )
        self.assertEqual(
            self.app.post(TOKEN + "login", json=self.owner).status_code, 429
        )
