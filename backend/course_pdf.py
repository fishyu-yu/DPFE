"""Measure the supplement once, then draw it with resolved contents and page numbers."""

import re
from collections import Counter
from dataclasses import dataclass, replace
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
GREEK = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega".split()
SYMBOLS = dict(zip(GREEK, "αβγδεζηθικλμνξοπρστυφχψω", strict=True))
SYMBOLS.update({name.title(): char.upper() for name, char in SYMBOLS.items()})
for names, glyphs in (
    ("varepsilon varphi vartheta varrho varpi varsigma varkappa", "ϵϕϑϱϖςϰ"),
    (
        "times cdot div pm mp le leq ge geq ne neq approx sim simeq equiv propto",
        "×·÷±∓≤≤≥≥≠≠≈∼≃≡∝",
    ),
    (
        "to rightarrow longrightarrow leftarrow gets leftrightarrow Rightarrow Longrightarrow implies Leftarrow Leftrightarrow iff mapsto uparrow downarrow rightleftharpoons",
        "→→⟶←←↔⇒⟹⇒⇐⇔⇔↦↑↓⇌",
    ),
    (
        "forall exists nexists neg lnot wedge land vee lor cup cap subset subseteq nsubset nsubseteq supset supseteq in notin ni emptyset varnothing setminus",
        "∀∃∄¬¬∧∧∨∨∪∩⊂⊆⊄⊈⊃⊇∈∉∋∅∅∖",
    ),
    (
        "perp parallel angle triangle degree circ prime dots ldots cdots vdots ddots",
        "⊥∥∠△°∘′……⋯⋮⋱",
    ),
    ("infty partial nabla sum prod int iint iiint oint bigcup bigcap", "∞∂∇∑∏∫∬∭∮⋃⋂"),
    (
        "lbrace rbrace lvert rvert vert lVert rVert Vert langle rangle lfloor rfloor lceil rceil",
        "{}|||‖‖‖⟨⟩⌊⌋⌈⌉",
    ),
    (
        "because therefore cdotp colon ast star oplus otimes hbar ell Re Im",
        "∵∴·:∗⋆⊕⊗ℏℓℜℑ",
    ),
):
    SYMBOLS.update(zip(names.split(), glyphs, strict=True))
FUNCTIONS = set(
    "sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh ln log lg exp lim max min sup inf det gcd deg".split()
)
SPACES = {
    ",": 1 / 6,
    ":": 2 / 9,
    ";": 5 / 18,
    "!": -1 / 6,
    " ": 0.33,
    "quad": 1,
    "qquad": 2,
    "enspace": 0.5,
}
OPERATORS = "=<>→←⇒⇔⇌≈∼≡∝≤≥≠∈∉⊂⊆⊄∪∩∥⊥±∓×÷·+−"
SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱᵃᵇᶜᵈᵉᶠᵍʰʲᵏˡᵐᵒᵖʳˢᵗᵘᵛʷˣʸᶻ"
SUB = "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₔₕₖₗₘₙₚₛₜᵢⱼᵣᵤᵥᵦᵧᵨᵩᵪ"
SCRIPT = str.maketrans(
    SUP + SUB,
    "0123456789+-=()niabcdefghjklmoprstuvwxyz0123456789+-=()aeoxəhklmnpstijruvβγρφχ",
)
TOKEN = re.compile(r"\\(?:begin|end)\s*\{[^{}]*\}|\\[a-zA-Z]+|\\.|\s+|.", re.S)


@dataclass(slots=True)
class Box:
    width: float = 0
    up: float = 0
    down: float = 0
    text: str = ""
    size: float = 0
    font: str = "sans"
    parts: tuple = ()
    lines: tuple = ()
    stretch: float = 1
    style: str = ""

    @property
    def height(self):
        return self.up + self.down

    def plain(self):
        return self.text or "".join(box.plain() for _, _, box in self.parts)


def compose(width, parts, lines=()):
    parts = tuple(parts)
    return Box(
        width,
        max((box.up - offset for _, offset, box in parts), default=0),
        max((box.down + offset for _, offset, box in parts), default=0),
        parts=parts,
        lines=lines,
    )


