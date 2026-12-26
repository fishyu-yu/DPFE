import importlib.util
import secrets
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import mail

CONFIG = "/api/admin/config/mail"
SEND = "/api/auth/send-code"
REGISTER = "/api/auth/register"
EMAIL = "student@example.org"
SMTP = dict(
    host="smtp.example.org",
    sender="sender@example.org",
    username="demo",
    password="test-mail-secret",
    port=465,
    security="ssl",
)


class RegistrationTests(unittest.TestCase):
    def setUp(self):
        root = self.enterContext(tempfile.TemporaryDirectory())
        password = secrets.token_urlsafe(18)
        self.enterContext(
            patch.dict(
                "os.environ",
                DATA_DIR=root,
                ADMIN_USER="admin",
                ADMIN_PASSWORD=password,
                COOKIE_SECURE="0",
                ALLOW_GUEST="1",
            )
        )
        spec = importlib.util.spec_from_file_location(
            "backend._mail_test", Path(mail.__file__).with_name("main.py")
        )
        self.site = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.site)
        self.admin, self.client = [
            self.enterContext(TestClient(self.site.app, headers={"x-study": "1"}))
            for _ in range(2)
        ]
        self.assertTrue(
            self.admin.post(
                "/api/auth/login", json=dict(name="admin", password=password)
            ).is_success
        )
        self.guest = self.client.post("/api/demo").json()
        self.creds = dict(name="newuser", password=secrets.token_urlsafe(14))
        self.send = self.enterContext(patch.object(mail, "send"))

    def setup_mail(self):
        result = self.admin.post(CONFIG, json=SMTP)
        self.assertTrue(result.is_success, result.text)
        self.assertNotIn("password", result.json())

    def issue(self):
        result = self.client.post(SEND, json={"email": EMAIL.upper()})
        self.assertTrue(result.is_success, result.text)
        code = self.send.call_args.args[2]
        self.assertRegex(code, r"^[0-9]{6}$")
        self.assertNotIn(code, result.text)
        return code

    def register(self, code, **kwargs):
        return self.client.post(
            REGISTER, json={**self.creds, "email": EMAIL, "code": code, **kwargs}
        ).status_code

    def test_permissions_and_credentials(self):
        self.assertEqual(self.client.post(SEND, json={"email": EMAIL}).status_code, 503)
        self.assertEqual(
            self.client.post(
                SEND, json={"email": "abc@example.org\nCc: test@example.org"}
            ).status_code,
            400,
        )
        for method, path in [
            ("GET", CONFIG),
            ("POST", CONFIG),
            ("POST", CONFIG + "/test"),
            ("DELETE", CONFIG),
            ("GET", "/api/admin/update"),
            ("POST", "/api/admin/update"),
        ]:
            self.assertEqual(
                self.client.request(method, path, json=SMTP).status_code, 403
            )
        for bad in [
            dict(host="http://host.example"),
            dict(sender="bad"),
            dict(port=0),
            dict(security="none"),
        ]:
            result = self.admin.post(CONFIG, json={**SMTP, **bad})
            self.assertFalse(result.is_success)
            self.assertNotIn(SMTP["password"], result.text)
        self.setup_mail()
        self.assertNotIn("password", self.admin.get(CONFIG).json())
        self.assertTrue(self.admin.post(CONFIG + "/test").is_success)
        self.send.assert_called_once_with(mail.SMTP(**SMTP), SMTP["sender"])
        with self.site.db() as c:
            self.assertNotIn(SMTP["password"], "\n".join(c.iterdump()))
        self.assertNotIn(SMTP["host"], self.client.get("/api/home").text)
        code = self.issue()
        self.assertTrue(self.admin.delete(CONFIG).is_success)
        self.assertEqual(self.register(code), 400)

    def test_verified_upgrade_and_replay(self):
        self.setup_mail()
        code = self.issue()
        self.assertEqual(self.client.post(SEND, json={"email": EMAIL}).status_code, 429)
        self.assertEqual(self.register(code, email="other@example.org"), 400)
        self.assertEqual(self.register(code, name="admin"), 409)
        self.assertEqual(self.register(code, email=EMAIL.upper()), 200)
        self.assertEqual(self.client.get("/api/home").json()["user"], self.guest)
        self.assertEqual(self.register(code, name="replay"), 400)
        self.assertEqual(self.client.post(SEND, json={"email": EMAIL}).status_code, 409)
        with self.site.db() as c:
            self.assertEqual(
                c.execute(
                    "SELECT email FROM people WHERE id=?", (self.guest,)
                ).fetchone()[0],
                EMAIL,
            )

    def test_failures_expiry_and_resend(self):
        self.setup_mail()
        code = self.issue()
        for _ in range(5):
            self.assertEqual(self.register(f"{(int(code) + 1) % 1000000:06}"), 400)
        self.assertEqual(self.register(code), 400)
        with self.site.db() as c:
            c.execute("UPDATE mail_requests SET sent=sent-61")
        new = self.issue()
        with self.site.db() as c:
            c.execute("UPDATE registration_codes SET sent=sent-601")
        self.assertEqual(self.register(new), 400)
        self.admin.post(
            "/api/admin/settings",
            json=dict(registration=False, shared_ai=False, quota=0),
        )
        self.assertEqual(self.client.post(SEND, json={"email": EMAIL}).status_code, 403)
        self.assertEqual(self.register(new), 403)

    def test_failed_delivery_is_invalid(self):
        self.setup_mail()
        self.send.side_effect = mail.HTTPException(502, "delivery failed")
        self.assertEqual(self.client.post(SEND, json={"email": EMAIL}).status_code, 502)
        self.assertEqual(self.register(self.send.call_args.args[2]), 400)


class TransportTests(unittest.TestCase):
    def test_tls_and_message(self):
        with (
            patch.object(mail.smtplib, "SMTP") as start,
            patch.object(mail.smtplib, "SMTP_SSL") as secure,
        ):
            for mode, transport in [("ssl", secure), ("starttls", start)]:
                client = transport.return_value
                mail.send(mail.SMTP(**{**SMTP, "security": mode}), EMAIL, "000123")
                self.assertEqual(client.starttls.called, mode == "starttls")
                client.login.assert_called_once_with(SMTP["username"], SMTP["password"])
                message = client.send_message.call_args.args[0]
                self.assertEqual(message.get_content_type(), "multipart/alternative")
                self.assertEqual(message["Subject"], "DPFE 注册验证码")
                self.assertEqual(message["To"], EMAIL)
                for kind in ("plain", "html"):
                    text = message.get_body((kind,)).get_content()
                    self.assertEqual(text.count("000123"), 1)
                    self.assertIn("10 分钟", text)
                    self.assertIn("请勿向任何人透露", text)
                    self.assertNotIn("https://", text)

    def test_admin_preview_does_not_issue_a_code(self):
        message = mail.make_message(SMTP["sender"], EMAIL)
        self.assertEqual(message["Subject"], "DPFE 发信测试")
        for kind in ("plain", "html"):
            body = message.get_body((kind,)).get_content()
            self.assertIn("发信测试成功", body)
            self.assertIn("不含注册验证码", body)
            self.assertNotIn("完成账号创建", body)
        with self.assertRaises(ValueError):
            mail.make_message(SMTP["sender"], EMAIL, "<html>")
