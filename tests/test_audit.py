import json
import sqlite3
import tempfile
import unittest
from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend import audit


class AuditTests(unittest.TestCase):
    @contextmanager
    def db(self):
        with closing(sqlite3.connect(self.path)) as c, c:
            c.row_factory = sqlite3.Row
            yield c

    def setUp(self):
        root = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(root) / "audit.db"
        self.actor = {"id": "u1", "name": "管理员", "admin": True}
        with self.db() as c:
            c.executescript("""
                CREATE TABLE people(id TEXT PRIMARY KEY, password TEXT, state TEXT);
                CREATE TABLE courses(owner TEXT, body TEXT);
                CREATE TABLE usage(user TEXT, day TEXT, n INTEGER);
            """)
            audit.initialize(c)
            audit.initialize(c)

        def admin():
            if not self.actor["admin"]:
                raise HTTPException(403, "仅管理员可用")
            return self.actor

        app = FastAPI()
        app.include_router(audit.routes(self.db, admin), prefix="/api")
        self.client = self.enterContext(TestClient(app))

    def test_admin_only(self):
        self.actor["admin"] = False
        for method, endpoint in [
            ("GET", "overview"),
            ("GET", "logs"),
            ("POST", "clear"),
        ]:
            with self.subTest(endpoint=endpoint):
                response = self.client.request(method, "/api/audit/" + endpoint)
                self.assertEqual(response.status_code, 403)

    def test_private_payloads_never_stored(self):
        with self.db() as c:
            actor = c.execute(
                "SELECT '昵称' name, 'private-password' password, 'private-state' state"
            ).fetchone()
        for detail in [
            "API_KEY=sk-private-key",
            "password: private-password",
            "Bearer private-token",
            '{"messages":[{"content":"private-prompt"}]}',
            {"state": {"notes": "private-note"}},
            "private-response",
            "HTTP 500" + "x" * 500 + "private-tail",
        ]:
            audit.record(self.db, actor, "ai.call", "sk-private-target", detail)
        audit.record(self.db, actor, "admin.change", "course-1", "questions=32")
        with self.db() as c:
            stored = c.execute("SELECT * FROM audit").fetchall()
            self.assertNotIn("private-", repr([tuple(r) for r in stored]))
            self.assertTrue(all(len(r["detail"]) <= 120 for r in stored))
        response = self.client.get("/api/audit/logs")
        self.assertNotIn("private-", response.text)
        first = response.json()[0]
        self.assertEqual(first["actor"], "昵称")
        self.assertEqual(first["action"], "admin.change")
        self.assertEqual(first["target"], "course-1")
        self.assertEqual(first["detail"], "questions=32")

    def test_limit_and_order(self):
        with self.db() as c:
            c.executemany(
                "INSERT INTO audit(at,actor,action,target,detail) VALUES(1,'系统','update',?,'')",
                [(str(n),) for n in range(201)],
            )
        path = "/api/audit/logs"
        self.assertEqual(len(self.client.get(path).json()), 100)
        self.assertEqual(len(self.client.get(path + "?limit=200").json()), 200)
        logs = self.client.get(path + "?limit=2").json()
        self.assertEqual([row["target"] for row in logs], ["200", "199"])
        for limit in ["0", "-1", "201", "invalid"]:
            self.assertEqual(self.client.get(path + "?limit=" + limit).status_code, 422)

    def test_clear_keeps_boundary(self):
        with patch.object(audit.time, "time", return_value=1800000000):
            cutoff = (1800000000 - 30 * 86400) * 1000
            with self.db() as c:
                c.executemany(
                    "INSERT INTO audit(at,actor,action,target,detail) VALUES(?,'系统','update','','')",
                    [(cutoff - 1,), (cutoff,), (cutoff + 1,)],
                )
            self.assertEqual(
                self.client.post("/api/audit/clear").json(), {"deleted": 1}
            )
            logs = self.client.get("/api/audit/logs").json()
            self.assertEqual([row["at"] for row in logs], [cutoff + 1, cutoff])

    def test_overview(self):
        today = datetime.now(timezone(timedelta(hours=8))).date()
        first = str(today - timedelta(days=6))
        old = str(today - timedelta(days=7))
        state = json.dumps(
            {
                "days": {first: {"n": 2}, str(today): {"n": 3}, old: {"n": 100}},
                "chats": {"q": "private-conversation"},
            }
        )
        with self.db() as c:
            c.executemany(
                "INSERT INTO people VALUES(?,?,?)",
                [
                    ("u1", "hash", state),
                    ("u2", "hash", "{}"),
                    ("u3", "hash", "invalid"),
                    ("guest", None, state),
                ],
            )
            c.executemany(
                "INSERT INTO courses VALUES(?,?)",
                [
                    ("u1", '{"questions":[{},{}]}'),
                    ("system", '{"questions":[]}'),
                    ("pack", '{"questions":[{}]}'),
                    ("pack_source", '{"questions":[{}]}'),
                ],
            )
            c.executemany(
                "INSERT INTO usage VALUES(?,?,?)",
                [("u1", first, 2), ("u2", str(today), 3), ("u3", old, 10)],
            )
            c.execute(
                "INSERT INTO audit(at,actor,action,target,detail) VALUES(1,'系统','error','','')"
            )
        audit.record(self.db, self.actor, "ai.call", detail="chat ok")
        audit.record(self.db, self.actor, "ai.call", detail="solve error")
        audit.record(
            self.db, None, "auth.login", detail="/api/auth/{action} · HTTP 400"
        )
        audit.record(self.db, None, "error", detail="HTTP 500")
        self.assertEqual(
            self.client.get("/api/audit/overview").json(),
            {
                "users": 3,
                "active7": 2,
                "courses": 2,
                "questions": 2,
                "answers7": 5,
                "aiToday": 3,
                "ai7": 5,
                "errors7": 3,
            },
        )
