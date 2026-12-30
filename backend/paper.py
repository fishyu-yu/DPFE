import json
import re
import unicodedata
from typing import Annotated
from fastapi import Depends, HTTPException, Query
from pydantic import BaseModel, Field
from . import grading


def initialize(c):
    c.execute(
        """create table catalog(course text references courses on delete cascade, question text, ordinal integer, stem text, chapter text,kind text,difficulty integer,year integer,origin text,primary key(course,ordinal))"""
    )
    c.execute("CREATE VIRTUAL TABLE stems USING fts5(stem,tokenize='trigram')")
    c.execute(
        "CREATE TRIGGER remove_stem AFTER DELETE ON catalog BEGIN DELETE FROM stems WHERE rowid=old.rowid; END"
    )
    for cid, raw in c.execute("select id,body from courses"):
        index(c, cid, json.loads(raw)["questions"])


def index(c, cid, qs):
    c.execute("delete from catalog where course=?", (cid,))
    c.executemany(
        "insert into catalog values(?,?,?,?,?,?,?,?,?)",
        (
            (
                cid,
                q["id"],
                i,
                q["stem"],
                q["chapter"],
                q["kind"],
                q.get("difficulty", 3),
                q.get("year"),
                q.get("origin", "自编"),
            )
            for i, q in enumerate(qs)
        ),
    )
    c.execute(
        "insert into stems(rowid,stem) select rowid,stem from catalog where course=?",
        (cid,),
    )


def norm(s):
    s = (
        unicodedata.normalize("NFKC", s.replace("²", "^2").replace("³", "^3"))
        .lower()
        .replace("π", "pi")
    )
    s = re.sub("[−–—﹣]", "-", s)
    s = re.sub(r"\^\(([^()]*)\)", r"^\1", s)
    s = re.sub(
        r"(arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|ln|log|sqrt|exp)\(([^()]*)\)",
        r"\1\2",
        s,
    )
    return re.sub(r"[{}\s]", "", s).rstrip("。.")


class Response(BaseModel):
    draft: str = ""
    output: str | None = None


def grade(q, x):
    if not x.draft.strip():
        return False
    answer = q.get("answer", "")
    if q["kind"] == "编程题":
        expected = q.get("expected") or answer
        if not expected:
            return None
        return (
            x.output is not None
            and x.output.replace("\r\n", "\n").rstrip()
            == expected.replace("\r\n", "\n").rstrip()
        )
    if not answer:
        return None
    if q.get("options"):
        return answer == x.draft
    if q["kind"] == "填空题":
        return bool(norm(x.draft)) and norm(x.draft) in map(norm, answer.split("|"))
    return None


class Paper(BaseModel):
    sitting: int | None = Field(default=None, ge=0, le=253402214399000)
    ids: list[str] = Field(min_length=1, max_length=20000)
    rev: int
    points: dict[str, Annotated[int, Field(ge=1, le=100)]] | None = None
    responses: dict[str, Response] | None = None


def distribution(conn, user, cid, sitting, score, total):
    if user and sitting is not None:
        conn.execute(
            "INSERT OR IGNORE INTO exam_scores VALUES(?,?,?,?,?)",
            (user, cid, sitting, score, total),
        )
    count, below, tied = conn.execute(
        """SELECT count(*),count(*) FILTER(WHERE score*? < ?*total),
           count(*) FILTER(WHERE score*? = ?*total) FROM exam_scores
           WHERE course=? AND NOT (user IS ? AND sitting IS ?)""",
        (total, score, total, score, cid, user, sitting),
    ).fetchone()
    percentile = round(100 * (below + tied / 2) / count, 1) if count >= 10 else None
    return dict(samples=count, percentile=percentile)


def routes(app, db, viewer, accessible, output):
    @app.get("/api/catalog/{cid}")
    def page(
        cid: str,
        offset: int = Query(0, ge=0),
        chapter: str = "",
        kind: str = "",
        topic: str = "",
        difficulty: int = 0,
        year: int = 0,
        search: str = Query("", max_length=200),
        u=Depends(viewer),
    ):
        with db() as c:
            accessible(c, u["id"] if u else None, cid, True)
            filters = ["course=?"]
            args = [cid]
            for field, value in (
                ("chapter", chapter),
                ("kind", kind),
                ("difficulty", difficulty),
                ("year", year),
            ):
                if value:
                    filters.append(field + "=?")
                    args.append(value)
            if topic:
                filters.append(
                    "question in (select question from tags where course=? and topic=? and source!='pending')"
                )
                args.extend([cid, topic])
            if search:
                if len(search) >= 3:
                    filters.append(
                        "rowid in (select rowid from stems where stems match ?)"
                    )
                    args.append('"' + search.replace('"', '""') + '"')
                else:
                    filters.append("instr(lower(stem),lower(?))>0")
                    args.append(search)
            sql = " from catalog where " + " AND ".join(filters)
            total = c.execute("select count(*)" + sql, args).fetchone()[0]
            items = c.execute(
                "select question,ordinal,substr(stem,1,160) stem,origin"
                + sql
                + " order by ordinal limit 60 offset ?",
                [*args, offset],
            )
            return dict(total=total, items=[dict(item) for item in items])

    @app.post("/api/paper/{cid}")
    def paper(cid: str, p: Paper, u=Depends(viewer)):
        with db() as c:
            user = u["id"] if u else None
            row = accessible(c, user, cid)
            bank = output(row, user, True)
            lookup = {q["id"]: q for q in bank["questions"]}
            selected = set(p.ids)
            if (
                bank["rev"] != p.rev
                or len(selected) != len(p.ids)
                or not selected <= lookup.keys()
            ):
                raise HTTPException(409, "题库已更新，请重新组卷")
            groups = {lookup[k].get("groupId") for k in selected} - {None, "", "-"}
            if any(
                q.get("groupId") in groups and k not in selected
                for k, q in lookup.items()
            ):
                raise HTTPException(400, "请整组抽取材料题")
            qs = [lookup[k] for k in p.ids]
            if p.responses is None:
                public = "id chapter kind stem options directions material groupId groupOrder tags level difficulty year origin stdin subject".split()
                bank["questions"] = [{k: q[k] for k in public if k in q} for q in qs]
                return bank
            results = {}
            score = total = objective_total = subjective_total = 0
            for q in qs:
                key = q["id"]
                weight = (p.points or {}).get(q["kind"], 1)
                total += weight
                ok = grade(q, p.responses.get(key, Response()))
                if grading.subjective(q):
                    subjective_total += weight
                    ok = None
                elif ok is not None:
                    objective_total += weight
                results[key] = ok
                if ok:
                    score += weight
            grading.record_exam(c, user, cid, p, qs)
            if row["owner"] == "official":
                qs = [{"id": q["id"]} for q in qs]
            return dict(
                score=score,
                total=total,
                objectiveTotal=objective_total,
                subjectiveTotal=subjective_total,
                results=results,
                questions=qs,
                **distribution(c, user, cid, p.sitting, score, total),
            )
