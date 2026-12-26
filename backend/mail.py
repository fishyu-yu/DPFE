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


def make_message(sender, recipient, code=None):
    if code is not None:
        if not re.fullmatch(r"[0-9]{6}", code):
            raise ValueError("需要 6 位数字验证码")
        subject = "DPFE 注册验证码"
        title = "验证你的邮箱"
        intro = "欢迎使用 DPFE！请在注册页面输入下方验证码，完成账号创建。"
        highlight = code
        caption = "10 分钟内有效，重新获取后旧码失效。"
        notice = "请勿向任何人透露验证码，包括站点管理员。如果不是你本人申请注册，请忽略这封邮件。"
    else:
        subject = "DPFE 发信测试"
        title = "发信测试成功"
        intro = "你收到了来自 DPFE 管理后台的测试邮件。此邮箱已能通过当前配置发送邮件。"
        highlight = "投递成功"
        caption = "这是一封测试邮件，不含注册验证码。"
        notice = "如果不是你发起的测试，请联系站点管理员核实发信设置。"

    message = EmailMessage()
    message["From"] = sender
    message["To"] = recipient
    message["Subject"] = subject
    message.set_content(
        f"DPFE · {title}\n\n{intro}\n\n{highlight}\n{caption}\n\n{notice}\n\n此邮件由 DPFE 自动发送，无需回复。"
    )
    message.add_alternative(
        f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{subject}</title></head>
<body style="margin:0;background:#f7f7f5;color:#171717">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f7f7f5">
<tr><td align="center" style="padding:32px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff"
 style="max-width:520px;border:1px solid #e6e6e1;border-radius:16px;text-align:left">
<tr><td style="padding:28px 6% 0">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr><td width="34" height="34" align="center" bgcolor="#171717"
 style="border-radius:9px;color:#ffffff;font:bold italic 23px/34px Arial,sans-serif;letter-spacing:1px">//</td>
<td style="padding-left:10px;font-size:20px;letter-spacing:-0.5px"><strong>DPFE</strong></td>
<td align="right" style="font-size:13px;color:#6b6b66">期末刷题</td></tr></table>
<h1 style="margin:32px 0 10px;font-size:24px;line-height:34px;color:#171717">{title}</h1>
<p style="margin:0 0 22px;font-size:15px;line-height:26px;color:#41413d">{intro}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr><td align="center" bgcolor="#e5f0ed" style="padding:20px 4px;border-radius:10px;color:#0f766e">
<strong style="font-size:34px;line-height:46px;letter-spacing:5px;font-variant-numeric:tabular-nums;white-space:nowrap">{highlight}</strong>
<p style="margin:6px 0 0;font-size:13px;line-height:21px">{caption}</p>
</td></tr></table>
<p style="margin:22px 0 26px;font-size:14px;line-height:24px;color:#41413d">{notice}</p>
</td></tr>
<tr><td style="padding:0 6% 22px"><p style="margin:0;border-top:1px solid #e6e6e1;padding-top:18px;font-size:13px;line-height:20px;color:#6b6b66">此邮件由 DPFE 自动发送，无需回复。</p></td></tr>
</table></td></tr></table></body></html>""",
        subtype="html",
    )
    return message


def send(smtp, recipient, code=None):
    message = make_message(smtp.sender, recipient, code)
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
