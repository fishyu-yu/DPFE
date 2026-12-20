import re
import secrets
import smtplib
import ssl
import time
from email.message import EmailMessage
from typing import Literal

from cryptography.fernet import InvalidToken
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import members

_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_DOMAIN = re.compile(rf"{_LABEL}(?:\.{_LABEL})+")
_LOCAL = re.compile(r"[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*")


def address(value):
    email = value.strip().lower() if isinstance(value, str) else ""
    local, _, domain = email.partition("@")
    if not (
        len(email) <= 254
        and len(local) <= 64
        and _LOCAL.fullmatch(local)
        and _DOMAIN.fullmatch(domain)
    ):
        raise HTTPException(400, "请填写有效的邮箱地址")
    return email


class SMTP(BaseModel):
    host: str = Field(max_length=253)
    port: int = Field(ge=1, le=65535)
    security: Literal["ssl", "starttls"]
    sender: str = Field(max_length=254)
    username: str = Field(min_length=1, max_length=254, pattern=r"^[!-~]+$")
    password: str = Field(min_length=1, max_length=512, pattern=r"^[ -~]+$")


def initialize(c):
    c.execute("""CREATE TABLE IF NOT EXISTS registration_codes(
        email TEXT PRIMARY KEY, token BLOB NOT NULL, sent INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0)""")
    c.execute("CREATE TABLE IF NOT EXISTS mail_requests(email TEXT, sent INTEGER)")
    if "email" not in {r[1] for r in c.execute("PRAGMA table_info(people)")}:
        c.execute("ALTER TABLE people ADD COLUMN email TEXT")
    c.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS people_email ON people(email COLLATE NOCASE)"
    )
    if "smtp" not in {r[1] for r in c.execute("PRAGMA table_info(settings)")}:
        c.execute("ALTER TABLE settings ADD COLUMN smtp BLOB")


def config(c, cipher):
    blob = c.execute("SELECT smtp FROM settings WHERE id=1").fetchone()[0]
    if blob:
        try:
            return SMTP.model_validate_json(cipher.decrypt(blob))
        except (InvalidToken, ValueError, TypeError):
            pass
    raise HTTPException(503, "尚未配置发信邮箱，请联系管理员")


def send(smtp, recipient, code=None):
    message = EmailMessage()
    message["From"] = smtp.sender
    message["To"] = recipient
    message["Subject"] = "DPPFFE 注册验证码" if code else "DPPFFE 发信测试"
    message.set_content(
        f"你的注册验证码为 {code}，10 分钟内有效。请勿转发。若非本人操作，请忽略本邮件。"
        if code
        else "发信测试成功，可以使用此邮箱发送注册验证码。"
    )
    context = ssl.create_default_context()
    try:
        if smtp.security == "ssl":
            client = smtplib.SMTP_SSL(smtp.host, smtp.port, timeout=12, context=context)
        else:
            client = smtplib.SMTP(smtp.host, smtp.port, timeout=12)
        with client:
            if smtp.security == "starttls":
                client.starttls(context=context)
            client.login(smtp.username, smtp.password)
            client.send_message(message)
    except (OSError, ValueError, RuntimeError):
        raise HTTPException(
            502, "邮件发送失败，请联系管理员检查 SMTP 设置和网络"
        ) from None


def verify(c, cipher, body):
    email = address(body.get("email"))
    code = body.get("code")
    if not isinstance(code, str) or not re.fullmatch(r"[0-9]{6}", code):
        raise HTTPException(400, "请输入 6 位邮箱验证码")
    row = c.execute(
        "SELECT token FROM registration_codes WHERE email=? AND sent>? AND attempts<5",
        (email, time.time() - 600),
    ).fetchone()
    if row:
        try:
            if secrets.compare_digest(
                cipher.decrypt(row[0]), f"{email}:{code}".encode()
            ):
                c.execute("DELETE FROM registration_codes WHERE email=?", (email,))
                return email
        except InvalidToken:
            pass
        # Wrong guesses must survive the rollback of a rejected registration.
        c.execute(
            "UPDATE registration_codes SET attempts=attempts+1 WHERE email=?", (email,)
        )
        c.commit()
    raise HTTPException(400, "验证码有误或已过期，请重新获取")


def routes(db, admin, cipher):
    router = APIRouter()

    @router.get("/api/admin/config/mail")
    def read_mail(user=Depends(admin)):
        with db() as c:
            try:
                return config(c, cipher).model_dump(exclude={"password"})
            except HTTPException:
                return None

    @router.post("/api/admin/config/mail")
    def save_mail(data: SMTP, user=Depends(admin)):
        data.host = data.host.strip().lower()
        data.sender = address(data.sender)
        if not _DOMAIN.fullmatch(data.host) or not data.password.strip():
            raise HTTPException(400, "请检查 SMTP 主机名和授权码")
        with db() as c:
            c.execute(
                "UPDATE settings SET smtp=? WHERE id=1",
                (cipher.encrypt(data.model_dump_json().encode()),),
            )
            c.execute("DELETE FROM registration_codes")
        return data.model_dump(exclude={"password"})

    @router.delete("/api/admin/config/mail")
    def clear_mail(user=Depends(admin)):
        with db() as c:
            c.execute("UPDATE settings SET smtp=NULL WHERE id=1")
            c.execute("DELETE FROM registration_codes")
        return True

    @router.post("/api/admin/config/mail/test")
    def test_mail(user=Depends(admin)):
        with db() as c:
            smtp = config(c, cipher)
        send(smtp, smtp.sender)
        return True

    @router.post("/api/auth/send-code")
    def send_code(body: dict):
        email = address(body.get("email"))
        with db() as c:
            c.execute("BEGIN IMMEDIATE")
            members.check_registration(c)
            smtp = config(c, cipher)
            if c.execute("SELECT 1 FROM people WHERE email=?", (email,)).fetchone():
                raise HTTPException(409, "该邮箱已注册，请直接登录")
            now = int(time.time())
            c.execute("DELETE FROM mail_requests WHERE sent<=?", (now - 3600,))
            c.execute("DELETE FROM registration_codes WHERE sent<=?", (now - 600,))
            total, count, last = c.execute(
                "SELECT count(*),count(*) FILTER (WHERE email=?),max(sent) FILTER (WHERE email=?) FROM mail_requests",
                (email, email),
            ).fetchone()
            if last is not None and now - last < 60:
                raise HTTPException(429, f"请在 {60 - (now - last)} 秒后重发")
            if total >= 30 or count >= 5:
                raise HTTPException(429, "本小时发信次数已达上限，请稍后再试")
            code = f"{secrets.randbelow(1_000_000):06d}"
            token = cipher.encrypt(f"{email}:{code}".encode())
            c.execute("INSERT INTO mail_requests VALUES(?,?)", (email, now))
            c.execute(
                "INSERT OR REPLACE INTO registration_codes(email,token,sent) VALUES(?,?,?)",
                (email, token, now),
            )
        try:
            send(smtp, email, code)
        except HTTPException:
            with db() as c:
                c.execute(
                    "DELETE FROM registration_codes WHERE email=? AND token=?",
                    (email, token),
                )
            raise
        return {"retryAfter": 60}

    return router
