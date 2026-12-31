import asyncio
import base64
import json
import re
from collections import Counter
from contextlib import aclosing
from datetime import UTC, datetime

import httpx
from fastapi import HTTPException

from .english import READING_GUIDE, english_chunks
from .questions import (
    CHAPTER_HEADING,
    INLINE_KIND,
    CODE_ANSWER,
    KINDS,
    PART_HEADING,
    QUESTION_START,
    SECTION_HEADING,
    Question,
    answer_key,
    extract,
    group_readings,
    fence_import_code,
    MATERIAL_LABEL,
    READING_HEADING,
    normalize_kind,
    parse,
    uid,
)


class ImportFailure(Exception):
    """Only fixed diagnostic messages, never document or provider text."""


def split_for_ai(text):
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\0", "").strip()
    try:
        english = english_chunks(text)
    except ValueError as exc:
        raise ImportFailure(str(exc)) from exc
    if english:
        if len(english) > 100 or any(len(chunk) > 36000 for chunk in english):
            raise ImportFailure("英语材料过长，请按篇拆分上传")
        return english
    head, answers = answer_key(text)
    key = text[len(head) :] if answers else ""
    if len(key) > 4000:
        raise ImportFailure("卷末答案超过 4000 字符，请分批上传对应题目和答案")
    text = head
    chunks = []
    part = section = ""
    reading = False
    lines = []
    size = count = 0

    def flush():
        nonlocal lines, size, count
        if lines:
            chunks.append("\n".join(x for x in (part, section, *lines) if x).strip())
        lines = []
        size = count = 0

    for line in text.splitlines():
        if (
            MATERIAL_LABEL.match(line.strip())
            or READING_HEADING.fullmatch(line.strip())
            or READING_GUIDE.fullmatch(line.strip())
        ):
            if count:
                flush()
            reading = True
        elif PART_HEADING.match(line) or CHAPTER_HEADING.match(line):
            reading = False
            flush()
            part, section = line.strip(), ""
            continue
        if SECTION_HEADING.match(line) and not READING_HEADING.fullmatch(line.strip()):
            reading = False
            flush()
            section = line.strip()
            continue
        numbered = QUESTION_START.match(line) and not CODE_ANSWER.fullmatch(
            line.strip()
        )
        if "问答题" in section and re.match(r"^\s*\d+[)）]", line):
            numbered = False
        if not reading and (
            (numbered and (count >= 30 or size >= 6000)) or (not count and size >= 6000)
        ):
            flush()
        if numbered:
            count += 1
        if line.strip() or lines:
            if not reading and not count and len(line) > 6000:
                flush()
                while len(line) > 6000:
                    lines.append(line[:6000])
                    flush()
                    line = line[6000:]
            lines.append(line)
            size += len(line) + 1
    flush()
    # A cover title alone would be sent as a questionless AI request.
    if len(chunks) > 1 and re.fullmatch(
        r"[^\n]{1,76}(?:复习题|练习题|试卷)", chunks[0]
    ):
        chunks[:2] = ["\n".join(chunks[:2])]
    if len(chunks) > 100 or any(len(chunk) > 36000 for chunk in chunks):
        raise ImportFailure("文档分段过多或单段过长，请按章节拆分上传")
    if key:
        return [
            chunk + "\n\n【全卷参考答案（按题号匹配）】\n" + key for chunk in chunks
        ]
    return chunks


async def ai_items(stream, owner, target, body):
    pieces = []
    length = 0
    async with asyncio.timeout(150):
        response = await asyncio.to_thread(stream, owner, target, body)
        async with aclosing(response):
            async for value in response:
                length += len(value)
                if length > 1_000_000:
                    raise ImportFailure("AI 返回内容过长")
                pieces.append(value)
    raw = "".join(pieces)
    try:
        items = json.loads(raw[raw.index("[") : raw.rindex("]") + 1])
    except (ValueError, RecursionError) as exc:
        raise ImportFailure("AI 返回的题目 JSON 无效") from exc
    if not isinstance(items, list) or not items:
        raise ImportFailure("AI 未返回题目")
    return items


def expand_readings(items):
    """Convert one AI object per passage into individually gradable records."""
    for item in items:
        if (
            not isinstance(item, dict)
            or not isinstance(item.get("questions"), list)
            or not item.get("material")
        ):
            yield item
            continue
        group = uid()
        for pos, child in enumerate(item["questions"], 1):
            if not isinstance(child, dict):
                yield child
                continue
            yield dict(
                child,
                groupId=group,
                groupOrder=pos,
                chapter=item.get("chapter") or child.get("chapter") or "阅读理解",
                material=item["material"],
                directions=item.get("directions") or child.get("directions", ""),
            )


