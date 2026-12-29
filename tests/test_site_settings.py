import base64
import json
import os
import sqlite3
import tempfile
import unittest
from contextlib import closing, contextmanager
from datetime import date
from pathlib import Path
from unittest.mock import patch

import httpx
from cryptography.fernet import Fernet
from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient

from backend import site_settings as settings


ROOT = "/api/admin/config"
AI = dict(base="https://ai.example.org/v1", model="demo", key="test-secret-123456")
ENV = dict(AI_BASE=AI["base"], AI_MODEL="fallback", AI_KEY="env-secret-123456")


def admin(req: Request):
    if not req.headers.get("role"):
        raise HTTPException(401)
    if req.headers["role"] != "admin":
        raise HTTPException(403)
    return {"id": "owner", "admin": True}


class SiteSettingsTests(unittest.TestCase):
    @contextmanager
    def db(self):
        with closing(sqlite3.connect(self.path)) as c, c:
            c.row_factory = sqlite3.Row
            yield c

    def setUp(self):
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "study.db"
        self.enterContext(patch.dict(os.environ, AI_BASE="", AI_MODEL="", AI_KEY=""))
        self.cipher = Fernet(Fernet.generate_key())
        with self.db() as c:
            c.executescript("""
                CREATE TABLE settings(id INTEGER PRIMARY KEY, registration INTEGER, quota INTEGER, shared_ai INTEGER);
                INSERT INTO settings VALUES(1,0,NULL,1);
                CREATE TABLE usage(user TEXT,day TEXT,n INTEGER,PRIMARY KEY(user,day));
            """)
            settings.initialize(c)
        app = FastAPI()
        app.include_router(
            settings.routes(self.db, admin, self.cipher, date.today, 2),
            prefix="/api/admin",
        )
        self.client = self.enterContext(TestClient(app, headers={"role": "admin"}))

    def test_admin_required(self):
        for method, path in [
            ("GET", "/site"),
            ("GET", "/ai"),
            ("POST", "/site"),
            ("POST", "/ai"),
            ("POST", "/ai/test"),
        ]:
            for role, status in [("", 401), ("member", 403)]:
                with self.subTest(method=method, path=path, role=role):
                    response = self.client.request(
                        method, ROOT + path, headers={"role": role}, json={}
                    )
                    self.assertEqual(response.status_code, status)

    def test_site_and_migration(self):
        self.assertEqual(self.client.get(ROOT + "/site").json()["name"], "DPFE")
        logo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
        site = dict(name="练习", description="复习平台", announcement="欢迎", logo=logo)
        self.assertEqual(self.client.post(ROOT + "/site", json=site).json(), site)
        with self.db() as c:
            settings.initialize(c)
            self.assertEqual(settings.get_public(c), site)
            row = c.execute(
                "SELECT registration,quota,shared_ai FROM settings"
            ).fetchone()
            self.assertEqual(tuple(row), (0, None, 1))
        for invalid in (
            "<svg onload='alert(1)'/>",
            "data:image/svg+xml;base64,PHN2Zy8+",
            "data:image/png;base64,PHN2Zy8+",
            "data:image/jpeg;base64,not-valid",
            logo.replace("png", "jpeg"),
            "https://example.org/logo.png",
            "data:image/png;base64,"
            + base64.b64encode(b"\x89PNG\r\n\x1a\n" + bytes(99000)).decode(),
        ):
            response = self.client.post(ROOT + "/site", json={**site, "logo": invalid})
            self.assertEqual(response.status_code, 400)
        self.assertEqual(self.client.get(ROOT + "/site").json(), site)
        self.assertEqual(
            self.client.post(ROOT + "/site", json={"name": "练习"}).json()["logo"], ""
        )

    def test_secret_storage_and_fallback(self):
        with patch.dict(os.environ, ENV):
            response = self.client.post(ROOT + "/ai", json=AI)
            expected = dict(base=AI["base"], model=AI["model"], ready=True)
            self.assertEqual(response.json(), expected)
            self.assertEqual(self.client.get(ROOT + "/ai").json(), expected)
            with self.db() as c:
                settings.initialize(c)
                self.assertEqual(settings.get_ai(c, self.cipher, ENV), AI)
                blob = c.execute("SELECT ai_key_blob FROM settings").fetchone()[0]
                self.assertEqual(self.cipher.decrypt(blob).decode(), AI["key"])
                self.assertFalse(settings.get_ai(c, Fernet(Fernet.generate_key()), ENV))
            for secret in (AI["key"], ENV["AI_KEY"]):
                self.assertNotIn(secret.encode(), self.path.read_bytes())
                for path in ("/site", "/ai"):
                    result = self.client.get(ROOT + path).text
                    self.assertNotIn(secret, result)
                    self.assertNotIn(blob.decode(), result)
            self.assertEqual(
                self.client.post(
                    ROOT + "/ai", json={"base": AI["base"], "model": "new"}
                ).status_code,
                400,
            )
            self.assertEqual(self.client.get(ROOT + "/ai").json(), expected)
            with self.db() as c:
                c.execute("UPDATE settings SET ai_key_blob=?", (b"invalid",))
            self.assertFalse(self.client.get(ROOT + "/ai").json()["ready"])
            self.assertTrue(
                self.client.post(ROOT + "/ai", json={"clear": True}).is_success
            )
            with self.db() as c:
                self.assertEqual(
                    settings.get_ai(c, self.cipher, ENV)["key"], ENV["AI_KEY"]
                )
                self.assertIsNone(
                    c.execute("SELECT ai_key_blob FROM settings").fetchone()[0]
                )
        self.assertFalse(self.client.get(ROOT + "/ai").json()["ready"])

    def test_any_provider_is_accepted_and_malformed_rejected(self):
        for base in (
            "https://ai.example.org/v1",
            "https://api.moonshot.cn/v1",
            "https://openrouter.ai/api/v1",
            "http://localhost:11434/v1",
            "http://192.168.1.20:8080/v1",
            "https://ai.example.org:8443/v1",
            "http://[::1]:11434/v1",
        ):
            with self.subTest(base=base):
                result = self.client.post(ROOT + "/ai", json={**AI, "base": base})
                self.assertEqual(result.status_code, 200, result.text)
                self.assertEqual(result.json()["base"], base)
                self.assertNotIn(AI["key"], result.text)
        for base in (
            "ai.example.org/v1",
            "ftp://ai.example.org/v1",
            "https://",
            "https://ai.example.org/v1?key=x",
            "https://ai.example.org/v1#x",
            "https://user:pass@ai.example.org/v1",
            "https://evil.test\\@ai.example.org/v1",
            "https://ai.example.org:bad/v1",
            "https://ai.example.org:99999/v1",
            "https://[invalid",
            "https://ai.example.org/v 1",
            "https://ai.example.org/v1\x01",
            "https://ai.example.org/" + "a" * 512,
            "javascript:alert(1)",
        ):
            with self.subTest(base=base):
                result = self.client.post(ROOT + "/ai", json={**AI, "base": base})
                self.assertEqual(result.status_code, 400)
                self.assertNotIn(AI["key"], result.text)
        self.assertTrue(self.client.post(ROOT + "/ai", json={"clear": True}).is_success)
        with patch.dict(os.environ, {**ENV, "AI_BASE": "http://localhost:11434/v1"}):
            with self.db() as c:
                self.assertEqual(
                    settings.get_ai(c, self.cipher, os.environ)["base"],
                    "http://localhost:11434/v1",
                )
        with (
            patch.dict(os.environ, {**ENV, "AI_BASE": "ftp://localhost"}),
            patch.object(httpx, "AsyncClient") as client,
        ):
            self.assertEqual(self.client.post(ROOT + "/ai/test").status_code, 400)
            client.assert_not_called()

    def test_timeout_is_redacted_and_charged(self):
        self.assertTrue(self.client.post(ROOT + "/ai", json=AI).is_success)
        with patch.object(
            httpx.AsyncClient, "stream", side_effect=httpx.ReadTimeout(AI["key"])
        ):
            result = self.client.post(ROOT + "/ai/test")
        self.assertEqual(result.json(), {"ok": False, "status": 0})
        with self.db() as c:
            self.assertEqual(
                c.execute("SELECT n FROM usage WHERE user='owner'").fetchone()[0], 1
            )

    def test_connection_is_fixed_redacted_and_metered(self):
        self.assertTrue(self.client.post(ROOT + "/ai", json=AI).is_success)
        calls = []

        def upstream(request):
            calls.append(request)
            if len(calls) == 1:
                return httpx.Response(200, text=AI["key"])
            return httpx.Response(
                302, headers={"Location": "https://localhost"}, text="sensitive"
            )

        client_type = httpx.AsyncClient

        def mock_client(**kwargs):
            return client_type(transport=httpx.MockTransport(upstream), **kwargs)

        with patch.object(httpx, "AsyncClient", mock_client):
            path = ROOT + "/ai/test"
            result = self.client.post(
                path, json={"messages": "caller input", "base": "https://localhost"}
            )
            self.assertEqual(result.json(), {"ok": True, "status": 200})
            self.assertEqual(
                self.client.post(path).json(), {"ok": False, "status": 302}
            )
            self.assertEqual(self.client.post(path).status_code, 429)
            with self.db() as c:
                row = c.execute("SELECT user,day,n FROM usage").fetchone()
                self.assertEqual(tuple(row), ("owner", str(date.today()), 2))
                c.execute("DELETE FROM usage")
                c.execute("UPDATE settings SET quota=0")
            self.assertEqual(self.client.post(path).status_code, 429)
        self.assertEqual(len(calls), 2)
        self.assertEqual(str(calls[0].url), AI["base"] + "/chat/completions")
        self.assertEqual(calls[0].headers["authorization"], "Bearer " + AI["key"])
        self.assertNotIn(b"caller input", calls[0].content)
        self.assertEqual(
            json.loads(calls[0].content)["messages"], settings.connection_messages()
        )
        self.assertEqual(calls[0].content, calls[1].content)
