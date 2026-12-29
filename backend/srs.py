import json
from datetime import datetime, timedelta, timezone

BEIJING = timezone(timedelta(hours=8))
INTERVALS = (1, 3, 7, 15)


def advance(mark, ok, day):
    review = mark.get("review")
    due = review and review["due"] <= day.isoformat()
    if due:
        monday = (day - timedelta(days=day.weekday())).isoformat()
        mark["reviewed"] = [
            stamp for stamp in mark.get("reviewed", []) if stamp >= monday
        ] + [day.isoformat()]
    if ok and not due:
        return
    step = review["step"] + 1 if ok else 0
    if step == len(INTERVALS):
        mark.pop("review")
    else:
        mark["review"] = dict(
            step=step, due=(day + timedelta(days=INTERVALS[step])).isoformat()
        )


def migrate_marks(state, day, previous=None):
    changed = False
    marks = state.get("marks")
    if isinstance(marks, dict):
        for key, mark in marks.items():
            if not isinstance(mark, dict) or "review" in mark or "reviewed" in mark:
                continue
            old = previous.get(key) if isinstance(previous, dict) else None
            if isinstance(old, dict) and old.get("review"):
                mark["review"] = old["review"]
                if old.get("reviewed"):
                    mark["reviewed"] = old["reviewed"]
                stamp = mark.get("at")
                if (
                    type(stamp) is int
                    and 0 < stamp < 253400000000000
                    and stamp != old.get("at")
                    and isinstance(mark.get("ok"), bool)
                ):
                    answered = datetime.fromtimestamp(stamp / 1000, BEIJING).date()
                    advance(mark, mark["ok"], answered)
                changed = True
            elif mark.get("ok") is False:
                advance(mark, False, day)
                changed = True
    return changed


def backfill(conn):
    day = datetime.now(BEIJING).date()
    for user, raw in conn.execute("SELECT id,state FROM people"):
        state = json.loads(raw or "{}")
        if not isinstance(state, dict):
            continue
        if migrate_marks(state, day):
            conn.execute(
                "UPDATE people SET state=?,version=version+1 WHERE id=?",
                (json.dumps(state, ensure_ascii=False, separators=(",", ":")), user),
            )
        history = state.get("history")
        if not isinstance(history, list):
            continue
        for exam in history:
            if not isinstance(exam, dict) or not isinstance(exam.get("cid"), str):
                continue
            if not all(type(exam.get(key)) is int for key in ("at", "score", "total")):
                continue
            if not (
                0 <= exam["score"] <= exam["total"] <= 2000000
                and exam["total"] > 0
                and 0 <= exam["at"] < 2**63
            ):
                continue
            conn.execute(
                """INSERT OR IGNORE INTO exam_scores SELECT ?,id,?,?,?
                   FROM courses WHERE id=?""",
                (user, exam["at"], exam["score"], exam["total"], exam["cid"]),
            )


def initialize(conn):
    conn.execute(
        """CREATE TABLE exam_scores(
           user TEXT REFERENCES people ON DELETE CASCADE,
           course TEXT REFERENCES courses ON DELETE CASCADE,
           sitting INTEGER, score INTEGER, total INTEGER,
           PRIMARY KEY(user,course,sitting))"""
    )
    conn.execute("CREATE INDEX exam_distribution ON exam_scores(course)")
    backfill(conn)
