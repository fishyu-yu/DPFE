import json
import sqlite3
import tempfile
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path

from backend import events, paper, srs, study


class StudyLoopTests(unittest.TestCase):
    def test_legacy_save_preserves_early_review_and_advances_due(self):
        day = date(2026, 12, 29)
        previous = {"old": dict(review=dict(step=2, due=str(day)), at=1)}
        for offset in (-1, 0):
            at = datetime(2026, 12, 29, tzinfo=srs.BEIJING) + timedelta(days=offset)
            mark = dict(ok=True, at=int(at.timestamp() * 1000))
            srs.migrate_marks({"marks": {"old": mark}}, day, previous)
            self.assertEqual(mark["review"]["step"], 2 if offset < 0 else 3)

    def test_due_only_graduation_and_lapse(self):
        mark = {}
        day = date(2026, 12, 29)
        srs.advance(mark, False, day)
        srs.advance(mark, True, day)
        self.assertNotIn("reviewed", mark)
        for step, interval in enumerate((1, 3, 7, 15)):
            day += timedelta(days=interval)
            self.assertEqual(mark["review"], dict(step=step, due=str(day)))
            srs.advance(mark, True, day)
        self.assertNotIn("review", mark)
        self.assertEqual(mark["reviewed"], [str(day)])
        srs.advance(mark, False, day)
        srs.advance(mark, True, day + timedelta(days=2))
        srs.advance(mark, False, day + timedelta(days=5))
        self.assertEqual(mark["review"], dict(step=0, due=str(day + timedelta(days=6))))

    def test_upgrade_once_preserves_progress_and_backfills_history(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "study.db"
            with sqlite3.connect(path) as conn:
                conn.execute("PRAGMA foreign_keys=ON")
                conn.execute(
                    "CREATE TABLE people(id TEXT PRIMARY KEY,state TEXT,version INT)"
                )
                conn.execute("CREATE TABLE courses(id TEXT PRIMARY KEY)")
                conn.execute("INSERT INTO courses VALUES('bank')")
                state = dict(
                    marks={
                        "old": dict(ok=False, tries=9, at=1),
                        "right": dict(ok=True),
                    },
                    notes={"old": "keep"},
                    history=[
                        dict(cid="bank", at=123, score=10, total=20),
                        dict(cid="missing", at=1, score=1, total=2),
                        {},
                    ],
                )
                conn.execute(
                    "INSERT INTO people VALUES('user',?,7)", (json.dumps(state),)
                )
                conn.execute("INSERT INTO people VALUES('other','{}',2)")
                conn.commit()
                tomorrow = datetime.now(srs.BEIJING).date() + timedelta(days=1)
                for _ in range(2):
                    study.migrate(conn, path, "exam_scores", srs.initialize)
                raw, version = conn.execute(
                    "SELECT state,version FROM people WHERE id='user'"
                ).fetchone()
                after = json.loads(raw)
                self.assertEqual(
                    after["marks"]["old"].pop("review"), dict(step=0, due=str(tomorrow))
                )
                self.assertEqual((after, version), (state, 8))
                other = conn.execute(
                    "SELECT state,version FROM people WHERE id='other'"
                ).fetchone()
                self.assertEqual(other, ("{}", 2))
                self.assertEqual(
                    conn.execute("SELECT * FROM exam_scores").fetchall(),
                    [("user", "bank", 123, 10, 20)],
                )
                conn.execute("DELETE FROM people WHERE id='user'")
                self.assertFalse(conn.execute("SELECT * FROM exam_scores").fetchall())
            self.assertEqual(len(list(Path(root).glob("before-exam_scores-*.db"))), 1)

    def test_percentile_uses_ratios_midrank_and_distinct_sittings(self):
        with sqlite3.connect(":memory:") as conn:
            conn.execute("CREATE TABLE people(id TEXT PRIMARY KEY,state TEXT)")
            srs.initialize(conn)
            for sitting in range(10):
                result = paper.distribution(
                    conn, "student", "bank", sitting, sitting, 10
                )
                self.assertEqual(result, dict(samples=sitting, percentile=None))
            paper.distribution(conn, "student", "other", 11, 0, 10)
            for _ in range(2):
                result = paper.distribution(conn, "peer", "bank", 0, 1, 2)
                self.assertEqual(result, dict(samples=10, percentile=55.0))
            guest = paper.distribution(conn, None, "bank", None, 1, 1)
            self.assertEqual(guest["samples"], 11)

    def test_topic_baseline_and_subject_fallback(self):
        with sqlite3.connect(":memory:") as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("CREATE TABLE courses(id TEXT PRIMARY KEY, body TEXT)")
            bank = dict(name="大学英语", questions=[dict(id="word")])
            conn.execute("INSERT INTO courses VALUES('bank',?)", (json.dumps(bank),))
            study.outline(conn)
            events.initialize(conn)
            conn.execute(
                "INSERT INTO tags VALUES('bank','word','2026-英语-0','manual')"
            )
            now = datetime.now(srs.BEIJING)
            for days in (8, 0):
                attempt = events.Event(
                    id=str(days),
                    course="bank",
                    question="word",
                    answer="A",
                    ok=days == 0,
                    duration=1,
                    mode="练习",
                    device="app",
                    at=int((now - timedelta(days=days)).timestamp() * 1000),
                )
                events.append(conn, "user", [attempt, attempt])
            stats = events.stats(conn, dict(id="user", state="{}"))
            self.assertEqual(stats["priorTotal"], 1)
            self.assertEqual(stats["subjects"][0]["subject"], "英语")
            self.assertEqual(stats["topics"][0]["priorAccuracy"], 0)
            self.assertEqual(stats["topics"][0]["accuracy"], 0.5)
