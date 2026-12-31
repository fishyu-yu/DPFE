import csv
import json
import re
import secrets
import subprocess
import tempfile
from io import BytesIO, StringIO
from itertools import groupby
from pathlib import Path
from typing import Literal
from zipfile import ZipFile

from pydantic import BaseModel, Field, ValidationError, model_validator

from .english import READING_GUIDE, parse_english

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
    "实验操作题",
    "案例分析题",
    "名词解释题",
    "材料分析题",
    "匹配题",
]

CHOICE_BLANK = re.compile(r"[（(]\s*[）)]")
KIND_ALIASES = {
    "选择题": "单选题",
    "单项选择题": "单选题",
    "多项选择题": "多选题",
    "不定项选择题": "多选题",
    "简单计算题": "计算题",
    "解答题": "计算题",
    "是非题": "判断题",
    "正误题": "判断题",
    "对错题": "判断题",
    "问答题": "简答题",
    "程序题": "编程题",
    "程序设计题": "编程题",
    "代码题": "编程题",
    "实操题": "实验操作题",
    "实验题": "实验操作题",
    "操作题": "实验操作题",
    "案例题": "案例分析题",
    "材料题": "材料分析题",
    "连线题": "匹配题",
    "配对题": "匹配题",
    "搭配题": "匹配题",
}
SECTION_KINDS = {**{k: k for k in KINDS}, **KIND_ALIASES, "名词解释": "名词解释题"}
KIND_WORDS = "|".join(sorted(SECTION_KINDS, key=len, reverse=True))
KIND_LABEL = rf"(?:{KIND_WORDS}|(?![\u4e00-\u9fff]*(?:练习|复习|测试|模拟|试卷|问)题)[\u4e00-\u9fff]{{2,10}}题)"
SECTION_HEADING = re.compile(
    r"^\s*(?:(?:[（(]?[一二三四五六七八九十]+[）)]?|[（(]\d+[）)])\s*[．.、:：]?\s*"
    rf"|\d+[．.、:：]\s*(?={KIND_WORDS}))?"
    rf"({KIND_LABEL})\s*(?:[（(][^\n]*)?\s*[:：]?\s*$"
)
PART_HEADING = re.compile(
    r"^\s*第\s*[一二三四五六七八九十\d]+\s*部分\s*(?:[：:·\-—]?\s*[^\n]*)?$"
)
CHAPTER_HEADING = re.compile(r"^\s*第\s*[^\n]{1,12}章[^\n]*$")
ASSESSMENT_HEADING = re.compile(
    r"^(?:测验\s*\d+\s*[｜|].+|课程考核\s*\d*\s*[（(]满分.+[）)])$"
)
BRACKET_LABEL = re.compile(
    r"【\s*((?:参考|正确)?答案|答案解析|解析|详解)\s*】[ \t]*[:：]?"
)
QUESTION_START = re.compile(
    r"^\s*(?:[（(]讲[）)]\s*)?(?:第\s*)?(\d+)\s*(?:[.、．)）]|题[：:]?)\s*"
)
INLINE_KIND = re.compile(rf"^[【\[(（]({KIND_LABEL})[】\])）]\s*")
CHOICE_ANSWER = re.compile(
    r"[（(]\s*([A-Ha-h](?:[ \t　、,，;；]*[A-Ha-h]){0,7})\s*[）)]"
)
# In （ A B D） the trailing D） is not an option label.
CHOICE_TOKEN = re.compile(CHOICE_ANSWER.pattern + r"|(?:^|\s)[A-H][.、．)）:：]\s*")
JUDGE_ANSWER = re.compile(r"[（(]\s*(正确|错误|[对错√✓✔×✗✘ABTF])\s*[）)]", re.I)
FILL_ANSWER = re.compile(r"[（(][ \t　]+([^\s()（）][^\n()（）]{0,199}?)[ \t　]+[）)]")
OPTION_PREFIX = re.compile(
    r"^\s*(?:[•·▪●○\-*]\s*)?(?:[（(]\s*[A-Ha-h]\s*[）)]\s*[.．、:：]?|[A-Ha-h]\s*[.．、:：)）])\s*"
)
ANSWER_TAIL = r"[。．.；;，,\s]+$"
JUDGE_TRUE = {"对", "正确", "√", "✓", "✔", "是", "T", "TRUE"}
JUDGE_FALSE = {"错", "错误", "×", "✗", "✘", "否", "F", "FALSE"}
MATH_PART = re.compile(r"[（(]\s*(\d{1,3})\s*[）)]\s*(?=求|计算|若|已知|设|解|证明)")


