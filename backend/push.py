"""Opt-in, best-effort native notifications for the official deployment only."""

import base64
import json
import logging
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from typing import Literal

import httpx
from cryptography.exceptions import UnsupportedAlgorithm
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa, utils
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from . import members, sessions

APP_ID = "com.f1shyu.dpfe"
APNS = "https://api.push.apple.com/3/device/"
OAUTH = "https://oauth2.googleapis.com/token"
FCM = "https://fcm.googleapis.com/v1/projects/{}/messages:send"
MESSAGES = {
    "import_completed": "导入任务已完成，请打开应用查看结果。",
    "report_resolved": "举报已处理，感谢你的反馈。",
    "correction_resolved": "纠错已处理，请在设置查看结果。",
    "announcement": "管理员发布了新公告，请打开应用查看。",
}


def initialize(c):
    c.execute("""CREATE TABLE IF NOT EXISTS push_devices(
        platform TEXT NOT NULL, token TEXT NOT NULL, installation_id TEXT NOT NULL,
        user TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
        access TEXT UNIQUE NOT NULL REFERENCES sessions(token) ON DELETE CASCADE,
        app_version TEXT NOT NULL, last_active REAL NOT NULL,
        PRIMARY KEY(platform,token), UNIQUE(platform,installation_id)
    )""")
    c.execute("CREATE INDEX IF NOT EXISTS push_user ON push_devices(user)")


def consume(c, refresh):
    # Snapshot only inside the grant's write transaction. A second refresh or a
    # stale logout must never reassign/delete a device claimed by another login.
    device = None

    def remember(access):
        nonlocal device
        device = c.execute(
            "SELECT * FROM push_devices WHERE access=?", (access,)
        ).fetchone()

    grant = sessions.consume(c, refresh, before_delete=remember)
    return grant, device


def restore_device(c, device, issued):
    if device and device["user"] == issued["user"]:
        c.execute(
            """INSERT INTO push_devices VALUES(
            :platform,:token,:installation_id,:user,:access,:app_version,:last_active)""",
            {
                **device,
                "access": "access:" + sessions._digest(issued["access_token"]),
                "last_active": time.time(),
            },
        )


class Installation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    platform: Literal["ios", "android"]
    installation_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{16,128}$")


class Registration(Installation):
    token: str = Field(min_length=16, max_length=4096, pattern=r"^[A-Za-z0-9_:.=\-]+$")
    app_version: str = Field(pattern=r"^[a-zA-Z0-9._+\-]{1,64}$")


def routes(db, auth):
    router = APIRouter(prefix="/api/push")

    def member(req: Request, user=Depends(auth)):
        if not user["password"] or "authorization" not in req.headers:
            raise HTTPException(403, "请在应用中登录正式账号")
        return user

    @router.post("/register")
    def register(data: Registration, req: Request, user=Depends(member)):
        token = data.token
        if data.platform == "ios":
            if not re.fullmatch(r"(?:[0-9a-fA-F]{2}){16,256}", token):
                raise HTTPException(400, "设备令牌格式不正确")
            token = token.lower()
        if data.platform not in platforms():
            return {"ok": True, "enabled": False}
        with db() as c:
            members._begin(c, req, user, require_admin=False)
            # Replace the previous token of this installation, the previous owner
            # of this token, and any previous binding of this grant atomically.
            c.execute(
                "INSERT OR REPLACE INTO push_devices VALUES(?,?,?,?,?,?,?)",
                (
                    data.platform,
                    token,
                    data.installation_id,
                    user["id"],
                    sessions.key(req),
                    data.app_version,
                    time.time(),
                ),
            )
        return {"ok": True, "enabled": True}

    @router.post("/unregister")
    def unregister(data: Installation, req: Request, user=Depends(member)):
        with db() as c:
            members._begin(c, req, user, require_admin=False)
            c.execute(
                """DELETE FROM push_devices WHERE platform=? AND installation_id=?
                   AND user=? AND access=?""",
                (data.platform, data.installation_id, user["id"], sessions.key(req)),
            )
        return {"ok": True, "enabled": False}

    return router


