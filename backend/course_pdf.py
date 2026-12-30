"""Measure the supplement once, then draw it with resolved contents and page numbers."""

import re
from collections import Counter
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from fpdf import FPDF
from fpdf.enums import TextMode

from .course_files import sources

FONTS = Path(__file__).with_name("fonts")
INK = (25, 33, 36)
TEAL = (15, 118, 110)
GRAY = (83, 97, 102)
RULE = (202, 212, 213)
PAPER = (255, 255, 255)
MARGIN = 48
TOP = 62
MATH = {
    "times": "×",
    "cdot": "·",
    "div": "÷",
    "pm": "±",
    "to": "→",
    "rightarrow": "→",
    "infty": "∞",
    "sum": "∑",
    "int": "∫",
    "partial": "∂",
    "le": "≤",
    "leq": "≤",
    "ge": "≥",
    "geq": "≥",
    "ne": "≠",
    "neq": "≠",
    "approx": "≈",
    "in": "∈",
    "ldots": "…",
    "cdots": "…",
    "sqrt": "√",
    "left": "",
    "right": "",
    "quad": " ",
    "qquad": "  ",
    "alpha": "α",
    "beta": "β",
    "gamma": "γ",
    "delta": "δ",
    "theta": "θ",
    "lambda": "λ",
    "mu": "μ",
    "pi": "π",
    "sigma": "σ",
    "omega": "ω",
    "Delta": "Δ",
    "Sigma": "Σ",
    "Omega": "Ω",
}


def formula(value):
    value = re.sub(r"\\(?:text|mathrm|mathbf|mathit)\{([^{}]*)\}", r"\1", value)
    for _ in range(4):
        value = re.sub(
            r"\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}", r"(\1)/(\2)", value
        )
        value = re.sub(r"\\sqrt\s*\{([^{}]*)\}", r"√(\1)", value)
    value = re.sub(r"\\([a-zA-Z]+)", lambda match: MATH.get(match[1], match[1]), value)
    return re.sub(r"\\[,;! ]", " ", value).replace("{", "(").replace("}", ")")


def prose(value):
    value = re.sub(r"^\s{0,3}(?:#{1,6}|>)\s+", "", value)
    value = re.sub(r"^\s{0,3}[-*+]\s+", "• ", value)
    value = re.sub(r"(\*\*|__|~~)(\S.*?)(?<!\s)\1", r"\2", value)
    value = re.sub(r"(?<!\w)\*([^*\s][^*]*?)\*(?!\w)", r"\1", value)
    value = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"\1 (\2)", value)
    value = re.sub(r"(\${1,2})([^$]+)\1", lambda match: formula(match[2]), value)
    value = re.sub(r"\\[\[(](.*?)\\[\])]", lambda match: formula(match[1]), value)
    if re.search(
        r"\\(?:[dt]?frac|sqrt|sum|int|lim|left|right|times|pi|infty|leq|geq)\b", value
    ):
        value = formula(value)
    return value


def paragraphs(value, preformatted=False):
    fence = None
    display_math = False
    for line in (
        value.replace("\r\n", "\n").replace("\r", "\n").expandtabs(4).split("\n")
    ):
        marker = line.strip()[:3]
        if not preformatted and marker in ("```", "~~~") and fence in (None, marker):
            fence = None if fence else marker
            continue
        code = preformatted or bool(fence) or line.startswith("    ")
        if not code and line.strip() in ("$$", r"\[", r"\]"):
            display_math = not display_math
            continue
        if display_math and not code:
            yield formula(line), False
            continue
        if not code:
            parts = re.split(r"(`[^`]+`)", line)
            line = "".join(
                part[1:-1] if index % 2 else prose(part)
                for index, part in enumerate(parts)
            )
        yield line, code


@dataclass(slots=True)
class Row:
    role: str
    height: int
    text: str = ""
    size: float = 10.5
    label: str = ""
    right: str = ""
    code: bool = False