def math_parts(stem):
    # Only a complete sequence of independent prompts, never a shared stem,
    # function argument, numbered solution, or a later step of one problem.
    if not MATH_PART.match(stem):
        return []
    fields = MATH_PART.split(stem)
    numbers = fields[1::2]
    if len(numbers) < 2 or any(n != str(i) for i, n in enumerate(numbers, 1)):
        return []
    return [part.strip() for part in fields[2::2]]


class InvalidQuestions(ValueError):
    """A user-facing import error with a specific explanation."""


def uid():
    return secrets.token_hex(8)


def normalize_kind(kind):
    kind = str(kind or "").strip()
    if kind and not kind.endswith("题"):
        kind += "题"
    return KIND_ALIASES.get(kind, kind)


def clean_option(value):
    text = OPTION_PREFIX.sub("", str(value).strip(), count=1)
    return re.sub(r"^\s*[•·▪●○]\s*", "", text).strip()


MATERIAL_LABEL = re.compile(
    r"^(?:【(?:题目材料|阅读材料|材料|背景资料|案例材料|原文|文章|短文)】|(?:题目材料|阅读材料|材料|背景资料|案例材料|原文|文章|短文)\s*[:：])\s*"
)
READING_HEADING = re.compile(
    r"^(?:[一二三四五六七八九十]+[、.．]\s*)?(?:现代文阅读|文章阅读|短文阅读|阅读理解|阅读题|文言文阅读|课[内外]阅读)(?:[（(].*)?[:：]?$"
)
PROMPT_LABEL = re.compile(r"^(?:【(?:问题|题干|小题)】|(?:问题|题干|小题)\s*[:：])\s*")
GUIDE_LABEL = re.compile(
    r"^(?:作答说明|答题说明|答题要求|Directions?|Instructions?)\s*[:：]\s*", re.I
)


def split_context(stem, material, directions):
    """Separate explicitly labelled legacy, spreadsheet and AI fields."""
    if not material and (label := MATERIAL_LABEL.match(stem)):
        lines = stem[label.end() :].splitlines()
        for i, line in enumerate(lines):
            if prompt := PROMPT_LABEL.match(line):
                question = "\n".join([line[prompt.end() :], *lines[i + 1 :]]).strip()
                if question:
                    material = "\n".join(lines[:i]).strip()
                    stem = question
                break
    if not directions and GUIDE_LABEL.match(material):
        lines = material.splitlines()
        i = 0
        while i < len(lines) and GUIDE_LABEL.match(lines[i]):
            i += 1
        directions = "\n".join(lines[:i])
        material = "\n".join(lines[i:]).strip()
    if len(directions) > 4000:
        raise ValueError("作答说明过长")
    return stem, material, directions


class Question(BaseModel):
    difficulty: int = Field(default=3, ge=1, le=5)
    year: int | None = Field(default=None, ge=1900, le=2200)
    origin: Literal["真题", "模拟", "自编", "AI 生成"] = "自编"
    explanationSource: str = Field(default="", max_length=120)
    groupId: str = Field(default="", max_length=80)
    groupOrder: int = Field(default=0, ge=0)
    groupSource: str = Field(default="", max_length=240)
    subject: Literal["", "英语", "政治"] = ""
    tags: dict[str, Literal["manual", "pending", "import"]] = Field(
        default_factory=dict, max_length=40
    )
    id: str = Field(default_factory=uid, max_length=60)
    stem: str = Field(min_length=1, max_length=12000)
    directions: str = Field(default="", max_length=4000)
    material: str = Field(default="", max_length=24000)
    kind: str = "简答题"
    chapter: str = Field(default="综合练习", max_length=80)
    level: str = "基础"
    options: list[str] = Field(default_factory=list, max_length=8)
    stdin: str = Field(default="", max_length=2000)
    expected: str = Field(default="", max_length=4000)
    answer: str = Field(default="", max_length=8000)
    source: str = "题库原答"
    ai_explanation: bool = False
    explanation: str = Field(default="", max_length=10000)
    pitfall: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def normalize(self):
        self.stem, self.material, self.directions = split_context(
            self.stem.strip(), self.material.strip(), self.directions.strip()
        )
        self.kind = normalize_kind(self.kind)
        if not self.stem or self.kind not in KINDS:
            raise ValueError("请核对题干与题型")
        self.chapter = self.chapter.strip() or "综合练习"
        self.answer = self.answer.strip()
        if self.kind == "判断题":
            self.options = ["正确", "错误"]
            value = re.sub(ANSWER_TAIL, "", self.answer).strip()
            value = re.sub(r"^[（(【\[]+\s*|\s*[）)】\]]+$", "", value).upper()
            if value not in JUDGE_TRUE | JUDGE_FALSE:
                if value.startswith(("正确", "对", "√", "✓", "✔", "是")):
                    value = "对"
                elif value.startswith(
                    ("不正确", "不对", "错误", "错", "×", "✗", "✘", "否")
                ):
                    value = "错"
            self.answer = (
                "A"
                if value in JUDGE_TRUE
                else "B"
                if value in JUDGE_FALSE
                else self.answer
            )
        if self.kind in KINDS[:3]:
            if self.kind != "判断题":
                self.options = [clean_option(v) for v in self.options if str(v).strip()]
            if len(self.options) < 2 or not all(self.options):
                raise ValueError("选项不足或有空选项")
            a = re.sub(r"[。．.]+$", "", self.answer.upper())
            if marker := CHOICE_ANSWER.fullmatch(a):
                a = marker[1]
            a = re.sub(r"[、,，;；\s]", "", a)
            if a and (
                any(v not in "ABCDEFGH"[: len(self.options)] for v in a)
                or (self.kind != "多选题" and len(a) != 1)
            ):
                raise ValueError("请核对选项和答案")
            self.answer = "".join(sorted(set(a)))
        elif self.kind == "填空题":
            self.answer = re.sub(r"[。；;，,\s]+$", "", self.answer)
            self.options = []
        else:
            self.options = []
        if self.kind != "编程题":
            self.stdin = self.expected = ""
        if not self.answer:
            self.source = "待补充"
        elif self.source not in ("手动确认", "AI 生成", "题库原答"):
            self.source = "题库原答"
        return self


