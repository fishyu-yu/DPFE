import sqlite3
from typing import Literal
from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field
from .questions import group_readings, uid
from .syllabus_2026 import rows


# Old snapshots remain available to members who already joined them. Neither
# snapshots nor their seed bank are editable courses in the admin dashboard.
MANAGED_COURSE = "owner NOT IN ('pack','pack_source')"


def migrate(c, path, version, fn):
    c.execute("BEGIN IMMEDIATE")
    try:
        if c.execute("SELECT 1 FROM sqlite_master WHERE name=?", (version,)).fetchone():
            return
        if c.execute("select 1 from sqlite_master where name='courses'").fetchone():
            dest = path.with_name(f"before-{version}-{uid()}.db")
            dest.touch(mode=0o600, exist_ok=False)
            src = sqlite3.connect(path)
            target = sqlite3.connect(dest)
            try:
                src.backup(target)
                if target.execute("pragma integrity_check").fetchone()[0] != "ok":
                    raise RuntimeError("备份校验失败")
            finally:
                src.close()
                target.close()
        fn(c)
        c.commit()
    finally:
        c.rollback()


def outline(c):
    c.execute(
        "CREATE TABLE topics(id TEXT PRIMARY KEY,parent TEXT REFERENCES topics,name TEXT,position INTEGER,subject TEXT,year INTEGER,enabled INTEGER)"
    )
    c.execute(
        "CREATE TABLE tags(course TEXT REFERENCES courses ON DELETE CASCADE,question TEXT,topic TEXT REFERENCES topics,source TEXT,PRIMARY KEY(course,question,topic))"
    )
    c.executemany("INSERT INTO topics VALUES(?,?,?,?,?,?,?)", rows())


def index_questions(c, cid, questions):
    c.execute("DELETE FROM tags WHERE course=?", (cid,))
    try:
        c.executemany(
            "INSERT INTO tags VALUES(?,?,?,?)",
            ((cid, q.id, t, s) for q in questions for t, s in q.tags.items()),
        )
    except sqlite3.IntegrityError:
        raise HTTPException(400, "知识点不存在，请重新选择")


class Topic(BaseModel):
    id: str = ""
    parent: str | None = None
    name: str = Field(min_length=1, max_length=80)
    subject: Literal["政治", "英语"]
    year: int = Field(ge=2000, le=2200)
    position: int = 0
    enabled: bool = True


def routes(app, db, admin):
    @app.get("/api/topics")
    def topics():
        with db() as c:
            return [
                dict(r)
                for r in c.execute(
                    "select * from topics order by year desc,subject,position,name"
                )
            ]

    @app.post("/api/admin/topic")
    def save(t: Topic, u=Depends(admin)):
        with db() as c:
            c.execute("BEGIN IMMEDIATE")
            key = t.id or uid()
            parent = t.parent
            while parent:
                p = c.execute("SELECT * FROM topics WHERE id=?", (parent,)).fetchone()
                if (
                    not p
                    or parent == key
                    or p["subject"] != t.subject
                    or p["year"] != t.year
                ):
                    raise HTTPException(400, "请核对上级节点与版本")
                parent = p["parent"]
            c.execute(
                "INSERT INTO topics VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET parent=excluded.parent,name=excluded.name,position=excluded.position,subject=excluded.subject,year=excluded.year,enabled=excluded.enabled",
                (key, t.parent, t.name, t.position, t.subject, t.year, t.enabled),
            )
            c.execute(
                "WITH RECURSIVE branch(id) AS (SELECT ? UNION ALL SELECT t.id FROM topics t JOIN branch b ON t.parent=b.id) UPDATE topics SET subject=?,year=? WHERE id IN branch",
                (key, t.subject, t.year),
            )
            return key

    @app.delete("/api/admin/topic/{key}")
    def remove(key: str, u=Depends(admin)):
        with db() as c:
            try:
                c.execute("delete from topics where id=?", (key,))
            except sqlite3.IntegrityError:
                raise HTTPException(409, "已有子节点或题目，请改用停用")


def group_questions(c, cid, items):
    from collections import defaultdict
    import hashlib

    buckets = defaultdict(list)
    c.execute("DELETE FROM passages WHERE course=?", (cid,))
    for q in group_readings(items):
        material = q.get("material", "")
        key = q.get("groupId")
        if not material.strip() or key == "-":
            q.pop("groupOrder", None)
            if key != "-":
                q.pop("groupId", None)
            continue
        if not key:
            if len(material.strip()) < 20:
                continue
            key = (
                "auto-"
                + hashlib.sha256(
                    repr((q["chapter"], q.get("directions", ""), material)).encode()
                ).hexdigest()[:24]
            )
        buckets[key].append(q)
    for key, group in buckets.items():
        first = group[0]
        if len(group) == 1 and not first.get("groupId"):
            continue
        if any(q["material"] != first["material"] for q in group):
            raise HTTPException(400, "同一题组的材料不一致，请核对组号")
        subject = first.get("subject") or next(
            (s for s in ("英语", "政治") if s in first["chapter"]), ""
        )
        c.execute(
            "INSERT INTO passages VALUES(?,?,?,?,?)",
            (
                cid,
                key,
                first["material"],
                subject,
                first.get("groupSource") or first["chapter"],
            ),
        )
        for i, q in enumerate(
            sorted(group, key=lambda q: q.get("groupOrder") or 10**9), 1
        ):
            q.update(groupId=key, groupOrder=i)


def passages(c):
    import json

    c.execute(
        "CREATE TABLE passages(course TEXT REFERENCES courses ON DELETE CASCADE,id TEXT,material TEXT,subject TEXT,source TEXT,PRIMARY KEY(course,id))"
    )
    for cid, raw in c.execute("SELECT id,body FROM courses"):
        body = json.loads(raw)
        group_questions(c, cid, body["questions"])
        if any(q.get("groupId") for q in body["questions"]):
            c.execute(
                "UPDATE courses SET body=? WHERE id=?",
                (json.dumps(body, ensure_ascii=False, separators=(",", ":")), cid),
            )
