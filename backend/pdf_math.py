"""Recover inline equation objects in top-down WPS text PDFs."""

import re
from bisect import bisect_right
from dataclasses import dataclass, field
from itertools import groupby
from typing import NamedTuple

# SymbolMT uses the Adobe Symbol byte values in the Unicode private-use area.
SYMBOLS = str.maketrans(
    {
        "\uf02b": "+",
        "\uf02d": "-",
        "\uf03d": "=",
        "\uf0a2": "'",
        "\uf0ae": r"\to ",
        "\uf0a5": r"\infty ",
        "\uf070": r"\pi ",
        "\uf0d7": r"\cdot ",
        "\uf0f2": r"\int ",
        "\uf0b4": r"\times ",
        "\uf0a3": r"\le ",
        "\uf0b3": r"\ge ",
        "\uf0b9": r"\ne ",
    }
)
FUNCTIONS = re.compile(r"\b(lim|sin|cos|tan|cot|arctan|arcsin|arccos|ln|log|exp)\b")


class Run(NamedTuple):
    x: float
    y: float
    size: float
    text: str


def _row(runs):
    """Join baseline runs, binding adjacent small glyphs as a single script."""
    if not runs:
        return ""
    runs = sorted(runs, key=lambda r: r.x)
    base = max(
        (r for r in runs if r.text != r"\int "), key=lambda r: r.size, default=runs[0]
    )

    def level(r):
        if r.size >= 0.8 * base.size:
            return ""
        return "^" if r.y < base.y else "_"

    # Integral bounds overlap horizontally; collect each level separately.
    out = []
    for small, group in groupby(runs, lambda r: bool(level(r))):
        items = list(group)
        if not small:
            out.extend(r.text for r in items)
            continue
        for script in ("_", "^"):
            value = "".join(r.text for r in items if level(r) == script).strip()
            if value:
                out.append(script + "{" + value + "}")
    return "".join(out).strip()


@dataclass
class Equation:
    center: float
    runs: list[Run] = field(default_factory=list)
    bars: list[tuple[float, float, float]] = field(default_factory=list)
    vertical: float | None = None

    def tex(self):
        runs = self.runs.copy()
        # Reduce inner fractions first; a fraction itself can be an upper
        # bound or an exponent. Its axis sits ~1/4 em above the baseline.
        for left, right, y in sorted(self.bars, key=lambda b: b[1] - b[0]):
            inside = [r for r in runs if left - 0.1 <= r.x < right]
            top = _row([r for r in inside if r.y < y])
            bottom = _row([r for r in inside if r.y > y])
            if top and bottom:
                size = max(r.size for r in inside)
                runs = [r for r in runs if not left - 0.1 <= r.x < right]
                runs.append(
                    Run(left, y + 0.25 * size, size, rf"\frac{{{top}}}{{{bottom}}}")
                )
        if self.vertical is not None:
            left = _row([r for r in runs if r.x < self.vertical])
            right = _row([r for r in runs if r.x > self.vertical])
            if left and right:
                return rf"\left.{left}\right|_{{{right}}}"
        if any(r.text == "\uf0ed" for r in runs):
            rows = [r for r in runs if r.text not in "\uf0ec\uf0ed\uf0ee\uf0ef"]
            top = _row([r for r in rows if r.y < self.center])
            bottom = _row([r for r in rows if r.y >= self.center])
            if top and bottom:
                return r"\begin{cases}" + top + r"\\" + bottom + r"\end{cases}"
        for op in runs:
            if op.text == r"\lim ":
                # A centered subscript may start left of the limit operator.
                lower = {
                    r
                    for r in runs
                    if r.y > op.y + 0.25 * op.size
                    and op.x - 0.5 * op.size < r.x < op.x + 1.6 * op.size
                    and r.size < 0.8 * op.size
                }
                if lower:
                    runs = [r for r in runs if r not in lower and r != op]
                    runs.append(op._replace(text=rf"\lim_{{{_row(lower)}}}"))
                break
        return _row(runs)


