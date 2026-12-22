import asyncio
import json
import logging
import sqlite3
import time
from contextlib import asynccontextmanager, contextmanager, suppress

from fastapi import APIRouter, Depends, HTTPException, UploadFile

from .import_document import Document, ImportFailure
from .questions import InvalidQuestions, uid

RETENTION = 7 * 86400


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def summary(row):
    return dict(
        id=row["id"],
        filename=row["filename"],
        created=row["created"],
        status=row["status"],
        report=json.loads(row["report"]),
    )


class Queue:
    """Transient uploads and previews live outside account backups."""

    def __init__(self, path):
        self.path = path

    @contextmanager
    def db(self):
        c = sqlite3.connect(self.path(), timeout=8)
        c.row_factory = sqlite3.Row
        try:
            with c:
                yield c
        finally:
            c.close()

    def initialize(self):
        with self.db() as c:
            c.executescript("""
            PRAGMA auto_vacuum=FULL;
            CREATE TABLE IF NOT EXISTS jobs(
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, filename TEXT NOT NULL,
                created INTEGER NOT NULL, updated INTEGER NOT NULL, target TEXT,
                status TEXT NOT NULL, report TEXT NOT NULL, raw BLOB, result TEXT
            );
            CREATE INDEX IF NOT EXISTS user_jobs ON jobs(owner,created);
            CREATE INDEX IF NOT EXISTS pending_jobs ON jobs(status,created);
            """)
        self.cleanup()

    def cleanup(self):
        now = int(time.time())
        with self.db() as c:
            c.execute("DELETE FROM jobs WHERE created < ?", (now - RETENTION,))
            # Don't automatically repeat a paid request after a crash.
            for row in c.execute(
                "SELECT id,report FROM jobs WHERE status='running' AND updated<?",
                (now - 240,),
            ).fetchall():
                report = json.loads(row["report"])
                report["warnings"].append(
                    "后台处理中断，已保留完成的分段，请核对后补传"
                )
                c.execute(
                    "UPDATE jobs SET status=?,report=? WHERE id=?",
                    (
                        "partial" if report["count"] else "failed",
                        encode(report),
                        row["id"],
                    ),
                )

    def enqueue(self, owner, name, target, raw):
        now = int(time.time())
        job_id = uid()
        doc = Document(name, target)
        with self.db() as c:
            c.execute("BEGIN IMMEDIATE")
            pending = c.execute(
                "SELECT count(*),sum(owner=?) FROM jobs WHERE status IN ('queued','running')",
                (owner,),
            ).fetchone()
            if pending[0] >= 20 or (pending[1] or 0) >= 2:
                raise HTTPException(429, "导入任务较多，请稍后再试")
            c.execute(
                """DELETE FROM jobs WHERE id IN (
                SELECT id FROM jobs WHERE owner=? AND status NOT IN ('queued','running')
                ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET ?)
            """,
                (owner, 9 - (pending[1] or 0)),
            )
            if (
                c.execute("PRAGMA page_count").fetchone()[0]
                * c.execute("PRAGMA page_size").fetchone()[0]
                > 256_000_000
            ):
                raise HTTPException(503, "导入缓存已满，请删除旧记录或稍后重试")
            c.execute(
                "INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?,NULL)",
                (
                    job_id,
                    owner,
                    name,
                    now,
                    now,
                    target,
                    "queued",
                    encode(doc.report()),
                    raw,
                ),
            )
            return dict(
                id=job_id,
                filename=name,
                created=now,
                status="queued",
                report=doc.report(),
            )

    def claim(self, ai):
        with self.db() as c:
            c.execute("BEGIN IMMEDIATE")
            row = c.execute(
                "SELECT * FROM jobs WHERE status='queued' AND (target IS NOT NULL)=? ORDER BY created,rowid LIMIT 1",
                (ai,),
            ).fetchone()
            if row:
                c.execute(
                    "UPDATE jobs SET status='running',raw=NULL,updated=? WHERE id=?",
                    (int(time.time()), row["id"]),
                )
            return row

    def save(self, job_id, doc, status="running"):
        with self.db() as c:
            result = c.execute(
                "UPDATE jobs SET report=?,result=?,updated=?,status=? WHERE id=? AND status='running'",
                (
                    encode(doc.report()),
                    encode(doc.rows),
                    int(time.time()),
                    status,
                    job_id,
                ),
            )
            return result.rowcount

    async def run(self, row):
        doc = Document(row["filename"], row["target"])
        try:
            await doc.process(
                row, self.lock, self.stream, lambda d: self.save(row["id"], d)
            )
        except (InvalidQuestions, ImportFailure) as exc:
            doc.warn(str(exc))
        except asyncio.CancelledError:
            doc.warn("后台处理中断，已保留完成的分段，请核对后补传")
            raise
        except Exception as exc:
            doc.warn("文档读取或识别失败，请检查文件格式和内容")
            doc.log("处理异常：" + type(exc).__name__)
        finally:
            status = (
                "failed" if not doc.rows else "partial" if doc.warnings else "completed"
            )
            if doc.warnings:
                doc.log(f"处理结束 · {len(doc.rows)} 题可预览，请查看异常提示")
            saved = await asyncio.to_thread(self.save, row["id"], doc, status)
            if saved and status == "completed":
                from . import push

                push.notify(self.account_db, "import_completed", row["owner"])

    async def worker(self, ai):
        wake = self.wake[ai]
        while True:
            wake.clear()
            try:
                row = await asyncio.to_thread(self.claim, ai)
                if row:
                    await self.run(row)
                    continue
                with suppress(TimeoutError):
                    await asyncio.wait_for(wake.wait(), 30)
                if not ai:
                    await asyncio.to_thread(self.cleanup)
            except Exception as exc:
                logging.error("Import worker: %s", type(exc).__name__)
                await asyncio.sleep(2)

    @asynccontextmanager
    async def lifespan(self, app):
        await asyncio.to_thread(self.initialize)
        self.wake = {ai: asyncio.Event() for ai in (True, False)}
        tasks = [asyncio.create_task(self.worker(ai)) for ai in self.wake]
        try:
            yield
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)

    def routes(self, auth, target_for, stream, lock, account_db):
        self.stream, self.lock, self.account_db = stream, lock, account_db
        router = APIRouter(prefix="/api/imports")

        def enqueue_for_member(owner, name, target, raw):
            # Serialize new uploads with deletion, using the same account → jobs lock order.
            with account_db() as c:
                c.execute("BEGIN IMMEDIATE")
                if not c.execute(
                    "SELECT 1 FROM people WHERE id=? AND disabled=0", (owner,)
                ).fetchone():
                    raise HTTPException(401, "请重新登录")
                return self.enqueue(owner, name, target, raw)

        @router.post("", status_code=202)
        async def submit(file: UploadFile, ai: bool = False, u=Depends(auth)):
            raw = await file.read(8_000_001)
            if len(raw) > 8_000_000:
                raise HTTPException(413, "文件不能超过 8 MB")
            name = (file.filename or "upload").replace("\\", "/").split("/")[-1][-160:]
            ai = ai and not name.lower().endswith((".json", ".xlsx"))
            target = await asyncio.to_thread(target_for, u) if ai else None
            job = await asyncio.to_thread(
                enqueue_for_member, u["id"], name, target, raw
            )
            self.wake[ai].set()
            return job

        @router.get("")
        def history(u=Depends(auth)):
            with self.db() as c:
                return [
                    summary(row)
                    for row in c.execute(
                        "SELECT id,filename,created,status,report FROM jobs WHERE owner=? AND created>=? ORDER BY created DESC,rowid DESC LIMIT 10",
                        (u["id"], time.time() - RETENTION),
                    )
                ]

        @router.get("/{job_id}")
        def result(job_id: str, u=Depends(auth)):
            with self.db() as c:
                row = c.execute(
                    "SELECT id,filename,created,status,report,result FROM jobs WHERE id=? AND owner=? AND created>=?",
                    (job_id, u["id"], time.time() - RETENTION),
                ).fetchone()
                if not row:
                    raise HTTPException(404, "记录不存在或已过期")
                return {**summary(row), "questions": json.loads(row["result"] or "[]")}

        @router.delete("/{job_id}")
        def remove(job_id: str, u=Depends(auth)):
            with self.db() as c:
                if not c.execute(
                    "DELETE FROM jobs WHERE id=? AND owner=? AND status NOT IN ('queued','running')",
                    (job_id, u["id"]),
                ).rowcount:
                    raise HTTPException(404, "记录不存在或尚未处理完成")
                return True

        return router
