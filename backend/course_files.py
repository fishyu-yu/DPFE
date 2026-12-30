import csv
import hashlib
import json
import re
import threading
import time
from collections import OrderedDict
from concurrent.futures import Future
from html import escape
from io import BytesIO, StringIO
from urllib.parse import quote
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import APIRouter, Depends, HTTPException, Response

from .import_jobs import RETENTION

TYPES = {
    "txt": "text/plain",
    "md": "text/markdown",
    "csv": "text/csv",
    "json": "application/json",
    "doc": "application/msword",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pdf": "application/pdf",
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
}

_RENDER_CACHE_LIMIT = 8
_RENDER_CACHE_BYTES_LIMIT = 32 * 1024 * 1024


def attach(connection, queue, owner, course, ids):
    with queue.db() as source:
        for job in dict.fromkeys(ids):
            row = source.execute(
                """SELECT filename,raw FROM jobs WHERE id=? AND owner=? AND created>=?
                   AND status IN ('completed','partial') AND raw IS NOT NULL
                   AND json_extract(report,'$.format')!='answers'""",
                (job, owner, time.time() - RETENTION),
            ).fetchone()
            if not row or not 0 < len(row["raw"]) <= 8_000_000:
                raise HTTPException(400, "原始导入文件已不可用，请重新导入后保存")
            connection.execute(
                "INSERT INTO course_files VALUES(?,?,?,?) ON CONFLICT DO NOTHING",
                (course, job, row["filename"], row["raw"]),
            )


def safe_name(stem, extension):
    clean = re.sub(r"[^\w -]", "_", stem).strip()[:60] or "题库"
    if re.fullmatch(r"CON|PRN|AUX|NUL|COM\d|LPT\d", clean, re.I):
        clean = "_" + clean
    return f"{clean}.{extension}"


def files(connection, course):
    names = set()
    for row in connection.execute(
        "SELECT id,filename FROM course_files WHERE course=? ORDER BY rowid", (course,)
    ):
        stem, _, suffix = row["filename"].rpartition(".")
        extension = suffix.lower() if suffix.lower() in TYPES else "bin"
        name = safe_name(stem, extension)
        if name.casefold() in names:
            name = safe_name(f"{stem[:40]}-{row['id']}", extension)
        names.add(name.casefold())
        yield {"id": row["id"], "name": name, "format": extension}


def supplement_format(originals):
    formats = {item["format"] for item in originals}
    if len(formats) == 1:
        extension = formats.pop()
        if extension in ("txt", "md", "csv", "xlsx", "json", "docx"):
            return extension
        if extension == "doc":
            return "docx"
    return "pdf"


def sources(question):
    answer = question.get("source") or "题库原答"
    explanation = question.get("explanationSource") or "题库解析"
    if question.get("ai_explanation"):
        explanation = "AI 生成"
    return (
        answer if question.get("answer") else "待补充",
        explanation if question.get("explanation") else "待补充",
    )


def lines(body):
    yield body["name"] + " · AI 补充版"
    yield body.get("description", "")
    for index, question in enumerate(body["questions"], 1):
        yield ""
        for key in ("chapter", "directions", "material"):
            if question.get(key):
                yield question[key]
        yield f"{index}. 【{question['kind']}】{question['stem']}"
        for label, option in zip("ABCDEFGH", question.get("options", [])):
            yield f"{label}. {option}"
        for key, label in (("stdin", "标准输入"), ("expected", "预期输出")):
            if question.get(key):
                yield label + "：" + question[key]
        yield "答案：" + (question.get("answer") or "待补充")
        yield "解析：" + (question.get("explanation") or "待补充")
        if question.get("pitfall"):
            yield "易错点：" + question["pitfall"]
        answer, explanation = sources(question)
        yield f"来源：答案 · {answer}；解析 · {explanation}"


def rows(body):
    yield [
        "章节",
        "题型",
        "材料",
        "作答说明",
        "题目",
        *"ABCDEFGH",
        "答案",
        "解析",
        "答案来源",
        "解析来源",
        "易错点",
        "标准输入",
        "预期输出",
    ]
    for question in body["questions"]:
        options = question.get("options", [])
        yield [
            question.get("chapter", ""),
            question["kind"],
            question.get("material", ""),
            question.get("directions", ""),
            question["stem"],
            *options,
            *([""] * (8 - len(options))),
            question.get("answer", ""),
            question.get("explanation", ""),
            *sources(question),
            question.get("pitfall", ""),
            question.get("stdin", ""),
            question.get("expected", ""),
        ]


def clean_xml(value):
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", value)