def docx_text(root):
    def paragraph(p):
        parts = []
        for node in p.iter():
            tag = node.tag.split("}")[-1]
            if tag == "t":
                parts.append(node.text or "")
            elif tag in ("drawing", "pict", "object"):
                parts.append("[pic]")
            elif tag in ("tab", "br", "cr"):
                parts.append("\t" if tag == "tab" else "\n")
        text = "".join(parts)
        # Word can number just the first option; B, C, D are literal text.
        if (
            p.find("./{*}pPr/{*}numPr") is not None
            and re.match(r"^[^\t]+\t[ \t]*B[.．、:].*\t *C[.．、:]", text)
            and not re.match(r"^\s*A[.．、:]", text)
        ):
            text = "A. " + text
        return text

    lines = []
    body = root.find(".//{*}body")
    if body is None:
        body = root
    for block in body:
        if block.tag.split("}")[-1] == "tbl":
            for row in block.findall("./{*}tr"):
                lines.append(
                    "\t".join(
                        " ".join(paragraph(p) for p in cell.findall(".//{*}p"))
                        for cell in row.findall("./{*}tc")
                    )
                )
        else:
            lines.extend(
                paragraph(p) for p in block.iter() if p.tag.split("}")[-1] == "p"
            )
    return "\n".join(lines)


def doc_text(raw):
    if len(raw) > 8_000_000:
        raise InvalidQuestions("文件不能超过 8 MB")
    if not raw.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        raise InvalidQuestions("不是可读取的 Word DOC 文件，请另存为 DOCX 后上传。")
    with tempfile.TemporaryDirectory() as folder, tempfile.TemporaryFile() as out:
        source = Path(folder) / "source.doc"
        source.write_bytes(raw)
        try:
            subprocess.run(
                ["antiword", "-m", "UTF-8.txt", "-w", "0", str(source)],
                stdin=subprocess.DEVNULL,
                stdout=out,
                stderr=subprocess.DEVNULL,
                check=True,
                timeout=12,
            )
        except FileNotFoundError as exc:
            raise InvalidQuestions(
                "服务器未安装 antiword，请将 DOC 另存为 DOCX 后上传。"
            ) from exc
        except subprocess.TimeoutExpired as exc:
            raise InvalidQuestions("DOC 读取超时，请拆分文件或另存为 DOCX。") from exc
        except subprocess.CalledProcessError as exc:
            raise InvalidQuestions(
                "DOC 读取失败，请检查文件是否损坏或加密，或另存为 DOCX。"
            ) from exc
        out.seek(0)
        data = out.read(1_200_001)
        if len(data) > 1_200_000:
            raise InvalidQuestions("DOC 文字过长，请拆分文档后上传。")
        text = data.decode("utf-8", errors="replace").replace("\r\n", "\n")
        if len(text) > 300_000:
            raise InvalidQuestions("文档文字超过 30 万字符，请按章节拆分后上传。")
        if not text.replace("[pic]", "").strip():
            raise InvalidQuestions("DOC 中未读到文字，请先将图片转换成文字。")
        return text


