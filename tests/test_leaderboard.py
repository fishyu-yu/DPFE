import importlib.util
import json
import secrets
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import leaderboard


class LeaderboardTests(unittest.TestCase):
    def setUp(self):
        password = secrets.token_urlsafe(20)
        self.enterContext(
            patch.dict(
                "os.environ",
                DATA_DIR=self.enterContext(tempfile.TemporaryDirectory()),
                ADMIN_USER="student",
                ADMIN_PASSWORD=password,
                ALLOW_GUEST="1",
                COOKIE_SECURE="0",
            )
        )
        spec = importlib.util.spec_from_file_location(
            "backend._rank_tests", Path(leaderboard.__file__).with_name("main.py")
        )
        self.site = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.site)
        self.member, self.visitor = [
            self.enterContext(TestClient(self.site.app, headers={"x-study": "1"}))
            for _ in range(2)
        ]
        self.member.post(
            "/api/auth/login", json=dict(name="student", password=password)
        ).raise_for_status()
        self.uid = self.member.get("/api/home").json()["user"]

    def board(self):
        return self.member.get("/api/leaderboard").raise_for_status().json()

    def test_access_all_ranks_and_history(self):
        for status in (401, 403):
            if status == 403:
                self.visitor.post("/api/demo").raise_for_status()
            self.assertEqual(self.visitor.get("/api/leaderboard").json(), [])
            self.assertEqual(
                self.visitor.post(
                    "/api/state/practice", json=dict(user=self.uid, milliseconds=0)
                ).status_code,
                status,
            )
        state = json.dumps(
            dict(
                days={
                    "2025-02-01": dict(n=3, right=2),
                    "malformed": dict(n=1, right=2),
                },
                marks={"math-0": dict(tries=3, ok=True)},
                notes={"math-0": "private"},
            )
        )
        with self.site.db() as c:
            for i in range(121):
                c.execute(
                    "INSERT INTO people(id,name,password,state,disabled) VALUES(?,?,?,?,?)",
                    (str(i), f"测试{i}", "hash", state, int(i == 0)),
                )
            leaderboard.initialize(c)
            leaderboard.initialize(c)
        board = self.board()
        self.assertEqual(len(board), 120)
        self.assertNotIn("测试0", [row["name"] for row in board])
        for row in board:
            self.assertEqual(
                row,
                dict(
                    name=row["name"],
                    me=False,
                    questions=1,
                    attempts=3,
                    correct=2,
                    seconds=0,
                ),
            )

    def test_guest_ranking_hides_identities_and_preserves_stats(self):
        with self.site.db() as c:
            c.execute(
                "INSERT INTO practice(user,attempts,correct,elapsed) VALUES(?,5,3,12345)",
                (self.uid,),
            )
            c.execute(
                "INSERT INTO people(id,name,password,state) VALUES('internal-id','another-name','hash','{}')"
            )
            c.execute("INSERT INTO practice(user,attempts) VALUES('internal-id',1)")
        with patch.object(self.site, "PUBLIC_PRACTICE", False):
            self.assertEqual(self.visitor.get("/api/leaderboard").status_code, 401)
        for demo in (False, True):
            if demo:
                self.visitor.post("/api/demo").raise_for_status()
            response = self.visitor.get("/api/leaderboard").raise_for_status()
            self.assertEqual(response.headers["cache-control"], "no-store")
            self.assertEqual(
                response.json(),
                [
                    dict(
                        name="匿名同学 01",
                        me=False,
                        questions=0,
                        attempts=5,
                        correct=3,
                        seconds=12,
                    ),
                    dict(
                        name="匿名同学 02",
                        me=False,
                        questions=0,
                        attempts=1,
                        correct=0,
                        seconds=0,
                    ),
                ],
            )
        self.assertEqual(
            [row["name"] for row in self.board() if row["me"]], ["student"]
        )

    def test_guest_merge_repeat_and_conflict(self):
        qid = "math-0"
        run = dict(
            cid="math",
            rev=1,
            mode="顺序",
            ids=[qid],
            pos=0,
            res={qid: dict(draft="B", done=True, ok=False)},
            time=1,
        )
        data = dict(
            user=self.uid,
            runs={"math": run},
            attempts={qid: [[1704067200000, False]]},
            notes={},
            favs=[],
            history=[],
            dates={},
        )
        self.member.post("/api/state/guest", json=data).raise_for_status()
        with self.site.db() as c:
            leaderboard.initialize(c)
        self.assertEqual(self.board(), [])
        body = self.member.get("/api/home").json()
        s = body["state"]
        s["marks"][qid].update(ok=True, tries=2)
        s["runs"]["math"]["res"][qid].update(ok=True, draft="A")
        s["days"]["2024-01-01"].update(n=2, right=1)
        self.member.post("/api/state", json=body).raise_for_status()
        self.assertEqual(self.member.post("/api/state", json=body).status_code, 409)
        row = dict(
            name="student", me=True, questions=1, attempts=1, correct=1, seconds=0
        )
        self.assertEqual(self.board(), [row])
        body["version"] += 1
        s["marks"][qid].update(tries=4)
        s["days"]["2024-01-01"].update(n=4, right=2)
        self.member.post("/api/state", json=body).raise_for_status()
        body["version"] += 1
        s["marks"]["fake"] = dict(tries=1, ok=True)
        s["days"]["2024-01-01"].update(n=9999, right=9999)
        self.member.post("/api/state", json=body).raise_for_status()
        self.assertEqual(self.board(), [{**row, "attempts": 3, "correct": 2}])

    def test_exam_only_counts_answered_scored_questions(self):
        answers = {
            "math-0": dict(done=True, draft="A", ok=True),
            "math-1": dict(done=True, draft="B", ok=False),
            "math-2": dict(done=True, draft="", ok=False),
            "math-3": dict(done=True, draft="ungraded"),
            "invalid": dict(done=True, draft="A", ok=True),
        }
        state = dict(
            runs={"math": dict(end=10, finished=True, res=answers)},
            marks={
                qid: dict(tries=1, ok=r["ok"])
                for qid, r in answers.items()
                if "ok" in r
            },
        )
        self.member.post(
            "/api/state", json=dict(user=self.uid, state=state, version=0)
        ).raise_for_status()
        self.assertEqual(
            self.board(),
            [
                dict(
                    name="student",
                    me=True,
                    questions=2,
                    attempts=2,
                    correct=1,
                    seconds=0,
                )
            ],
        )

    def test_clock_uses_shared_wall_time_and_does_not_change_state_version(self):
        def send(ms, user=self.uid):
            return self.member.post(
                "/api/state/practice", json=dict(user=user, milliseconds=ms)
            )

        self.assertEqual(send(1000, "other").status_code, 409)
        self.assertEqual(send(30001).status_code, 422)
        self.assertEqual(send(-1).status_code, 422)
        with patch.object(
            leaderboard.time, "time_ns", return_value=100_000_000_000
        ) as clock:
            send(0).raise_for_status()
            clock.return_value += 10_000_000_000
            send(15000).raise_for_status()
            send(15000).raise_for_status()
            clock.return_value += 500_000_000_000
            send(2500).raise_for_status()
        self.assertEqual(self.board()[0]["seconds"], 12)
        self.assertEqual(self.member.get("/api/home").json()["version"], 0)