def spreadsheet(body):
    from openpyxl import Workbook
    from openpyxl.cell import WriteOnlyCell

    workbook = Workbook(write_only=True)
    sheet = workbook.create_sheet("AI 补充版")
    for values in rows(body):
        cells = []
        for value in values:
            cell = WriteOnlyCell(sheet, value=clean_xml(value))
            cell.data_type = "s"
            cells.append(cell)
        sheet.append(cells)
    result = BytesIO()
    workbook.save(result)
    return result.getvalue()


def word(body):
    result = BytesIO()
    with ZipFile(result, "w", ZIP_DEFLATED) as archive:
        archive.writestr(
            "[Content_Types].xml",
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
        )
        archive.writestr(
            "_rels/.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Target="word/document.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"/></Relationships>',
        )
        with archive.open("word/document.xml", "w") as document:
            document.write(
                b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
            )
            for paragraph in lines(body):
                for line in paragraph.split("\n"):
                    text = escape(clean_xml(line))
                    tag = f'<w:t xml:space="preserve">{text}</w:t>'
                    document.write(f"<w:p><w:r>{tag}</w:r></w:p>".encode())
            document.write(b"</w:body></w:document>")
    return result.getvalue()


def pdf(body):
    from .course_pdf import render_pdf

    return render_pdf(body)


def render(body, extension):
    if extension == "json":
        return json.dumps(body, ensure_ascii=False, indent=2).encode()
    if extension == "csv":
        output = StringIO(newline="")
        writer = csv.writer(output, quoting=csv.QUOTE_ALL)
        for row in rows(body):
            writer.writerow(
                "'" + value if re.match(r"^\s*[=+@-]", value) else value
                for value in row
            )
        return output.getvalue().encode("utf-8-sig")
    if extension == "xlsx":
        return spreadsheet(body)
    if extension == "docx":
        return word(body)
    if extension == "pdf":
        return pdf(body)
    text = "\n".join(lines(body))
    if extension == "md":
        text = "\n".join("    " + line for line in text.split("\n"))
    return text.encode()


class _RenderCache:
    def __init__(self):
        self.entries = OrderedDict()
        self.pending = {}
        self.lock = threading.Lock()

    def get(self, raw_body, body, extension):
        key = (hashlib.sha256(raw_body.encode("utf-8")).digest(), extension)
        with self.lock:
            if key in self.entries:
                self.entries.move_to_end(key)
                return self.entries[key]
            leader = key not in self.pending
            if leader:
                self.pending[key] = Future()
            future = self.pending[key]
        if not leader:
            return future.result()

        try:
            data = render(body, extension)
            if len(data) <= _RENDER_CACHE_BYTES_LIMIT:
                with self.lock:
                    self.entries[key] = data
                    while (
                        len(self.entries) > _RENDER_CACHE_LIMIT
                        or sum(map(len, self.entries.values()))
                        > _RENDER_CACHE_BYTES_LIMIT
                    ):
                        self.entries.popitem(last=False)
            future.set_result(data)
            return data
        except BaseException as error:
            future.set_exception(error)
            raise
        finally:
            with self.lock:
                del self.pending[key]


def routes(db, viewer, accessible):
    router = APIRouter(prefix="/api/course/{cid}/files")
    cache = _RenderCache()

    @router.get("")
    def versions(cid: str, user=Depends(viewer)):
        with db() as connection:
            connection.execute("BEGIN")
            course = accessible(connection, user["id"] if user else None, cid)
            originals = list(files(connection, cid))
            extension = supplement_format(originals)
            name = json.loads(course["body"])["name"]
            return {
                "originals": originals,
                "supplement": {
                    "name": safe_name(name + "-AI补充版", extension),
                    "format": extension,
                },
            }

    @router.get("/{version}")
    def download(cid: str, version: str, user=Depends(viewer)):
        with db() as connection:
            connection.execute("BEGIN")
            course = accessible(connection, user["id"] if user else None, cid)
            originals = list(files(connection, cid))
            if version == "ai":
                raw_body = course["body"]
                body = json.loads(raw_body)
                extension = supplement_format(originals)
                name = safe_name(body["name"] + "-AI补充版", extension)
            else:
                item = next((item for item in originals if item["id"] == version), None)
                if not item:
                    raise HTTPException(404, "原始文件不可用")
                name, extension = item["name"], item["format"]
                data = connection.execute(
                    "SELECT data FROM course_files WHERE course=? AND id=?",
                    (cid, version),
                ).fetchone()[0]
        if version == "ai":
            data = cache.get(raw_body, body, extension)
        return Response(
            data,
            media_type=TYPES.get(extension, "application/octet-stream"),
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}",
            },
        )

    return router