def table_questions(rows, on_invalid, on_kind):
    head = [str(value).strip() for value in next(rows, [])]
    questions = []
    for index, row in enumerate(rows, 1):
        if index > 501:
            break
        fields = {
            key: str(value).strip()
            for key, value in zip(head, row)
            if value is not None
        }
        if not fields:
            continue
        kind = fields.get("题型", "")
        if kind and on_kind:
            on_kind(kind)
        options = [fields.get(key, fields.get("选项" + key, "")) for key in "ABCDEFGH"]
        stem = fields.get("题目", fields.get("题干", ""))
        if not stem and on_invalid is None:
            raise InvalidQuestions("首行需要「题目」列；选项列用 A、B、C、D")
        append_question(
            questions,
            on_invalid,
            index,
            kind,
            stem,
            [option for option in options if option],
            fields.get("答案", ""),
            fields.get("章节", ""),
            fields.get("解析", ""),
            fields.get("标准输入", ""),
            fields.get("预期输出", ""),
            material=fields.get("材料", fields.get("题目材料", "")),
            directions=fields.get("作答说明", fields.get("答题要求", "")),
        )
    return questions


def extract(name, raw, layout=False, on_invalid=None, on_kind=None):
    ext = name.lower().split(".")[-1]
    if ext == "csv":
        rows = csv.reader(StringIO(raw.decode("utf-8-sig"), newline=""))
        return table_questions(rows, on_invalid, on_kind)
    if ext == "doc":
        if not raw.startswith(b"PK\x03\x04"):
            return doc_text(raw)
        ext = "docx"
    buf = BytesIO(raw)
    if ext in ["docx", "xlsx"]:
        with ZipFile(buf) as z:
            if (
                len(z.filelist) > 4000
                or sum(f.file_size for f in z.filelist) > 28_000_000
            ):
                raise InvalidQuestions("文档过大，请拆分后上传")
            if ext == "docx":
                from defusedxml.ElementTree import fromstring

                root = fromstring(z.read("word/document.xml"))
                return docx_text(root)
        from openpyxl import load_workbook

        wb = load_workbook(buf, read_only=True, data_only=True, keep_links=False)
        try:
            rows = wb.active.iter_rows(values_only=True, max_col=22, max_row=502)
            return table_questions(rows, on_invalid, on_kind)
        finally:
            wb.close()
    if ext == "pdf":
        from pypdf import PdfReader

        from .pdf_math import page_text

        doc = PdfReader(buf)
        if len(doc.pages) > 100:
            raise InvalidQuestions("单份最多 100 页，请先拆分")
        return "\n".join(page_text(page, layout) for page in doc.pages)
    if ext not in ("txt", "md", "json"):
        raise InvalidQuestions("支持 PDF、DOC、DOCX、XLSX、TXT、MD、JSON")
    text = raw.decode("utf-8-sig")
    if ext != "json":
        return text
    data = json.loads(text)
    if isinstance(data, dict) and "groups" in data:
        items = data.setdefault("questions", [])
        if not isinstance(items, list) or not isinstance(data["groups"], list):
            raise InvalidQuestions("题组与题目需为数组")
        for g in data["groups"]:
            if (
                not isinstance(g, dict)
                or not isinstance(g.get("questions"), list)
                or not g.get("material")
            ):
                raise InvalidQuestions("请核对题组材料和小题")
            key = g.get("id") or uid()
            for pos, item in enumerate(g["questions"], 1):
                if not isinstance(item, dict):
                    raise InvalidQuestions("题组小题必须是对象")
                items.append(
                    dict(
                        item,
                        material=g["material"],
                        groupId=key,
                        groupOrder=pos,
                        groupSource=g.get("source", ""),
                        subject=g.get("subject", ""),
                    )
                )
    return data


def append_question(
    result,
    on_invalid,
    index,
    kind,
    stem,
    opts,
    answer,
    chapter,
    exp,
    stdin="",
    expected="",
    material="",
    directions="",
):
    try:
        result.append(
            make(
                stem,
                opts,
                answer,
                chapter,
                kind,
                exp,
                stdin,
                expected,
                material,
                directions,
            )
        )
    except ValueError:
        if on_invalid is None:
            raise
        normalized = normalize_kind(kind)
        if normalized and normalized not in KINDS:
            message = "不支持的题型"
        elif not stem.strip():
            message = "缺少题干"
        elif normalized in KINDS[:2] and len(opts) < 2:
            message = "选项不足"
        elif normalized in KINDS[:3] or opts:
            message = "请核对选项和答案"
        else:
            message = "请核对题干、题型和字段长度"
        on_invalid(index, kind, message)


