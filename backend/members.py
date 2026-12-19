import hashlib
import os
import secrets
import sqlite3
import time
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from .questions import uid


def initialize(c):
    c.execute("""CREATE TABLE IF NOT EXISTS member_settings(
        id INTEGER PRIMARY KEY CHECK(id=1),
        invite_hash TEXT,
        user_limit INTEGER NOT NULL DEFAULT 0 CHECK(user_limit>=0)
    )""")
    c.execute("INSERT OR IGNORE INTO member_settings(id) VALUES(1)")
    if "password_reset" not in {
        row[1] for row in c.execute("PRAGMA table_info(people)")
    }:
        c.execute(
            "ALTER TABLE people ADD COLUMN password_reset INTEGER NOT NULL DEFAULT 0"
        )


def _settings(c):
    return c.execute(
        "SELECT invite_hash,user_limit FROM member_settings WHERE id=1"
    ).fetchone()


def invite_required(c, env_invite) -> bool:
    return bool(_settings(c)[0] or env_invite)


def _hash(value):
    return hashlib.sha256(value.encode()).hexdigest()


def check_registration(c, body, env_invite):
    # The caller holds BEGIN IMMEDIATE through the account insert, including guest upgrades.
    generated, limit = _settings(c)
    if generated or env_invite:
        code = body.get("invite")
        expected = generated or _hash(env_invite)
        if not isinstance(code, str) or not secrets.compare_digest(
            _hash(code), expected
        ):
            raise HTTPException(400, "邀请码有误")
    if (
        limit
        and c.execute(
            "SELECT count(*) FROM people WHERE password IS NOT NULL"
        ).fetchone()[0]
        >= limit
    ):
        raise HTTPException(403, "已达到注册人数上限，请联系管理员")


def _begin(c, req, actor, *, require_admin=True):
    # A queued write may outlive the session or role checked by Depends.
    c.execute("BEGIN IMMEDIATE")
    if not c.execute(
        """SELECT 1 FROM people p JOIN sessions s ON s.user=p.id
           WHERE p.id=? AND s.token=? AND s.expire>? AND p.disabled=0
           AND p.password IS NOT NULL AND (?=0 OR (p.admin=1 AND p.password_reset=0))""",
        (actor["id"], _hash(req.cookies.get("sid", "")), time.time(), require_admin),
    ).fetchone():
        raise HTTPException(403, "登录状态或权限已变更，请重新登录")


def _target(c, actor, body):
    user = body.get("id")
    if user == actor["id"]:
        raise HTTPException(403, "不能在后台修改自己的账号")
    if not isinstance(user, str) or not 1 <= len(user) <= 60:
        raise HTTPException(400, "请选择成员")
    target = c.execute(
        "SELECT id,disabled,admin FROM people WHERE id=? AND password IS NOT NULL",
        (user,),
    ).fetchone()
    if not target:
        raise HTTPException(404, "未找到成员")
    return target


def _password(body):
    # Field validation errors can echo the submitted password.
    password = body.get("password")
    if (
        not isinstance(password, str)
        or not 8 <= len(password) <= 128
        or not password.strip()
    ):
        raise HTTPException(400, "密码需要 8–128 位，不能全为空格")
    return password


def _set_password(c, user, digest, *, reset):
    c.execute(
        "UPDATE people SET password=?,password_reset=? WHERE id=?",
        (digest, reset, user),
    )
    c.execute("DELETE FROM sessions WHERE user=?", (user,))


