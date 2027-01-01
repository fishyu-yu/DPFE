import hashlib
import os
import sqlite3

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .questions import uid
from . import audit, mail, members, site_settings


def digest_password(password, user):
    return hashlib.scrypt(
        password.encode(), salt=user.encode(), n=16384, r=8, p=1
    ).hex()


def initialize(c):
    c.executescript("""
    CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1), registration INTEGER NOT NULL DEFAULT 1, quota INTEGER, shared_ai INTEGER NOT NULL DEFAULT 1);
    INSERT OR IGNORE INTO settings(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS moderated(course TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS guest_ai(id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL, quota INTEGER NOT NULL);
    """)
    members.initialize(c)
    mail.initialize(c)
    site_settings.initialize(c)
    audit.initialize(c)
    existing = {r[1] for r in c.execute("PRAGMA table_info(people)")}
    for col in ("admin", "disabled"):
        if col not in existing:
            c.execute(f"ALTER TABLE people ADD COLUMN {col} INTEGER NOT NULL DEFAULT 0")
    name = os.getenv("ADMIN_USER", "admin").strip()
    password = os.getenv("ADMIN_PASSWORD", "")
    if not password or c.execute("SELECT 1 FROM people WHERE admin=1").fetchone():
        return
    if not 2 <= len(name) <= 24 or not 12 <= len(password) <= 128:
        raise RuntimeError(
            "ADMIN_USER 需要 2–24 个字符，ADMIN_PASSWORD 需要 12–128 个字符"
        )
    user = uid()
    try:
        c.execute(
            "INSERT INTO people(id,name,password,state,admin) VALUES(?,?,?,'{}',1)",
            (user, name, digest_password(password, user)),
        )
    except sqlite3.IntegrityError as error:
        raise RuntimeError(
            "管理员用户名已被占用，请更换 ADMIN_USER。不会提升已有账户。"
        ) from error


def policy(c):
    return c.execute("SELECT * FROM settings WHERE id=1").fetchone()


def quota(c, default):
    value = policy(c)["quota"]
    return default if value is None else value


def guest_policy(c):
    row = c.execute("SELECT enabled,quota FROM guest_ai WHERE id=1").fetchone()
    return (bool(row[0]), row[1]) if row else (False, 60)


class Policy(BaseModel):
    registration: bool
    shared_ai: bool
    guest_ai: bool | None = None
    guest_quota: int | None = Field(default=None, ge=0, le=10000)
    quota: int = Field(ge=0, le=10000)
    official_packs: bool | None = None


class Action(BaseModel):
    id: str = Field(min_length=1, max_length=60)
    disabled: bool


def routes(db, admin, today, limit):
    router = APIRouter(prefix="/api/admin", dependencies=[Depends(admin)])

    @router.get("")
    def index():
        with db() as c:
            cfg = policy(c)
            enabled, cap = guest_policy(c)
            users = [
                dict(
                    id=r["id"],
                    name=r["name"],
                    admin=bool(r["admin"]),
                    disabled=bool(r["disabled"]),
                    used=r["used"],
                )
                for r in c.execute(
                    """
                 SELECT p.id,p.name,p.admin,p.disabled,coalesce(u.n,0) used FROM people p
                 LEFT JOIN usage u ON p.id=u.user AND u.day=? WHERE p.password IS NOT NULL ORDER BY p.admin DESC,p.name""",
                    (str(today()),),
                )
            ]
            courses = [
                dict(
                    id=r["id"],
                    name=r["name"],
                    author="内置示例"
                    if r["owner"] == "system"
                    else "内容包示例源题库"
                    if r["owner"] == "pack_source"
                    else "官方题库"
                    if r["owner"] == "official"
                    else r["author"] or "体验账号",
                    count=r["n"],
                    public=bool(r["visible"]),
                    builtIn=r["owner"] == "system",
                    packSource=r["owner"] == "pack_source",
                    onlineOnly=r["owner"] == "official",
                    disabled=bool(r["block"]),
                )
                for r in c.execute("""
                 SELECT c.id,c.owner,c.visible,json_extract(c.body,'$.name') name,json_array_length(c.body,'$.questions') n,p.name author,m.course block
                 FROM courses c LEFT JOIN people p ON p.id=c.owner LEFT JOIN moderated m ON m.course=c.id
                 WHERE c.owner!='pack' ORDER BY c.rowid DESC""")
                if r["owner"] != "official" or os.getenv("DEPLOY_MODE") == "official"
            ]
            return dict(
                users=users,
                courses=courses,
                registration=bool(cfg["registration"]),
                quota=quota(c, limit),
                shared_ai=bool(cfg["shared_ai"]),
                guest_ai=enabled,
                guest_quota=cap,
                official_packs=site_settings.packs_enabled(c),
            )

    @router.post("/settings")
    def update(data: Policy):
        with db() as c:
            c.execute(
                "UPDATE settings SET registration=?,quota=?,shared_ai=? WHERE id=1",
                (data.registration, data.quota, data.shared_ai),
            )
            if data.official_packs is not None:
                c.execute(
                    "INSERT OR REPLACE INTO pack_settings VALUES(1,?)",
                    (data.official_packs,),
                )
            if data.guest_ai is not None or data.guest_quota is not None:
                enabled, cap = guest_policy(c)
                c.execute(
                    "INSERT OR REPLACE INTO guest_ai(id,enabled,quota) VALUES(1,?,?)",
                    (
                        enabled if data.guest_ai is None else data.guest_ai,
                        cap if data.guest_quota is None else data.guest_quota,
                    ),
                )
            if not data.registration:
                c.execute("DELETE FROM registration_codes")
                c.execute(
                    "DELETE FROM sessions WHERE user IN (SELECT id FROM people WHERE password IS NULL)"
                )
        return True

    @router.post("/user")
    def user(data: Action, actor=Depends(admin)):
        with db() as c:
            if data.id == actor["id"]:
                raise HTTPException(403, "不能停用自己的账号")
            if not c.execute(
                "UPDATE people SET disabled=? WHERE id=? AND password IS NOT NULL",
                (data.disabled, data.id),
            ).rowcount:
                raise HTTPException(404, "未找到成员")
            if data.disabled:
                c.execute("DELETE FROM sessions WHERE user=?", (data.id,))
        return True

    @router.post("/course")
    def course(data: Action):
        with db() as c:
            if not c.execute(
                "SELECT 1 FROM courses WHERE id=? AND owner!='pack'",
                (data.id,),
            ).fetchone():
                raise HTTPException(404, "未找到共享题库")
            if data.disabled:
                c.execute("INSERT OR IGNORE INTO moderated VALUES(?)", (data.id,))
            else:
                c.execute("DELETE FROM moderated WHERE course=?", (data.id,))
        return True

    @router.post("/rotate/{cid}")
    def rotate(cid: str):
        with db() as c:
            if not c.execute(
                "UPDATE courses SET code=?, visible=0, rev=rev+1 WHERE id=? AND owner NOT IN ('pack','pack_source')",
                (uid(), cid),
            ).rowcount:
                raise HTTPException(404, "未找到题库")
            c.execute("DELETE FROM joined WHERE course=?", (cid,))
        return True

    return router
