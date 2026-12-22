"""Persist moderation decisions and reported evidence, not the public chat feed."""

import time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict

from . import members


class Report(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: Literal["骚扰", "广告", "违规内容", "其他"]
    block: bool = False


class Decision(BaseModel):
    action: Literal["remove", "mute", "resolve"]


def initialize(c):
    c.executescript("""
    CREATE TABLE IF NOT EXISTS chat_blocks(
        owner TEXT NOT NULL, blocked TEXT NOT NULL, PRIMARY KEY(owner,blocked)
    );
    CREATE TABLE IF NOT EXISTS chat_mutes(
        user TEXT PRIMARY KEY, until INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chat_reports(
        id INTEGER PRIMARY KEY, reporter TEXT NOT NULL, author TEXT NOT NULL,
        message_id INTEGER NOT NULL, snapshot TEXT NOT NULL, reason TEXT NOT NULL,
        created INTEGER NOT NULL, removed INTEGER NOT NULL DEFAULT 0,
        handled INTEGER, handler TEXT, UNIQUE(reporter,message_id)
    );
    CREATE INDEX IF NOT EXISTS pending_chat_reports ON chat_reports(handled,id);
    """)


def hidden(c, viewer):
    return {
        row[0]
        for row in c.execute(
            """SELECT blocked FROM chat_blocks WHERE owner=?
           UNION SELECT owner FROM chat_blocks WHERE blocked=?""",
            (viewer, viewer),
        )
    }


def check_speech(c, user):
    if c.execute(
        "SELECT 1 FROM chat_mutes WHERE user=? AND until>?", (user, time.time())
    ).fetchone():
        raise HTTPException(403, "当前账号已被禁言，请稍后再试")


def routes(db, room, member, chat_member, admin):
    router = APIRouter()

    def message(c, viewer, mid):
        author, text = room.snapshot(mid)
        if author == viewer:
            raise HTTPException(400, "不能举报或拉黑自己")
        if (
            author in hidden(c, viewer)
            or not c.execute(
                "SELECT 1 FROM people WHERE id=? AND disabled=0 AND password IS NOT NULL",
                (author,),
            ).fetchone()
        ):
            raise HTTPException(404, "消息已不可见")
        return author, text

    @router.post("/api/study/messages/{mid}/report")
    def report(mid: int, data: Report, req: Request, u=Depends(chat_member)):
        with db() as c:
            members._begin(c, req, u, require_admin=False)
            author, text = message(c, u["id"], mid)
            c.execute(
                """INSERT INTO chat_reports(reporter,author,message_id,snapshot,reason,created)
                VALUES(?,?,?,?,?,?) ON CONFLICT(reporter,message_id) DO NOTHING""",
                (u["id"], author, mid, text, data.reason, int(time.time())),
            )
            if data.block:
                c.execute(
                    "INSERT OR IGNORE INTO chat_blocks VALUES(?,?)", (u["id"], author)
                )
        return {"ok": True}

    @router.post("/api/study/messages/{mid}/block")
    def block(mid: int, req: Request, u=Depends(chat_member)):
        with db() as c:
            members._begin(c, req, u, require_admin=False)
            author, _ = message(c, u["id"], mid)
            c.execute(
                "INSERT OR IGNORE INTO chat_blocks VALUES(?,?)", (u["id"], author)
            )
        return {"ok": True}

    @router.get("/api/study/blocks")
    def blocks(u=Depends(member)):
        with db() as c:
            return [
                dict(row)
                for row in c.execute(
                    "SELECT p.id,p.name FROM chat_blocks b JOIN people p ON p.id=b.blocked WHERE b.owner=? ORDER BY p.name",
                    (u["id"],),
                )
            ]

    @router.delete("/api/study/blocks/{target}")
    def unblock(target: str, req: Request, u=Depends(member)):
        with db() as c:
            members._begin(c, req, u, require_admin=False)
            c.execute(
                "DELETE FROM chat_blocks WHERE owner=? AND blocked=?", (u["id"], target)
            )
        return {"ok": True}

    @router.get("/api/admin/reports")
    def pending(u=Depends(admin)):
        with db() as c:
            return [
                dict(row)
                for row in c.execute(
                    """
                SELECT r.id,r.snapshot,r.reason,r.created,r.removed,
                       a.name AS author,p.name AS reporter,m.until AS muted_until,a.id=? AS self
                FROM chat_reports r JOIN people a ON a.id=r.author JOIN people p ON p.id=r.reporter
                LEFT JOIN chat_mutes m ON m.user=r.author
                WHERE r.handled IS NULL ORDER BY r.id LIMIT 50""",
                    (u["id"],),
                )
            ]

    @router.post("/api/admin/reports/{report_id}")
    def handle(report_id: int, data: Decision, req: Request, u=Depends(admin)):
        with db() as c:
            members._begin(c, req, u)
            row = c.execute(
                "SELECT * FROM chat_reports WHERE id=? AND handled IS NULL",
                (report_id,),
            ).fetchone()
            if not row:
                raise HTTPException(404, "举报不存在或已经处理")
            now = int(time.time())
            if data.action == "remove":
                room.remove(row["message_id"], row["author"])
                c.execute(
                    "UPDATE chat_reports SET removed=1 WHERE message_id=? AND author=?",
                    (row["message_id"], row["author"]),
                )
            elif data.action == "mute":
                if row["author"] == u["id"]:
                    raise HTTPException(403, "不能禁言自己")
                c.execute(
                    "INSERT OR REPLACE INTO chat_mutes VALUES(?,?)",
                    (row["author"], now + 86400),
                )
            else:
                c.execute(
                    "UPDATE chat_reports SET handler=?,handled=? WHERE id=?",
                    (u["id"], now, report_id),
                )
            req.state.event = "chat." + data.action
        if data.action == "resolve":
            from . import push

            push.notify(db, "report_resolved", row["reporter"])
        return {"ok": True}

    return router
