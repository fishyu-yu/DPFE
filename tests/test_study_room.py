import importlib.util
import secrets
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from registration import verified

from backend import study_room


class RoomTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(
            patch.dict(
                "os.environ",
                DATA_DIR=self.enterContext(tempfile.TemporaryDirectory()),
                ALLOW_GUEST="1",
                COOKIE_SECURE="0",
                ADMIN_PASSWORD="",
            )
        )
        spec = importlib.util.spec_from_file_location(
            "backend._room_test", Path(study_room.__file__).with_name("main.py")
        )
        self.site = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.site)
        self.a, self.b, self.guest = [
            self.enterContext(TestClient(self.site.app, headers={"x-study": "1"}))
            for _ in range(3)
        ]
        for client, name in [(self.a, "alice"), (self.b, "bob")]:
            creds = verified(
                self.site, dict(name=name, password=secrets.token_urlsafe(20))
            )
            client.post("/api/auth/register", json=creds).raise_for_status()
        self.uid = self.a.get("/api/home").json()["user"]

    def pulse(self, course="math", tab="one"):
        return self.a.post(
            "/api/state/practice",
            json=dict(user=self.uid, tab=tab, course=course, milliseconds=0),
        )

    def online(self):
        return self.b.get("/api/study/online").raise_for_status().json()

    def enable(self, client, enabled=True):
        data = client.get("/api/home").json()
        data["state"]["danmaku"] = enabled
        client.post("/api/state", json=data).raise_for_status()

    def test_guests_cannot_participate(self):
        for status in (401, 403):
            if status == 403:
                self.guest.post("/api/demo").raise_for_status()
            for path in ("online", "messages"):
                self.assertEqual(
                    self.guest.get("/api/study/" + path).status_code, status
                )
            self.assertEqual(
                self.guest.post(
                    "/api/study/messages", json=dict(text="hi", user=self.uid)
                ).status_code,
                status,
            )

    def test_presence_tracks_tabs_sessions_and_expiry(self):
        self.pulse().raise_for_status()
        self.pulse("ds", "two").raise_for_status()
        self.assertEqual(
            self.online(), [dict(name="alice", course="数据结构", me=False)]
        )
        self.pulse(None, "two").raise_for_status()
        self.assertEqual(
            self.online(), [dict(name="alice", course="高等数学", me=False)]
        )
        now = study_room.time.monotonic()
        with patch.object(study_room, "time") as clock:
            clock.monotonic.return_value = now + 41
            self.assertEqual(self.online(), [])
        self.pulse().raise_for_status()
        self.a.post("/api/auth/logout", json={}).raise_for_status()
        self.assertEqual(self.online(), [])

    def test_private_course_membership_and_revocation(self):
        cid = self.a.post(
            "/api/course/new", json=dict(name="私密科目", questions=[dict(stem="内容")])
        ).json()
        self.pulse(cid).raise_for_status()
        self.assertEqual(
            self.online(), [dict(name="alice", course="私密题库", me=False)]
        )
        self.assertEqual(
            self.b.post(
                "/api/state/practice",
                json=dict(
                    user=self.b.get("/api/home").json()["user"],
                    tab="x",
                    course=cid,
                    milliseconds=0,
                ),
            ).status_code,
            404,
        )
        code = self.a.get("/api/course/" + cid).json()["code"]
        self.b.post("/api/join", json=dict(code=code)).raise_for_status()
        self.assertEqual(self.online()[0]["course"], "私密科目")
        with self.site.db() as c:
            c.execute("INSERT INTO moderated VALUES(?)", (cid,))
        self.assertEqual(self.online()[0]["course"], "私密题库")
        with self.site.db() as c:
            c.execute("UPDATE people SET disabled=1 WHERE id=?", (self.uid,))
        self.assertEqual(self.online(), [])

    def test_messages_are_opt_in_incremental_limited_and_short_lived(self):
        path = "/api/study/messages"
        data = dict(text="  一起\n加油 ", user=self.uid, name="bob")
        self.assertEqual(self.a.post(path, json=data).status_code, 403)
        self.enable(self.a)
        self.enable(self.b)
        cursor = self.b.get(path).json()["cursor"]
        self.assertEqual(
            self.a.post(path, json={**data, "user": "other"}).status_code, 409
        )
        self.assertEqual(
            self.a.post(path, json={**data, "text": "a" * 61}).status_code, 422
        )
        self.assertEqual(
            self.a.post(path, json={**data, "text": "  "}).status_code, 400
        )
        self.a.post(path, json=data).raise_for_status()
        self.assertEqual(self.a.post(path, json=data).status_code, 429)
        self.assertEqual(self.b.get(path).json()["messages"], [])
        result = self.b.get(path, params=dict(after=cursor)).json()
        self.assertEqual(
            result["messages"],
            [dict(id=result["cursor"], name="alice", text="一起 加油")],
        )
        self.assertEqual(
            self.b.get(path, params=dict(after=result["cursor"])).json()["messages"], []
        )
        self.enable(self.b, False)
        self.assertEqual(self.b.get(path, params=dict(after=cursor)).status_code, 403)
        self.assertNotIn("一起 加油", self.a.get("/api/home").text)
        now = study_room.time.monotonic()
        with patch.object(study_room, "time") as clock:
            clock.monotonic.return_value = now + 61
            self.assertEqual(
                self.a.get(path, params=dict(after=cursor)).json()["messages"], []
            )