def sequence(boxes):
    cursor, parts = 0, []
    for box in boxes:
        parts.append((cursor, 0, box))
        cursor += box.width
    return compose(cursor, parts)


def text_line(boxes):
    merged = []
    for box in boxes:
        if merged and box.text and merged[-1].text and box.font == merged[-1].font:
            previous = merged[-1]
            previous.text += box.text
            previous.width += box.width
        else:
            merged.append(box)
    return sequence(merged)


def scaled(box, factor):
    return replace(
        box,
        width=box.width * factor,
        up=box.up * factor,
        down=box.down * factor,
        size=box.size * factor,
        parts=tuple(
            (left * factor, base * factor, scaled(child, factor))
            for left, base, child in box.parts
        ),
        lines=tuple(tuple(value * factor for value in line) for line in box.lines),
    )


def fraction(top, bottom, size):
    width = max(top.width, bottom.width) + 0.36 * size
    axis = -0.34 * size
    return compose(
        width,
        [
            ((width - top.width) / 2, axis - top.down - 0.11 * size, top),
            ((width - bottom.width) / 2, axis + bottom.up + 0.11 * size, bottom),
        ],
        ((0.05 * size, axis, width - 0.05 * size, axis, 0.055 * size),),
    )


def scripts(base, upper, lower, size, limits):
    parts = [(0, 0, base)]
    width = max(upper.width, lower.width)
    if limits:
        width = max(width, base.width)
        parts = [((width - base.width) / 2, 0, base)]
        if upper.width:
            parts.append(((width - upper.width) / 2, -base.up - upper.down, upper))
        if lower.width:
            parts.append(((width - lower.width) / 2, base.down + lower.up, lower))
    else:
        if base.text in ("∫", "∬", "∭", "∮"):
            base = replace(base, width=base.width + 0.12 * size)
        if upper.width:
            parts.append(
                (
                    base.width,
                    -max(0.45 * size, base.up - 0.4 * size, upper.down + 0.24 * size),
                    upper,
                )
            )
        if lower.width:
            parts.append(
                (
                    base.width,
                    max(
                        0.25 * size,
                        base.down + 0.05 * size,
                        lower.up - 0.14 * size if upper.width else 0,
                    ),
                    lower,
                )
            )
        width += base.width
    return compose(width + 0.09 * size, parts)


def accent(base, name, size):
    width = max(base.width, size * 0.46)
    center = width / 2
    top = -base.up - 0.06 * size
    points = [(0, top), (width, top)]
    if name in ("hat", "widehat"):
        points = [(0, top), (center, top - 0.16 * size), (width, top)]
    elif name == "dot":
        points = [(center - 0.04 * size, top), (center + 0.04 * size, top)]
    elif name in ("vec", "overrightarrow"):
        tip = width - 0.21 * size
        points = [
            (0, top),
            (width, top),
            (tip, top - 0.12 * size),
            (width, top),
            (tip, top + 0.12 * size),
        ]
    lines = tuple(
        (*start, *end, size * (0.12 if name == "dot" else 0.055))
        for start, end in zip(points, points[1:])
    )
    return Box(
        width,
        base.up + 0.27 * size,
        base.down,
        parts=(((width - base.width) / 2, 0, base),),
        lines=lines,
    )


def chemistry(source):
    source = (
        source.replace("<=>", "⇌")
        .replace("<->", "↔")
        .replace("->", "→")
        .replace("<-", "←")
    )
    source = re.sub(r"\s+\^(?=\s|$)", "↑", source)
    source = re.sub(r"\s+v(?=\s|$)", "↓", source)
    source = re.sub(r"\^(\d*[+-])", r"^{\1}", source)
    source = re.sub(r"(?<=[A-Za-z)])(\d+)", r"_{\1}", source)
    return re.sub(r"(?<=[a-zA-Z}])([+-])(?=\s|$)", r"^{\1}", source)


