"""Select one CORS policy per API request, including preflight responses."""

import re
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import MutableHeaders


def allowed_origins(value):
    result = set()
    for origin in map(str.strip, value.split(",")):
        if not origin:
            continue
        url = urlsplit(origin)
        if (
            not re.fullmatch(
                r"https?://(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::[0-9]+)?", origin
            )
            or not url.hostname
            or url.port == 0
            or (
                url.scheme != "https"
                and url.hostname not in {"localhost", "127.0.0.1", "::1"}
            )
        ):
            raise ValueError("WEB_ALLOWED_ORIGINS requires exact HTTPS origins")
        result.add(origin)
    return result


def validate_web_config(frontend, origins, secure):
    if not frontend:
        return
    if not secure:
        raise ValueError("WEB_FRONTEND_ORIGIN requires COOKIE_SECURE=1")
    # Do not let the redirect and credential allowlist disagree at cutover.
    url = urlsplit(frontend)
    if (
        origins != {frontend}
        or url.scheme != "https"
        or not url.hostname
        or "." not in url.hostname
        or url.port == 443
        or url.netloc != url.hostname + (f":{url.port}" if url.port else "")
        or not all(
            re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
            for label in url.hostname.split(".")
        )
    ):
        raise ValueError(
            "WEB_FRONTEND_ORIGIN must match the sole HTTPS WEB_ALLOWED_ORIGINS entry"
        )


def install_web_routes(app, frontend):
    if not frontend:

        @app.get("/admin")
        @app.get("/admin/")
        def admin_page():
            return RedirectResponse("/#/admin", status_code=302)

        if Path("dist").is_dir():
            app.mount("/", StaticFiles(directory="dist", html=True))
        return

    destinations = {
        "/": "/",
        "/index.html": "/",
        "/admin": "/#/admin",
        "/admin/": "/#/admin",
        "/agreement": "/agreement/",
        "/agreement/": "/agreement/",
        "/agreement/index.html": "/agreement/",
    }
    headers = {"Cache-Control": "no-store"}

    def redirect(request: Request):
        if (
            request.headers.get("host", "").lower().removesuffix(":443")
            == urlsplit(frontend).netloc
        ):
            return Response(status_code=503, headers=headers)
        return RedirectResponse(
            frontend + destinations[request.url.path], status_code=302, headers=headers
        )

    for path in destinations:
        app.add_api_route(path, redirect, methods=["GET", "HEAD"])

    # A 404 or a cross-origin redirect cannot retire an installed service worker.
    @app.get("/offline-worker.js")
    def retire_worker():
        return Response(
            'self.addEventListener("install", e => e.waitUntil(self.skipWaiting()));\n'
            'self.addEventListener("activate", e => e.waitUntil(self.registration.unregister()));\n',
            media_type="application/javascript",
            headers=headers,
        )


def is_api(path):
    return path == "/api" or path.startswith("/api/")


class ApiPolicy:
    def __init__(self, app, origins, credentialless):
        self.app = app
        self.origins = origins
        self.credentialless = credentialless
        options = dict(
            allow_methods=["GET", "HEAD", "POST", "DELETE"],
            allow_headers=["Content-Type", "X-Study"],
        )
        self.web = CORSMiddleware(
            app,
            allow_origins=list(origins),
            allow_credentials=True,
            expose_headers=["Content-Disposition"],
            **options,
        )
        self.token = CORSMiddleware(
            app,
            allow_origins=["*"],
            allow_credentials=False,
            allow_methods=options["allow_methods"],
            allow_headers=[
                "Authorization",
                "Content-Type",
                "X-Study",
                "X-Study-Client",
            ],
        )

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not is_api(scope["path"]):
            return await self.app(scope, receive, send)
        req = Request(scope)
        handler = self.app
        if self.credentialless(req):
            handler = self.token
        elif req.headers.get("origin") in self.origins:
            handler = self.web

        async def no_store(message):
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["Cache-Control"] = "no-store"
            await send(message)

        await handler(scope, receive, no_store if self.origins else send)
