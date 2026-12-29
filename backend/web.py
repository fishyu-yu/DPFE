"""Select one CORS policy per API request, including preflight responses."""

import re
from urllib.parse import urlsplit

from fastapi import Request
from fastapi.middleware.cors import CORSMiddleware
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