def _base64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _jwt(header, claims, key):
    body = ".".join(
        _base64(json.dumps(part, separators=(",", ":")).encode())
        for part in (header, claims)
    )
    if header["alg"] == "ES256":
        signature = key.sign(body.encode(), ec.ECDSA(hashes.SHA256()))
        r, s = utils.decode_dss_signature(signature)
        signature = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    else:
        signature = key.sign(body.encode(), padding.PKCS1v15(), hashes.SHA256())
    return body + "." + _base64(signature)


def _post(transport, url, **kwargs):
    # HTTPX's high-level client logs request URLs (including APNs device tokens).
    # A direct transport also avoids redirects, proxy discovery and cookies.
    request = httpx.Request(
        "POST", url, extensions={"timeout": httpx.Timeout(8).as_dict()}, **kwargs
    )
    response = transport.handle_request(request)
    try:
        response.read()
        return response
    finally:
        response.close()


class _Channel:
    def __init__(self, issuer, key, key_id, project=None):
        self.issuer, self.key, self.key_id = issuer, key, key_id
        self.project = project
        self.bearer = None
        self.expires = 0
        self.lock = threading.Lock()

    def authorize(self, transport):
        # Apple throttles provider token rotation. Reuse both providers' tokens
        # across events, refreshing early, never persisting either credential.
        with self.lock:
            now = int(time.time())
            if now < self.expires:
                return self.bearer
            claims = {"iss": self.issuer, "iat": now}
            lifetime = 3000
            if not self.project:
                bearer = _jwt({"alg": "ES256", "kid": self.key_id}, claims, self.key)
            else:
                claims.update(
                    aud=OAUTH,
                    scope="https://www.googleapis.com/auth/firebase.messaging",
                    exp=now + 3600,
                )
                assertion = _jwt(
                    {"alg": "RS256", "kid": self.key_id, "typ": "JWT"}, claims, self.key
                )
                response = _post(
                    transport,
                    OAUTH,
                    data={
                        "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                        "assertion": assertion,
                    },
                )
                if not response.is_success:
                    raise ValueError("OAuth")
                data = response.json()
                bearer = data["access_token"]
                lifetime = min(lifetime, int(data["expires_in"]) - 60)
            self.bearer, self.expires = bearer, now + lifetime
            return bearer

    def send(self, transport, bearer, token, kind):
        """Return True only for permanent, device-specific invalidations."""
        alert = {"title": "DPFE", "body": MESSAGES[kind]}
        headers = {"authorization": "Bearer " + bearer}
        if self.project:
            response = _post(
                transport,
                FCM.format(self.project),
                headers=headers,
                json={
                    "message": {
                        "token": token,
                        "notification": alert,
                        "data": {"type": kind},
                        "android": {"restricted_package_name": APP_ID, "ttl": "0s"},
                    }
                },
            )
            if response.status_code == 404:
                details = response.json().get("error", {}).get("details", [])
                return any(d.get("errorCode") == "UNREGISTERED" for d in details)
        else:
            headers.update(
                {
                    "apns-topic": APP_ID,
                    "apns-push-type": "alert",
                    "apns-expiration": "0",
                }
            )
            response = _post(
                transport,
                APNS + token,
                headers=headers,
                json={"aps": {"alert": alert, "sound": "default"}, "type": kind},
            )
            if response.status_code in (400, 410):
                return response.json().get("reason") in (
                    "Unregistered",
                    "BadDeviceToken",
                )
        if not response.is_success:
            logging.warning("Push provider: HTTP %s", response.status_code)
        return False