class Formula:
    def __init__(self, document, source):
        self.document = document
        source = re.sub(
            rf"[{SUP}]+|[{SUB}]+",
            lambda match: (
                ("^" if match[0][0] in SUP else "_")
                + "{"
                + match[0].translate(SCRIPT)
                + "}"
            ),
            source,
        )
        source = re.sub(
            r"\\ce\{((?:[^{}]|\{[^{}]*\})*)\}",
            lambda match: r"\mathrm{" + chemistry(match[1]) + "}",
            source,
        )
        self.tokens = TOKEN.findall(source)
        self.index = 0
        self.style = ""

    def peek(self):
        return self.tokens[self.index] if self.index < len(self.tokens) else ""

    def take(self):
        token = self.peek()
        self.index += 1
        return token

    def skip(self):
        while self.peek().isspace():
            self.take()

    def glyph(self, value, size):
        if (
            self.style in ("mathbb", "mathcal")
            and len(value) == 1
            and value.isascii()
            and value.isalpha()
        ):
            if self.style == "mathbb":
                value = dict(zip("CHNPQRZ", "ℂℍℕℙℚℝℤ")).get(
                    value,
                    chr(0x1D538 + ord(value) - 65 - (6 if value.islower() else 0)),
                )
            else:
                value = dict(zip("BEFHILMRego", "ℬℰℱℋℐℒℳℛℯℊℴ")).get(
                    value,
                    chr(0x1D49C + ord(value) - 65 - (6 if value.islower() else 0)),
                )
        return self.document.glyph(value, size, "math", self.style)

    def argument(self, size):
        self.skip()
        if self.peek() in ("", "}", r"\\", "&"):
            return Box()
        return self.atom(self.take(), size)

    def group(self, size, stop):
        body = sequence(self.parse(size, (stop,)))
        if self.peek() == stop:
            self.take()
        return body

    def delimiter(self, char, body, size):
        if char in ("", "."):
            return Box()
        char = SYMBOLS.get(char.lstrip("\\"), char.lstrip("\\"))
        if len(char) != 1:
            return Box()
        height = max(size, body.height / 0.88)
        glyph = self.glyph(char, height)
        glyph.stretch = min(1, size * 1.5 / height)
        glyph.width *= glyph.stretch
        return compose(
            glyph.width, [(0, (body.down - body.up) / 2 + 0.275 * height, glyph)]
        )

    def enclose(self, body, left, right, size):
        return sequence(
            [self.delimiter(left, body, size), body, self.delimiter(right, body, size)]
        )

    def radical(self, body, index, size):
        height = max(size, (body.height + 0.1 * size) / 0.85)
        root = self.glyph("√", height)
        root.stretch = min(1, 1.4 * size / height)
        root.width *= root.stretch
        offset = max(0, index.width - 0.2 * size)
        start = offset + root.width
        width = start + body.width + 0.14 * size
        top = -body.up - 0.1 * size
        parts = [(offset, top + 0.85 * height, root), (start + 0.06 * size, 0, body)]
        if index.width:
            parts.append((0, top + 0.33 * height, index))
        return compose(
            width,
            parts,
            (
                (
                    start - 0.04 * size,
                    top + 0.026 * size,
                    width,
                    top + 0.026 * size,
                    0.055 * size,
                ),
            ),
        )

    def grid(self, name, size):
        rows = [[]]
        while self.peek():
            rows[-1].append(sequence(self.parse(size, ("&", r"\\"))))
            separator = self.take()
            if separator.startswith(r"\end") or not separator:
                break
            if separator == r"\\":
                self.skip()
                if self.peek() == "[":
                    self.group_after_open(size)
                rows.append([])
        widths = {}
        for row in rows:
            for column, cell in enumerate(row):
                widths[column] = max(widths.get(column, 0), cell.width)
        parts, top = [], 0
        aligned = name in ("aligned", "align", "align*", "split")
        gap = size * (0.18 if aligned else 0.9)
        for row in rows:
            if not row:
                continue
            baseline = top + max(cell.up for cell in row)
            cursor = 0.16 * size
            for column, cell in enumerate(row):
                free = widths[column] - cell.width
                offset = (
                    (free if column % 2 == 0 else 0)
                    if aligned
                    else (0 if name == "cases" else free / 2)
                )
                parts.append((cursor + offset, baseline, cell))
                cursor += widths[column] + gap
            top = baseline + max(cell.down for cell in row) + 0.32 * size
        width = sum(widths.values()) + gap * max(0, len(widths) - 1) + 0.32 * size
        center = top / 2 + 0.16 * size
        body = compose(
            width, ((left, base - center, cell) for left, base, cell in parts)
        )
        left, right = {
            "cases": ("{", ""),
            "pmatrix": "()",
            "bmatrix": "[]",
            "vmatrix": "||",
            "Bmatrix": "{}",
        }.get(name, ("", ""))
        return self.enclose(body, left, right, size)

    def group_after_open(self, size):
        self.take()
        return self.group(size, "]")

    def atom(self, token, size):
        if token == "{":
            return self.group(size, "}")
        if token.startswith(r"\begin") and "{" in token:
            return self.grid(token.split("{")[1][:-1], size)
        name = token[1:] if token.startswith("\\") else ""
        if name in ("frac", "dfrac", "tfrac"):
            small = size * {"frac": 0.88, "dfrac": 1, "tfrac": 0.76}[name]
            return fraction(self.argument(small), self.argument(small), size)
        if name == "sqrt" or token in ("√", "∛", "∜"):
            self.skip()
            index = self.glyph({"∛": "3", "∜": "4"}.get(token, ""), size * 0.57)
            if self.peek() == "[":
                index = self.group_after_open(size * 0.57)
            if not name and self.peek() == "(":
                self.take()
                body = self.enclose(self.group(size, ")"), "(", ")", size)
            elif not name and self.peek().isdigit():
                digits = []
                while self.peek().isdigit():
                    digits.append(self.take())
                body = self.glyph("".join(digits), size)
            else:
                body = self.argument(size)
            return self.radical(body, index, size)
        if name == "left":
            self.skip()
            left = self.take()
            body = self.group(size, r"\right")
            self.skip()
            return self.enclose(body, left, self.take(), size)
        if name in (
            "vec",
            "overrightarrow",
            "hat",
            "widehat",
            "bar",
            "overline",
            "dot",
        ):
            return accent(self.argument(size), name, size)
        if name in (
            "mathrm",
            "mathbf",
            "mathit",
            "mathbb",
            "mathcal",
            "text",
            "operatorname",
            "ce",
            "mathsf",
        ):
            old, self.style = self.style, name
            body = self.argument(size)
            self.style = old
            return body
        if name == "pmod":
            return sequence(
                [self.glyph(" (mod ", size), self.argument(size), self.glyph(")", size)]
            )
        if name in SPACES:
            return Box(size * SPACES[name])
        if name in FUNCTIONS:
            return self.glyph(name, size)
        if name in (
            "limits",
            "nolimits",
            "displaystyle",
            "textstyle",
            "scriptstyle",
            "right",
            "big",
            "Big",
            "bigg",
            "Bigg",
        ):
            return Box()
        if token.startswith("\\"):
            if name in SYMBOLS:
                token = SYMBOLS[name]
            elif name in ("%", "$", "{", "}", "#", "&", "_", "|"):
                return self.glyph(name, size)
            elif name == "\\":
                return Box(0.5 * size)
            else:
                self.skip()
                return (
                    self.argument(size)
                    if self.peek() == "{"
                    else self.glyph("（未识别符号）", size)
                )
        if token in ("}", "&"):
            return Box()
        if token == "-" and self.style != "text":
            token = "−"
        if token == "'":
            token = "′"
        if token in ("∫", "∬", "∭", "∮", "∑", "∏", "⋃", "⋂"):
            size *= 1.42
        return self.glyph(token, size)

    def parse(self, size, stops=()):
        boxes = []
        while self.peek() and self.peek() not in stops:
            if self.peek().startswith(r"\end{"):
                if stops:
                    break
                self.take()
                continue
            token = self.take()
            if token.isspace():
                if self.style == "text":
                    boxes.append(Box(0.3 * size))
                continue
            if token in ("^", "_"):
                self.index -= 1
                base = Box()
            else:
                base = self.atom(token, size)
            symbol = SYMBOLS.get(token[1:], token) if token.startswith("\\") else token
            limits = symbol in ("∑", "∏", "⋃", "⋂") or token[1:] == "lim"
            if self.style != "text":
                self.skip()
            if self.peek() in (r"\limits", r"\nolimits"):
                limits = self.take() == r"\limits"
            upper, lower = Box(), Box()
            while self.peek() in ("^", "_"):
                marker = self.take()
                script = self.argument(size * 0.7)
                if marker == "^":
                    upper = script
                else:
                    lower = script
                if self.style != "text":
                    self.skip()
            if upper.width or lower.width:
                base = scripts(base, upper, lower, size, limits)
            if symbol in OPERATORS or token == "-":
                space = Box(0.14 * size) if boxes and self.style != "text" else Box()
                base = sequence([space, base, space])
            elif token[1:] in FUNCTIONS or symbol in (
                "∫",
                "∬",
                "∭",
                "∮",
                "∑",
                "∏",
                ",",
                "∀",
                "∃",
            ):
                base = sequence([base, Box(0.17 * size)])
            elif (
                token == "d"
                and self.peek() in ("x", "y", "t", "u", "r", "z")
                and boxes
                and (boxes[-1].text or boxes[-1].parts)
            ):
                base = sequence([Box(0.16 * size), base])
            boxes.append(base)
        return boxes


