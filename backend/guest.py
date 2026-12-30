from .events import Event
from .srs import advance
from datetime import datetime, timedelta, timezone
from typing import Annotated

from pydantic import BaseModel, Field


PUBLIC = "visible AND id NOT IN (SELECT course FROM moderated)"
BEIJING = timezone(timedelta(hours=8))
Timestamp = Annotated[int, Field(ge=0, le=253402214399000)]


class Result(BaseModel):
    draft: str
    output: str | None = None
    done: bool = False
    ok: bool | None = None
    flag: bool = False
    shown: bool = False


class Run(BaseModel):
    optionSeed: int | None = Field(default=None, ge=0, le=4294967295)
    cid: str
    rev: int
    mode: str
    ids: list[str] = Field(min_length=1, max_length=20000)
    pos: int = Field(ge=0)
    res: dict[str, Result]
    end: Timestamp | None = None
    finished: bool = False
    points: dict[str, int] | None = None
    time: Timestamp


class Exam(BaseModel):
    cid: str
    at: Timestamp
    name: str
    score: int
    total: int


class Progress(BaseModel):
    vocab: dict[str, dict] = Field(default_factory=dict)
    events: list[Event] = Field(default_factory=list)
    user: str
    runs: dict[str, Run]
    attempts: dict[str, list[tuple[Timestamp, bool]]]
    notes: dict[str, str]
    favs: set[str]
    history: list[Exam]
    dates: dict[str, str]
    last: str = ""


def merge_run(runs, local, rev, ids, advanced):
    if (
        local.rev != rev
        or local.pos >= len(local.ids)
        or len(set(local.ids)) != len(local.ids)
        or not ids.issuperset(local.ids)
        or not set(local.ids).issuperset(local.res)
    ):
        return False
    incoming = local.model_dump(exclude_none=True, exclude_unset=True)
    old = runs.get(local.cid)
    if not old or old["rev"] != rev:
        runs[local.cid] = incoming
        return True
    if old.get("end") and not old.get("finished"):
        return False

    def progress(run):
        answered = sum(
            bool(r.get("done") or (run.get("end") and r.get("draft")))
            for r in run["res"].values()
        )
        return answered, run["pos"]

    ahead = progress(incoming) > progress(old)
    winner, other = (incoming, old) if ahead else (old, incoming)
    # An exam is one paper; never splice answers from a different sitting into it.
    if (
        not winner.get("end")
        and not other.get("end")
        and winner["mode"] == other["mode"]
    ):
        for qid in winner["ids"]:
            answer = other["res"].get(qid)
            current = winner["res"].get(qid)
            if not answer:
                continue
            if not current or (answer.get("done") and not current.get("done")):
                winner["res"][qid] = answer
            elif answer.get("done") and current.get("done"):
                source = incoming if qid in advanced else old
                winner["res"][qid] = source["res"][qid]
    runs[local.cid] = winner
    return ahead


def merge_course(state, data, course, rev):
    cid = course["id"]
    ids = {q["id"] for q in course["questions"]}
    marks = state.setdefault("marks", {})
    days = state.setdefault("days", {})
    notes = state.setdefault("notes", {})
    favs = set(state.get("favs", []))
    advanced = set()
    for qid in ids:
        if qid in data.favs and qid not in favs:
            state.setdefault("favs", []).append(qid)
        if data.notes.get(qid) and not notes.get(qid):
            notes[qid] = data.notes[qid]
        attempts = data.attempts.get(qid, [])
        old = marks.get(qid)
        # Skip the shared prefix, including on a retry after a lost response.
        delta = attempts[old["tries"] if old else 0 :]
        if not delta:
            continue
        advanced.add(qid)
        mark = dict(old or {})
        for at, ok in delta:
            date = datetime.fromtimestamp(at / 1000, BEIJING).date()
            advance(mark, ok, date)
            day = days.setdefault(date.isoformat(), {"n": 0, "right": 0})
            day["n"] += 1
            day["right"] += int(ok)
        marks[qid] = mark
        mark.update(
            first=old["first"] if old else attempts[0][1],
            ok=delta[-1][1],
            at=delta[-1][0],
            tries=len(attempts),
        )
    if data.dates.get(cid):
        state.setdefault("dates", {}).setdefault(cid, data.dates[cid])
    ahead = merge_run(state.setdefault("runs", {}), data.runs[cid], rev, ids, advanced)
    if data.last == cid and (ahead or not state.get("last")):
        state["last"] = cid


def merge_history(state, data, allowed):
    history = state.get("history", [])
    existing = {row["at"] for row in history}
    additions = [
        row.model_dump()
        for row in data.history
        if row.cid in allowed and row.at not in existing
    ]
    if additions:
        state["history"] = sorted(
            history + additions, key=lambda x: x["at"], reverse=True
        )[:80]