@lru_cache(maxsize=1)
def _configured(team, kid, p8, account):
    channels = {}
    if re.fullmatch("[A-Z0-9]{10}", team) and re.fullmatch("[A-Z0-9]{10}", kid) and p8:
        try:
            key = serialization.load_pem_private_key(
                p8.replace("\\n", "\n").encode(), None
            )
            if isinstance(key, ec.EllipticCurvePrivateKey) and isinstance(
                key.curve, ec.SECP256R1
            ):
                channels["ios"] = _Channel(team, key, kid)
        except (ValueError, TypeError, UnsupportedAlgorithm):
            pass
    if account:
        try:
            data = json.loads(account)
            project, email = data["project_id"], data["client_email"]
            key = serialization.load_pem_private_key(data["private_key"].encode(), None)
            if (
                data["type"] == "service_account"
                and re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", project)
                and re.fullmatch(r"[^@\s]+@[^@\s]+\.gserviceaccount\.com", email)
                and isinstance(key, rsa.RSAPrivateKey)
                and key.key_size >= 2048
                and isinstance(data["private_key_id"], str)
                and data["private_key_id"]
            ):
                channels["android"] = _Channel(
                    email, key, data["private_key_id"], project
                )
        except (
            ValueError,
            KeyError,
            TypeError,
            AttributeError,
            RecursionError,
            UnsupportedAlgorithm,
        ):
            pass
    return channels


def _channels():
    if os.getenv("DPFE_OFFICIAL_PUSH") != "1":
        return {}
    return _configured(
        os.getenv("DPFE_APNS_TEAM_ID", ""),
        os.getenv("DPFE_APNS_KEY_ID", ""),
        os.getenv("DPFE_APNS_P8", ""),
        os.getenv("DPFE_FCM_SERVICE_ACCOUNT_JSON", ""),
    )


def platforms():
    return list(_channels())


_LIVE = """ FROM push_devices d JOIN mobile_sessions m ON m.access=d.access
    JOIN people p ON p.id=d.user WHERE m.expire>? AND p.disabled=0
    AND p.password IS NOT NULL AND p.password_reset=0"""


def _deliver(db, platform, channel, kind, user):
    target = " AND d.platform=?"
    params = [time.time(), platform]
    if kind != "announcement":
        target += " AND d.user=?"
        params.append(user)
    with db() as c:
        devices = c.execute("SELECT d.*" + _LIVE + target, params).fetchall()
    if not devices:
        return
    ios = platform == "ios"
    with httpx.HTTPTransport(http2=ios, http1=not ios, trust_env=False) as transport:
        for device in devices:
            bearer = channel.authorize(transport)
            # A broadcast or an OAuth exchange can take time. Check the binding
            # again just before I/O, without holding any database lock over I/O.
            with db() as c:
                valid = c.execute(
                    "SELECT 1"
                    + _LIVE
                    + " AND d.access=? AND d.token=? AND d.last_active=?",
                    (
                        time.time(),
                        device["access"],
                        device["token"],
                        device["last_active"],
                    ),
                ).fetchone()
            if not valid:
                continue
            try:
                invalid = channel.send(transport, bearer, device["token"], kind)
            except Exception as exc:
                logging.warning("Push %s: %s", platform, type(exc).__name__)
                continue
            if invalid:
                with db() as c:
                    c.execute(
                        """DELETE FROM push_devices WHERE access=:access AND token=:token
                           AND last_active=:last_active""",
                        dict(device),
                    )


_workers = ThreadPoolExecutor(max_workers=2, thread_name_prefix="push")
_slots = threading.BoundedSemaphore(64)


def _run(*args):
    try:
        _deliver(*args)
    except Exception as exc:
        # Do not log exceptions, upstream response bodies, credentials or tokens.
        logging.warning("Push worker: %s", type(exc).__name__)
    finally:
        _slots.release()


def notify(db, kind, user=None):
    """Called after commit. Never queue private content or block on delivery."""
    if kind not in MESSAGES or (kind != "announcement" and not user):
        return
    for platform, channel in _channels().items():
        if not _slots.acquire(blocking=False):
            return
        try:
            _workers.submit(_run, db, platform, channel, kind, user)
        except RuntimeError:  # process shutting down
            _slots.release()
