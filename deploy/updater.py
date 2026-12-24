"""Host-only control socket. The app can request an update, never supply its source or command."""

import hashlib
import json
import logging
import os
import re
import socketserver
import subprocess
import tempfile
import threading
import urllib.request
from datetime import datetime
from pathlib import Path

REPOSITORY = "fishyu-yu/DPFE"
SOCKET = Path(".update/control.sock")
REVISION = "org.opencontainers.image.revision"
LOCK = threading.Lock()
status = {"state": "idle", "message": "更新服务已就绪"}


def run(*args, timeout=120):
    return subprocess.run(
        args, stdout=subprocess.PIPE, check=True, timeout=timeout, text=True
    ).stdout.strip()


def compose(*args):
    return run("docker", "compose", *args, timeout=180)


def running():
    container = compose("ps", "-q", "dppffe")
    if not re.fullmatch("[0-9a-f]{12,64}", container):
        raise RuntimeError("Expected one running service")
    info = json.loads(run("docker", "inspect", container))[0]
    config = info["Config"]
    image = config["Image"]
    if not re.fullmatch(r"[a-z0-9][a-z0-9_.-]*-dppffe(:latest)?", image):
        raise RuntimeError("Expected the local Compose image")
    return image.split(":")[0], info["Image"], config["Labels"].get(REVISION, "")


def github(path):
    url = f"https://api.github.com/repos/{REPOSITORY}/{path}"
    with urllib.request.urlopen(url, timeout=20) as response:
        return json.load(response)


def download(sha):
    tag = f"update-{sha}"
    release = github(f"releases/tags/{tag}")
    name = "dppffe-amd64.tar.gz"
    asset = next(item for item in release["assets"] if item["name"] == name)
    url = f"https://github.com/{REPOSITORY}/releases/download/{tag}/{name}"
    if not 0 < asset["size"] <= 512 * 1024 * 1024:
        raise ValueError("Unexpected image size")
    with tempfile.TemporaryDirectory() as work:
        path = Path(work) / name
        digest = hashlib.sha256()
        with (
            urllib.request.urlopen(url, timeout=60) as response,
            path.open("xb") as out,
        ):
            while chunk := response.read(1024 * 1024):
                if out.tell() + len(chunk) > asset["size"]:
                    raise ValueError("Image too large")
                digest.update(chunk)
                out.write(chunk)
        if (
            path.stat().st_size != asset["size"]
            or asset["digest"] != "sha256:" + digest.hexdigest()
        ):
            raise ValueError("Release digest mismatch")
        run("docker", "image", "load", "-i", path, timeout=300)
    candidate = "dppffe-update:" + sha
    info = json.loads(run("docker", "image", "inspect", candidate))[0]
    if info["Config"]["Labels"].get(REVISION) != sha or info["Architecture"] != "amd64":
        raise ValueError("Unexpected image revision or architecture")
    return info["Id"]


def launch(image, source):
    run("docker", "tag", source, image + ":latest")
    compose(
        "up",
        "-d",
        "--no-build",
        "--pull",
        "never",
        "--force-recreate",
        "--wait",
        "--wait-timeout",
        "100",
        "dppffe",
    )


def change(state, message, **fields):
    with LOCK:
        status.update(state=state, message=message, **fields)


def update():
    try:
        if os.uname().machine != "x86_64":
            raise RuntimeError("Only amd64 images are published")
        image, previous, current = running()
        sha = github("commits/main")["sha"]
        if not re.fullmatch("[0-9a-f]{64}", sha):
            raise ValueError("Unexpected revision")
        if sha == current:
            change("latest", "当前已是最新版本", current=current)
            return
        checks = github(
            f"actions/workflows/ci.yml/runs?branch=main&event=push&head_sha={sha}&per_page=1"
        )["workflow_runs"]
        if (
            not checks
            or checks[0]["head_sha"] != sha
            or checks[0]["conclusion"] != "success"
        ):
            change("blocked", "最新版本尚未通过自动测试，请稍后再试。")
            return
        change("running", f"正在下载并校验 {sha[:8]}，当前站点仍可使用。")
        candidate = download(sha)
        if running()[1] != previous:
            raise RuntimeError("Running image changed")
        run("docker", "tag", previous, image + ":previous")
        change("running", "正在备份数据并切换版本，站点将短暂重启。")
        snapshots = Path(".update-backups")
        snapshots.mkdir(mode=0o700, exist_ok=True)
        backup = tempfile.mkdtemp(prefix=sha[:8] + "-", dir=snapshots)
        try:
            compose("stop", "dppffe")
            compose("cp", "dppffe:/data/.", backup)
            if not all((Path(backup) / name).is_file() for name in ("key", "study.db")):
                raise RuntimeError("Incomplete volume snapshot")
            launch(image, candidate)
            if running()[2] != sha:
                raise RuntimeError("Unexpected deployed version")
        except Exception:
            logging.exception("Deployment failed; reverting image")
            try:
                launch(image, previous)
                change("failed", "更新失败，已恢复旧镜像。请检查更新服务日志。")
            except Exception:
                logging.exception("Rollback failed")
                change("failed", "旧镜像恢复失败，请立即检查宿主机和数据备份。")
            return
        change("updated", "更新成功，刷新页面即可使用新版本。", current=sha)
    except Exception:
        logging.exception("Update failed before deployment")
        change("failed", "检查或下载失败，未切换版本。请检查网络和更新服务日志。")


def handle(action):
    with LOCK:
        if action == b"update\n":
            if status["state"] == "running":
                return {**status, "busy": True}
            status.update(state="running", message="正在检查云端最新版本…")
            threading.Thread(target=update).start()
        return status.copy()


class Handler(socketserver.StreamRequestHandler):
    timeout = 2

    def handle(self):
        result = handle(self.rfile.readline(32))
        self.wfile.write(json.dumps(result).encode() + b"\n")


class UpdateServer(socketserver.UnixStreamServer):
    # Optional host-local maintenance window. No catch-up restart during the day.
    scheduled_at = ""
    last_day = None

    def service_actions(self):
        if not self.scheduled_at:
            return
        now = datetime.now()
        if self.last_day != now.date() and now.strftime("%H:%M") == self.scheduled_at:
            self.last_day = now.date()
            handle(b"update\n")


if __name__ == "__main__":
    try:
        status["current"] = running()[2]
    except Exception:
        logging.exception("Application is not running yet")
    SOCKET.parent.mkdir(mode=0o755, exist_ok=True)
    SOCKET.parent.chmod(0o755)
    SOCKET.unlink(missing_ok=True)
    with UpdateServer(str(SOCKET), Handler) as server:
        at = os.getenv("DPFE_AUTO_UPDATE_AT", "")
        if re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", at):
            server.scheduled_at = at
            logging.warning("Daily automatic update enabled at %s local time", at)
        elif at:
            logging.error("Invalid DPFE_AUTO_UPDATE_AT, automatic updates disabled")
        os.chown(SOCKET, 10001, 10001)
        SOCKET.chmod(0o600)
        server.serve_forever()