class Supplement:
    def __init__(self):
        self.pdf = FPDF(unit="pt", format="A4")
        self.pdf.set_auto_page_break(False)
        self.pdf.set_lang("zh-CN")
        self.pdf.set_author("DPFE")
        self.pdf.add_font("sans", fname=FONTS / "DPFESans.woff")
        self.sans = self.pdf.fonts["sans"]
        self.width = self.pdf.w - 2 * MARGIN
        self.capacity = self.pdf.h - TOP - 55
        self.pages = [[]]
        self.remaining = self.capacity
        self.starts = {}

    def supported(self, value):
        result = []
        for char in value:
            point = ord(char)
            if char in "\ufe0e\ufe0f\u200d\u200b\ufeff":
                continue
            if point in self.sans.cmap:
                result.append(char)
            elif 0x1F000 <= point <= 0x1FAFF:
                result.append("[表情]")
            else:
                result.append(f"[U+{point:04X}]")
        return "".join(result)

    def heading(self, value):
        return self.supported(prose(" ".join(value.split())))

    def measure(self, text, size, code=False):
        return (
            sum(
                500 if code and char.isascii() else self.sans.cw[ord(char)]
                for char in text
            )
            * size
            / 1000
        )

    def wrap(self, value, size, width, code=False):
        line = ""
        used = 0
        for token in re.findall(r"[a-zA-Z0-9_]+|.", value):
            advance = self.measure(token, size, code)
            if used + advance > width and advance <= width and line:
                if (
                    not code
                    and token in "，。、：；！？）】》,.:;!?)]"
                    and len(line) > 1
                    and not line[-1].isascii()
                ):
                    yield line[:-1]
                    line = line[-1]
                else:
                    yield line if code else line.rstrip()
                    line = ""
                used = self.measure(line, size, code)
                if not code and token == " ":
                    continue
            if advance > width:
                for char in token:
                    step = self.measure(char, size, code)
                    if used + step > width:
                        yield line
                        line, used = "", 0
                    line += char
                    used += step
            else:
                line += token
                used += advance
        if line or not value:
            yield line

    def block(self, role, value, label="", inset=0, size=10.5, leading=16, pre=False):
        for paragraph, code in paragraphs(value, pre):
            font_size = 9.5 if code else size
            for line in self.wrap(
                self.supported(paragraph), font_size, self.width - inset - 5, code
            ):
                yield Row(role, leading, line, font_size, label, code=code)
                label = ""

    def question(self, number, question):
        yield Row("badge", 29, self.heading(question["kind"]), label=str(number))
        for key, label in (("directions", "作答说明"), ("material", "材料")):
            if question.get(key):
                yield from self.block("context", question[key], label, 66, 10, 18)
                yield Row("space", 5)
        yield from self.block("stem", question["stem"], size=11, leading=17)
        options = [
            list(self.block("option", option, letter, 29))
            for letter, option in zip("ABCDEFGH", question.get("options", []))
        ]
        if options:
            yield Row("space", 5)
            if all(
                len(rows) == 1
                and not rows[0].code
                and self.measure(rows[0].text, 10.5) <= self.width / 2 - 40
                for rows in options
            ):
                for index in range(0, len(options), 2):
                    row = options[index][0]
                    if index + 1 < len(options):
                        row.right = options[index + 1][0].text
                    yield row
            else:
                for rows in options:
                    yield from rows
        for key, label in (("stdin", "标准输入"), ("expected", "预期输出")):
            if question.get(key):
                yield from self.block("context", question[key], label, 66, pre=True)
        yield Row("space", 6)
        yield from self.block(
            "answer", question.get("answer") or "待补充", "答案", 47, leading=20
        )
        yield Row("analysis", 5)
        yield from self.block(
            "analysis", question.get("explanation") or "待补充", "解析", 47, 10
        )
        yield Row("analysis", 5)
        if question.get("pitfall"):
            yield from self.block("pitfall", question["pitfall"], "易错点", 47, 10, 19)
        answer, explanation = sources(question)
        yield from self.block(
            "source",
            f"来源：答案 · {answer}；解析 · {explanation}",
            size=8.5,
            leading=18,
        )

    def new_page(self):
        self.pages.append([])
        self.remaining = self.capacity

    def place(self, rows, chapter=""):
        height = sum(row.height for row in rows)
        if height > self.remaining and self.pages[-1]:
            self.new_page()
            if rows[0].role == "divider":
                rows = rows[1:]
        if chapter:
            self.starts.setdefault(chapter, len(self.pages))
        start = 0
        while start < len(rows):
            end = start
            room = self.remaining
            while end < len(rows) and rows[end].height <= room:
                room -= rows[end].height
                end += 1
            if end < len(rows):
                end = min(end, len(rows) - 3)
                for cut in range(end, max(start + 2, end - 6), -1):
                    if (
                        rows[cut - 1].text
                        and rows[cut].text
                        and rows[cut - 1].role not in ("badge", "chapter")
                        and not (rows[cut].role == rows[cut + 1].role == "source")
                    ):
                        end = cut
                        break
            self.pages[-1].extend(rows[start:end])
            self.remaining -= sum(row.height for row in rows[start:end])
            start = end
            if start < len(rows):
                self.new_page()

    def layout(self, body):
        questions = body["questions"]
        self.title = self.heading(body["name"])
        self.pdf.set_title(self.title + " · AI 补充版")
        chapters = [self.heading(question.get("chapter", "")) for question in questions]
        if not set(chapters) - {"", "综合练习"}:
            chapters = [""] * len(questions)
        names = list(dict.fromkeys(filter(None, chapters)))
        counts = Counter(self.heading(question["kind"]) for question in questions)
        self.place(
            [
                Row(
                    "brand",
                    51 if names else 36,
                    "DPFE    /    AI 补充版",
                    right="生成日期   " + date.today().isoformat(),
                )
            ]
        )
        for line in self.wrap(self.title, 26, self.width):
            self.place([Row("title", 36, line, 26)])
        if body.get("description"):
            self.place([Row("space", 8)])
            for row in self.block("description", body["description"], leading=17):
                self.place([row])
        stats = f"共 {len(questions)} 题    /    {len(names)} 个章节    /    {len(counts)} 种题型"
        distribution = "     ".join(f"{kind} {count}" for kind, count in counts.items())
        self.place(
            [
                Row("space", 17),
                Row("stats", 32, stats, 12),
                *self.block("counts", distribution, inset=14, size=10, leading=21),
                Row("space", 22),
            ]
        )
        for index, name in enumerate(names, 1):
            rows = [
                Row("contents", 28, line)
                for line in self.wrap(name, 10.5, self.width - 90)
            ]
            rows[0].label = f"{index:02d}"
            rows[0].right = name
            if index == 1:
                rows.insert(0, Row("toc", 35, "目录", 16))
            self.place(rows)
        if names:
            self.new_page()
        for number, (question, chapter) in enumerate(zip(questions, chapters), 1):
            rows = [Row("divider", 19)] if self.pages[-1] else []
            if chapter and (number == 1 or chapter != chapters[number - 2]):
                rows.extend(
                    Row("chapter", 25, line, 15)
                    for line in self.wrap(chapter, 15, self.width - 17)
                )
                rows.append(Row("space", 9))
            rows.extend(self.question(number, question))
            self.place(rows, chapter)

    def text(self, left, baseline, text, size, color=INK, bold=False, code=False):
        if not text:
            return
        if code:
            if "mono" not in self.pdf.fonts:
                self.pdf.add_font("mono", fname=FONTS / "DPFECode.woff")
            for part in re.findall(r"[ -~]+|[^ -~]+", text):
                self.pdf.set_font("mono" if part.isascii() else "sans", size=size)
                self.pdf.set_text_color(*color)
                self.pdf.text(left, baseline, part)
                left += self.measure(part, size, True)
            return
        self.pdf.set_font("sans", size=size)
        self.pdf.set_text_color(*color)
        if bold:
            with self.pdf.local_context(
                text_mode=TextMode.FILL_STROKE,
                line_width=size * 0.027,
                draw_color=color,
            ):
                self.pdf.text(left, baseline, text)
        else:
            self.pdf.text(left, baseline, text)

    def rule(self, top):
        self.pdf.set_line_width(0.5)
        self.pdf.set_draw_color(*RULE)
        self.pdf.line(MARGIN, top, MARGIN + self.width, top)

    def box(self, left, top, width, height, color, radius=0):
        self.pdf.set_fill_color(*color)
        self.pdf.rect(
            left,
            top,
            width,
            height,
            "F",
            round_corners=bool(radius),
            corner_radius=radius,
        )

    def draw(self, row, top):
        role, size = row.role, row.size
        base = top + row.height / 2 + size * 0.36
        left, right = MARGIN, MARGIN + self.width
        color, bold = INK, False
        if role == "space":
            return
        if role == "divider":
            self.rule(top + 8)
            return
        if role == "brand":
            self.box(left, top - 6, self.width, 3, TEAL)
            self.text(left, base, row.text, size, TEAL, True)
            self.text(right - self.measure(row.right, 9), base, row.right, 9, GRAY)
            return
        elif role in ("title", "toc"):
            bold = True
        elif role in ("stats", "counts"):
            self.box(left, top, self.width, row.height, (239, 246, 245))
            left += 13
            color, bold = (TEAL, True) if role == "stats" else (GRAY, False)
        elif role == "contents":
            if row.label:
                self.rule(top)
                self.text(left, base, row.label, 9, TEAL, True)
            self.text(left + 42, base, row.text, size)
            if row.right:
                page = str(self.starts[row.right])
                self.text(right - self.measure(page, 10), base, page, 10, INK, True)
            return
        elif role == "chapter":
            self.box(left, top + 2, 4, row.height - 4, TEAL)
            left += 14
            bold = True
        elif role == "badge":
            badge = max(29, self.measure(row.label, 10) + 14)
            self.box(left, top + 3, badge, 20, TEAL, 9.5)
            self.text(
                left + (badge - self.measure(row.label, 10)) / 2,
                top + 16.5,
                row.label,
                10,
                PAPER,
                True,
            )
            left += badge + 7
            self.box(
                left, top + 4, self.measure(row.text, 9) + 16, 18, (236, 240, 240), 4
            )
            self.text(left + 8, top + 16.5, row.text, 9, GRAY, True)
            return
        elif role == "option":
            self.text(left + 7, base, row.label, 10, TEAL, True)
            self.text(left + 29, base, row.text, size, code=row.code)
            if row.right:
                column = left + self.width / 2
                self.text(column + 7, base, chr(ord(row.label) + 1), 10, TEAL, True)
                self.text(column + 29, base, row.right, size)
            return
        elif role in ("context", "analysis", "answer", "pitfall"):
            if role == "analysis":
                self.box(left, top, self.width, row.height, (240, 247, 246))
                self.box(left, top, 2, row.height, TEAL)
            elif role == "context":
                self.box(left, top, self.width, row.height, (244, 245, 246))
            self.text(
                left + 9, base, row.label, 9, GRAY if role == "context" else TEAL, True
            )
            left += 66 if role == "context" else 47
            bold = role == "answer"
        elif role in ("description", "source"):
            color = GRAY
        self.text(left, base, row.text, size, color, bold, row.code)

    def output(self):
        header = next(self.wrap(self.title, 9, self.width - 85), "")
        if header != self.title:
            header += "…"
        for number, rows in enumerate(self.pages, 1):
            self.pdf.add_page()
            if number > 1:
                self.text(MARGIN, 36, header, 9, GRAY)
                self.text(MARGIN + self.width - 48, 36, "AI 补充版", 9, TEAL)
                self.rule(46)
            top = TOP
            for row in rows:
                self.draw(row, top)
                top += row.height
            self.rule(self.pdf.h - 45)
            footer = f"第 {number} / {len(self.pages)} 页"
            self.text(
                (self.pdf.w - self.measure(footer, 9)) / 2,
                self.pdf.h - 27,
                footer,
                9,
                GRAY,
            )
        return bytes(self.pdf.output())


def render_pdf(body):
    document = Supplement()
    document.layout(body)
    return document.output()
