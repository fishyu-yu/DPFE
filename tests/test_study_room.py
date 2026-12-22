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

    def start_chat(self):
        self.enable(self.a)
        self.enable(self.b)
        path = "/api/study/messages"
        bob = self.b.get("/api/home").json()["user"]
        a = (
            self.a.post(path, json={"user": self.uid, "text": "来自甲"})
            .raise_for_status()
            .json()
        )
        b = (
            self.b.post(path, json={"user": bob, "text": "来自乙"})
            .raise_for_status()
            .json()
        )
        return path, bob, a["id"], b["id"]

    def test_report_block_both_directions_unblock_and_admin_decisions(self):
        path, bob, first, last = self.start_chat()
        with self.site.db() as c:
            c.execute("UPDATE people SET admin=1 WHERE id=?", (self.uid,))
        report = f"{path}/{last}/report"
        for body in ({"reason": "其他", "snapshot": "伪造"}, {"reason": "无效"}):
            self.assertEqual(self.a.post(report, json=body).status_code, 422)
        self.assertEqual(self.b.post(report, json={"reason": "其他"}).status_code, 400)
        self.assertEqual(
            self.guest.post(report, json={"reason": "其他"}).status_code, 401
        )
        self.assertEqual(
            self.a.post(path + "/0/report", json={"reason": "其他"}).status_code, 404
        )
        for _ in range(2):
            self.a.post(report, json={"reason": "广告"}).raise_for_status()
        self.a.post(f"{path}/{last}/block").raise_for_status()
        for client, expected in ((self.a, first), (self.b, last)):
            data = client.get(path, params={"after": 0}).json()
            self.assertEqual([m["id"] for m in data["messages"]], [expected])
            self.assertEqual(data["visible"], [expected])
        self.assertEqual(
            self.b.post(f"{path}/{first}/report", json={"reason": "其他"}).status_code,
            404,
        )
        blocks = "/api/study/blocks"
        self.assertEqual(self.a.get(blocks).json(), [{"id": bob, "name": "bob"}])
        self.assertEqual(self.b.get(blocks).json(), [])
        self.enable(self.a, False)
        self.a.delete(f"{blocks}/{bob}").raise_for_status()
        self.assertEqual(self.a.get(blocks).json(), [])
        self.enable(self.a)
        self.assertEqual(
            len(self.b.get(path, params={"after": 0}).json()["messages"]), 2
        )
        reports = "/api/admin/reports"
        self.assertEqual(self.b.get(reports).status_code, 403)
        [item] = self.a.get(reports).raise_for_status().json()
        self.assertEqual(
            (item["reporter"], item["author"], item["reason"], item["snapshot"]),
            ("alice", "bob", "广告", "来自乙"),
        )
        self.assertGreater(item["created"], 0)
        url = f"{reports}/{item['id']}"
        self.assertEqual(self.b.post(url, json={"action": "remove"}).status_code, 403)
        self.a.post(url, json={"action": "remove"}).raise_for_status()
        self.assertEqual(
            self.a.get(path, params={"after": last}).json()["visible"], [first]
        )
        self.assertEqual(
            self.b.get(path, params={"after": 0}).json()["visible"], [first]
        )
        self.a.post(url, json={"action": "mute"}).raise_for_status()
        self.site.room.last_sent.clear()
        self.assertEqual(
            self.b.post(path, json={"user": bob, "text": "禁止发送"}).status_code, 403
        )
        self.a.post(url, json={"action": "resolve"}).raise_for_status()
        self.assertEqual(self.a.get(reports).json(), [])
        self.assertEqual(self.a.post(url, json={"action": "mute"}).status_code, 404)
        with self.site.db() as c:
            row = c.execute("SELECT * FROM chat_reports").fetchone()
            self.assertTrue(row["removed"] and row["handled"])
            self.assertEqual(row["handler"], self.uid)
            c.execute("UPDATE chat_mutes SET until=0")
        self.b.post(path, json={"user": bob, "text": "已解禁"}).raise_for_status()

    def test_combined_report_and_block_survive_restarting_room(self):
        path, bob, _, last = self.start_chat()
        self.a.post(
            f"{path}/{last}/report", json={"reason": "骚扰", "block": True}
        ).raise_for_status()
        self.site.room.messages.clear()
        self.site.room.last_sent.clear()
        self.b.post(path, json={"user": bob, "text": "新的消息"}).raise_for_status()
        self.assertFalse(self.a.get(path, params={"after": last}).json()["messages"])
        with self.site.db() as c:
            self.assertEqual(
                c.execute("SELECT snapshot FROM chat_reports").fetchone()[0], "来自乙"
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
