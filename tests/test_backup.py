import importlib.util
import io
import secrets
import sqlite3
import tempfile
import unittest
from registration import verified
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from backend import backup

URL = "/api/admin/backup"


class BackupTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.creds = {"name": "test-owner", "password": secrets.token_urlsafe(24)}
        self.enterContext(
            patch.dict(
                "os.environ",
                DATA_DIR=str(self.root),
                ADMIN_USER=self.creds["name"],
                ADMIN_PASSWORD=self.creds["password"],
                ALLOW_GUEST="1",
                AI_KEY="",
                COOKIE_SECURE="0",
            )
        )
        # Load a fresh instance: neither the key in the router closure nor the
        # database may come from another test's cached backend.main module.
        spec = importlib.util.spec_from_file_location(
            "backend._backup_test", Path(backup.__file__).with_name("main.py")
        )
        self.site = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.site)
        self.admin = self.client()
        self.peer = self.client()
        self.login()
        result = self.peer.post(
            "/api/auth/register",
            json=verified(
                self.site, {"name": "member", "password": secrets.token_urlsafe(16)}
            ),
        )
        self.assertTrue(result.is_success, result.text)
        with self.site.db() as c:
            c.execute(
                "UPDATE people SET state=?, config=? WHERE name='member'",
                (
                    '{"private":"notes"}',
                    self.site.cipher.encrypt(b'{"key":"secret-value"}'),
                ),
            )

    def client(self):
        return self.enterContext(TestClient(self.site.app, headers={"x-study": "1"}))

    def login(self):
        result = self.admin.post("/api/auth/login", json=self.creds)
        self.assertTrue(result.is_success, result.text)

    def create(self):
        result = self.admin.post(URL)
        self.assertTrue(result.is_success, result.text)
        return result.json()

    def download(self, info):
        result = self.admin.get(URL + "/" + info["id"])
        self.assertEqual(result.status_code, 200)
        self.assertIn("attachment", result.headers["content-disposition"])
        self.assertEqual(len(result.content), info["size"])
        return result.content

    def restore(self, data, **overrides):
        fields = {"password": self.creds["password"], "confirm": "恢复数据库"}
        fields.update(overrides)
        return self.admin.post(
            URL + "/restore", data=fields, files={"file": ("upload.dppffe", data)}
        )

    def unpack(self, data):
        path = self.root / (secrets.token_hex(8) + ".db")
        backup._decrypt(io.BytesIO(data), path, self.site.cipher)
        return path

    def changed(self, data, sql=None, cipher=None):
        path = self.unpack(data)
        if sql:
            with closing(sqlite3.connect(path)) as c, c:
                c.execute(sql)
        result = io.BytesIO()
        backup._encrypt(path, result, cipher or self.site.cipher)
        return result.getvalue()

    def test_course_files_restore_and_older_snapshot(self):
        with self.site.db() as connection:
            connection.execute(
                "INSERT INTO course_files VALUES('math','original','a.txt',?)",
                (b"saved source",),
            )
        data = self.download(self.create())
        legacy = self.changed(data, "DROP TABLE course_files")
        with self.site.db() as connection:
            connection.execute("DELETE FROM course_files")
        self.restore(data).raise_for_status()
        self.login()
        url = "/api/course/math/files"
        self.assertEqual(self.admin.get(url + "/original").content, b"saved source")
        self.restore(legacy).raise_for_status()
        self.login()
        self.assertEqual(self.admin.get(url).json()["originals"], [])

    def test_restore_snapshot_with_retired_content_pack_tables(self):
        legacy = self.changed(
            self.download(self.create()),
            "CREATE TABLE content_packs(id TEXT PRIMARY KEY, source TEXT, current INTEGER)",
        )
        legacy = self.changed(
            legacy,
            "CREATE TABLE pack_settings(id INTEGER PRIMARY KEY, enabled INTEGER)",
        )
        legacy = self.changed(
            legacy,
            "CREATE TABLE pack_versions(pack TEXT, version INTEGER, course TEXT UNIQUE, PRIMARY KEY(pack,version))",
        )
        unexpected = self.changed(
            legacy,
            "CREATE TRIGGER unexpected AFTER INSERT ON content_packs BEGIN DELETE FROM sessions; END",
        )
        self.assertEqual(self.restore(unexpected).status_code, 400)
        self.restore(legacy).raise_for_status()
        self.login()
        with self.site.db() as c:
            self.assertFalse(
                c.execute(
                    "SELECT 1 FROM sqlite_schema WHERE name IN ('content_packs','pack_settings','pack_versions')"
                ).fetchone()
            )

    def test_protected_encrypted_download_and_retention(self):
        verified(self.site, {"name": "pending"})
        first = self.create()
        path = URL + "/" + first["id"]
        for client, status in [(self.peer, 403), (self.client(), 401)]:
            self.assertEqual(client.get(URL).status_code, status)
            self.assertEqual(client.get(path).status_code, status)
            self.assertEqual(client.post(URL).status_code, status)
            self.assertEqual(
                client.post(URL + "/restore", files={"file": ("x", b"x")}).status_code,
                status,
            )
        self.assertEqual(self.admin.get(URL + "/key").status_code, 404)
        data = self.download(first)
        for secret in [
            b"SQLite format",
            b'"private":"notes"',
            b"secret-value",
            self.creds["password"].encode(),
            (self.root / "key").read_bytes(),
        ]:
            self.assertNotIn(secret, data)
        with closing(sqlite3.connect(self.unpack(data))) as c:
            self.assertEqual(
                c.execute("SELECT count(*) FROM sessions").fetchone()[0], 0
            )
            self.assertEqual(
                c.execute("SELECT count(*) FROM registration_codes").fetchone()[0], 0
            )
            self.assertEqual(c.execute("PRAGMA integrity_check").fetchone()[0], "ok")
        with self.site.db() as c:
            self.assertEqual(
                c.execute("SELECT count(*) FROM sessions").fetchone()[0], 2
            )
        for _ in range(5):
            self.create()
        history = self.admin.get(URL).json()
        self.assertEqual(len(history), 5)
        self.assertEqual(len({item["id"] for item in history}), 5)
        self.assertEqual(self.admin.get(path).status_code, 404)

    def test_restore_all_tables_safety_snapshot_and_session_revocation(self):
        with self.site.db() as c:
            c.execute("UPDATE member_settings SET user_limit=44")
            c.execute("UPDATE settings SET quota=32")
        data = self.download(self.create())
        # A previously valid session must never come back, even if included
        # by an older compatible exporter. Keep both old client cookies.
        old_admin = self.admin.cookies["sid"]
        old_peer = self.peer.cookies["sid"]
        data = self.changed(
            data,
            f"INSERT INTO sessions SELECT '{self.site.hashlib.sha256(old_peer.encode()).hexdigest()}',id,9999999999 FROM people WHERE name='member'",
        )
        with self.site.db() as c:
            c.execute("UPDATE people SET state='{}' WHERE name='member'")
            c.execute("UPDATE member_settings SET user_limit=123")
            c.execute("UPDATE settings SET quota=0")
            c.execute(
                "DELETE FROM sessions WHERE user IN (SELECT id FROM people WHERE name='member')"
            )
        result = self.restore(data)
        self.assertTrue(result.is_success, result.text)
        safe = result.json()["backup"]
        self.assertTrue(safe["automatic"])
        with self.site.db() as c:
            self.assertEqual(
                c.execute("SELECT count(*) FROM sessions").fetchone()[0], 0
            )
            self.assertEqual(
                c.execute("SELECT state FROM people WHERE name='member'").fetchone()[0],
                '{"private":"notes"}',
            )
            self.assertEqual(
                c.execute("SELECT user_limit FROM member_settings").fetchone()[0], 44
            )
            self.assertEqual(c.execute("SELECT quota FROM settings").fetchone()[0], 32)
            self.assertTrue(c.execute("SELECT 1 FROM audit").fetchone())
        replay = self.client()
        replay.cookies.set("sid", old_admin)
        self.assertEqual(replay.get(URL).status_code, 401)
        self.assertEqual(self.peer.get("/api/square").status_code, 401)
        self.login()
        self.assertIn(safe, self.admin.get(URL).json())
        with closing(sqlite3.connect(self.unpack(self.download(safe)))) as c:
            self.assertEqual(
                c.execute("SELECT user_limit FROM member_settings").fetchone()[0], 123
            )
            self.assertEqual(
                c.execute("SELECT count(*) FROM sessions").fetchone()[0], 0
            )

    def test_confirmation_password_integrity_and_schema(self):
        data = self.download(self.create())
        self.assertEqual(self.restore(data, password="bad-password").status_code, 403)
        self.assertEqual(self.restore(data, confirm="").status_code, 400)
        for bad in [
            b"SQLite format 3\0",
            data[:-1],
            data + b"!",
            data[:-1] + bytes([data[-1] ^ 1]),
            self.changed(data, cipher=Fernet(Fernet.generate_key())),
        ]:
            self.assertEqual(self.restore(bad).status_code, 400)
        for sql in [
            "DROP TABLE member_settings",
            "DROP TABLE audit",
            "ALTER TABLE settings ADD COLUMN other TEXT",
            "DELETE FROM settings",
            "UPDATE people SET admin=0",
            "UPDATE people SET disabled=1 WHERE admin=1",
            "CREATE TRIGGER unexpected AFTER INSERT ON people BEGIN DELETE FROM sessions; END",
        ]:
            with self.subTest(sql=sql):
                self.assertEqual(self.restore(self.changed(data, sql)).status_code, 400)
        self.assertEqual(len(self.admin.get(URL).json()), 1)

    def test_restore_before_moderation(self):
        legacy = self.download(self.create())
        for name in ("chat_reports", "chat_blocks", "chat_mutes"):
            legacy = self.changed(legacy, f"DROP TABLE {name}")
        self.restore(legacy).raise_for_status()
        with self.site.db() as c:
            self.assertFalse(c.execute("SELECT 1 FROM chat_reports").fetchone())

    def test_restore_before_guest_ai_disables_sharing(self):
        legacy = self.changed(self.download(self.create()), "DROP TABLE guest_ai")
        with self.site.db() as c:
            c.execute("INSERT INTO guest_ai VALUES(1,1,75)")
        self.restore(legacy).raise_for_status()
        self.login()
        self.assertFalse(self.admin.get("/api/admin").json()["guest_ai"])

    def test_restore_pre_leaderboard_snapshot(self):
        with self.site.db() as c:
            c.execute(
                """UPDATE people SET state='{"days":{"2026-01-01":{"n":3,"right":2}}}' WHERE name='member'"""
            )
        legacy = self.changed(self.download(self.create()), "DROP TABLE practice")
        with self.site.db() as c:
            c.execute("INSERT INTO practice(user, attempts) VALUES('stale',42)")
        self.restore(legacy).raise_for_status()
        self.login()
        board = self.admin.get("/api/leaderboard").json()
        self.assertEqual(len(board), 1)
        self.assertEqual(board[0]["attempts"], 3)
        self.assertEqual(board[0]["correct"], 2)
        with self.site.db() as c:
            self.assertEqual(
                c.execute("SELECT count(*) FROM practice").fetchone()[0], 1
            )

    def test_multiframe_size_and_rollback(self):
        with self.site.db() as c:
            c.execute(
                "UPDATE people SET state=? WHERE name='member'",
                ('{"large":"' + "x" * (2 * 1024 * 1024) + '"}',),
            )
        data = self.download(self.create())
        self.assertGreater(len(data), 2 * 1024 * 1024)
        first_end = 4 + int.from_bytes(data[:4], "big")
        self.assertEqual(self.restore(data[:first_end]).status_code, 400)
        self.assertEqual(self.restore(data[:first_end] + data).status_code, 400)
        other = self.download(self.create())
        self.assertEqual(
            self.restore(data[:first_end] + other[first_end:]).status_code, 400
        )
        with patch.object(backup, "MAX_BACKUP_BYTES", len(data) - 1):
            self.assertEqual(self.restore(data).status_code, 413)
            self.assertEqual(self.admin.post(URL).status_code, 413)
        with self.site.db() as c:
            c.execute("UPDATE settings SET quota=654")
        with patch.object(backup, "_snapshot", side_effect=OSError("disk full")):
            self.assertEqual(self.restore(data).status_code, 500)

        def fail(c, tables):
            c.execute("DELETE FROM settings")
            c.execute("DELETE FROM sessions")
            raise sqlite3.OperationalError("write failed")

        with patch.object(backup, "_replace", side_effect=fail):
            self.assertEqual(self.restore(data).status_code, 500)
        self.assertTrue(self.admin.get(URL).is_success)
        with self.site.db() as c:
            self.assertEqual(c.execute("SELECT quota FROM settings").fetchone()[0], 654)
        self.assertTrue(self.restore(data).is_success)
