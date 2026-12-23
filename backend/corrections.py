from typing import Literal
from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field
from . import push


def initialize(c):
    c.execute(
        """CREATE TABLE corrections(id integer primary key,user text references people on delete cascade,course text,question text,kind text,detail text,result text,created text default current_timestamp)"""
    )


class Issue(BaseModel):
    course: str
    question: str
    kind: Literal["题干", "答案", "解析"]
    detail: str = Field(min_length=1, max_length=1000)


class Resolution(BaseModel):
    result: str = Field(min_length=1, max_length=500)


def routes(app, db, auth, admin, accessible):
    @app.post("/api/corrections")
    def send(data: Issue, u=Depends(auth)):
        with db() as c:
            accessible(c, u["id"], data.course, True)
            if not c.execute(
                "select 1 from catalog where course=? and question=?",
                (data.course, data.question),
            ).fetchone():
                raise HTTPException(404, "未找到题目")
            c.execute(
                "INSERT INTO corrections(user,course,question,kind,detail) VALUES(?,?,?,?,?)",
                (u["id"], data.course, data.question, data.kind, data.detail),
            )
            return True

    @app.get("/api/corrections")
    def mine(u=Depends(auth)):
        with db() as c:
            return [
                dict(r)
                for r in c.execute(
                    "select id,kind,detail,result from corrections where user=? order by id desc limit 50",
                    (u["id"],),
                )
            ]

    @app.get("/api/admin/corrections")
    def queue(u=Depends(admin)):
        with db() as c:
            return [
                dict(r)
                for r in c.execute(
                    """select a.id,a.course,a.kind,a.detail,b.ordinal,b.stem from corrections a left join catalog b on b.course=a.course and b.question=a.question where a.result is null order by a.id limit 100"""
                )
            ]

    @app.post("/api/admin/corrections/{key}")
    def resolve(key: int, data: Resolution, u=Depends(admin)):
        with db() as c:
            row = c.execute(
                "update corrections set result=? where id=? and result is null returning user",
                (data.result, key),
            ).fetchone()
            if not row:
                raise HTTPException(409, "此反馈已处理")
        push.notify(db, "correction_resolved", row[0])
        return True
