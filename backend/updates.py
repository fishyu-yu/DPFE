import json
import socket

from fastapi import APIRouter, Depends, HTTPException


def request_update(action):
    try:
        with socket.socket(socket.AF_UNIX) as client:
            client.settimeout(3)
            client.connect("/run/dppffe-update/control.sock")
            client.sendall(action + b"\n")
            with client.makefile("rb") as reply:
                return json.loads(reply.readline(4096))
    except (OSError, ValueError, AttributeError):
        if action == b"status":
            return {
                "state": "offline",
                "message": "更新服务未连接，请检查宿主机上的 dppffe-update 服务。",
            }
        raise HTTPException(503, "更新服务未连接，请检查宿主机配置") from None


def routes(admin, *, split=False):
    router = APIRouter(prefix="/api/admin/update", dependencies=[Depends(admin)])
    message = "分离部署：请分别在静态托管平台和 API 服务器上更新，不使用一体化镜像。"

    @router.get("")
    def status():
        if split:
            return {"state": "offline", "message": message}
        return request_update(b"status")

    @router.post("", status_code=202)
    def update():
        if split:
            raise HTTPException(409, message)
        result = request_update(b"update")
        if result.get("busy"):
            raise HTTPException(409, "更新已在进行中")
        return result

    return router
