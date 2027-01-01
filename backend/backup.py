import base64
import os
import re
import secrets
import sqlite3
import struct
import tempfile
import threading
import time
from contextlib import closing, contextmanager
from datetime import datetime, UTC
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken
from fastapi import (
    APIRouter,
    Depends,
    Form,
    HTTPException,
    Request,
    Response,
    UploadFile,
)
from fastapi.responses import FileResponse

from . import sessions

MAX_BACKUP_BYTES = 48 * 1024 * 1024
_CHUNK = 1024 * 1024
_MAGIC = b"DPPFFE-SQLITE\x01"
_HEADER = struct.Struct(">16sII")  # snapshot ID, byte offset, total plaintext size
_NAME = re.compile(r"(manual|restore)-[0-9a-f]{32}\.dppffe")
_KEEP = {"manual": 5, "restore": 3}
_LOCK = threading.Lock()
_RETIRED_TABLES = {"pack_settings", "pack_versions", "content_packs"}


def _limit(size):
    if size > MAX_BACKUP_BYTES:
        raise HTTPException(413, "数据库或加密备份超过 48 MB 上限")


def _invalid():
    raise HTTPException(400, "备份损坏、与本站密钥不匹配或数据库结构不兼容")


def _encrypt(source, output, cipher):
    # Fernet buffers the whole message. Authenticate bounded frames separately,
    # including their identity, position and total length to prevent splicing.
    size = source.stat().st_size
    _limit(size)
    identity = secrets.token_bytes(16)
    with source.open("rb") as stream:
        for offset in range(0, size, _CHUNK):
            header = _MAGIC + _HEADER.pack(identity, offset, size)
            token = cipher.encrypt(header + stream.read(_CHUNK))
            # Store the binary token, not its base64 transport encoding.
            frame = base64.urlsafe_b64decode(token)
            _limit(output.tell() + 4 + len(frame))
            output.write(len(frame).to_bytes(4, "big"))
            output.write(frame)


def _decrypt(stream, destination, cipher):
    expected = None
    with destination.open("xb") as output:
        while True:
            prefix = stream.read(4)
            length = int.from_bytes(prefix, "big")
            if len(prefix) != 4 or not 0 < length <= _CHUNK + 256:
                _invalid()
            _limit(stream.tell() + length)
            frame = stream.read(length)
            if len(frame) != length:
                _invalid()
            try:
                payload = cipher.decrypt(base64.urlsafe_b64encode(frame))
            except InvalidToken:
                _invalid()
            start = len(_MAGIC) + _HEADER.size
            if not payload.startswith(_MAGIC) or len(payload) <= start:
                _invalid()
            identity, offset, size = _HEADER.unpack_from(payload, len(_MAGIC))
            _limit(size)
            if expected is None:
                expected = identity, size
            if (
                (identity, size) != expected
                or offset != output.tell()
                or len(payload) - start != min(size - offset, _CHUNK)
            ):
                _invalid()
            output.write(payload[start:])
            if output.tell() == size:
                if stream.read(1):
                    _invalid()
                return


def _directory(c):
    filename = next(
        row[2] for row in c.execute("PRAGMA database_list") if row[1] == "main"
    )
    if not filename:
        raise HTTPException(500, "无法定位数据库文件")
    directory = Path(filename).parent / "backups"
    if directory.is_symlink():
        raise HTTPException(500, "备份目录无效")
    directory.mkdir(mode=0o700, exist_ok=True)
    return directory


def _info(path):
    stat = path.stat()
    return {
        "id": path.stem,
        "created_at": datetime.fromtimestamp(stat.st_mtime, UTC).isoformat(),
        "size": stat.st_size,
        "automatic": path.name.startswith("restore-"),
    }


def _files(directory):
    return sorted(
        (
            p
            for p in directory.iterdir()
            if _NAME.fullmatch(p.name) and not p.is_symlink() and p.is_file()
        ),
        key=lambda p: p.stat().st_mtime_ns,
        reverse=True,
    )


