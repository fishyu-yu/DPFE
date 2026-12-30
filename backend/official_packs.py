import json
import time
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from . import paper, site_settings, study
from .questions import Question, uid
from .sample import official_sample


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def initialize(conn):
    conn.execute("""CREATE TABLE content_packs(
        id TEXT PRIMARY KEY, source TEXT NOT NULL, current INTEGER NOT NULL,
        enabled INTEGER NOT NULL, updated INTEGER NOT NULL)""")
    conn.execute("""CREATE TABLE pack_versions(
        pack TEXT REFERENCES content_packs ON DELETE CASCADE, version INTEGER NOT NULL,
        course TEXT UNIQUE REFERENCES courses ON DELETE CASCADE, name TEXT NOT NULL,
        description TEXT NOT NULL, tags TEXT NOT NULL, notes TEXT NOT NULL,
        count INTEGER NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(pack,version))""")
    seed(conn)


class Metadata(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=1, max_length=64)
    description: str = Field(max_length=240)
    tags: list[Annotated[str, Field(min_length=1, max_length=40)]] = Field(
        max_length=20
    )
    notes: str = Field(max_length=1000)
    version: int = Field(strict=True, ge=1, le=2_000_000_000)


class Release(Metadata):
    source: str = Field(min_length=1, max_length=60)
    pack: str | None = None
    enabled: bool


class Selection(BaseModel):
    version: int
    enabled: bool


class Install(BaseModel):
    user: str
    revision: int
    version: int
    course: str


def store_course(conn, body, owner, version):
    course = body["id"]
    questions = body["questions"]
    conn.execute(
        "INSERT INTO courses VALUES(?,?,NULL,0,?,?)",
        (course, owner, encode(body), version),
    )
    study.index_questions(
        conn, course, [Question.model_validate(item) for item in questions]
    )
    study.group_questions(conn, course, questions)
    paper.index(conn, course, questions)
    conn.execute("UPDATE courses SET body=? WHERE id=?", (encode(body), course))


def publish(conn, data):
    source = conn.execute(
        """SELECT body FROM courses WHERE id=? AND owner NOT IN ('pack','official')
        AND id NOT IN (SELECT course FROM moderated)""",
        (data.source,),
    ).fetchone()
    if not source:
        raise HTTPException(404, "源题库不存在、已暂停或仅供在线练习")
    questions = json.loads(source[0])["questions"]
    if not questions or any(item.get("origin") == "真题" for item in questions):
        raise HTTPException(400, "请使用非空的自编题库，不可发布真题")
    now = int(time.time() * 1000)
    pack = data.pack or uid()
    if data.pack is None:
        conn.execute(
            "INSERT INTO content_packs VALUES(?,?,?,?,?)",
            (pack, data.source, data.version, data.enabled, now),
        )
    else:
        latest = conn.execute(
            "SELECT max(version) FROM pack_versions WHERE pack=?", (pack,)
        ).fetchone()[0]
        if latest is None or data.version <= latest:
            raise HTTPException(409, "版本号必须高于所有历史版本")
        if not conn.execute(
            "UPDATE content_packs SET current=?,enabled=?,updated=? WHERE id=? AND source=?",
            (data.version, data.enabled, now, pack, data.source),
        ).rowcount:
            raise HTTPException(409, "请在原题库上编辑再发布，以保留题目身份")
    course = uid()
    for item in questions:
        item["id"] = f"{pack}-{item['id']}"
    store_course(
        conn,
        dict(
            id=course,
            packId=pack,
            name=data.name,
            description=data.description,
            questions=questions,
        ),
        "pack",
        data.version,
    )
    conn.execute(
        "INSERT INTO pack_versions VALUES(?,?,?,?,?,?,?,?,?)",
        (
            pack,
            data.version,
            course,
            data.name,
            data.description,
            encode(data.tags),
            data.notes,
            len(questions),
            now,
        ),
    )
    return pack


def seed(conn):
    bank = official_sample()
    store_course(conn, bank, "pack_source", 1)
    publish(
        conn,
        Release(
            name=bank["name"],
            description=bank["description"],
            source=bank["id"],
            version=1,
            enabled=True,
            tags=["英语", "基础词句", "阅读示例"],
            notes="首次发布：全部为 DPFE 自编示例，不含真题。",
        ),
    )


