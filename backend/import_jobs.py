import asyncio
import json
import logging
import sqlite3
import time
from contextlib import asynccontextmanager, contextmanager, suppress

from fastapi import APIRouter, Depends, HTTPException, UploadFile

from .answer_jobs import AnswerDraft, Answers, missing
from .import_document import Document, ImportFailure
from .questions import InvalidQuestions, uid

RETENTION = 7 * 86400


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def summary(row):
    return dict(
        id=row["id"],
        hasOriginal=bool(row["has_original"]),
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
                report["warnings"].append("后台处理中断，已保留完成的结果，请核对")
                c.execute(
                    "UPDATE jobs SET status=?,report=? WHERE id=?",
                    (
                        "partial" if report["count"] else "failed",
                        encode(report),
                        row["id"],
                    ),
                )

    def enqueue(self, owner, name, target, raw, total=0):
        now = int(time.time())
        job_id = uid()
        doc = Answers(name, target, total) if total else Document(name, target)
        with self.db() as c:
            c.execute("BEGIN IMMEDIATE")
            if (
                total
                and c.execute(
                    """SELECT 1 FROM jobs WHERE owner=? AND status IN ('queued','running')
                   AND json_extract(report,'$.format')='answers' AND raw=?""",
                    (owner, raw),
                ).fetchone()
            ):
                raise HTTPException(409, "此草稿正在后台补全，请查看导入记录")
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
        answers = ai == "answers"
        with self.db() as c:
            c.execute("BEGIN IMMEDIATE")
            row = c.execute(
                "SELECT * FROM jobs WHERE status='queued' AND (target IS NOT NULL)=? AND (json_extract(report,'$.format')='answers')=? ORDER BY created,rowid LIMIT 1",
                (bool(ai), answers),
            ).fetchone()
            if row:
                c.execute(
                    "UPDATE jobs SET status='running',updated=? WHERE id=?",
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
        report = json.loads(row["report"])
        doc = (
            Answers(row["filename"], row["target"], report["total"])
            if report["format"] == "answers"
            else Document(row["filename"], row["target"])
        )
        try:
            await doc.process(
                row, self.lock, self.stream, lambda d: self.save(row["id"], d)
            )
        except (InvalidQuestions, ImportFailure) as exc:
            doc.warn(str(exc))
        except asyncio.CancelledError:
            doc.warn("后台处理中断，已保留完成的结果，请核对")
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
        self.wake = {ai: asyncio.Event() for ai in (True, False, "answers")}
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

        def enqueue_for_member(owner, name, target, raw, total=0):
            # Serialize new uploads with deletion, using the same account → jobs lock order.
            with account_db() as c:
                c.execute("BEGIN IMMEDIATE")
                if not c.execute(
                    "SELECT 1 FROM people WHERE id=? AND disabled=0", (owner,)
                ).fetchone():
                    raise HTTPException(401, "请重新登录")
                return self.enqueue(owner, name, target, raw, total)

        @router.post("", status_code=202)
        async def submit(file: UploadFile, ai: bool = False, u=Depends(auth)):
            raw = await file.read(8_000_001)
            if len(raw) > 8_000_000:
                raise HTTPException(413, "文件不能超过 8 MB")
            name = (file.filename or "upload").replace("\\", "/").split("/")[-1][-160:]
            ai = ai and not name.lower().endswith((".json", ".xlsx", ".csv"))
            target = await asyncio.to_thread(target_for, u) if ai else None
            job = await asyncio.to_thread(
                enqueue_for_member, u["id"], name, target, raw
            )
            self.wake[ai].set()
            return job

        @router.post("/answers", status_code=202)
        async def answers(draft: AnswerDraft, u=Depends(auth)):
            total = sum(map(missing, draft.questions))
            if not total or len({q.id for q in draft.questions}) != len(
                draft.questions
            ):
                raise HTTPException(422, "没有缺项或题目编号重复")
            raw = draft.model_dump_json().encode()
            if len(raw) > 8_000_000:
                raise HTTPException(413, "题库不能超过 8 MB")
            target = await asyncio.to_thread(target_for, u)
            job = await asyncio.to_thread(
                enqueue_for_member,
                u["id"],
                draft.name or "未命名题库",
                target,
                raw,
                total,
            )
            self.wake["answers"].set()
            return job

        @router.post("/{job_id}/stop")
        def stop(job_id: str, u=Depends(auth)):
            with self.db() as c:
                c.execute("BEGIN IMMEDIATE")
                row = c.execute(
                    "SELECT report FROM jobs WHERE id=? AND owner=? AND status IN ('queued','running')",
                    (job_id, u["id"]),
                ).fetchone()
                if (
                    not row
                    or (report := json.loads(row["report"]))["format"] != "answers"
                ):
                    raise HTTPException(404, "补全任务不存在或已结束")
                report["warnings"].append("已停止补全，正在请求的题目仍可能计费")
                c.execute(
                    "UPDATE jobs SET status=?,report=? WHERE id=?",
                    (
                        "partial" if report["count"] else "failed",
                        encode(report),
                        job_id,
                    ),
                )
            return True

        @router.get("")
        def history(u=Depends(auth)):
            with self.db() as c:
                return [
                    summary(row)
                    for row in c.execute(
                        "SELECT id,filename,created,status,report,"
                        "raw IS NOT NULL AND json_extract(report,'$.format')!='answers' "
                        "AS has_original FROM jobs WHERE owner=? AND created>=? "
                        "ORDER BY created DESC,rowid DESC LIMIT 10",
                        (u["id"], time.time() - RETENTION),
                    )
                ]

        @router.get("/{job_id}")
        def result(job_id: str, u=Depends(auth)):
            with self.db() as c:
                row = c.execute(
                    "SELECT id,filename,created,status,report,result,raw,"
                    "raw IS NOT NULL AND json_extract(report,'$.format')!='answers' "
                    "AS has_original FROM jobs WHERE id=? AND owner=? AND created>=?",
                    (job_id, u["id"], time.time() - RETENTION),
                ).fetchone()
                if not row:
                    raise HTTPException(404, "记录不存在或已过期")
                data = summary(row)
                if data["report"]["format"] == "answers":
                    data["draft"] = json.loads(row["raw"])
                return {**data, "questions": json.loads(row["result"] or "[]")}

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