DELIMITED = re.compile(
    r"(?P<code>`+)(?P<literal>[^`\n]*)(?P=code)|(?P<url>https?://[^\s，。；、）]+)"
    r"|(?P<display>\$\$(?:\\.|[^$\\])*?\$\$|\\\[.*?\\\])"
    r"|(?P<inline>(?<!\\)\$(?:\\.|[^$\\\n])+?\$|\\\(.*?\\\))"
    r"|(?P<environment>\\begin\{(?P<env>[a-zA-Z*]+)\}.*?\\end\{(?P=env)\})",
    re.S,
)
BARE = re.compile(
    r"\\[A-Za-z]+|\\[%${},;! ]|[√∛∜"
    + SUP
    + SUB
    + r"]|(?<![a-zA-Z0-9_])(?:[a-zA-Zα-ωΑ-Ω0-9]|lim|log|sin|cos|tan|[∑∫∏∮])(?:\^|_(?=\{|[a-zA-Z0-9](?![a-zA-Z0-9_.])))|(?<=[)\]}|])[_^]"
)
PROTECTED = re.compile(
    r"(?:[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+|[a-zA-Z][a-zA-Z0-9]+_[a-zA-Z0-9_]+|[a-zA-Z]_[a-zA-Z0-9]{2,})$"
)
BOUNDARY = re.compile(
    r"[\u3400-\u9fff，。：？！；、（）【】]+|\s+|\\[{} ]|[{}]|\\(?:left|right)\b"
)