def updates(conn, courses):
    versions = dict(
        conn.execute("SELECT id,current FROM content_packs WHERE enabled=1")
    )
    for course in courses:
        latest = versions.get(course.get("packId"), 0)
        if latest > course["rev"]:
            course["packUpdate"] = latest


def require_open(conn):
    if not site_settings.packs_enabled(conn):
        raise HTTPException(404, "本站已关闭官方内容包")


def listed(conn, pack, version):
    require_open(conn)
    row = conn.execute(
        """SELECT c.* FROM content_packs p JOIN pack_versions v
        ON v.pack=p.id AND v.version=p.current JOIN courses c ON c.id=v.course
        WHERE p.id=? AND p.enabled=1 AND p.current=?""",
        (pack, version),
    ).fetchone()
    if not row:
        raise HTTPException(404, "版本已变更或内容包已下架，请刷新列表")
    return row


def migrate_progress(state, old, new):
    previous = old["id"]
    course = new["id"]
    before = {item["id"]: item for item in old["questions"]}
    after = {item["id"]: item for item in new["questions"]}
    archive = state.setdefault("packArchive", {})
    favorites = dict.fromkeys(state.get("favs", []))
    fields = ("marks", "notes", "extra", "attempts", "chats")
    for key in before.keys() - after.keys():
        saved = {
            field: state[field].pop(key)
            for field in fields
            if key in state.get(field, {})
        }
        if key in favorites:
            saved["favorite"] = True
            del favorites[key]
        result = state.get("runs", {}).get(previous, {}).get("res", {}).get(key)
        if result:
            saved["result"] = result
        if saved:
            archive[key] = saved
    for key in after.keys() & archive.keys():
        saved = archive.pop(key)
        if saved.pop("favorite", False):
            favorites[key] = None
        for field in fields:
            if field in saved:
                state.setdefault(field, {})[key] = saved[field]
    state["favs"] = list(favorites)
    if previous in state.get("dates", {}):
        state["dates"][course] = state["dates"].pop(previous)
    if state.get("last") == previous:
        state["last"] = course
    if daily := state.get("daily"):
        daily["items"] = [
            dict(item, cid=course) if item["cid"] == previous else item
            for item in daily["items"]
            if item["cid"] != previous or item["id"] in after
        ]
    run = state.get("runs", {}).pop(previous, None)
    if not run:
        return
    if run.get("end") and not run.get("finished"):
        raise HTTPException(409, "请先完成正在进行的模拟考试")
    if run.get("finished"):
        return
    ids = run["ids"]
    current = ids[run["pos"] :]
    kept = [key for key in ids if key in after]
    if run["mode"] in ("顺序", "随机") and set(ids) == before.keys():
        kept = (
            list(after)
            if run["mode"] == "顺序"
            else kept + [key for key in after if key not in before]
        )
    if kept:
        run.update(
            cid=course,
            rev=new["rev"],
            ids=kept,
            pos=next((kept.index(key) for key in current if key in after), 0),
            res={
                key: value
                for key, value in run["res"].items()
                if key in after and before.get(key) == after[key]
            },
        )
        state["runs"][course] = run