def type_label(kind):
    # The diagnostic export must not echo arbitrary JSON fields or model output.
    if isinstance(kind, str) and normalize_kind(kind) in KINDS:
        return kind.strip()
    if isinstance(kind, str) and re.fullmatch(
        r"[\u4e00-\u9fff]{1,12}题|[A-Za-z]{1,16}", kind.strip()
    ):
        return kind.strip()
    return "未知题型"


class Document:
    def __init__(self, name, target):
        suffix = name.lower().rsplit(".", 1)[-1]
        formats = "doc docx txt md pdf xlsx csv json png jpg jpeg".split()
        self.ext = suffix if suffix in formats else "unknown"
        self.target = target
        self.limit = 20000 if self.ext == "json" else 500
        self.rows = []
        self.kinds = Counter()
        self.detected = set()
        self.logs = []
        self.warnings = []
        self.done = self.total = 0
        self.characters = 0
        self.log("上传完成，等待后台处理")

    def report(self):
        groups = [
            q["groupId"] for q in self.rows if q.get("groupId") and q["groupId"] != "-"
        ]
        return dict(
            pageCount=len(self.rows) - len(groups) + len(set(groups)),
            format=self.ext,
            ai=bool(self.target),
            done=self.done,
            total=self.total,
            count=len(self.rows),
            kinds=dict(self.kinds),
            detected=sorted(self.detected),
            logs=self.logs,
            warnings=self.warnings,
        )

    def log(self, text):
        self.logs.append(datetime.now(UTC).strftime("%H:%M:%S UTC · ") + text)

    def warn(self, text):
        if len(self.warnings) < 60:
            self.warnings.append(text)
        elif len(self.warnings) == 60:
            self.warnings.append("更多异常未逐条列出，请分批导入核对")

    def detect(self, kind):
        label = type_label(kind)
        if len(self.detected) < 50:
            self.detected.add(label)
        return label

    def invalid(self, index, kind, reason):
        label = self.detect(kind)
        issue = reason or "题干、选项或答案格式不兼容"
        if kind and normalize_kind(kind) not in KINDS:
            issue = "题型不兼容"
        self.warn(f"第 {index} 题 · {label}：{issue}，已跳过")

    def validated(self, items, prefix=""):
        if not isinstance(items, list):
            raise ImportFailure("需要题目数组或含 questions 的对象")
        if len(items) > self.limit:
            raise ImportFailure(f"每次最多 {self.limit} 题，请拆分上传")
        rows = []
        for i, item in enumerate(expand_readings(items) if self.target else items, 1):
            if i > self.limit:
                raise ImportFailure(f"每次最多 {self.limit} 题，请拆分上传")
            kind = item.get("kind") if isinstance(item, dict) else None
            if kind:
                self.detect(kind)
            try:
                if not isinstance(item, dict) or (self.target and not kind):
                    raise ValueError()
                rows.append(Question.model_validate(item).model_dump())
            except (ValueError, TypeError):
                self.invalid(f"{prefix}{i}", kind, "")
        return rows

    def add(self, rows):
        for row in group_readings(rows):
            row["stem"] = fence_import_code(row["stem"])
            row["id"] = uid()
            self.characters += (
                len(json.dumps(row, ensure_ascii=False, separators=(",", ":"))) + 1
            )
            if len(self.rows) >= self.limit or self.characters > 47_990_000:
                raise ImportFailure("题目数量或内容超出题库上限，请拆分上传")
            self.kinds[row["kind"]] += 1
            self.rows.append(row)

    def read(self, raw, lock):
        if self.ext == "unknown":
            raise ImportFailure(
                "文件类型不兼容，请使用 DOC、DOCX、文字 PDF、TXT、MD、CSV、XLSX、JSON 或图片"
            )
        if self.ext in ("jpg", "jpeg", "png"):
            if not self.target:
                raise ImportFailure("图片需要勾选 AI 识别并使用视觉模型")
            if len(raw) > 3_000_000 or not raw.startswith(
                (b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")
            ):
                raise ImportFailure("图片格式不兼容或超过 3 MB")
            mime = "png" if raw.startswith(b"\x89") else "jpeg"
            return [
                {"image": f"data:image/{mime};base64," + base64.b64encode(raw).decode()}
            ]
        with lock:
            content = extract(
                "upload." + self.ext,
                raw,
                layout=bool(self.target),
                on_invalid=self.invalid,
                on_kind=self.detect,
            )
        if self.ext == "json":
            if isinstance(content, dict):
                content = content.get("questions")
            self.add(self.validated(content))
            return []
        if self.ext in ("xlsx", "csv"):
            self.add(content)
            return []
        if not content.strip():
            raise ImportFailure("没有可读取的文字，扫描件请转成 JPG / PNG 后用 AI 识别")
        if len(content) > 300_000:
            raise ImportFailure("文档文字超过 30 万字符，请拆分后上传")
        self.log(f"提取文字 {len(content)} 字符")
        for line in content.splitlines():
            match = SECTION_HEADING.match(line) or INLINE_KIND.match(
                QUESTION_START.sub("", line).lstrip()
            )
            if match:
                label = self.detect(match[1])
                if self.target and normalize_kind(match[1]) not in KINDS:
                    self.warn(f"{label}：原题型不兼容，请核对 AI 识别结果")
        if not self.target:
            self.add(parse(content, on_invalid=self.invalid))
            declared = re.search(
                r"(?m)^[ \t　]*(?:共|合计)\s*(?:\d+\s*份测评[\s，,]*)?(\d{1,6})\s*道题目\s*$",
                content[:2000],
            )
            if declared and int(declared[1]) > len(self.rows):
                self.warn(
                    f"文档标注 {declared[1]} 题，实际识别 {len(self.rows)} 题，请核对原文是否完整及识别日志"
                )
        if pics := content.count("[pic]"):
            self.warn(f"检测到 {pics} 处嵌入图片，仅读取文字，请对照原图核对")
        if not self.target:
            return []
        return [{"text": chunk} for chunk in split_for_ai(content)]

    async def process(self, job, lock, stream, save):
        self.logs = json.loads(job["report"])["logs"]
        self.log("开始读取文档")
        chunks = await asyncio.to_thread(self.read, job["raw"], lock)
        self.total = len(chunks)
        if chunks:
            self.log(f"等待 AI 识别，共 {self.total} 段")
            await asyncio.to_thread(save, self)
        for index, body in enumerate(chunks, 1):
            before = len(self.rows)
            try:
                items = await ai_items(stream, job["owner"], self.target, body)
                rows = self.validated(items, f"{index} 段第 ")
                for row in rows:
                    if row["explanation"] or row["pitfall"]:
                        row["ai_explanation"] = True
            except HTTPException as error:
                raise ImportFailure(f"第 {index} 段：{error.detail}") from error
            except (
                TimeoutError,
                ImportFailure,
                ValueError,
                OSError,
                httpx.HTTPError,
            ) as error:
                reason = (
                    str(error)
                    if isinstance(error, ImportFailure)
                    else "AI 响应中断或超时"
                )
                self.warn(f"第 {index} 段：{reason}")
                rows = []
            if "text" in body:
                # Compare only complete rule parses; never concatenate two interpretations.
                try:
                    local = await asyncio.to_thread(parse, body["text"])
                except (ValueError, TypeError):
                    local = []
                if local and rows and len(local) == len(rows):
                    group_readings(rows)
                    if (
                        any(q.get("material") for q in local)
                        and not any(q.get("material") for q in rows)
                        or any(q.get("groupId") and q["groupId"] != "-" for q in local)
                        and not any(q.get("groupId") for q in rows)
                    ):
                        self.warn(
                            f"第 {index} 段：AI 未保留独立材料，已改用规则识别结果，请核对"
                        )
                        rows = local
                    expected = Counter(q["kind"] for q in local)
                    if expected != Counter(q["kind"] for q in rows):
                        self.warn(
                            f"第 {index} 段：AI 与规则识别的题型不一致，请核对（规则：{'、'.join(expected)}）"
                        )
                if (
                    len(local) > len(rows)
                    and (
                        any(q["answer"] for q in local)
                        or local[0]["chapter"].startswith("英语 · ")
                        or any(q.get("groupId") for q in local)
                    )
                    and "【全卷参考答案" not in body["text"]
                ):
                    self.warn(
                        f"第 {index} 段：AI 识别 {len(rows)} 题，已改用规则结果 {len(local)} 题，请核对"
                    )
                    rows = local
                elif len(local) > len(rows):
                    self.warn(
                        f"第 {index} 段：AI 返回 {len(rows)} 题，规则识别到 {len(local)} 题，可能漏题"
                    )
            self.add(rows)
            self.done = index
            self.log(f"第 {index}/{self.total} 段 · 保留 {len(self.rows) - before} 题")
            await asyncio.to_thread(save, self)
        if not self.rows:
            raise ImportFailure("未识别到可导入的题目，请检查题型与排版")
        self.log(
            f"识别完成 · {len(self.rows)} 题，{sum(not q['answer'] for q in self.rows)} 题待补答案"
        )