def bare_parts(text):
    start, depth = 0, 0
    for boundary in BOUNDARY.finditer(text):
        token = boundary[0]
        if token in ("{", r"\left"):
            depth += 1
        elif token in ("}", r"\right"):
            depth = max(0, depth - 1)
        elif not depth and not token.startswith("\\"):
            part = text[start : boundary.start()]
            if token.isspace() and re.search(
                r"\\(?:[dt]?frac|sqrt|text|mathrm|ce|vec|hat|bar|overline|mathbb|mathcal)$|[\^_]$|\\[dt]?frac(?:\s*\w|\{[^{}]*\})$",
                part,
            ):
                continue
            if part:
                yield classify(part), part
            yield "text", token
            start = boundary.end()
    if start < len(text):
        part = text[start:]
        yield classify(part), part


def classify(part):
    if PROTECTED.fullmatch(part) and not part.startswith(("lim_", "log_")):
        return "text"
    return "math" if BARE.search(part) else "text"


def prose(value):
    value = re.sub(
        r"(?<![a-zA-Z0-9_])(__)(\S.*?)(?<!\s)\1(?![a-zA-Z0-9_])", r"\2", value
    )
    value = re.sub(r"(\*\*|~~)(\S.*?)(?<!\s)\1", r"\2", value)
    return re.sub(r"(?<!\w)\*([^*\s][^*]*?)\*(?!\w)", r"\1", value)