def _validate(c, schema):
    if c.execute(f"PRAGMA {schema}.integrity_check(1)").fetchone()[0] != "ok":
        _invalid()
    if c.execute(f"PRAGMA {schema}.foreign_key_check").fetchone():
        _invalid()
    if not c.execute(f"SELECT 1 FROM {schema}.settings WHERE id=1").fetchone():
        _invalid()
    if not c.execute(f"""SELECT 1 FROM {schema}.people WHERE admin=1 AND disabled=0
            AND length(id)>0 AND length(trim(name)) BETWEEN 2 AND 24
            AND length(password)=128 AND password NOT GLOB '*[^0-9a-f]*' LIMIT 1""").fetchone():
        raise HTTPException(400, "备份中没有可用的管理员账号")


def _snapshot(db, directory, work, cipher, kind):
    raw = work / "snapshot.db"
    with closing(sqlite3.connect(raw)) as copy:
        # Pin this reader before measuring the database, including uncheckpointed WAL pages.
        with db() as source:
            source.execute("BEGIN")
            pages = source.execute("PRAGMA page_count").fetchone()[0]
            _limit(pages * source.execute("PRAGMA page_size").fetchone()[0])
            source.backup(copy, pages=128)
        copy.execute("PRAGMA journal_mode=DELETE")
        copy.execute("PRAGMA secure_delete=ON")
        copy.execute("DELETE FROM push_devices")
        copy.execute("DELETE FROM mobile_sessions")
        copy.execute("DELETE FROM sessions")
        copy.execute("DELETE FROM registration_codes")
        copy.execute("DELETE FROM mail_requests")
        copy.commit()
        _validate(copy, "main")

    path = directory / f"{kind}-{secrets.token_hex(16)}.dppffe"
    pending = tempfile.NamedTemporaryFile(dir=directory, delete=False)
    temporary = Path(pending.name)
    try:
        with pending:
            _encrypt(raw, pending, cipher)
            pending.flush()
            os.fsync(pending.fileno())
        temporary.replace(path)
        if os.name == "posix":
            fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
    finally:
        temporary.unlink(missing_ok=True)
    previous = [
        p for p in _files(directory) if p != path and p.name.startswith(kind + "-")
    ]
    for old in previous[_KEEP[kind] - 1 :]:
        old.unlink(missing_ok=True)
    return _info(path)


def _schema(c, schema):
    return [
        tuple(row)
        for row in c.execute(
            f"SELECT type,name,tbl_name,sql FROM {schema}.sqlite_schema ORDER BY type,name"
        )
    ]


def _check_candidate(c, path):
    try:
        c.execute("PRAGMA trusted_schema=OFF")
        c.execute("ATTACH DATABASE ? AS incoming", (str(path),))
        live = _schema(c, "main")
        incoming = _schema(c, "incoming")

        # Ignore only obsolete tables and their automatic indexes. No views,
        # triggers or explicit indexes should bypass the schema comparison.
        def current(row):
            kind, _, table, sql = row
            return table not in _RETIRED_TABLES or not (
                kind == "table" or (kind == "index" and sql is None)
            )

        # Older snapshots can predate these independent tables.
        missing = {
            "course_files",
            "topics",
            "tags",
            "passages",
            "attempts",
            "exam_scores",
            "exam_submissions",
            "catalog",
            "corrections",
            "stems",
            "stems_data",
            "stems_idx",
            "stems_content",
            "stems_docsize",
            "stems_config",
            "practice",
            "guest_ai",
            "mobile_sessions",
            "push_devices",
            "chat_blocks",
            "chat_mutes",
            "chat_reports",
        } - {row[2] for row in incoming}
        if [r for r in incoming if current(r)] != [
            r for r in live if r[2] not in missing and current(r)
        ]:
            _invalid()
        _validate(c, "incoming")
        return [
            name
            for kind, name, _, _ in live
            if kind == "table" and not name.startswith(("sqlite_", "stems"))
        ]
    except sqlite3.Error:
        _invalid()


