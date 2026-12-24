"""Verify Android update compatibility with the published v0.1.3 APK."""

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

# Measured with apksigner verify --print-certs on the official GitHub release.
BASE_SIGNER = "9d0ed348197a10cc552af170066209f40606d5cf1198da85ea07714989980697"
BASE_CODE = 5
ROOT = Path(__file__).resolve().parents[1]


def run(tool, *args):
    command = shutil.which(tool)
    if not command:
        sys.exit(f"请把 Android SDK build-tools 目录加入 PATH，缺少 {tool}")
    return subprocess.check_output([command, *args], encoding="utf-8")


def check(apk):
    signed = run("apksigner", "verify", "--print-certs", apk)
    fingerprints = re.findall(r"Signer #\d+ certificate SHA-256 digest: (\w+)", signed)
    if fingerprints != [BASE_SIGNER]:
        sys.exit("签名与 v0.1.3 不符，不能覆盖安装，请勿发布")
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
    parser.add_argument("--alias", default="androiddebugkey")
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
            # Prompt in apksigner. Never read passwords into Python or command arguments.
            subprocess.run(
                [
                    shutil.which("apksigner")
                    or sys.exit("请将 Android Build-Tools 加入 PATH"),
                    "sign",
                    "--ks",
                    str(args.keystore.resolve()),
                    "--ks-key-alias",
                    args.alias,
                    "--out",
                    str(candidate),
                    str(args.apk.resolve()),
                ],
                check=True,
            )
            verify(candidate, previous, expected)
            candidate.rename(output)
            print(output)
