import unittest
import sqlite3
from backend import study


class StudyTests(unittest.TestCase):
    def test_outline(self):
        with sqlite3.connect(":memory:") as c:
            study.outline(c)
            self.assertEqual(
                c.execute(
                    "select count(*) from topics where parent is null"
                ).fetchone()[0],
                10,
            )
            self.assertFalse(c.execute("pragma foreign_key_check").fetchall())

    def test_replay(self):
        import time
        from backend import events

        with sqlite3.connect(":memory:") as c:
            c.row_factory = sqlite3.Row
            c.execute("create table courses(id text primary key,body text)")
            c.execute(
                """insert into courses values('c','{"questions":[{"id":"q","subject":"英语","groupId":"park"}]}')"""
            )
            study.outline(c)
            events.initialize(c)
            c.execute("insert into tags values('c','q','2026-英语-0','manual')")
            user = dict(id="u", state='{"marks":{"old":{"ok":false}},"favs":["q"]}')
            for i in range(5):
                e = events.Event(
                    id=str(i),
                    course="c",
                    question="q",
                    answer="A",
                    ok=i % 2 == 0,
                    duration=500,
                    mode="练习",
                    device="web",
                    at=int(time.time() * 1000) + i,
                )
                events.append(c, "u", [e, e])
                self.assertEqual("q" in events.stats(c, user)["wrong"], i % 2 == 1)
            stats = events.stats(c, user)
            self.assertEqual(stats["wrong"], ["old"])
            self.assertEqual(stats["week"], 5)
            self.assertEqual(stats["subjects"][0]["today"], 5)
            self.assertEqual(stats["topics"][0]["accuracy"], 0.6)