def _lines(parts):
    lines = []
    labels = []
    baseline = None
    body_size = 0
    for part in parts:
        if isinstance(part, Equation):
            if not part.runs:
                continue
            value = part.tex()
            size = max(r.size for r in part.runs)
            y = part.center + size * 0.3
            if re.fullmatch(r"\d+[.．]", value):
                baseline = None
            elif not re.fullmatch(r"\(\d+\)", value):
                value = "$" + value + "$"
        else:
            _, y, size, value = part
            body_size = size
        if (
            baseline is not None
            and (y < baseline - size or (labels and size > 1.3 * body_size))
            and re.fullmatch(r"\$[a-zA-Z]\$", value)
        ):
            labels.append(y)
            continue
        if baseline is None or abs(y - baseline) > 0.75 * size:
            lines.append((y, size, []))
            baseline = y
        elif (
            value.isdecimal()
            and y < baseline - 0.35 * size
            and lines[-1][2]
            and re.fullmatch(r"[A-Za-z]+", lines[-1][2][-1])
        ):
            value = value.translate(str.maketrans("0123456789", "⁰¹²³⁴⁵⁶⁷⁸⁹"))
        lines[-1][2].append(value)
    # Floating drawing labels are emitted after the body, not as part of
    # the last problem. Keep the existing image warning at the drawing gap.
    labels.sort()
    result = []
    for i, (y, size, values) in enumerate(lines):
        if (
            i
            and y - lines[i - 1][0] > 3 * size
            and bisect_right(labels, lines[i - 1][0]) < bisect_right(labels, y)
        ):
            result.append("[pic]")
        result.append("".join(values))
    return "\n".join(result)


def page_text(page, layout):
    """Use the normal pypdf path unless the page has clipped Symbol equations."""
    mode = "layout" if layout else "plain"
    resources = page.get("/Resources")
    fonts = resources.get_object().get("/Font") if resources else None
    if not fonts or not any(
        "SymbolMT" in str(f.get_object().get("/BaseFont"))
        for f in fonts.get_object().values()
    ):
        return page.extract_text(extraction_mode=mode) or ""

    parts = []
    stack = []
    equation = rect = point = None
    has_symbols = False
    unsupported = False
    width = float(page.mediabox.width)

    def before(op, args, cm, tm):
        nonlocal equation, rect, point, unsupported
        if op == b"q":
            stack.append(equation)
        elif op == b"Q":
            equation = stack.pop() if stack else None
        elif op == b"re" and len(args) == 4:
            rect = args
        elif op in (b"W", b"W*") and rect is not None:
            _, y, w, h = rect
            if cm[3] < 0 and 0 < w < width * 0.9 and h > 0:
                equation = Equation(y + h / 2)
                parts.append(equation)
            rect = None
        elif op == b"m" and len(args) == 2:
            point = args
        elif op == b"l" and point and equation and len(args) == 2:
            x, y = point
            if len(equation.bars) >= 32:
                unsupported = True
            elif args[1] == y and args[0] > x:
                equation.bars.append((x, args[0], y))
            elif args[0] == x:
                equation.vertical = x
            point = None

    def text(value, cm, tm, font, size):
        nonlocal has_symbols, unsupported
        value = value.strip()
        if not value:
            return
        if equation:
            if len(equation.runs) >= 512 or re.search(r"[\u4e00-\u9fff]", value):
                unsupported = True
                return
            translated = value.translate(SYMBOLS)
            has_symbols |= value != translated
            if translated == value:
                translated = FUNCTIONS.sub(r"\\\1 ", value)
            equation.runs.append(Run(tm[4], tm[5], abs(tm[0] * size), translated))
        else:
            parts.append(Run(tm[4], tm[5], abs(tm[0] * size), value))

    plain = page.extract_text(visitor_operand_before=before, visitor_text=text) or ""
    if (
        has_symbols
        and not unsupported
        and re.search(r"计算题|解答题|求极限|积分|方程|求导|函数|无穷小", plain)
    ):
        return _lines(parts)
    return (page.extract_text(extraction_mode="layout") or "") if layout else plain
