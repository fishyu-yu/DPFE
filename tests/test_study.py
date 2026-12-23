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
