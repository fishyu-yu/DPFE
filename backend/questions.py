import json
import re
import secrets
from io import BytesIO
from zipfile import ZipFile

from pydantic import BaseModel, Field, model_validator

KINDS = [
    "单选题",
    "多选题",
    "判断题",
    "填空题",
    "简答题",
    "计算题",
    "论述题",
    "编程题",
    "应用题",
]


def uid():
    return secrets.token_hex(8)


class Question(BaseModel):
    id: str = Field(default_factory=uid, max_length=60)
    stem: str = Field(min_length=1, max_length=12000)
    kind: str = "简答题"
    chapter: str = Field(default="综合练习", max_length=80)
    level: str = "基础"
    options: list[str] = Field(default_factory=list, max_length=8)
    answer: str = Field(default="", max_length=8000)
    source: str = "题库原答"
    explanation: str = Field(default="", max_length=10000)
    pitfall: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def normalize(self):
        self.stem = self.stem.strip()
        if not self.stem or self.kind not in KINDS:
            raise ValueError("请核对题干与题型")
        self.chapter = self.chapter.strip() or "综合练习"
        self.answer = self.answer.strip()
        if self.kind == "判断题":
            self.options = ["正确", "错误"]
            self.answer = {
                "对": "A",
                "正确": "A",
                "√": "A",
                "是": "A",
                "TRUE": "A",
                "错": "B",
                "错误": "B",
                "×": "B",
                "否": "B",
                "FALSE": "B",
            }.get(self.answer.upper(), self.answer)
        if self.kind in KINDS[:3]:
            if len(self.options) < 2 or not all(v.strip() for v in self.options):
                raise ValueError("选项不足或有空选项")
            a = re.sub(r"[、,，;；\s]", "", self.answer.upper())
            if a and (
                any(v not in "ABCDEFGH"[: len(self.options)] for v in a)
                or (self.kind != "多选题" and len(a) != 1)
            ):
                raise ValueError("请核对选项和答案")
            self.answer = "".join(sorted(set(a)))
        else:
            self.options = []
        if not self.answer:
            self.source = "待补充"
        elif self.source not in ("手动确认", "AI 生成", "题库原答"):
            self.source = "题库原答"
        return self


def extract(name, raw):
    ext = name.lower().split(".")[-1]
    buf = BytesIO(raw)
    if ext in ["docx", "xlsx"]:
        with ZipFile(buf) as z:
            if (
                len(z.filelist) > 4000
                or sum(f.file_size for f in z.filelist) > 28_000_000
            ):
                raise ValueError("文档过大，请拆分后上传")
            if ext == "docx":
                from defusedxml.ElementTree import fromstring

                root = fromstring(z.read("word/document.xml"))
                return "\n".join(
                    "".join(x.text or "" for x in p.findall(".//{*}t"))
                    for p in root.findall(".//{*}p")
                )
        from openpyxl import load_workbook

        wb = load_workbook(buf, read_only=True, data_only=True, keep_links=False)
        try:
            rows = wb.active.iter_rows(values_only=True, max_col=22, max_row=502)
            head = [str(v).strip() for v in next(rows)]
            a = []
            for row in rows:
                d = {k: str(v).strip() for k, v in zip(head, row) if v is not None}
                if not d:
                    continue
                kind = d.get("题型", "")
                opts = [d.get(x, d.get("选项" + x, "")) for x in "ABCDEFGH"]
                stem = d.get("题目", d.get("题干", ""))
                if not stem:
                    raise ValueError("首行需要「题目」列；选项列用 A、B、C、D")
                a.append(
                    make(
                        stem,
                        [v for v in opts if v],
                        d.get("答案", ""),
                        d.get("章节", ""),
                        kind,
                        d.get("解析", ""),
                    )
                )
            return a
        finally:
            wb.close()
    if ext == "pdf":
        from pypdf import PdfReader

        doc = PdfReader(buf)
        if len(doc.pages) > 100:
            raise ValueError("单份最多 100 页，请先拆分")
        return "\n".join(page.extract_text() or "" for page in doc.pages)
    if ext not in ("txt", "md", "json"):
        raise ValueError("支持 PDF、DOCX、XLSX、TXT、MD、JSON")
    text = raw.decode("utf-8-sig")
    return json.loads(text) if ext == "json" else text


def make(stem, opts, answer, chapter, kind, exp):
    if kind:
        kind = kind if kind.endswith("题") else kind + "题"
    if kind == "选择题":
        kind = "单选题"
    if not kind:
        if opts:
            kind = (
                "多选题" if len(re.findall("[A-H]", answer.upper())) > 1 else "单选题"
            )
        elif answer in ("对", "错", "正确", "错误", "√", "×"):
            kind = "判断题"
        elif "___" in stem:
            kind = "填空题"
        else:
            kind = "简答题"
    return Question(
        stem=stem,
        options=opts,
        chapter=chapter,
        kind=kind,
        answer=answer,
        explanation=exp,
    ).model_dump()


def parse(text):
    tail = re.split(
        r"(?m)^\s*(?:参考答案|答案汇总|答案)\s*[:：]?\s*(?=\d+\s*[.、．:：])",
        text,
        maxsplit=1,
    )
    answers = {}
    if len(tail) > 1:
        for k, v in re.findall(
            r"(\d+)\s*[.、．:：]\s*(.*?)(?=\s*\d+\s*[.、．:：]|\n|$)", tail[1]
        ):
            answers[k] = v.strip()
    blocks = re.split(
        r"(?m)^\s*(?:第\s*)?(\d+)\s*(?:[.、．)）]|题[：:]?)\s*", tail[0].strip()
    )
    if len(blocks) == 1:
        blocks = ["", "1", blocks[0]]
    chapter = blocks[0].strip().split("\n")[-1][:80]
    result = []
    for n, b in zip(blocks[1::2], blocks[2::2]):
        b = b.strip()
        extra = re.search(r"\n\s*(第[^\n]{1,12}章[^\n]*)$", b)
        if extra:
            b = b[: extra.start()]
        detail = re.split(r"(?m)(?:^|\s)(?:答案解析|解析|详解)\s*[:：]", b, maxsplit=1)
        pair = re.split(
            r"(?m)(?:^|\s)(?:参考|正确)?答案\s*[:：]", detail[0], maxsplit=1
        )
        answer = pair[1].strip() if len(pair) > 1 else answers.get(n, "")
        chunks = re.split(r"(?:^|\s)[A-H][.、．)）:：]\s*", pair[0])
        stem = chunks[0].strip()
        m = re.match(r"^[【\[(（](" + "|".join(KINDS) + r")[】\])）]\s*", stem)
        result.append(
            make(
                stem[m.end() :] if m else stem,
                [x.strip() for x in chunks[1:]],
                answer,
                chapter,
                m[1] if m else "",
                detail[1].strip() if len(detail) > 1 else "",
            )
        )
        if extra:
            chapter = extra[1][:80]
    return result