def make(
    stem,
    opts,
    answer,
    chapter,
    kind,
    exp,
    stdin="",
    expected="",
    material="",
    directions="",
):
    kind = normalize_kind(kind)
    probe = re.sub(ANSWER_TAIL, "", str(answer).strip())
    if (
        kind == "单选题"
        and opts
        and re.fullmatch(r"[A-H](?:[、,，;；\s]*[A-H])+", probe.upper())
    ):
        kind = "多选题"
    if not kind:
        if opts:
            kind = "多选题" if len(re.findall("[A-H]", probe.upper())) > 1 else "单选题"
        elif probe.upper() in JUDGE_TRUE | JUDGE_FALSE:
            kind = "判断题"
        elif re.search(r"【\s*】|_{3,}|＿{3,}", stem):
            kind = "填空题"
        else:
            kind = "简答题"
    if (
        kind == "简答题"
        and re.fullmatch(r"[A-H]", probe.upper())
        and CHOICE_BLANK.search(stem)
    ):
        raise InvalidQuestions(
            "疑似选择题缺少 A–D 选项。请检查题号与选项格式，或勾选「AI 识别」自动补全选项和公式。"
        )
    return Question(
        stem=stem,
        options=opts,
        chapter=chapter,
        kind=kind,
        answer=answer,
        explanation=exp,
        stdin=stdin,
        expected=expected,
        material=material,
        directions=directions,
    ).model_dump()


CODE_ANSWER = re.compile(
    r"(?m)^[ \t]*(?:\[提示\]|【提示】)?[ \t]*(?:\d+[、.．]\s*)?"
    r"(?:参考(?:程序|代码)|实现代码|[A-Za-z_]\w*类)如下[：:]?[ \t]*$"
    r"|^[ \t]*(?:\[提示\]|【提示】)[：:]?[ \t]*$"
)


def split_written(body, kind, chapter):
    if kind == "编程题":
        marker = CODE_ANSWER.search(body)
        if marker:
            return [body[: marker.start()], body[marker.end() :].strip(" \t\n：:")]
    if kind in KINDS[4:]:
        labeled = re.split(r"(?m)^[ \t]*答[：:]", body, maxsplit=1)
        if len(labeled) == 2:
            return labeled
    if kind == "简答题" and "问答题" in chapter:
        first, _, rest = body.partition("\n")
        if rest.strip() and (
            first.endswith(("?", "？"))
            or first.startswith("简述")
            or rest.lstrip().startswith("<?xml")
        ):
            return [first, rest]
    return [body]


def choice_parts(body):
    start = 0
    for token in CHOICE_TOKEN.finditer(body):
        if token[1] is None:
            yield body[start : token.start()].strip()
            start = token.end()
    yield body[start:].strip()


def inline_answer(stem, kind, answer):
    if kind == "填空题":
        blanks = [m[1].strip() for m in FILL_ANSWER.finditer(stem)]
        if blanks:
            return FILL_ANSWER.sub("（  ）", stem), answer or "；".join(blanks)
    if kind in KINDS[:3]:
        pattern = JUDGE_ANSWER if kind == "判断题" else CHOICE_ANSWER
        # A technical abbreviation in parentheses can precede the real answer.
        matches = list(pattern.finditer(stem))
        if matches:
            marker = matches[-1]
            value = marker[1].upper()
            compact = re.fullmatch(r"[A-H]{2,}", marker[0][1:-1].upper())
            if not compact or (kind != "单选题" and not CHOICE_BLANK.search(stem)):
                stem = stem[: marker.start()] + "（  ）" + stem[marker.end() :]
                answer = answer or value
    return stem, answer


def answer_key(text):
    headings = list(
        re.finditer(
            r"(?m)^[ \t]*(参考答案|答案汇总|答案速查|答案)\s*(?:[:：]\s*)?(?=\d+\s*[.、．:：])",
            text,
        )
    )
    if not headings:
        return text, {}
    marker = headings[-1]
    body, tail = text[: marker.start()], text[marker.end() :]
    if re.search(r"(?:参考|正确)?答案\s*[:：]", tail) or any(
        SECTION_HEADING.match(line) for line in tail.splitlines()
    ):
        return text, {}
    answers = {}
    for line in tail.splitlines():
        fields = re.split(r"(?<!\S)(\d+)\s*[.、．:：]", line)
        for n, value in zip(fields[1::2], fields[2::2]):
            answers[n] = value.strip()
    # A numbered list inside a written answer is not an end-of-paper key.
    numbers = {m[1] for line in body.splitlines() if (m := QUESTION_START.match(line))}
    if not answers or not answers.keys() <= numbers:
        return text, {}
    return body, answers


