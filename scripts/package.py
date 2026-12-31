"""Assemble from the current production dist. No uploads or deployment."""

import hashlib
import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path

OUT = Path(".build/releases")
META = {
    "version": json.loads(Path("package.json").read_text())["version"],
    "commit": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
}
SECRET = re.compile(
    rb"-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:AKIA|ASIA)[A-Z0-9]{16}|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,}"
)


def files(root):
    for p in root.rglob("*"):
        if p.is_symlink():
            raise ValueError(p)
        if not p.is_file():
            continue
        if (
            (p.name.startswith(".env") and p.name != ".env.example")
            or p.name in {"key", "id_rsa", "id_ed25519"}
            or "backups" in p.relative_to(root).parts
            or re.search(
                r"\.(?:db(?:-wal|-shm)?|sqlite3?|dppffe|pem|p12|key|map|bak|backup|sql|pfx|jks)$",
                p.name,
                re.I,
            )
            or SECRET.search(p.read_bytes())
        ):
            raise ValueError(f"Unexpected private file or credential: {p}")
        yield p


def copy(root, name):
    target = root / name
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(name, target)
    target.chmod(0o644)


def check(name, root):
    required = ["LICENSE", "NOTICE.md", "docs/deployment.md", "build.json"]
    if name in ("backend", "lite"):
        required += [
            "backend/main.py",
            "backend/java.json",
            "backend/web.py",
            "backend/fonts/DPFESans.woff",
            "backend/fonts/DPFECode.woff",
            "backend/fonts/OFL.txt",
            "requirements.lock",
            "compose.yaml",
            "Dockerfile",
            ".dockerignore",
            ".env.example",
        ]
        if name == "backend":
            required += ["scripts/install-backend.sh", "scripts/install.sh"]
            assert (
                os.name == "nt"
                or (root / "scripts/install-backend.sh").stat().st_mode & 0o111
            )
            subprocess.run(
                ["sh", "scripts/install-backend.sh", "--dry-run"],
                cwd=root,
                check=True,
                stdout=subprocess.DEVNULL,
            )
    if name != "backend":
        site = root / ("dist" if name == "lite" else "site")
        for path in [
            "index.html",
            "offline-worker.js",
            "java-lab/worker-java.js",
            "java-lab/compiler.wasm",
            "theme.js",
            "icon.svg",
        ]:
            assert (site / path).is_file(), path
        assert list(site.glob("assets/*.woff2"))
        if name != "lite":
            required += [
                "site/agreement/index.html",
                "site/agreement/page.js",
                "site/404.html",
            ]
        assert (site / "_worker.js").exists() == (name == "cloudflare")
        assert (root / "edgeone.json").exists() == (name == "edgeone")
        if name == "edgeone":
            config = json.loads((root / "edgeone.json").read_text())
            assert set(config) == {"redirects", "headers", "outputDirectory"}
            assert config["outputDirectory"] == "site"
            assert {
                r["source"]
                for r in config["redirects"]
                if r["statusCode"] == 302 and r["destination"] == "/#/admin"
            } == {"/admin", "/admin/"}
        if name == "cloudflare":
            required += [
                "site/_routes.json",
                "site/_redirects",
                "site/_headers",
                "wrangler.toml.example",
            ]
    for path in required:
        assert (root / path).is_file(), path
    list(files(root))


def package(name):
    root = Path(".build") / name
    if name in ("backend", "lite"):
        shutil.rmtree(root, ignore_errors=True)
        for path in [
            "Dockerfile",
            ".dockerignore",
            "compose.yaml",
            "requirements.lock",
            "backend/java.json",
            *Path("backend").glob("*.py"),
            *Path("backend/fonts").glob("*.woff"),
            "backend/fonts/OFL.txt",
        ]:
            copy(root, path)
        target = "service" if name == "backend" else "prebuilt"
        if name == "backend":
            copy(root, "deploy/compose.edgeone.yaml")
            for installer in ("scripts/install-backend.sh", "scripts/install.sh"):
                copy(root, installer)
                (root / installer).chmod(0o755)
        (root / "compose.yaml").write_text(
            Path("compose.yaml")
            .read_text()
            .replace("BUILD_TARGET:-full", "BUILD_TARGET:-" + target)
        )
        (root / ".env.example").write_text(
            Path(".env.example")
            .read_text()
            .replace("BUILD_TARGET=full", "BUILD_TARGET=" + target)
        )
        if name == "lite":
            for path in ["public", "dist", "docs"]:
                shutil.copytree(path, root / path)
            for path in (root / "dist").rglob("*"):
                path.chmod(0o755 if path.is_dir() else 0o644)
            for ext in ("py", "yaml", "service"):
                for path in Path("deploy").glob("*." + ext):
                    copy(root, path)
    else:
        subprocess.run(["node", "scripts/pages.mjs", name], check=True)
    for path in [
        "LICENSE",
        "NOTICE.md",
        "README.md",
        "docs/deployment.md",
        "docs/cloudflare.md",
        "docs/edgeone.md",
        "deploy/nginx.conf.example",
        "deploy/api.inc",
        "deploy/forward.inc",
    ]:
        copy(root, path)
    (root / "build.json").write_text(json.dumps(META, indent=2) + "\n")
    check(name, root)
    archive = Path(
        shutil.make_archive(
            str(OUT / ("dpfe-" + name)),
            "gztar" if name in ("backend", "lite") else "zip",
            root,
        )
    )
    with tempfile.TemporaryDirectory() as tmp:
        if archive.suffix == ".gz":
            with tarfile.open(archive) as tar:
                tar.extractall(tmp, filter="data")
        else:
            shutil.unpack_archive(archive, tmp)
        check(name, Path(tmp))
    return hashlib.sha256(archive.read_bytes()).hexdigest() + "  " + archive.name + "\n"


OUT.mkdir(parents=True, exist_ok=True)
largest = max(files(Path("dist")), key=lambda p: p.stat().st_size)
print(largest, largest.stat().st_size)
if largest.stat().st_size > 25 * 1024 * 1024:
    raise ValueError("Cloudflare Pages single file limit exceeded")
(OUT / "SHA256SUMS").write_text(
    "".join(
        package(name)
        for name in ("frontend", "cloudflare", "edgeone", "backend", "lite")
    )
)
