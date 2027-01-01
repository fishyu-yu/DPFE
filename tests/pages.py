"""Real HTTPS reverse proxy, temporary database, and local SSE provider only."""

import base64
import hashlib
import io
import zipfile
import os
import secrets
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
from openpyxl import Workbook
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

WEB = "https://web.dpfe.test:18443"
PASSWORD = secrets.token_hex(20)
cancelled = threading.Event()
finish = threading.Event()


class Provider(BaseHTTPRequestHandler):
    mode = "stream"

    def log_message(self, *args):
        pass

    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        if self.mode == "timeout":
            time.sleep(70)
            return
        if self.mode.isdigit():
            self.send_error(int(self.mode))
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        try:
            chunk = b'data: {"choices":[{"delta":{"content":"part"}}]}\n\n'
            self.wfile.write(chunk)
            if self.mode == "cancel":
                for _ in range(150):
                    time.sleep(0.05)
                    self.wfile.write(chunk)
            else:
                finish.wait(8)
                self.wfile.write(b"data: [DONE]\n\n")
        except OSError:
            cancelled.set()


def uploads(c):
    sheet = Workbook()
    sheet.active.append(["题目", "A", "B", "答案"])
    sheet.active.append(["一加一", "2", "1", "A"])
    excel = io.BytesIO()
    sheet.save(excel)
    word = io.BytesIO()
    with zipfile.ZipFile(word, "w") as z:
        z.writestr(
            "word/document.xml",
            "<body><p><t>1. 【判断题】示例</t></p><p><t>答案：正确</t></p></body>",
        )
    for name, stream in [("q.docx", word), ("q.xlsx", excel)]:
        r = c.post("/api/import", files={"file": (name, stream.getvalue())})
        assert r.raise_for_status().json()[0]["answer"] == "A"

    writer = PdfWriter()
    page = writer.add_blank_page(width=300, height=300)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
    )
    stream = DecodedStreamObject()
    stream.set_data(b"BT /F1 12 Tf 20 220 Td (DPFE test question) Tj ET")
    page[NameObject("/Contents")] = stream
    pdf = io.BytesIO()
    writer.write(pdf)
    path = "/api/import?raw_text=true"
    r = c.post(path, files={"file": ("q.pdf", pdf.getvalue())})
    assert "DPFE test question" in r.raise_for_status().json()["text"]
    png = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="
    )
    r = c.post(path, files={"file": ("q.png", png)})
    assert base64.b64decode(r.raise_for_status().json()["image"].split(",")[1]) == png


def proxy_checks(work):
    headers = {"Host": "web.dpfe.test:18443", "Origin": WEB, "X-Study": "1"}
    with httpx.Client(
        base_url="https://127.0.0.1:18443",
        verify=False,
        headers=headers,
        timeout=15,
        trust_env=False,
    ) as c:
        for path in [
            "/api",
            "/api/unknown",
            "/assets/missing.js",
            "/java-lab/missing.js",
        ]:
            r = c.get(path)
            assert r.status_code == 404, (path, r.status_code)
        for path, kind in [
            ("/offline-worker.js", "javascript"),
            ("/java-lab/worker-java.js", "javascript"),
            ("/java-lab/compiler.wasm", "application/wasm"),
        ]:
            assert kind in c.get(path).headers["content-type"]
        for path, n in [
            ("/api/auth/login", 9000000),
            ("/api/course/noop", 64000000),
            ("/api/admin/backup/restore", 52 * 1024 * 1024),
        ]:
            for count in (n - 1, n, n + 1):
                # A real chunked request, with the length computed by nginx.
                body = (b"x" * min(count - i, 65536) for i in range(0, count, 65536))
                r = c.post(path, content=body)
                assert r.status_code in (
                    {413} if count > n else {400, 401, 404, 422}
                ), (path, count, r.status_code)
        assert (
            c.post(
                "/api/demo",
                headers={
                    "Origin": "https://evil.test",
                    "X-Forwarded-Host": "evil.test",
                },
            ).status_code
            == 403
        )
        login = {"name": "admin", "password": PASSWORD}
        c.post("/api/auth/login", json=login).raise_for_status()
        uploads(c)
        for mode in ["stream", "400", "500", "cancel"]:
            Provider.mode = mode
            with c.stream("POST", "/api/ai/test", json={}) as r:
                r.raise_for_status()
                started = time.monotonic()
                lines = r.iter_lines()
                first = next(lines)
                if mode.isdigit():
                    assert "error" in first
                else:
                    assert first == ": connected" and time.monotonic() - started < 5
                    if mode == "stream":
                        finish.set()
                        assert "data: [DONE]" in lines
        assert cancelled.wait(6), "AI stream still connected"
        # Exercise the real HTTPX timeout through nginx without changing production limits.
        Provider.mode = "timeout"
        started = time.monotonic()
        timed_out = c.post("/api/ai/test", json={}, timeout=80)
        assert 60 < time.monotonic() - started < 80
        assert '"error"' in timed_out.raise_for_status().text
        path = "/api/admin/backup"
        home = c.get("/api/home").json()
        item = c.post(path).raise_for_status().json()
        data = c.get(path + "/" + item["id"]).raise_for_status()
        filename = item["id"] + ".dppffe"
        assert filename in data.headers["content-disposition"]
        assert len(data.content) == item["size"]
        assert (
            hashlib.sha256(data.content).digest()
            == hashlib.sha256((work / "backups" / filename).read_bytes()).digest()
        )
        c.post(
            path + "/restore",
            files={"file": (filename, data.content)},
            data={"password": PASSWORD, "confirm": "恢复数据库"},
        ).raise_for_status()
        assert c.get("/api/home").json()["local"]
        c.post("/api/auth/login", json=login).raise_for_status()
        assert home["state"] == c.get("/api/home").json()["state"]
        print("HTTPS proxy, limits, SSE, cancel and backup passed", flush=True)


