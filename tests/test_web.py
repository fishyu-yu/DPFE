import contextlib
import importlib.util
import secrets
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.web import allowed_origins


class WebOriginTests(unittest.TestCase):
    def test_default_full_deployment(self):
        compose = Path("compose.yaml").read_text()
        for setting in (
            "${BUILD_TARGET:-full}",
            "${BIND_IP:-127.0.0.1}:${PORT:-8010}:8000",
            "${VOLUME_NAME:-dppffe-study}",
            "study:/data",
            "${COOKIE_SECURE:-0}",
            "${WEB_ALLOWED_ORIGINS:-}",
        ):
            self.assertIn(setting, compose)
        self.assertIn(
            "FROM service AS full\nCOPY --from=ui /web/dist ./dist",
            Path("Dockerfile").read_text(),
        )
        defaults = Path(".env.example").read_text().splitlines()
        for setting in (
            "BUILD_TARGET=full",
            "PORT=8010",
            "VOLUME_NAME=dppffe-study",
            "COOKIE_SECURE=0",
        ):
            self.assertIn(setting, defaults)
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (root / "dist/assets").mkdir(parents=True)
        (root / "dist/index.html").write_text("home")
        (root / "dist/assets/app.js").write_text("app")
        spec = importlib.util.spec_from_file_location(
            "backend._full", Path("backend/main.py").resolve()
        )
        site = importlib.util.module_from_spec(spec)
        with (
            contextlib.chdir(root),
            patch.dict(
                "os.environ",
                DATA_DIR=str(root),
                COOKIE_SECURE="1",
                WEB_ALLOWED_ORIGINS="",
                ALLOW_GUEST="1",
            ),
        ):
            spec.loader.exec_module(site)
            with TestClient(site.app, base_url="https://exam.example") as client:
                self.assertEqual(client.get("/").text, "home")
                for path in ["/", "/assets/app.js", "/admin", "/admin/"]:
                    response = client.get(path, follow_redirects=False)
                    self.assertNotIn("cache-control", response.headers)
                    if path.startswith("/admin"):
                        self.assertEqual(response.status_code, 302)
                        self.assertEqual(response.headers["location"], "/#/admin")
                health = client.get("/api/health")
                self.assertEqual(health.headers["cache-control"], "no-store")
                self.assertEqual(
                    set(health.json()),
                    {
                        "ok",
                        "version",
                        "api_version",
                        "token_auth",
                        "push_platforms",
                        "min_client_version",
                    },
                )
                self.assertTrue(health.json()["token_auth"])
                response = client.post(
                    "/api/demo",
                    headers={"origin": "https://exam.example", "x-study": "1"},
                )
                self.assertEqual(response.status_code, 200)
                self.assertNotIn("access-control-allow-origin", response.headers)
                cookie = response.headers["set-cookie"].lower()
                for part in ["sid=", "httponly", "samesite=lax", "secure"]:
                    self.assertIn(part, cookie)
                self.assertNotIn("domain=", cookie)
                home = client.get(
                    "/api/home", headers={"origin": "http://exam.example"}
                )
                self.assertEqual(home.json()["user"], response.json())
                denied = client.get(
                    "/api/home", headers={"origin": "https://other.example"}
                )
                self.assertEqual(denied.status_code, 403)
                self.assertNotIn("access-control-allow-origin", denied.headers)
                self.assertNotIn("cache-control", denied.headers)

    def test_config(self):
        self.assertEqual(allowed_origins(""), set())
        for value in [
            "*",
            "https://*.x",
            "http://x",
            "https://x/",
            "null",
            "https://a@x",
            "https://x:99999",
        ]:
            with self.assertRaises(ValueError):
                allowed_origins(value)

    def test_cookie_and_token_policies(self):
        origin = "https://web.example:8443"
        password = secrets.token_hex(16)
        root = self.enterContext(tempfile.TemporaryDirectory())
        with patch.dict(
            "os.environ",
            DATA_DIR=root,
            WEB_ALLOWED_ORIGINS=origin,
            COOKIE_SECURE="1",
            ADMIN_USER="webadmin",
            ADMIN_PASSWORD=password,
        ):
            spec = importlib.util.spec_from_file_location(
                "backend._web", Path("backend/main.py")
            )
            site = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(site)
            c = self.enterContext(TestClient(site.app, base_url="https://api.example"))
            url = "/api/auth/login"
            headers = {"origin": origin, "x-study": "1"}
            preflight = c.options(
                url,
                headers={
                    "origin": origin,
                    "access-control-request-method": "POST",
                    "access-control-request-headers": "content-type,x-study",
                },
            )
            health = c.get("/api/health", headers=headers)
            self.assertEqual(health.headers["access-control-allow-origin"], origin)
            login = c.post(
                url, headers=headers, json={"name": "webadmin", "password": password}
            )
            for r in [preflight, login, c.get("/api/home", headers=headers)]:
                self.assertEqual(r.status_code, 200)
                self.assertEqual(
                    r.headers.get_list("access-control-allow-origin"), [origin]
                )
                self.assertEqual(r.headers["access-control-allow-credentials"], "true")
                self.assertIn("Origin", r.headers["vary"])
                self.assertEqual(r.headers["cache-control"], "no-store")
            self.assertIn("sid", c.cookies)
            for evil in [
                "https://web.example",
                "http://api.example",
                "https://web.example:8444",
                "null",
            ]:
                r = c.post(
                    "/api/auth/logout",
                    headers={
                        "origin": evil,
                        "x-forwarded-host": "web.example",
                        "x-study": "1",
                    },
                )
                self.assertEqual(r.status_code, 403)
                self.assertNotIn("access-control-allow-origin", r.headers)
                self.assertEqual(r.headers["cache-control"], "no-store")
            self.assertEqual(c.post(url, headers={"origin": origin}).status_code, 403)
            self.assertEqual(
                c.post("/api/auth/logout", headers=headers, json={}).status_code, 200
            )
            c.cookies.clear()
            r = c.options(
                "/api/auth/token/login",
                headers={
                    "origin": origin,
                    "access-control-request-method": "POST",
                    "access-control-request-headers": "x-study-client,x-study",
                },
            )
            self.assertEqual(r.headers.get_list("access-control-allow-origin"), ["*"])
            self.assertNotIn("access-control-allow-credentials", r.headers)
