import asyncio
import json
import time

import httpx
from fastapi import Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from . import ai_guard


def subjective(question):
    return not question.get("options") and question.get("kind") in {
        "简答题",
        "论述题",
        "材料分析题",
        "案例分析题",
        "名词解释题",
    }


async def ask(request, user, action, payload):
    stream = request(action, payload, user)
    async with asyncio.timeout(75):
        parts = [text async for text in stream]
    return json.loads("".join(parts))


async def grade(request, user, questions):
    selected = [
        item for item in questions if subjective(item) and item["draft"].strip()
    ]
    if not selected:
        return {}
    fields = (
        "kind",
        "stem",
        "material",
        "directions",
        "answer",
        "explanation",
        "draft",
        "maxScore",
    )
    batch = []
    for index, item in enumerate(selected):
        batch.append(dict({key: item.get(key, "") for key in fields}, id=str(index)))
    reply = await ask(request, user, "grade", {"questions": batch})
    rows = reply["grades"]
    by_id = {row["id"]: row for row in rows}
    if len(rows) != len(batch) or by_id.keys() != {item["id"] for item in batch}:
        raise ValueError("批改题号不匹配")
    results = {}
    for index, item in enumerate(selected):
        row = by_id[str(index)]
        if type(row["score"]) is not int or not 0 <= row["score"] <= item["maxScore"]:
            raise ValueError("分值无效")
        results[item["id"]] = dict(
            score=row["score"],
            maxScore=item["maxScore"],
            low=not item.get("answer", "").strip(),
            **{field: row[field].strip() for field in ai_guard.GRADE_FIELDS},
        )
    return results


def initialize(conn):
    conn.execute("""CREATE TABLE subjective_grades(
        user TEXT REFERENCES people ON DELETE CASCADE,
        course TEXT REFERENCES courses ON DELETE CASCADE,
        sitting INTEGER, question TEXT, rev INTEGER, exam INTEGER, draft TEXT,
        maximum INTEGER, result TEXT, created INTEGER, label TEXT,
        PRIMARY KEY(user, course, sitting, question))""")
    conn.execute(
        "CREATE INDEX recent_grades ON subjective_grades(user) WHERE result IS NOT NULL"
    )


def record_exam(conn, user, cid, submission, questions):
    if not user or submission.sitting is None:
        return
    for item in questions:
        response = submission.responses.get(item["id"])
        if not subjective(item) or not response or not response.draft.strip():
            continue
        weight = (submission.points or {}).get(item["kind"], 1)
        conn.execute(
            """INSERT OR IGNORE INTO subjective_grades
               (user,course,sitting,question,rev,exam,draft,maximum)
               VALUES(?,?,?,?,?,1,?,?)""",
            (
                user,
                cid,
                submission.sitting,
                item["id"],
                submission.rev,
                response.draft,
                weight,
            ),
        )


class Submission(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    user: str
    sitting: int = Field(ge=0, le=253402214399000)
    rev: int
    exam: StrictBool = False
    responses: dict[str, str] = Field(min_length=1, max_length=8)


def routes(app, db, auth, accessible, request):
    @app.get("/api/grades")
    def history(
        before: int = Query(default=2**63 - 1, ge=0, le=2**63 - 1), user=Depends(auth)
    ):
        with db() as conn:
            records = conn.execute(
                """SELECT rowid AS cursor,course,sitting,question,exam,draft,result,created,label
                   FROM subjective_grades WHERE user=? AND result IS NOT NULL AND rowid<?
                   ORDER BY rowid DESC LIMIT 20""",
                (user["id"], before),
            )
            return [dict(row, result=json.loads(row["result"])) for row in records]

    @app.post("/api/grade/{cid}")
    async def evaluate(cid: str, body: Submission, user=Depends(auth)):
        if body.user != user["id"]:
            raise HTTPException(409, "账号已变更，请刷新")
        if not body.exam and len(body.responses) != 1:
            ai_guard.deny()
        identity = (user["id"], cid, body.sitting)
        pending, results = [], {}
        with db() as conn:
            course = accessible(conn, user["id"], cid)
            if course["rev"] != body.rev:
                raise HTTPException(409, "题库已更新，请重新开始")
            bank = json.loads(course["body"])
            lookup = {item["id"]: item for item in bank["questions"]}
            for key, draft in body.responses.items():
                item = lookup.get(key)
                if (
                    not item
                    or not subjective(item)
                    or not draft.strip()
                    or len(draft) > 5000
                ):
                    ai_guard.deny()
                saved = conn.execute(
                    "SELECT * FROM subjective_grades WHERE user=? AND course=? AND sitting=? AND question=?",
                    (*identity, key),
                ).fetchone()
                if body.exam and not saved:
                    raise HTTPException(409, "请先交卷")
                if saved and (
                    saved["exam"] != body.exam
                    or saved["rev"] != body.rev
                    or saved["draft"] != draft
                ):
                    raise HTTPException(409, "作答记录不匹配")
                if saved and saved["result"]:
                    results[key] = json.loads(saved["result"])
                else:
                    pending.append(
                        dict(
                            item,
                            draft=draft,
                            maxScore=saved["maximum"] if saved else 100,
                        )
                    )
        try:
            fresh = await grade(request, user, pending)
        except HTTPException as exc:
            if exc.detail == ai_guard.REFUSAL:
                raise
            return {"grades": results, "fallback": "self"}
        except (
            ValueError,
            KeyError,
            TypeError,
            TimeoutError,
            OSError,
            httpx.HTTPError,
        ):
            return {"grades": results, "fallback": "self"}
        with db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if accessible(conn, user["id"], cid, True)["rev"] != body.rev:
                raise HTTPException(409, "题库已更新，请重新开始")
            for item in pending:
                key = item["id"]
                label = f"{bank['name']} · {item['chapter']} · {item['stem'][:120]}"
                conn.execute(
                    """INSERT INTO subjective_grades VALUES(?,?,?,?,?,?,?,?,?,?,?)
                       ON CONFLICT(user,course,sitting,question) DO UPDATE SET
                       result=excluded.result, created=excluded.created, label=excluded.label
                       WHERE result IS NULL AND draft=excluded.draft AND exam=excluded.exam""",
                    (
                        *identity,
                        key,
                        body.rev,
                        body.exam,
                        item["draft"],
                        item["maxScore"],
                        ai_guard.encode(fresh[key]),
                        int(time.time() * 1000),
                        label,
                    ),
                )
                stored = conn.execute(
                    "SELECT result FROM subjective_grades WHERE user=? AND course=? AND sitting=? AND question=? AND draft=? AND exam=?",
                    (*identity, key, item["draft"], body.exam),
                ).fetchone()
                if not stored:
                    raise HTTPException(409, "作答已变更")
                results[key] = json.loads(stored[0])
        return {"grades": results}