def _replace(c, tables):
    # Only copy data, never execute DDL from an uploaded database. Sessions are
    # deliberately discarded on BOTH sides, even for a valid old snapshot.
    c.execute("PRAGMA defer_foreign_keys=ON")
    present = {
        row[0]
        for row in c.execute(
            "SELECT name FROM incoming.sqlite_schema WHERE type='table'"
        )
    }
    for name in tables:
        if name in _RETIRED_TABLES:
            # Keep legacy metadata on an already-upgraded database. It is
            # ignored by the application, and a restore must not erase it.
            continue
        table = '"' + name.replace('"', '""') + '"'
        c.execute(f"DELETE FROM main.{table}")
    # Delete all parents before inserting any children with cascading foreign keys.
    for name in sorted(tables, key=lambda name: name == "course_files"):
        table = '"' + name.replace('"', '""') + '"'
        if name == "catalog" or name in _RETIRED_TABLES:
            continue
        if name not in present:
            continue
        if name not in {
            "sessions",
            "mobile_sessions",
            "push_devices",
            "registration_codes",
            "mail_requests",
        }:
            c.execute(f"INSERT INTO main.{table} SELECT * FROM incoming.{table}")
    from . import paper, study, syllabus_2026
    import json

    if "topics" not in present:
        c.executemany("INSERT INTO topics VALUES(?,?,?,?,?,?,?)", syllabus_2026.rows())
    for cid, raw in c.execute("SELECT id,body FROM courses"):
        body = json.loads(raw)
        if "passages" not in present:
            study.group_questions(c, cid, body["questions"])
            c.execute(
                "UPDATE courses SET body=? WHERE id=?",
                (json.dumps(body, ensure_ascii=False), cid),
            )
        paper.index(c, cid, body["questions"])
    if "practice" not in present:
        from . import leaderboard

        leaderboard.initialize(c)
    if "exam_scores" not in present:
        from . import srs

        srs.backfill(c)
    _validate(c, "main")


@contextmanager
def _operation():
    if not _LOCK.acquire(blocking=False):
        raise HTTPException(409, "正在备份或恢复，请稍后重试")
    try:
        yield
    except (sqlite3.Error, OSError) as error:
        raise HTTPException(500, "备份操作失败，请检查数据库及可用磁盘空间") from error
    finally:
        _LOCK.release()


def routes(db, admin, cipher: Fernet):
    router = APIRouter(prefix="/backup", dependencies=[Depends(admin)])

    @router.get("")
    def list_backups():
        with _operation(), db() as c:
            return [_info(p) for p in _files(_directory(c))]

    @router.post("")
    def create_backup():
        with _operation(), tempfile.TemporaryDirectory() as work, db() as c:
            return _snapshot(db, _directory(c), Path(work), cipher, "manual")

    @router.get("/{backup_id}")
    def download_backup(backup_id: str):
        filename = backup_id + ".dppffe"
        with _operation(), db() as c:
            path = _directory(c) / filename
            if not _NAME.fullmatch(filename) or path.is_symlink() or not path.is_file():
                raise HTTPException(404, "备份不存在")
            _limit(path.stat().st_size)
            return FileResponse(
                path,
                media_type="application/octet-stream",
                filename="dpfe-" + filename,
                headers={"Cache-Control": "no-store"},
            )

    @router.post("/restore")
    def restore_backup(
        request: Request,
        response: Response,
        file: UploadFile,
        password: str = Form(""),
        confirm: str = Form(""),
        current=Depends(admin),
    ):
        from .admin import digest_password

        if confirm != "恢复数据库":
            raise HTTPException(400, "请输入“恢复数据库”以确认覆盖当前数据")
        _limit(file.size or 0)
        with _operation(), tempfile.TemporaryDirectory() as tmp, db() as c:
            if not 8 <= len(password) <= 128 or not secrets.compare_digest(
                digest_password(password, current["id"]), current["password"] or ""
            ):
                raise HTTPException(403, "当前管理员密码错误")
            work = Path(tmp)
            incoming = work / "incoming.db"
            _decrypt(file.file, incoming, cipher)
            # Hold the writer reservation across authorization, safety snapshot
            # (via a separate reader) and the entire replacement transaction.
            c.execute("BEGIN IMMEDIATE")
            token = sessions.key(request)
            if not c.execute(
                """SELECT 1 FROM people p JOIN sessions s ON p.id=s.user
                WHERE p.id=? AND p.password=? AND p.admin=1 AND p.disabled=0
                AND s.token=? AND s.expire>?""",
                (current["id"], current["password"], token, time.time()),
            ).fetchone():
                raise HTTPException(403, "管理员身份已变更，请重新登录")
            tables = _check_candidate(c, incoming)
            safe = _snapshot(db, _directory(c), work, cipher, "restore")
            _replace(c, tables)
        sessions.clear_cookie(request, response)
        return {"ok": True, "backup": safe, "sessions_revoked": True}

    return router