def routes(db, admin, auth, digest_password):
    router = APIRouter()

    @router.get("/api/admin/members")
    def settings(actor: Annotated[sqlite3.Row, Depends(admin)]):
        with db() as c:
            generated, limit = _settings(c)
            return {"generated": bool(generated), "limit": limit}

    @router.post("/api/admin/members/create")
    def create(body: dict, req: Request, actor: Annotated[sqlite3.Row, Depends(admin)]):
        name = body.get("name")
        if not isinstance(name, str) or not 2 <= len(name.strip()) <= 24:
            raise HTTPException(400, "用户名需要 2–24 位")
        user = uid()
        digest = digest_password(_password(body), user)
        with db() as c:
            _begin(c, req, actor)
            try:
                c.execute(
                    "INSERT INTO people(id,name,password,state,password_reset) VALUES(?,?,?,'{}',1)",
                    (user, name.strip(), digest),
                )
            except sqlite3.IntegrityError:
                raise HTTPException(409, "用户名已被使用") from None
        return {"id": user}

    @router.post("/api/admin/members/reset")
    def reset(body: dict, req: Request, actor: Annotated[sqlite3.Row, Depends(admin)]):
        password = _password(body)
        with db() as c:
            _begin(c, req, actor)
            user = _target(c, actor, body)["id"]
            _set_password(c, user, digest_password(password, user), reset=True)
        return True

    @router.post("/api/admin/members/role")
    def role(body: dict, req: Request, actor: Annotated[sqlite3.Row, Depends(admin)]):
        promote = body.get("admin")
        if not isinstance(promote, bool):
            raise HTTPException(400, "请选择成员权限")
        with db() as c:
            _begin(c, req, actor)
            target = _target(c, actor, body)
            user = target["id"]
            if promote and target["disabled"]:
                raise HTTPException(400, "请先启用该成员")
            if (
                not promote
                and not c.execute(
                    "SELECT 1 FROM people WHERE admin=1 AND disabled=0 AND password_reset=0 AND password IS NOT NULL AND id!=?",
                    (user,),
                ).fetchone()
            ):
                raise HTTPException(403, "请至少保留一名可用管理员")
            if bool(target["admin"]) != promote:
                c.execute("UPDATE people SET admin=? WHERE id=?", (promote, user))
                c.execute("DELETE FROM sessions WHERE user=?", (user,))
        return True

    @router.post("/api/admin/members/invite")
    def rotate(req: Request, actor: Annotated[sqlite3.Row, Depends(admin)]):
        code = secrets.token_urlsafe(16)
        with db() as c:
            _begin(c, req, actor)
            c.execute(
                "UPDATE member_settings SET invite_hash=? WHERE id=1", (_hash(code),)
            )
            c.execute(
                "DELETE FROM sessions WHERE user IN (SELECT id FROM people WHERE password IS NULL)"
            )
        return {"invite": code}

    @router.post("/api/admin/members/limit")
    def limit(body: dict, req: Request, actor: Annotated[sqlite3.Row, Depends(admin)]):
        value = body.get("limit")
        if type(value) is not int or not 0 <= value <= 1_000_000:
            raise HTTPException(400, "注册上限需要填写 0–1000000 的整数")
        with db() as c:
            _begin(c, req, actor)
            c.execute("UPDATE member_settings SET user_limit=? WHERE id=1", (value,))
        return True

    @router.get("/api/password")
    def password_status(u: Annotated[sqlite3.Row, Depends(auth)]):
        if not u["password"]:
            raise HTTPException(403, "体验账号不能修改密码")
        return {"reset": bool(u["password_reset"])}

    @router.post("/api/password")
    def change(
        body: dict,
        req: Request,
        res: Response,
        u: Annotated[sqlite3.Row, Depends(auth)],
    ):
        if not u["password"]:
            raise HTTPException(403, "体验账号不能修改密码")
        user = u["id"]
        password = _password(body)
        current = body.get("current")
        if (
            not isinstance(current, str)
            or not 8 <= len(current) <= 128
            or not secrets.compare_digest(digest_password(current, user), u["password"])
        ):
            raise HTTPException(400, "当前密码有误")
        if current == password:
            raise HTTPException(400, "新密码不能与当前密码相同")
        digest = digest_password(password, user)
        with db() as c:
            _begin(c, req, u, require_admin=False)
            _set_password(c, user, digest, reset=False)
        res.delete_cookie("sid")
        res.set_cookie(
            "loggedout",
            "1",
            httponly=True,
            secure=os.getenv("COOKIE_SECURE") == "1",
            samesite="lax",
        )
        return True

    return router