def routes(db, admin, auth, output):
    router = APIRouter(prefix="/api")

    @router.get("/packs")
    def listing(user=Depends(auth)):
        with db() as conn:
            require_open(conn)
            return [
                dict(dict(row), tags=json.loads(row["tags"]))
                for row in conn.execute("""SELECT p.id,p.updated,v.version,v.name,v.description,v.tags,v.notes,v.count
                FROM content_packs p JOIN pack_versions v ON v.pack=p.id AND v.version=p.current
                WHERE p.enabled=1 ORDER BY p.updated DESC""")
            ]

    @router.get("/packs/{pack}/download")
    def download(pack: str, version: int, user=Depends(auth)):
        with db() as conn:
            return output(listed(conn, pack, version), user["id"], True)

    @router.post("/packs/{pack}/install")
    def install(pack: str, data: Install, user=Depends(auth)):
        with db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = listed(conn, pack, data.version)
            person = conn.execute(
                "SELECT state,version FROM people WHERE id=?", (data.user,)
            ).fetchone()
            if data.user != user["id"] or not person or data.course != row["id"]:
                raise HTTPException(409, "账号或题库已变更")
            old = conn.execute(
                """SELECT c.* FROM joined j JOIN pack_versions v ON v.course=j.course
                JOIN courses c ON c.id=j.course WHERE j.user=? AND v.pack=?""",
                (data.user, pack),
            ).fetchone()
            if old and old["id"] == data.course:
                return True
            if person["version"] != data.revision or (
                old and old["rev"] > data.version
            ):
                raise HTTPException(409, "已有更新的进度或题库，请刷新后重试")
            if old:
                state = json.loads(person["state"])
                migrate_progress(
                    state,
                    json.loads(old["body"]),
                    dict(json.loads(row["body"]), rev=row["rev"]),
                )
                raw = encode(state)
                if len(raw) >= 4_000_000:
                    raise HTTPException(400, "个人记录过多，请清理对话后重试")
                conn.execute(
                    "UPDATE people SET state=?,version=version+1 WHERE id=?",
                    (raw, data.user),
                )
                conn.execute(
                    "DELETE FROM joined WHERE user=? AND course=?",
                    (data.user, old["id"]),
                )
            conn.execute("INSERT INTO joined VALUES(?,?)", (data.user, data.course))
            return True

    @router.get("/admin/packs", dependencies=[Depends(admin)])
    def manage():
        with db() as conn:
            result = {
                row["id"]: dict(dict(row), versions=[])
                for row in conn.execute(
                    "SELECT * FROM content_packs ORDER BY updated DESC"
                )
            }
            for row in conn.execute(
                "SELECT * FROM pack_versions ORDER BY version DESC"
            ):
                result[row["pack"]]["versions"].append(
                    dict(dict(row), tags=json.loads(row["tags"]))
                )
            return list(result.values())

    @router.post("/admin/packs/publish", dependencies=[Depends(admin)])
    def release(data: Release, req: Request):
        with db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            pack = publish(conn, data)
        req.state.event = "pack.publish"
        req.state.target = f"{pack}/v{data.version}"
        return pack

    @router.post("/admin/packs/{pack}/select", dependencies=[Depends(admin)])
    def select(pack: str, data: Selection, req: Request):
        with db() as conn:
            if not conn.execute(
                """UPDATE content_packs SET current=?,enabled=?,updated=? WHERE id=?
                AND EXISTS(SELECT 1 FROM pack_versions WHERE pack=? AND version=?)""",
                (
                    data.version,
                    data.enabled,
                    int(time.time() * 1000),
                    pack,
                    pack,
                    data.version,
                ),
            ).rowcount:
                raise HTTPException(404, "未找到该版本")
        req.state.event = "pack.list" if data.enabled else "pack.unlist"
        req.state.target = f"{pack}/v{data.version}"
        return True

    @router.post("/admin/packs/{pack}/metadata", dependencies=[Depends(admin)])
    def edit(pack: str, data: Metadata, req: Request):
        with db() as conn:
            if not conn.execute(
                "UPDATE pack_versions SET name=?,description=?,tags=?,notes=? WHERE pack=? AND version=?",
                (
                    data.name,
                    data.description,
                    encode(data.tags),
                    data.notes,
                    pack,
                    data.version,
                ),
            ).rowcount:
                raise HTTPException(404, "未找到该版本")
            conn.execute(
                """UPDATE courses SET body=json_set(body,'$.name',?,'$.description',?)
                WHERE id=(SELECT course FROM pack_versions WHERE pack=? AND version=?)""",
                (data.name, data.description, pack, data.version),
            )
            conn.execute(
                "UPDATE content_packs SET updated=? WHERE id=? AND current=?",
                (int(time.time() * 1000), pack, data.version),
            )
        req.state.event = "pack.edit"
        req.state.target = f"{pack}/v{data.version}"
        return True

    return router
