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

    def test_shared_json(self):
        import json
        from backend.questions import extract, from_items

        group = dict(
            id="g",
            subject="英语",
            material="Self-written passage.",
            questions=[dict(stem="A?"), dict(stem="B?")],
        )
        rows = from_items(
            extract("g.json", json.dumps(dict(groups=[group])).encode())["questions"]
        )
        self.assertEqual([r["groupOrder"] for r in rows], [1, 2])
        self.assertTrue(
            all(
                q["groupId"] == "g" and q["material"] == group["material"] for q in rows
            )
        )

    def test_legacy_migration_and_retry(self):
        import json, tempfile
        from pathlib import Path

        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "study.db"
            with sqlite3.connect(path) as c:
                c.execute("CREATE TABLE courses(id text primary key,body text)")
                c.execute("CREATE TABLE people(id text primary key,state text)")
                state = '{"marks":{"q1":{"ok":false}},"favs":["q2"]}'
                c.execute("INSERT INTO people VALUES('user',?)", (state,))
                qs = [
                    dict(
                        id=f"q{i}",
                        material="An original reading sample at noon.",
                        chapter="英语阅读",
                        stem=f"Sample {i}",
                    )
                    for i in range(5)
                ]
                qs.append(
                    dict(qs[0], id="different", directions="Different instructions")
                )
                raw = json.dumps({"questions": qs})
                c.execute("INSERT INTO courses VALUES('c',?)", (raw,))
                c.commit()
                for _ in range(2):
                    study.migrate(c, path, "passages", study.passages)
                self.assertEqual(
                    c.execute("SELECT count(*) FROM passages").fetchone()[0], 1
                )
                items = json.loads(c.execute("SELECT body FROM courses").fetchone()[0])[
                    "questions"
                ]
                self.assertNotIn("groupId", items[-1])
                self.assertEqual(len({x.pop("groupId") for x in items[:-1]}), 1)
                self.assertEqual(
                    [x.pop("groupOrder") for x in items[:-1]], list(range(1, 6))
                )
                self.assertEqual(items, qs)
                self.assertEqual(
                    c.execute("SELECT state FROM people").fetchone()[0], state
                )
            (snapshot,) = Path(root).glob("before-*.db")
            with sqlite3.connect(snapshot) as backup:
                self.assertEqual(
                    backup.execute("SELECT body FROM courses").fetchone()[0], raw
                )

    def test_short_material_and_explicit_opt_out(self):
        with sqlite3.connect(":memory:") as c:
            c.execute("CREATE TABLE courses(id text primary key,body text)")
            study.passages(c)
            rows = [
                dict(id=str(i), chapter="阅读理解", material="下雨了。")
                for i in range(3)
            ]
            rows[-1]["groupId"] = "-"
            study.group_questions(c, "c", rows)
            self.assertTrue(rows[0]["groupId"])
            self.assertEqual(rows[0]["groupId"], rows[1]["groupId"])
            self.assertEqual(rows[-1]["groupId"], "-")