def group_readings(rows):
    """Group adjacent questions before preview, including very short passages."""

    def context(q):
        if (
            q.get("groupId")
            or not q.get("material")
            or re.search(
                "听力|完形填空|语法填空|七选五|写作|翻译|词汇与语法", q["chapter"]
            )
            or q.get("kind") == "编程题"
        ):
            return None
        return q["chapter"], q.get("directions", ""), q["material"]

    for key, questions in groupby(rows, context):
        if not key:
            continue
        group = list(questions)
        if len(group) > 1:
            group_id = uid()
            for i, q in enumerate(group, 1):
                q.update(groupId=group_id, groupOrder=i)
    return rows


def parse(text, on_invalid=None):
    sections = re.split(r"(?m)^【题组】([^\n]+)\n", text)
    if len(sections) > 1:
        result = parse(sections[0], on_invalid) if sections[0].strip() else []
        for key, part in zip(sections[1::2], sections[2::2]):
            for i, q in enumerate(parse(part, on_invalid), 1):
                result.append(dict(q, groupId=key.strip(), groupOrder=i))
        return result
    if (english := parse_english(text, Question, on_invalid)) is not None:
        return group_readings(english)
    body, answers = answer_key(text)
    assessment = ""
    chapter = ""
    kind = ""
    preamble = []
    blocks = []
    current = None
    headed = False
    material = directions = ""
    collecting = False
    shared_size = 0

    def close():
        nonlocal current, shared_size
        if current is not None:
            shared_size += len(material) + len(directions)
            if shared_size > 3_000_000:
                raise InvalidQuestions("题目材料过长，请拆分上传")
            current.update(material=material, directions=directions)
            blocks.append(current)
            current = None

    for raw in body.strip().splitlines():
        line = raw.rstrip()
        stripped = line.strip()
        if not stripped:
            if current is not None:
                current["lines"].append("")
            continue
        # Normalize before both block detection and answer/explanation splitting.
        if label := BRACKET_LABEL.match(stripped):
            line = stripped = label[1] + "：" + stripped[label.end() :]
        reading = READING_HEADING.fullmatch(stripped)
        if reading or READING_GUIDE.fullmatch(stripped):
            close()
            if reading or not READING_HEADING.fullmatch(chapter):
                chapter = stripped[:80] if reading else "文章阅读"
            kind = material = ""
            directions = "" if reading else stripped
            collecting = headed = True
            continue
        if marker := MATERIAL_LABEL.match(stripped):
            close()
            material = stripped[marker.end() :]
            collecting = True
            continue
        if marker := GUIDE_LABEL.match(stripped):
            close()
            directions = stripped[marker.end() :]
            collecting = collecting and not material
            continue
        match = SECTION_HEADING.match(line)
        part = PART_HEADING.match(line)
        quiz = ASSESSMENT_HEADING.fullmatch(stripped)
        if match or part or quiz or CHAPTER_HEADING.match(line):
            close()
            material = directions = ""
            collecting = False
            if not match:
                assessment = stripped[:80] if quiz else ""
            chapter = assessment or stripped[:80]
            headed = True
            kind = normalize_kind(match[1]) if match else ""
            if part:
                for word in sorted(SECTION_KINDS, key=len, reverse=True):
                    if word in stripped:
                        kind = SECTION_KINDS[word]
                        break
            continue
        match = QUESTION_START.match(line)
        if not match and material:
            match = re.match(r"^\s*[（(](\d{1,4})[）)]\s*", line)
        if match:
            collecting = False
        elif (material or directions) and (marker := PROMPT_LABEL.match(stripped)):
            close()
            collecting = False
            current = {
                "n": str(len(blocks) + 1),
                "delimiter": "",
                "lines": [stripped[marker.end() :]],
                "chapter": chapter,
                "kind": kind,
            }
            continue
        elif collecting:
            material += ("\n" if material else "") + stripped
            continue
        if match and current:
            delimiter = match[0].strip()[-1]
            point = current["delimiter"] not in ")）" and delimiter in ")）"
            sublist = (
                "问答题" in chapter
                and current["delimiter"] == "、"
                and delimiter in ".．"
            )
            if kind in KINDS[4:] and (
                point or sublist or re.match(r"[_＿]{3,}", line[match.end() :])
            ):
                match = None
            elif kind == "编程题" and CODE_ANSWER.fullmatch(stripped):
                match = None
            elif current.get("next_point") == match[1] and not stripped.endswith(
                ("?", "？", "分）", "分)")
            ):
                current["next_point"] = str(int(match[1]) + 1)
                match = None
        if match:
            if not headed and not chapter and preamble:
                chapter = preamble[-1].strip()[:80]
            if (
                current
                and not current["delimiter"]
                and match[1] == "1"
                and not current.get("answered")
                and not current.get("options")
                and not CODE_ANSWER.search("\n".join(current["lines"]))
            ):
                current = None
            close()
            current = {
                "n": match[1],
                "delimiter": match[0].strip()[-1],
                "lines": [
                    PROMPT_LABEL.sub("", line[match.end() :])
                    if material or directions
                    else line[match.end() :]
                ],
                "chapter": chapter,
                "kind": kind,
            }
            continue
        # Word automatic numbering can disappear while the literal B–D survive.
        if kind in KINDS[:2] and current:
            if not OPTION_PREFIX.match(line) and re.match(
                r"^[^\t]+\t[ \t]*B[.．、:]", line
            ):
                line = "A. " + line
            if OPTION_PREFIX.match(line):
                current["options"] = True
            elif (
                current.get("options")
                and CHOICE_ANSWER.search(line)
                and not re.match(r"^(?:(?:参考|正确)?答案|解析|详解)\s*[:：]", stripped)
            ):
                close()
        if current is None and kind:
            current = {
                "n": "1",
                "lines": [],
                "chapter": chapter,
                "kind": kind,
                "delimiter": "",
            }
        if current is not None:
            if re.match(r"^(?:参考|正确)?答案\s*[:：]", stripped):
                current["answered"] = True
                if kind in KINDS[4:]:
                    if re.search(r"[:：]\s*1[.、．]", stripped):
                        current["next_point"] = "2"
                    elif stripped.endswith(("：", ":")):
                        current["next_point"] = "1"
            current["lines"].append(line)
        else:
            preamble.append(line)
    close()
    if not blocks and preamble:
        blocks.append({"n": "1", "lines": preamble, "chapter": chapter, "kind": kind})

    result = []
    for i, item in enumerate(blocks, 1):
        b = "\n".join(item["lines"]).strip()
        m = INLINE_KIND.match(b)
        kind = normalize_kind(m[1]) if m else item["kind"]
        if m:
            b = b[m.end() :]
        detail = re.split(
            r"(?m)(?:^|[\s。；;，,])(?:答案解析|解析|详解)\s*[:：]", b, maxsplit=1
        )
        pair = re.split(
            r"(?m)(?:^|[\s。；;，,])(?:参考|正确)?答案\s*[:：]",
            detail[0],
            maxsplit=1,
        )
        if len(pair) == 1:
            pair = split_written(pair[0], kind, item["chapter"])
        answer = pair[1].strip() if len(pair) > 1 else answers.get(item["n"], "")
        explanation = detail[1].strip() if len(detail) > 1 else ""
        if not answer and explanation:
            found = re.search(
                r"(?:^|[\s。；;，,])(?:参考|正确)?答案\s*[:：]\s*([^\n]+)$",
                explanation,
            )
            if found:
                answer = found[1].strip()
        if not kind or kind in KINDS[:2]:
            stem, *opts = choice_parts(pair[0])
        else:
            stem, opts = pair[0].strip(), []
        stem, answer = inline_answer(stem, kind or ("单选题" if opts else ""), answer)
        if kind == "判断题":
            labels = re.search(
                r"\s+A[.、．)）:：]\s*(正确|错误|对|错)\s+B[.、．)）:：]\s*(正确|错误|对|错)\s*$",
                stem,
            )
            if labels:
                stem = stem[: labels.start()].strip()
                if answer.upper() in ("A", "B"):
                    answer = labels[1 if answer.upper() == "A" else 2]
        fields = {}
        if kind == "编程题":
            parts = re.split(
                r"(?m)^[ \t]*(标准输入|预期输出|期望输出|样例输入|样例输出)[：:]", stem
            )
            stem = parts[0].strip()
            for label, value in zip(parts[1::2], parts[2::2]):
                fields["stdin" if label.endswith("输入") else "expected"] = (
                    value.strip()
                )
        heading = SECTION_HEADING.match(item["chapter"])
        raw_kind = m[1] if m else heading[1] if heading else kind
        if (
            kind == "计算题"
            and len(item["n"]) <= 4
            and not (
                answer or explanation or item.get("material") or item.get("directions")
            )
            and (parts := math_parts(stem))
        ):
            for part in parts:
                append_question(
                    result,
                    on_invalid,
                    i,
                    raw_kind,
                    part,
                    [],
                    "",
                    item["chapter"],
                    "",
                    material=f"原卷第 {item['n']} 题",
                )
            continue
        append_question(
            result,
            on_invalid,
            i,
            raw_kind,
            stem,
            opts,
            answer,
            item["chapter"],
            explanation,
            material=item.get("material", ""),
            directions=item.get("directions", ""),
            **fields,
        )
    return group_readings(result)


