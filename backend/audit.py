import re
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query

from .study import MANAGED_COURSE

_BEIJING = timezone(timedelta(hours=8))
# Accept only operational summaries, never arbitrary messages or request bodies.
_SUMMARY = re.compile(
    r"(?:/api/(?:[a-z_]+|\{[a-z_]+\})(?:/(?:[a-z_]+|\{[a-z_]+\}))* · )?HTTP [1-5][0-9]{2}"
    r"|(?:chat|solve|parse|test) (?:ok|error|interrupted)"
    r"|(?:count|questions|quota|deleted)=[0-9]{1,8}"
)
_SENSITIVE = re.compile(
    r"sk-|bearer\b|api[ _-]?key|password|passwd|secret|token|密码|密钥|[\x00-\x1f{}\[\]=?]",
    re.IGNORECASE,
)


def initialize(c):
    c.execute("""CREATE TABLE IF NOT EXISTS audit(
        id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL,
        action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL
    )""")
    c.execute("CREATE INDEX IF NOT EXISTS audit_at ON audit(at)")


def _label(value, limit):
    if not isinstance(value, str) or _SENSITIVE.search(value):
        return "[已隐去]"
    return value.strip()[:limit]


def record(db, actor, action, target="", detail=""):
    """Pass an authenticated row/dict (or None), a fixed action and a public target ID."""
    name = "系统"
    if actor is not None:
        keys = actor.keys()
        name = (actor["name"] if "name" in keys else None) or (
            actor["id"] if "id" in keys else "体验账号"
        )
    if detail and not (
        isinstance(detail, str) and len(detail) <= 120 and _SUMMARY.fullmatch(detail)
    ):
        detail = "[已隐去]"
    with db() as c:
        if actor is not None and "id" in actor.keys() and "name" in actor.keys():
            c.execute("BEGIN IMMEDIATE")
            if not c.execute(
                "SELECT 1 FROM people WHERE id=?", (actor["id"],)
            ).fetchone():
                name = "已注销"
        c.execute(
            "INSERT INTO audit(at,actor,action,target,detail) VALUES(?,?,?,?,?)",
            (
                int(time.time() * 1000),
                _label(name, 24),
                _label(action, 48),
                _label(target, 64),
                detail or "",
            ),
        )


def _overview(c):
    now = datetime.now(_BEIJING)
    start = (now - timedelta(days=6)).replace(hour=0, minute=0, second=0, microsecond=0)
    first, today = str(start.date()), str(now.date())
    users = c.execute(
        "SELECT count(*) FROM people WHERE password IS NOT NULL"
    ).fetchone()[0]
    courses, questions = c.execute(f"""
        SELECT count(*), coalesce(sum(json_array_length(body, '$.questions')), 0)
        FROM courses WHERE {MANAGED_COURSE}
    """).fetchone()
    active = set()
    answers = 0
    # State is client-supplied. Read only the daily counters and skip malformed rows.
    for user, n in c.execute(
        """SELECT p.id, CASE WHEN d.type='object' THEN json_extract(d.value, '$.n') END
           FROM people p, json_each(CASE WHEN json_valid(p.state) THEN p.state END, '$.days') d
           WHERE p.password IS NOT NULL AND d.key BETWEEN ? AND ?""",
        (first, today),
    ):
        if type(n) is int and 0 < n <= 1_000_000:
            active.add(user)
            answers += n
    ai_today = ai_week = 0
    for user, day, n, registered in c.execute(
        """SELECT u.user, u.day, u.n, p.password IS NOT NULL
           FROM usage u LEFT JOIN people p ON p.id=u.user
           WHERE u.day BETWEEN ? AND ? AND u.n>0""",
        (first, today),
    ):
        if registered:
            active.add(user)
        if day == today:
            ai_today += n
        ai_week += n
    errors = c.execute(
        """SELECT count(*) FROM audit WHERE at BETWEEN ? AND ? AND (
           action='error' OR action GLOB '*.error' OR detail GLOB '*HTTP [45]??'
           OR (action='ai.call' AND (detail GLOB '* error' OR detail GLOB '* interrupted')))""",
        (int(start.timestamp() * 1000), int(now.timestamp() * 1000)),
    ).fetchone()[0]
    return {
        "users": users,
        "active7": len(active),
        "courses": courses,
        "questions": questions,
        "answers7": answers,
        "aiToday": ai_today,
        "ai7": ai_week,
        "errors7": errors,
    }


def routes(db, admin):
    router = APIRouter(prefix="/audit", dependencies=[Depends(admin)])

    @router.get("/overview")
    def overview():
        with db() as c:
            return _overview(c)

    @router.get("/logs")
    def logs(limit: int = Query(100, ge=1, le=200)):
        with db() as c:
            return [
                dict(row)
                for row in c.execute(
                    """SELECT id,at,actor,action,target,detail FROM audit
                       ORDER BY at DESC,id DESC LIMIT ?""",
                    (limit,),
                )
            ]

    @router.post("/clear")
    def clear():
        cutoff = int(time.time() * 1000) - 30 * 86400000
        with db() as c:
            deleted = c.execute("DELETE FROM audit WHERE at < ?", (cutoff,)).rowcount
        return {"deleted": deleted}

    return router
