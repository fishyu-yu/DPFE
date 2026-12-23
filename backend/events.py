import json
from datetime import datetime, timedelta, timezone
from pydantic import BaseModel, Field
from typing import Literal


class Event(BaseModel):
    id: str = Field(min_length=1, max_length=100)
    course: str
    question: str
    answer: str
    ok: bool | None
    duration: int = Field(ge=0, le=10**12)
    mode: Literal["练习", "模考", "错题复习"]
    device: str = Field(max_length=80)
    at: int = Field(ge=0, le=253402214399000)


def initialize(c):
    c.execute(
        """CREATE TABLE attempts(user TEXT REFERENCES people ON DELETE CASCADE,id TEXT,course TEXT,question TEXT,passage TEXT,answer TEXT,ok INTEGER,duration INTEGER,mode TEXT,device TEXT,at INTEGER,subject TEXT,PRIMARY KEY(user,id))"""
    )
    c.execute("CREATE INDEX recent_attempts ON attempts(user,question,at DESC)")
    c.execute(
        "CREATE TRIGGER immutable BEFORE UPDATE ON attempts BEGIN SELECT RAISE(ABORT,'append only'); END"
    )


def append(c, user, events):
    banks = {}
    for event in events:
        cid = event.course
        if cid not in banks:
            row = c.execute("SELECT body FROM courses WHERE id=?", (cid,)).fetchone()
            banks[cid] = (
                {q["id"]: q for q in json.loads(row[0])["questions"]} if row else {}
            )
        q = banks[cid].get(event.question, {})
        group = q.get("groupId")
        subject = q.get("subject") or next(
            (s for s in ["政治", "英语"] if s in q.get("chapter", "")), ""
        )
        if not subject and q.get("tags"):
            topic = c.execute(
                "select subject from tags join topics on topics.id=tags.topic where course=? and question=? and source!='pending' limit 1",
                (cid, event.question),
            ).fetchone()
            if topic:
                subject = topic[0]
        c.execute(
            "INSERT OR IGNORE INTO attempts VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                user,
                event.id,
                cid,
                event.question,
                group if group != "-" else None,
                event.answer,
                event.ok,
                event.duration,
                event.mode,
                event.device,
                event.at,
                subject or "其他",
            ),
        )


def stats(c, u):
    user = u["id"]
    midnight = int(
        datetime.now(timezone(timedelta(hours=8)))
        .replace(hour=0, minute=0, second=0, microsecond=0)
        .timestamp()
        * 1000
    )
    day = 86400000

    def rows(sql, *args):
        return [dict(r) for r in c.execute(sql, (user, *args))]

    counts = rows(
        "select count(*) total,count(*) filter(where at>=?2) week,count(*) filter(where at>=?3) month from attempts where user=?1",
        midnight - 6 * day,
        midnight - 29 * day,
    )[0]
    subjects = rows(
        "select subject,count(*) n,sum(ok) correct,count(*) filter(where at>=?2) today from attempts where user=?1 group by subject",
        midnight,
    )
    topics = rows(
        """select topic,name,count(*) n,sum(ok) correct,avg(ok) accuracy from attempts a join tags t on a.course=t.course and a.question=t.question join topics on topics.id=t.topic where a.user=? and a.ok is not null and source!='pending' and enabled group by topic order by accuracy,topic"""
    )
    latest = rows(
        """select question,ok,at from (select *,row_number() over(partition by question order by at desc,rowid desc) rn from attempts where user=? and ok is not null) where rn=1"""
    )
    marks = json.loads(u["state"]).get("marks", {})
    wrong = {k for k, m in marks.items() if m.get("ok") == False}
    for r in latest:
        key = r["question"]
        if r["at"] >= marks.get(key, {}).get("at", 0):
            (wrong.discard if r["ok"] else wrong.add)(key)
    return dict(**counts, topics=topics, subjects=subjects, wrong=sorted(wrong))