# This grammar also supplies the offline reader's Java boundaries. Only
# previews add fences to the source. Saving/restoring never calls this code.
_JAVA_RULES = {
    name: re.compile(pattern)
    for name, pattern in json.loads(
        Path(__file__).with_name("java.json").read_text(encoding="utf-8")
    ).items()
}


def _java_regions(lines):
    """Yield runs of complete top-level declarations, keeping gaps inside a run."""
    start = end = None
    depth = 0
    pending = False
    for i, line in enumerate(lines):
        if not line:
            continue
        if not depth and not pending:
            if _JAVA_RULES["prefix"].match(line):
                if start is None:
                    start = i
                continue
            if not _JAVA_RULES["declaration"].match(line):
                if end is not None:
                    yield start, end
                start = end = None
                continue
            if start is None:
                start = i
            pending = True
        if "{" in line:
            pending = False
        depth += line.count("{") - line.count("}")
        if depth < 0:
            return
        if depth == 0 and not pending and _JAVA_RULES["close"].search(line):
            end = i + 1
    if end is not None:
        yield start, end


def fence_import_code(stem: str) -> str:
    if "\n" not in stem or "```" in stem or "~~~" in stem:
        return stem
    lines = stem.split("\n")
    # Braces in literals/comments must not end a declaration. Retain line
    # indices so the preview can use the original bytes, including indentation.
    masked = _JAVA_RULES["literalOrComment"].sub(
        lambda m: "\n" * m[0].count("\n") if m[0].startswith("/") else "x",
        stem,
    )
    clean = [line.strip() for line in masked.split("\n")]
    jsp = next((i for i, line in enumerate(clean) if line.startswith("<%")), None)
    if jsp is not None:
        end = next(
            (i + 1 for i in range(jsp, len(clean)) if clean[i].endswith("%>")), None
        )
        if not end:
            return stem
        regions = [(jsp, end)]
    else:
        regions = _java_regions(clean)
    result = []
    cursor = 0
    for start, end in regions:
        block = [line for line in clean[start:end] if line]
        statements = sum(line.endswith(";") for line in block)
        java = _JAVA_RULES["java"].search("\n".join(block))
        indented = any(
            line.startswith((" ", "\t")) and line.strip()
            for line in lines[start + 1 : end]
        )
        if len(block) < 3 or not statements:
            continue
        # PDF and Word often flatten indentation. Require strong Java syntax
        # in that case. Keep the stricter test for ambiguous languages.
        if not java and (not indented or statements * 5 < len(block)):
            continue
        language = "jsp" if jsp is not None else "java" if java else ""
        result.extend(lines[cursor:start])
        result.extend([f"```{language}", *lines[start:end], "```"])
        cursor = end
    result.extend(lines[cursor:])
    text = "\n".join(result)
    return text if len(text) <= 12000 else stem


def from_items(items):
    if not isinstance(items, list):
        raise InvalidQuestions("JSON 需为题目数组，或含 questions 字段的对象")
    result = []
    for i, item in enumerate(items, 1):
        if not isinstance(item, dict):
            raise InvalidQuestions(f"第 {i} 题：格式不正确，应为题目对象")
        try:
            result.append(Question(**item).model_dump())
        except ValidationError as error:
            first = error.errors()[0] if error.errors() else {}
            message = str(first.get("msg", "")).removeprefix("Value error, ").strip()
            stem = str(item.get("stem", "")).strip().replace("\n", " ")[:24]
            where = f"第 {i} 题" + (f"「{stem}…」" if stem else "")
            raise InvalidQuestions(f"{where}：{message or '格式不正确'}") from error
        except (TypeError, ValueError) as error:
            raise InvalidQuestions(f"第 {i} 题：{error}") from error
    return group_readings(result)