def rich_lines(value):
    value = re.sub(r"^ {0,3}(?:#{1,6}|>)\s+", "", value)
    value = re.sub(r"^ {0,3}[-*+]\s+", "• ", value)
    value = re.sub(
        r"`[^`]*`|\[([^\]\n]+)\]\((https?://[^)]+)\)",
        lambda match: f"{match[1]} ({match[2]})" if match[1] else match[0],
        value,
    )
    position, line = 0, []
    for match in DELIMITED.finditer(value):
        before = value[position : match.start()]
        position = match.end()
        for marker in ("**", "~~", "__", "*"):
            if before.endswith(marker) and value.startswith(marker, position):
                before = before[: -len(marker)]
                position += len(marker)
                break
        line.extend(bare_parts(prose(before)))
        if match["display"]:
            if line:
                yield line, False
            yield [("math", match[0][2:-2])], True
            line = []
        elif match["code"]:
            line.append(("code", match["literal"]))
        elif match["url"]:
            line.append(("text", match[0]))
        elif match["environment"]:
            line.append(("math", match[0]))
        else:
            trim = 1 if match[0].startswith("$") else 2
            line.append(("math", match[0][trim:-trim]))
    line.extend(bare_parts(prose(value[position:])))
    if line or not position:
        yield line, False


def paragraphs(value, preformatted=False):
    fence, closing, pending = None, None, []
    for line in (
        value.replace("\r\n", "\n").replace("\r", "\n").expandtabs(4).split("\n")
    ):
        marker = line.strip()[:3]
        if not preformatted and marker in ("```", "~~~") and fence in (None, marker):
            fence = None if fence else marker
            continue
        if preformatted or fence or (not closing and line.startswith("    ")):
            yield [("code", line)], False
            continue
        if closing:
            pending.append(line)
            if closing not in line:
                continue
            line = " ".join(pending)
            closing, pending = None, []
        elif opening := re.search(
            r"\$\$|\\\[|\\begin\{[A-Za-z*]+\}", re.sub(r"`[^`]*`", "", line)
        ):
            end = {"$$": "$$", r"\[": r"\]"}.get(
                opening[0], opening[0].replace("begin", "end")
            )
            if end not in line[line.find(opening[0]) + len(opening[0]) :]:
                pending, closing = [line], end
                continue
        if re.fullmatch(r"\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*", line):
            continue
        if (
            line.strip().startswith("|")
            and line.strip().endswith("|")
            and line.count("|") > 2
        ):
            line = re.sub(
                r"`[^`]*`|\$[^$]*\$|\s*\|\s*",
                lambda match: match[0] if match[0].startswith(("`", "$")) else "      ",
                line.strip()[1:-1].strip(),
            )
        yield from rich_lines(line)
    for line in pending:
        yield from rich_lines(line)


@dataclass(slots=True)
class Row:
    role: str
    height: float
    text: str | Box = ""
    size: float = 10.5
    label: str = ""
    right: str | Box = ""
    code: bool = False
    display: bool = False


