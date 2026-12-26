"""Verify an Android release APK signed with the fixed DPFE key."""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile

# SHA-256 fingerprint of the fixed DPFE Android release certificate.
BASE_SIGNER = "e7b6a0bb72db40b05d5353290bf09906e978130402c38502bef98b64a47df6f6"
BASE_CODE = 5
ROOT = Path(__file__).resolve().parents[1]


def run(tool, *args):
    command = shutil.which(tool)
    if not command:
        sys.exit(f"请把 Android SDK build-tools 目录加入 PATH，缺少 {tool}")
    return subprocess.check_output([command, *args], encoding="utf-8")


def check_release(apk):
    manifest = run("aapt", "dump", "xmltree", apk, "AndroidManifest.xml")
    for flag in ("debuggable", "testOnly", "profileableByShell"):
        for line in manifest.splitlines():
            if f"android:{flag}(" in line and not line.strip().endswith("0x0"):
                sys.exit(f"拒绝发布：{flag}")
    if "E: instrumentation " in manifest or "E: profileable " in manifest:
        sys.exit("拒绝发布：包含测试或性能分析入口")
    with ZipFile(apk) as archive:
        config = json.loads(archive.read("assets/capacitor.config.json"))
        if (
            config.get("loggingBehavior") != "none"
            or config.get("android", {}).get("webContentsDebuggingEnabled", False)
            or config.get("server", {}).get("url")
            or "DebugProbesKt.bin" in archive.namelist()
            or any(name.endswith(".map") for name in archive.namelist())
        ):
            sys.exit("拒绝发布：检测到调试资源、日志、WebView 调试或开发服务器")


def check(apk):
    signed = run("apksigner", "verify", "--print-certs", apk)
    fingerprints = re.findall(r"Signer #\d+ certificate SHA-256 digest: (\w+)", signed)
    if fingerprints != [BASE_SIGNER]:
        sys.exit("不是 DPFE 正式发布证书，请勿发布")
    check_release(apk)
    info = run("aapt", "dump", "badging", apk).splitlines()[0]
    fields = dict(re.findall(r"(\w+)='([^']*)'", info))
    if fields.get("name") != "com.f1shyu.dpfe":
        sys.exit("包名不一致")
    print(info, fingerprints[0])
    return int(fields["versionCode"]), fields["versionName"]


def verify(apk, previous, expected):
    code, version = check(apk)
    gradle = (ROOT / "android/app/build.gradle").read_text("utf-8")
    if (
        code <= max(previous, BASE_CODE)
        or version != expected
        or not re.search(rf"\bversionCode {code}\b", gradle)
    ):
        sys.exit("版本号不匹配或构建号没有递增")
    print("包名、签名和版本检查通过")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    parser.add_argument("previous", nargs="?", type=Path)
    parser.add_argument(
        "--keystore", type=Path, help="用原密钥签名，通过检查后才输出 APK"
    )
    parser.add_argument("--alias", default="dpfe-release")
    args = parser.parse_args()
    previous = check(args.previous)[0] if args.previous else BASE_CODE
    expected = json.loads((ROOT / "package.json").read_text("utf-8"))["version"]
    if not args.keystore:
        verify(args.apk, previous, expected)
    else:
        output = Path(f"DPFE-v{expected}.apk")
        if output.exists():
            sys.exit(f"{output} 已存在，未覆盖")
        with tempfile.TemporaryDirectory(dir=".") as folder:
            candidate = Path(folder) / "signed.apk"
            check_release(args.apk)
            password_args = []
            if "DPFE_STORE_PASS" in os.environ:
                password_args = ["--ks-pass", "env:DPFE_STORE_PASS"]
            subprocess.run(
                [
                    shutil.which("apksigner")
                    or sys.exit("请将 Android Build-Tools 加入 PATH"),
                    "sign",
                    "--ks",
                    str(args.keystore.resolve()),
                    "--ks-key-alias",
                    args.alias,
                    *password_args,
                    "--out",
                    str(candidate),
                    str(args.apk.resolve()),
                ],
                check=True,
            )
            verify(candidate, previous, expected)
            candidate.rename(output)
            print(output)
