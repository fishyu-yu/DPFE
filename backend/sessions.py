"""Keep mobile grants tied to the same revocable sessions as the web app."""

import hashlib
import os
import secrets
import time

from fastapi import HTTPException

ACCESS_AGE = 15 * 60
SESSION_AGE = 60 * 86400


def initialize(c):
    c.execute("""CREATE TABLE IF NOT EXISTS mobile_sessions(
        access TEXT PRIMARY KEY NOT NULL REFERENCES sessions(token) ON DELETE CASCADE,
        refresh TEXT UNIQUE NOT NULL, expire INT NOT NULL
    )""")


def token_client(req):
    return (
        req.url.path.startswith("/api/auth/token/")
        or req.headers.get("x-study-client") == "token"
        or "authorization" in req.headers
    )


def _digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def key(req):
    # Separate namespaces: neither a copied sid nor a refresh token is a Bearer.
    if not token_client(req):
        return _digest(req.cookies.get("sid", ""))
    if "authorization" not in req.headers:
        return None
    scheme, _, value = req.headers["authorization"].partition(" ")
    if scheme.lower() != "bearer" or not value:
        raise HTTPException(401, "请重新登录")
    return "access:" + _digest(value)


def clear_cookie(req, res):
    if not token_client(req):
        res.delete_cookie("sid")
        res.set_cookie(
            "loggedout",
            "1",
            httponly=True,
            samesite="lax",
            secure=os.getenv("COOKIE_SECURE") == "1",
        )


def prune(c):
    # An expired access token can still have a live refresh grant.
    now = time.time()
    c.execute(
        """DELETE FROM sessions WHERE expire<=? AND NOT EXISTS (
           SELECT 1 FROM mobile_sessions WHERE access=sessions.token AND expire>?)""",
        (now, now),
    )


def issue(c, user, deadline=None):
    prune(c)
    now = time.time()
    if deadline is None:
        deadline = now + SESSION_AGE
    access = secrets.token_urlsafe(32)
    refresh = secrets.token_urlsafe(32)
    session = "access:" + _digest(access)
    c.execute(
        "INSERT INTO sessions VALUES(?,?,?)",
        (session, user, min(deadline, now + ACCESS_AGE)),
    )
    c.execute(
        "INSERT INTO mobile_sessions VALUES(?,?,?)",
        (session, _digest(refresh), deadline),
    )
    return dict(access_token=access, refresh_token=refresh, user=user)


def consume(c, refresh, before_delete=None):
    # A refresh and a logout racing on the same grant cannot both redeem it.
    c.execute("BEGIN IMMEDIATE")
    row = c.execute(
        """SELECT p.id,p.name,p.password IS NOT NULL AS registered,m.access,m.expire
           FROM mobile_sessions m JOIN sessions s ON s.token=m.access
           JOIN people p ON p.id=s.user
           WHERE m.refresh=? AND m.expire>? AND p.disabled=0""",
        (_digest(refresh), time.time()),
    ).fetchone()
    if row:
        if before_delete:
            before_delete(row["access"])
        c.execute("DELETE FROM sessions WHERE token=?", (row["access"],))
    return row
