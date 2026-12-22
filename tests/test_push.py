import base64
import importlib.util
import io
import json
import os
import secrets
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs

import httpx
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa, utils
from fastapi.testclient import TestClient
from registration import verified

from backend import backup, push

IOS = dict(
    platform="ios",
    token="AB" * 32,
    installation_id="ios-installation-1",
    app_version="0.1.2",
)
ANDROID = dict(
    platform="android",
    token="mock:FCM_token-123456789",
    installation_id="android-installation-1",
    app_version="0.1.2",
)
REGISTER = "/api/push/register"
UNREGISTER = "/api/push/unregister"
SITE = "/api/admin/config/site"


def pem(key):
    return key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode()


def bearer(pair):
    return {"Authorization": "Bearer " + pair["access_token"]}


def decode(value):
    return base64.urlsafe_b64decode(value + "==")


class PushTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.apple = ec.generate_private_key(ec.SECP256R1())
        cls.google = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        cls.account = dict(
            type="service_account",
            project_id="test-project",
            client_email="sender@test-project.iam.gserviceaccount.com",
            private_key=pem(cls.google),
            private_key_id="test-id",
            token_uri="https://ignored.invalid/token",
        )

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.owner = dict(name="owner", password=secrets.token_urlsafe(20))
        self.student = dict(name="student", password=secrets.token_urlsafe(20))
        self.enterContext(
            patch.dict(
                os.environ,
                DATA_DIR=str(self.root),
                ADMIN_USER=self.owner["name"],
                ADMIN_PASSWORD=self.owner["password"],
                COOKIE_SECURE="0",
                ALLOW_GUEST="1",
                DPFE_OFFICIAL_PUSH="1",
                DPFE_APNS_TEAM_ID="1234567890",
                DPFE_APNS_KEY_ID="ABCDEFGHIJ",
                DPFE_APNS_P8=pem(self.apple).replace("\n", "\\n"),
                DPFE_FCM_SERVICE_ACCOUNT_JSON=json.dumps(self.account),
            )
        )
        push._configured.cache_clear()
        self.addCleanup(push._configured.cache_clear)
        spec = importlib.util.spec_from_file_location(
            "backend._push_test", Path(push.__file__).with_name("main.py")
        )
        self.site = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.site)
        self.calls, self.pending = [], []
        self.sent = threading.Event()
        self.transport = self.enterContext(
            patch.object(
                httpx,
                "HTTPTransport",
                side_effect=lambda **kw: httpx.MockTransport(self.provider),
            )
        )
        pool = self.enterContext(ThreadPoolExecutor(max_workers=2))
        workers = self.enterContext(patch.object(push, "_workers"))
        workers.submit.side_effect = lambda *args: self.pending.append(
            pool.submit(*args)
        )
        self.client = self.enterContext(
            TestClient(self.site.app, headers={"x-study": "1"})
        )
        self.admin = self.post("/api/auth/token/login", self.owner)
        self.member = self.post(
            "/api/auth/token/register", verified(self.site, self.student)
        )

    def provider(self, request):
        self.calls.append(request)
        if str(request.url) == push.OAUTH:
            return httpx.Response(
                200, json={"access_token": "test-access", "expires_in": 3600}
            )
        self.sent.set()
        return httpx.Response(200, json={})

    def drain(self):
        for future in self.pending:
            future.result(timeout=5)
        self.pending.clear()

    def post(self, url, body, pair=None):
        response = self.client.post(
            url, json=body, headers=bearer(pair) if pair else {}
        )
        response.raise_for_status()
        return response.json()

    def devices(self):
        with self.site.db() as c:
            return [dict(row) for row in c.execute("SELECT * FROM push_devices")]

    def test_opt_in_validates_each_channel_without_network_or_noise(self):
        self.assertEqual(
            self.client.get("/api/health").json()["push_platforms"], ["ios", "android"]
        )
        with self.assertNoLogs(level="WARNING"):
            for env in (
                {"DPFE_OFFICIAL_PUSH": "0"},
                {"DPFE_APNS_P8": "", "DPFE_FCM_SERVICE_ACCOUNT_JSON": ""},
                {
                    "DPFE_APNS_P8": "not-key",
                    "DPFE_FCM_SERVICE_ACCOUNT_JSON": "not-json",
                },
            ):
                with patch.dict(os.environ, env):
                    self.assertEqual(push.platforms(), [])
                    self.assertFalse(self.post(REGISTER, IOS, self.member)["enabled"])
                    push.notify(self.site.db, "announcement")
            invalid = json.dumps({**self.account, "project_id": "other/../project"})
            with patch.dict(os.environ, DPFE_FCM_SERVICE_ACCOUNT_JSON=invalid):
                self.assertEqual(push.platforms(), ["ios"])
                self.assertFalse(self.post(REGISTER, ANDROID, self.member)["enabled"])
        self.assertFalse(self.pending or self.devices())
        self.transport.assert_not_called()

    def test_only_formal_mobile_grants_and_valid_tokens(self):
        demo = self.post("/api/auth/token/demo", {})
        self.assertEqual(self.client.post(REGISTER, json=IOS).status_code, 401)
        self.post("/api/auth/login", self.owner)
        for headers in ({}, bearer(demo)):
            self.assertEqual(
                self.client.post(REGISTER, headers=headers, json=IOS).status_code, 403
            )
        for changes in (
            {"token": "not-a-hexadecimal-token"},
            {"token": "x" * 4097},
            {"user": self.admin["user"]},
            {"platform": "web"},
        ):
            response = self.client.post(
                REGISTER, headers=bearer(self.member), json={**IOS, **changes}
            )
            self.assertIn(response.status_code, (400, 422))
            self.assertNotIn(IOS["token"], response.text)
        self.assertFalse(self.devices())

    def test_refresh_rebind_unregister_and_logout(self):
        self.post(REGISTER, IOS, self.member)
        (old,) = self.devices()
        self.assertEqual(old["token"], IOS["token"].lower())
        new = {**IOS, "token": "cd" * 32, "app_version": "1.0"}
        self.post(REGISTER, new, self.member)
        refresh = {"refresh_token": self.member["refresh_token"]}
        rotated = self.post("/api/auth/token/refresh", refresh)
        self.post("/api/auth/token/logout", refresh)
        (device,) = self.devices()
        self.assertEqual(
            (device["token"], device["app_version"]), (new["token"], "1.0")
        )
        self.assertGreaterEqual(device["last_active"], old["last_active"])
        self.assertNotEqual(device["access"], old["access"])
        self.post(REGISTER, new, self.admin)
        identity = {key: new[key] for key in ("platform", "installation_id")}
        self.post(UNREGISTER, identity, rotated)
        self.post("/api/auth/token/logout", {"refresh_token": rotated["refresh_token"]})
        (device,) = self.devices()
        self.assertEqual(device["user"], self.admin["user"])
        self.post(UNREGISTER, identity, self.admin)
        self.assertFalse(self.devices())
        self.post(REGISTER, IOS, self.admin)
        self.post(
            "/api/auth/token/logout", {"refresh_token": self.admin["refresh_token"]}
        )
        self.assertFalse(self.devices())

    def test_new_grant_replaces_only_matching_installation_and_disabled_user_is_skipped(
        self,
    ):
        other = self.post("/api/auth/token/login", self.student)
        self.post(REGISTER, ANDROID, self.member)
        self.post(REGISTER, IOS, other)
        self.assertEqual(len(self.devices()), 2)
        self.post(REGISTER, {**ANDROID, "token": "different-device-token"}, self.admin)
        self.assertEqual(
            {d["token"] for d in self.devices()},
            {IOS["token"].lower(), "different-device-token"},
        )
        self.post(
            "/api/auth/token/logout", {"refresh_token": self.member["refresh_token"]}
        )
        self.assertEqual(len(self.devices()), 2)
        with self.site.db() as c:
            c.execute("UPDATE people SET disabled=1 WHERE id=?", (self.admin["user"],))
            c.execute(
                "UPDATE mobile_sessions SET expire=0 WHERE access IN (SELECT access FROM push_devices WHERE user=?)",
                (other["user"],),
            )
        push.notify(self.site.db, "announcement")
        self.drain()
        self.transport.assert_not_called()

    def test_deletion_and_legacy_backup_restore(self):
        self.post(REGISTER, ANDROID, self.member)
        self.post(REGISTER, IOS, self.admin)
        self.client.request(
            "DELETE",
            "/api/account",
            headers=bearer(self.member),
            json={
                "user": self.member["user"],
                "password": self.student["password"],
            },
        ).raise_for_status()
        (remaining,) = self.devices()
        self.assertEqual(remaining["user"], self.admin["user"])
        url = "/api/admin/backup"
        snapshot = self.post(url, {}, self.admin)
        result = self.client.get(url + "/" + snapshot["id"], headers=bearer(self.admin))
        raw = self.root / "legacy.db"
        backup._decrypt(io.BytesIO(result.content), raw, self.site.cipher)
        self.assertNotIn(remaining["token"].encode(), raw.read_bytes())
        with closing(sqlite3.connect(raw)) as c, c:
            self.assertFalse(c.execute("SELECT 1 FROM push_devices").fetchone())
            c.execute("DROP TABLE push_devices")
        old = io.BytesIO()
        backup._encrypt(raw, old, self.site.cipher)
        self.client.post(
            url + "/restore",
            headers=bearer(self.admin),
            data={"password": self.owner["password"], "confirm": "恢复数据库"},
            files={"file": ("legacy.dppffe", old.getvalue())},
        ).raise_for_status()
        self.assertFalse(self.devices())

    def test_committed_import_report_and_changed_announcement_only(self):
        self.post(REGISTER, ANDROID, self.member)
        self.post(REGISTER, IOS, self.admin)
        self.client.post(
            "/api/imports",
            headers=bearer(self.member),
            files={"file": ("private.txt", "1. 保密题目")},
        ).raise_for_status()
        self.assertTrue(self.sent.wait(5))
        self.drain()
        with self.site.db() as c:
            c.execute("UPDATE people SET state=?", (json.dumps({"danmaku": True}),))
        mid, _ = self.site.room.post(self.admin["user"], "保密消息")
        self.post(f"/api/study/messages/{mid}/report", {"reason": "其他"}, self.member)
        report = "/api/admin/reports/1"
        self.post(report, {"action": "remove"}, self.admin)
        self.assertFalse(self.pending)
        self.post(report, {"action": "resolve"}, self.admin)
        self.drain()
        self.assertEqual(
            self.client.post(
                report, json={"action": "resolve"}, headers=bearer(self.admin)
            ).status_code,
            404,
        )
        for text in ("公告原文", "  公告原文 ", "更新原文", ""):
            self.post(
                SITE,
                {"name": "site" + str(len(text)), "announcement": text},
                self.admin,
            )
            self.drain()
        urls = [str(r.url) for r in self.calls]
        self.assertEqual(urls.count(push.OAUTH), 1)
        self.assertEqual(urls.count(push.APNS + IOS["token"].lower()), 2)
        self.assertEqual(urls.count(push.FCM.format("test-project")), 4)
        self.assertEqual(len(urls), 7)
        android = []
        for request in self.calls:
            if str(request.url) == push.OAUTH:
                continue
            data = json.loads(request.content)
            self.assertNotRegex(
                json.dumps(data, ensure_ascii=False), "保密|private|原文|owner|student"
            )
            if "aps" in data:
                self.assertEqual(data["type"], "announcement")
                self.assertEqual(request.headers["apns-topic"], "com.f1shyu.dpfe")
                self.assertEqual(request.headers["apns-expiration"], "0")
            else:
                self.assertEqual(request.headers["authorization"], "Bearer test-access")
                self.assertEqual(data["message"]["token"], ANDROID["token"])
                android.append(data["message"]["data"]["type"])
        self.assertEqual(
            android,
            ["import_completed", "report_resolved", "announcement", "announcement"],
        )
        self.transport.assert_any_call(http2=True, http1=False, trust_env=False)

    def test_provider_signatures_and_invalid_token_cleanup(self):
        self.post(REGISTER, ANDROID, self.member)
        self.post(REGISTER, IOS, self.admin)

        def invalid(req):
            if str(req.url) == push.OAUTH:
                return PushTests.provider(self, req)
            self.calls.append(req)
            if req.url.host == "api.push.apple.com":
                return httpx.Response(410, json={"reason": "Unregistered"})
            return httpx.Response(
                404, json={"error": {"details": [{"errorCode": "UNREGISTERED"}]}}
            )

        self.provider = invalid
        push.notify(self.site.db, "announcement")
        self.drain()
        self.assertFalse(self.devices())
        oauth = next(req for req in self.calls if str(req.url) == push.OAUTH)
        jwt = parse_qs(oauth.content.decode())["assertion"][0]
        body, sig = jwt.rsplit(".", 1)
        self.google.public_key().verify(
            decode(sig), body.encode(), padding.PKCS1v15(), hashes.SHA256()
        )
        claims = json.loads(decode(body.split(".")[1]))
        self.assertEqual(claims["aud"], push.OAUTH)
        self.assertEqual(
            claims["scope"], "https://www.googleapis.com/auth/firebase.messaging"
        )
        apns = next(req for req in self.calls if req.url.host == "api.push.apple.com")
        body, sig = apns.headers["authorization"].split()[1].rsplit(".", 1)
        raw = decode(sig)
        der = utils.encode_dss_signature(
            int.from_bytes(raw[:32]), int.from_bytes(raw[32:])
        )
        self.apple.public_key().verify(der, body.encode(), ec.ECDSA(hashes.SHA256()))

    def test_background_oauth_rechecks_binding_after_account_switch(self):
        self.post(REGISTER, ANDROID, self.member)
        entered, resume = threading.Event(), threading.Event()

        def delayed(req):
            entered.set()
            resume.wait(5)
            return PushTests.provider(self, req)

        self.provider = delayed
        self.post(SITE, {"name": "site", "announcement": "changed"}, self.admin)
        try:
            self.assertTrue(entered.wait(3))
            self.post(
                REGISTER,
                {**ANDROID, "installation_id": "new-installation-1"},
                self.admin,
            )
        finally:
            resume.set()
        self.drain()
        self.assertEqual([str(req.url) for req in self.calls], [push.OAUTH])
        (device,) = self.devices()
        self.assertEqual(device["user"], self.admin["user"])

    def test_transient_errors_do_not_leak_or_unsubscribe(self):
        self.post(REGISTER, IOS, self.admin)

        def fail(req):
            raise httpx.ReadTimeout(str(req.url))

        self.provider = fail
        with self.assertLogs(level="WARNING") as log:
            self.post(SITE, {"name": "site", "announcement": "changed"}, self.admin)
            self.drain()
        self.assertNotIn(IOS["token"].lower(), str(log.output))
        self.assertEqual(len(self.devices()), 1)