def run():
    with ExitStack() as stack:
        work = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        subprocess.run(["node", "scripts/pages.mjs", "edgeone"], check=True)
        subprocess.run(
            ["node", "scripts/pages.mjs", "frontend", ".build/cross"], check=True
        )
        (work / "site").symlink_to(Path(".build/edgeone/site").resolve())
        subprocess.run(
            [
                "openssl",
                "req",
                "-x509",
                "-newkey",
                "rsa:2048",
                "-nodes",
                "-subj",
                "/CN=*.dpfe.test",
                "-days",
                "1",
                "-keyout",
                "tls.key",
                "-out",
                "tls.crt",
            ],
            cwd=work,
            check=True,
            stderr=subprocess.DEVNULL,
        )
        provider = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
        threading.Thread(target=provider.serve_forever, daemon=True).start()
        stack.callback(provider.server_close)
        stack.callback(provider.shutdown)

        def start(args, env=None):
            proc = subprocess.Popen(args, env=env, cwd=work)
            stack.callback(proc.wait)
            stack.callback(proc.terminate)
            return proc

        start(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "backend.main:app",
                "--app-dir",
                str(Path.cwd()),
                "--port",
                "18445",
                "--no-access-log",
            ],
            dict(
                os.environ,
                DATA_DIR=str(work),
                ADMIN_USER="admin",
                ADMIN_PASSWORD=PASSWORD,
                ALLOW_GUEST="1",
                COOKIE_SECURE="1",
                WEB_ALLOWED_ORIGINS=WEB,
                AI_BASE=f"http://127.0.0.1:{provider.server_port}",
                AI_KEY="test",
                AI_MODEL="mock",
            ),
        )
        api = (
            Path("deploy/api.inc")
            .read_text()
            .replace(":8010", ":18445")
            .replace("/var/log/nginx/dpfe-error.log", "stderr")
        )
        api = api.replace(
            "include /etc/nginx/dpfe-forward.inc;",
            Path("deploy/forward.inc").read_text().replace(":8010", ":18445"),
        )
        static = """
            root site;
            add_header Cache-Control no-cache;
            etag off; if_modified_since off;
            types { text/html html; application/javascript js; text/css css; application/wasm wasm; font/woff2 woff2; image/svg+xml svg; }
            location ~ ^/admin/?$ { absolute_redirect off; return 302 "/#/admin"; }
        """
        conf = """daemon off; pid test.pid; error_log stderr crit;
        events {}
        http { access_log off; client_body_temp_path body; proxy_temp_path proxy;
        fastcgi_temp_path fastcgi; scgi_temp_path scgi; uwsgi_temp_path uwsgi;
        ssl_certificate tls.crt; ssl_certificate_key tls.key;
        """
        for host, port in [("web", 18443), ("api", 18444)]:
            conf += f"server {{ listen 127.0.0.1:{port} ssl; set $public_host {host}.dpfe.test:{port};\n"
            conf += (
                api.replace("location / { return 404; }", static)
                if host == "web"
                else api
            )
            conf += "}\n"
        (work / "test.conf").write_text(conf + "}")
        nginx = start(["nginx", "-p", str(work), "-e", "stderr", "-c", "test.conf"])
        for _ in range(120):
            if nginx.poll() is not None:
                raise RuntimeError("nginx exited")
            try:
                if httpx.get(
                    "https://127.0.0.1:18443/api/health", verify=False, trust_env=False
                ).is_success:
                    break
            except httpx.TransportError:
                pass
            time.sleep(0.25)
        proxy_checks(work)
        subprocess.run(
            ["node", "tests/pages.mjs", str(work)],
            env=dict(os.environ, TEST_ADMIN_PASSWORD=PASSWORD),
            check=True,
        )


if __name__ == "__main__":
    run()
