import json
import time

from pydantic import BaseModel, Field


class Tick(BaseModel):
    user: str
    milliseconds: int = Field(strict=True, ge=0, le=30_000)
    tab: str | None = Field(default=None, min_length=1, max_length=64)
    course: str | None = Field(default=None, min_length=1, max_length=64)


def mapping(value):
    return value if isinstance(value, dict) else {}


def marks(state):
    for qid, mark in mapping(mapping(state).get("marks")).items():
        tries = mapping(mark).get("tries")
        if (
            type(tries) is int
            and 0 < tries <= 1_000_000
            and type(mark.get("ok")) is bool
        ):
            yield qid, mark


def totals(state):
    attempts = correct = 0
    for day in mapping(mapping(state).get("days")).values():
        n, right = mapping(day).get("n"), mapping(day).get("right")
        if type(n) is int and type(right) is int and 0 <= right <= n <= 1_000_000:
            attempts += n
            correct += right
    return attempts, correct


def initialize(c):
    c.execute("""CREATE TABLE IF NOT EXISTS practice(
        user TEXT PRIMARY KEY, attempts INTEGER NOT NULL DEFAULT 0,
        correct INTEGER NOT NULL DEFAULT 0, seen TEXT NOT NULL DEFAULT '[]',
        elapsed INTEGER NOT NULL DEFAULT 0, tick INTEGER NOT NULL DEFAULT 0
    ) WITHOUT ROWID""")
    # Before separate tracking, only the account's daily history and last marks exist.
    for user, raw in c.execute("""SELECT id,state FROM people WHERE password IS NOT NULL
            AND id NOT IN (SELECT user FROM practice) AND state != '{}'"""):
        try:
            state = json.loads(raw)
        except (ValueError, RecursionError):
            continue
        seen = dict(marks(state))
        n, right = totals(state)
        if not n:
            n, right = len(seen), sum(m["ok"] for m in seen.values())
        c.execute(
            "INSERT OR IGNORE INTO practice(user,attempts,correct,seen) VALUES(?,?,?,?)",
            (user, n, right, json.dumps(list(seen))),
        )


def ensure(c, user):
    c.execute("INSERT OR IGNORE INTO practice(user) VALUES(?)", (user,))


def record(c, user, old, new):
    ensure(c, user)
    before = mapping(mapping(old).get("marks"))
    if before == mapping(mapping(new).get("marks")):
        return
    changed = {}
    for qid, mark in marks(new):
        previous = mapping(before.get(qid)).get("tries", 0)
        if type(previous) is int and 0 < mark["tries"] - previous <= 100:
            changed[qid] = mark["tries"] - previous
    if not changed:
        return
    # Only credit real questions in courses this account can practice.
    credited = set()
    for cid, run in mapping(new.get("runs")).items():
        results = mapping(mapping(run).get("res"))
        candidates = changed.keys() & results.keys()
        if not candidates:
            continue
        # A blank exam answer scores zero on the paper, but isn't practice.
        answered = set()
        for qid in candidates:
            result = mapping(results[qid])
            if (
                result.get("done") is not True
                or result.get("ok") is not new["marks"][qid]["ok"]
            ):
                continue
            if run.get("end") and not str(result.get("draft", "")).strip():
                continue
            answered.add(qid)
        if not answered:
            continue
        bank = c.execute(
            """SELECT body FROM courses WHERE id=? AND (owner=? OR
               (id NOT IN (SELECT course FROM moderated) AND (visible OR
               id IN (SELECT course FROM joined WHERE user=?))))""",
            (cid, user, user),
        ).fetchone()
        if bank:
            credited.update(
                q["id"] for q in json.loads(bank[0])["questions"] if q["id"] in answered
            )
    if not credited:
        return
    n, right = len(credited), sum(new["marks"][qid]["ok"] for qid in credited)
    # Several retries may share a debounced save. Only days retain intermediate results.
    if credited == changed.keys() and sum(changed.values()) > n:
        a, b = totals(old)
        x, y = totals(new)
        if x - a == sum(changed.values()) and right <= y - b <= right + x - a - n:
            n, right = x - a, y - b
    seen = set(
        json.loads(
            c.execute("SELECT seen FROM practice WHERE user=?", (user,)).fetchone()[0]
        )
    )
    c.execute(
        "UPDATE practice SET attempts=attempts+?,correct=correct+?,seen=? WHERE user=?",
        (n, right, json.dumps(sorted(seen | credited)), user),
    )


def tick(c, data):
    ensure(c, data.user)
    now = time.time_ns() // 1_000_000
    # The first pulse starts the clock. Concurrent tabs share one wall-time budget.
    c.execute(
        """UPDATE practice SET elapsed=elapsed+CASE WHEN tick>0 THEN min(?,max(0,?-tick)) ELSE 0 END,
           tick=max(tick,?) WHERE user=?""",
        (data.milliseconds, now, now, data.user),
    )


def entries(c, user):
    # Number guest rows by score, never by username or a persistent user identifier.
    rows = c.execute(
        """
            SELECT p.id,p.name,json_array_length(s.seen),s.attempts,s.correct,s.elapsed/1000
            FROM practice s JOIN people p ON p.id=s.user
            WHERE p.password IS NOT NULL AND p.disabled=0 AND (s.attempts>0 OR s.elapsed>=1000)
            ORDER BY CASE WHEN ? THEN p.name END, 3 DESC, 4 DESC, 5 DESC, 6 DESC""",
        (user is not None,),
    )
    return [
        dict(
            name=name if user is not None else f"匿名同学 {i:02d}",
            me=user is not None and uid == user,
            questions=questions,
            attempts=attempts,
            correct=correct,
            seconds=seconds,
        )
        for i, (uid, name, questions, attempts, correct, seconds) in enumerate(rows, 1)
    ]
