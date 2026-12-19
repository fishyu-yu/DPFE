import base64
import binascii
import os
import re

import httpx
from cryptography.fernet import InvalidToken
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field


_COLUMNS = {
    "site_name": "TEXT NOT NULL DEFAULT 'DPPFFE'",
    "site_description": "TEXT NOT NULL DEFAULT ''",
    "announcement": "TEXT NOT NULL DEFAULT ''",
    "logo": "TEXT NOT NULL DEFAULT ''",
    "ai_base": "TEXT NOT NULL DEFAULT ''",
    "ai_model": "TEXT NOT NULL DEFAULT ''",
    "ai_key_blob": "BLOB",
}


def initialize(c):
    """Extend the singleton created by admin.initialize without resetting policy."""
    existing = {row[1] for row in c.execute("PRAGMA table_info(settings)")}
    for name, declaration in _COLUMNS.items():
        if name not in existing:
            c.execute(f"ALTER TABLE settings ADD COLUMN {name} {declaration}")


def get_public(c):
    name, description, announcement, logo = c.execute(
        "SELECT site_name,site_description,announcement,logo FROM settings WHERE id=1"
    ).fetchone()
    return dict(
        name=name, description=description, announcement=announcement, logo=logo
    )


class Site(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=1, max_length=64)
    description: str = Field(default="", max_length=240)
    announcement: str = Field(default="", max_length=1000)
    logo: str = ""


def _check_logo(logo):
    if not logo:
        return
    if len(logo) > 96 * 1024:
        raise HTTPException(400, "Logo 编码后不能超过 96 KB")
    prefix, _, encoded = logo.partition(",")
    signatures = {
        "data:image/png;base64": b"\x89PNG\r\n\x1a\n",
        "data:image/jpeg;base64": b"\xff\xd8\xff",
    }
    try:
        if prefix in signatures and base64.b64decode(encoded, validate=True).startswith(
            signatures[prefix]
        ):
            return
    except (binascii.Error, ValueError):
        pass
    raise HTTPException(400, "Logo 仅支持 PNG 或 JPEG 图片")


# No userinfo, query, fragment, backslashes or non-HTTPS ports, including in
# environment values whose base is also displayed by the home endpoint.
_BASE = re.compile(
    r"https://([a-z0-9.-]+)(?::443)?(?:/[a-z0-9._~/-]*)?", re.I | re.ASCII
)


def allowed_base(base, hosts):
    match = _BASE.fullmatch(base)
    if isinstance(hosts, str):
        hosts = hosts.split(",")
    return match and match[1].lower() in {host.strip().lower() for host in hosts}


def get_ai(c, cipher, env):
    """Internal only. Never mix environment credentials with a saved endpoint."""
    base, model, blob = c.execute(
        "SELECT ai_base,ai_model,ai_key_blob FROM settings WHERE id=1"
    ).fetchone()
    if blob is None:
        base = env.get("AI_BASE", "https://api.openai.com/v1").strip().rstrip("/")
        model = env.get("AI_MODEL", "").strip()
        key = env.get("AI_KEY", "").strip()
    else:
        try:
            key = cipher.decrypt(blob).decode()
        except (InvalidToken, TypeError, ValueError):
            return {}
    if not base or not _BASE.fullmatch(base) or not model or not key:
        return {}
    return dict(base=base, model=model, key=key)


def set_ai(c, cipher, base, model, key, hosts, clear=False):
    if clear:
        c.execute(
            "UPDATE settings SET ai_base='',ai_model='',ai_key_blob=NULL WHERE id=1"
        )
        return
    if not all(isinstance(value, str) for value in (base, model, key)):
        raise HTTPException(400, "请填写地址、模型和 API Key")
    base, model, key = base.strip().rstrip("/"), model.strip(), key.strip()
    if not allowed_base(base, hosts):
        raise HTTPException(400, "仅支持管理员允许的 HTTPS 接口域名")
    if not (
        len(base) <= 512
        and 0 < len(model) < 120
        and re.fullmatch(r"[!-~]{1,1999}", key)
    ):
        raise HTTPException(400, "请检查地址、模型和 API Key")
    c.execute(
        "UPDATE settings SET ai_base=?,ai_model=?,ai_key_blob=? WHERE id=1",
        (base, model, cipher.encrypt(key.encode())),
    )


def _ai_status(c, cipher, hosts):
    config = get_ai(c, cipher, os.environ)
    if not config or not allowed_base(config["base"], hosts):
        return dict(base="", model="", ready=False)
    return dict(base=config["base"], model=config["model"], ready=True)


def routes(db, admin, cipher, hosts, today, limit):
    router = APIRouter(prefix="/config", dependencies=[Depends(admin)])

    @router.get("/site")
    def read_site():
        with db() as c:
            return get_public(c)

    @router.post("/site")
    def write_site(data: Site):
        _check_logo(data.logo)
        with db() as c:
            c.execute(
                "UPDATE settings SET site_name=?,site_description=?,announcement=?,logo=? WHERE id=1",
                (data.name, data.description, data.announcement, data.logo),
            )
            return get_public(c)

    @router.get("/ai")
    def read_ai():
        with db() as c:
            return _ai_status(c, cipher, hosts)

    @router.post("/ai")
    def write_ai(data: dict):
        with db() as c:
            set_ai(
                c,
                cipher,
                data.get("base"),
                data.get("model"),
                data.get("key"),
                hosts,
                clear=data.get("clear") is True,
            )
            return _ai_status(c, cipher, hosts)

    @router.post("/ai/test")
    async def test_ai(user=Depends(admin)):
        with db() as c:
            config = get_ai(c, cipher, os.environ)
            if not config:
                raise HTTPException(400, "尚未配置全局 AI")
            if not allowed_base(config["base"], hosts):
                raise HTTPException(400, "仅支持管理员允许的 HTTPS 接口域名")
            cap = c.execute(
                "SELECT coalesce(quota,?) FROM settings WHERE id=1", (limit,)
            ).fetchone()[0]
            if (
                cap <= 0
                or not c.execute(
                    "INSERT INTO usage(user,day,n) VALUES(?,?,1) ON CONFLICT(user,day) DO UPDATE SET n=n+1 WHERE n<?",
                    (user["id"], str(today()), cap),
                ).rowcount
            ):
                raise HTTPException(429, "今日额度已用完")

        # Commit usage before contacting the provider. Never forward caller input
        # or buffer the response body, even for upstream errors and redirects.
        try:
            async with (
                httpx.AsyncClient(
                    timeout=15, trust_env=False, follow_redirects=False
                ) as client,
                client.stream(
                    "POST",
                    config["base"] + "/chat/completions",
                    headers={"Authorization": "Bearer " + config["key"]},
                    json=dict(
                        model=config["model"],
                        messages=[dict(role="user", content="仅回复 OK")],
                        max_tokens=1,
                        stream=False,
                    ),
                ) as response,
            ):
                return dict(ok=response.is_success, status=response.status_code)
        except (httpx.HTTPError, httpx.InvalidURL, ValueError):
            return dict(ok=False, status=0)

    return router