class Supplement:
    def __init__(self):
        self.pdf = FPDF(unit="pt", format="A4")
        self.pdf.set_auto_page_break(False)
        self.pdf.set_lang("zh-CN")
        self.pdf.set_author("DPFE")
        self.pdf.add_font("sans", fname=FONTS / "DPFESans.woff")
        self.pdf.add_font("math", fname=FONTS / "NotoSansMath-Regular.woff")
        self.sans = self.pdf.fonts["sans"]
        self.width = self.pdf.w - 2 * MARGIN
        self.capacity = self.pdf.h - TOP - 55
        self.pages = [[]]
        self.remaining = self.capacity
        self.starts = {}

    def measure(self, text, size):
        if isinstance(text, Box):
            return text.width
        return sum(self.sans.cw[ord(char)] for char in text) * size / 1000

    def glyph(self, text, size, font="sans", style=""):
        if not text:
            return Box()
        if font == "mono" and text.isascii():
            return Box(
                len(text) * 0.5 * size, 0.85 * size, 0.23 * size, text, size, font
            )
        if font == "mono":
            font = "sans"
        if not all(ord(char) in self.pdf.fonts[font].cmap for char in text):
            if len(text) > 1:
                return sequence(self.glyph(char, size, font, style) for char in text)
            if text in "\ufe0e\ufe0f\u200d\u200b\ufeff":
                return Box()
            font = "math" if font == "sans" else "sans"
            if ord(text) not in self.pdf.fonts[font].cmap:
                font = "sans"
                text = "[表情]" if 0x1F000 <= ord(text) <= 0x1FAFF else "（生僻字符）"
        width = sum(self.pdf.fonts[font].cw[ord(char)] for char in text) * size / 1000
        if font == "math":
            up = 0.89 if text in ("∫", "∬", "∭", "∮", "√") else 0.76
            down = 0.25 if text in ("∫", "∬", "∭", "∮", "∑", "∏") else 0.21
        else:
            up, down = 0.86, 0.23
        return Box(width, up * size, down * size, text, size, font, style=style)

    def math_boxes(self, source, size, width):
        try:
            atoms = Formula(self, source).parse(size)
        except RecursionError:
            yield self.glyph("（公式嵌套过深）", size)
            return
        remaining = sum(atom.width for atom in atoms)
        line, used = [], 0
        for atom in atoms:
            if line and (
                used + atom.width > width
                or (
                    used + remaining > width
                    and used > 0.6 * width
                    and atom.plain() in OPERATORS
                )
            ):
                yield sequence(line)
                line, used = [], 0
            remaining -= atom.width
            factor = min(
                1,
                width / max(1, atom.width),
                (self.capacity / 2 - 10) / max(1, atom.height),
            )
            if factor < 1:
                atom = scaled(atom, factor)
            line.append(atom)
            used += atom.width
        if line:
            yield sequence(line)

    def tokens(self, parts, size, width):
        for kind, value in parts:
            if kind == "math":
                yield from self.math_boxes(value, size, width)
                continue
            font = "mono" if kind == "code" else "sans"
            for token in re.findall(r"[a-zA-Z0-9_]+|.", value):
                box = self.glyph(token, size, font)
                if box.width > width:
                    for char in token:
                        yield self.glyph(char, size, font)
                else:
                    yield box

    def wrap(self, parts, size, width):
        line, used = [], 0
        for token in self.tokens(parts, size, width):
            if line and used + token.width > width:
                carry = []
                if (
                    token.text
                    and token.text in "，。、：；！？）】》,.:;!?)]"
                    and len(line) > 1
                    and line[-1].width + token.width <= width
                    and not line[-1].text.isascii()
                ):
                    carry = [line.pop()]
                yield text_line(line)
                line = carry
                used = sum(box.width for box in carry)
                if token.text == " " and token.font != "mono":
                    continue
            line.append(token)
            used += token.width
        yield text_line(line)

    def block(self, role, value, label="", inset=0, size=10.5, leading=16, pre=False):
        width = self.width - inset - 5
        for parts, display in paragraphs(value, pre):
            code = bool(parts) and all(kind == "code" for kind, _ in parts)
            font_size = 9.5 if code else size * (1.09 if display else 1)
            for line in self.wrap(parts, font_size, width):
                height = max(leading, line.height + (12 if display else 4))
                if display:
                    line = compose(width, [((width - line.width) / 2, 0, line)])
                yield Row(
                    role, height, line, font_size, label, code=code, display=display
                )
                label = ""

    def question(self, number, question):
        yield from self.block("badge", question["kind"], str(number), 75, 9, 29)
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
                        row.height = max(
                            row.height,
                            options[index + 1][0].height,
                            max(row.text.up, row.right.up)
                            + max(row.text.down, row.right.down)
                            + 4,
                        )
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
                end = max(start + 1, min(end, len(rows) - 3))
                for cut in range(end, max(start + 2, end - 6), -1):
                    if (
                        rows[cut - 1].text
                        and rows[cut].text
                        and rows[cut - 1].role not in ("badge", "chapter")
                        and not (
                            rows[cut].role == "source"
                            and cut + 1 < len(rows)
                            and rows[cut + 1].role == "source"
                        )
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
        self.title = " ".join(body["name"].split())
        titles = list(self.block("title", self.title, size=26, leading=36))
        self.pdf.set_title("".join(row.text.plain() for row in titles) + " · AI 补充版")
        chapters = [
            " ".join(question.get("chapter", "").split()) for question in questions
        ]
        if not set(chapters) - {"", "综合练习"}:
            chapters = [""] * len(questions)
        names = list(dict.fromkeys(filter(None, chapters)))
        counts = Counter(question["kind"] for question in questions)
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
        for row in titles:
            self.place([row])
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
            rows = list(self.block("contents", name, inset=85, leading=28)) or [
                Row("contents", 28)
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
                    self.block("chapter", chapter, inset=12, size=15, leading=25)
                )
                rows.append(Row("space", 9))
            rows.extend(self.question(number, question))
            self.place(rows, chapter)

    def text(self, left, baseline, text, size, color=INK, bold=False):
        if not text:
            return
        font = "sans"
        if isinstance(text, Box):
            for offset, shift, part in text.parts:
                self.text(left + offset, baseline + shift, part, part.size, color, bold)
            for start, top, end, bottom, weight in text.lines:
                self.pdf.set_draw_color(*color)
                self.pdf.set_line_width(weight)
                self.pdf.line(
                    left + start, baseline + top, left + end, baseline + bottom
                )
            if not text.text:
                return
            if text.stretch != 1:
                self.pdf.set_stretching(text.stretch * 100)
            font, size, style, stretch, text = (
                text.font,
                text.size,
                text.style,
                text.stretch,
                text.text,
            )
            bold = style == "mathbf" or (bold and font == "sans")
        else:
            style, stretch = "", 1
        if font == "mono" and font not in self.pdf.fonts:
            self.pdf.add_font("mono", fname=FONTS / "DPFECode.woff")
        self.pdf.set_font(font, size=size)
        self.pdf.set_text_color(*color)
        if style == "mathit":
            with self.pdf.skew(ax=12, x=left, y=baseline):
                self.pdf.text(left, baseline, text)
        elif bold:
            with self.pdf.local_context(
                text_mode=TextMode.FILL_STROKE,
                line_width=size * 0.027,
                draw_color=color,
            ):
                self.pdf.text(left, baseline, text)
        else:
            self.pdf.text(left, baseline, text)
        if stretch != 1:
            self.pdf.set_stretching(100)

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
        if isinstance(row.text, Box):
            up, down = row.text.up, row.text.down
            if isinstance(row.right, Box):
                up, down = max(up, row.right.up), max(down, row.right.down)
            base = top + (row.height + up - down) / 2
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
                left,
                top + 4,
                self.measure(row.text, 9) + 16,
                row.height - 10,
                (236, 240, 240),
                4,
            )
            self.text(left + 8, base - 1, row.text, 9, GRAY, True)
            return
        elif role == "option":
            self.text(left + 7, base, row.label, 10, TEAL, True)
            self.text(left + 29, base, row.text, size)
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
        self.text(left, base, row.text, size, color, bold)

    def output(self):
        headers = list(self.block("header", self.title, inset=80, size=9))
        header = headers[0].text if headers else Box()
        if len(headers) > 1:
            header = sequence([header, self.glyph("…", 9)])
        if header.height > 26:
            header = scaled(header, 26 / header.height)
        for number, rows in enumerate(self.pages, 1):
            self.pdf.add_page()
            if number > 1:
                self.text(MARGIN, min(36, 43 - header.down), header, 9, GRAY)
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
