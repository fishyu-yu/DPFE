"""Recognize English exam sections before applying generic numbered-list rules."""

import re
from collections import Counter
from secrets import token_hex

TOPICS = {
    "写作": r"writing|composition|书面表达|英语写作|写作",
    "阅读理解": r"reading(?: comprehension)?|阅读理解|任务型阅读|七选五",
    "语法填空": r"grammatical cloze|grammar (?:fill(?:ing)?|cloze)|fill in the blanks|语法填空|短文填空",
    "完形填空": r"cloze(?: test)?|完形填空|选词填空",
    "词汇与语法": r"vocabulary(?: (?:&|and) (?:structure|grammar))?|grammar(?: and vocabulary)?|multiple choice|单项填空|词汇与语法|语法选择|语法与词汇",
    "翻译": r"translation(?:s)?|英译汉|汉译英|翻译(?:题)?|中译英|英译中",
    "听力": r"listening(?: comprehension)?|听力(?:理解)?",
}
PREFIX = re.compile(
    r"^(?:(Part|Section|Task)\s*[A-Z0-9Ⅰ-Ⅻ]+\b|第[一二三四五六七八九十\d]+部分|[一二三四五六七八九十]+[、.．])\s*[.:：、-]?\s*",
    re.I,
)
PASSAGE = re.compile(
    r"^(?:passage|text|dialogue|conversation|短文|对话)\s*([A-Z]|\d+|one|two|three|four|five|[一二三四五])[:：.]?$",
    re.I,
)
READING_GUIDE = re.compile(
    r"^(?:[（(]?[一二三四五六七八九十]+[、.．）)]\s*)?请?阅读(?:下面|以下|下列|下文|下篇|这篇|短文|文章)(?:的)?(?:短文|文章|文字|材料|选文|文段|语段|文言文)?(?:[，,。；：:\s].{0,80}|$)"
)
LETTER = re.compile(r"^(?:[A-H]|[(（][A-H][)）])$")
READ_PASSAGE = re.compile(
    r"^(?:(?:directions?|instructions?)\s*[:：]\s*)?(?:read the (?:following )?(?:passage|text|article)s?\b|questions?\s+\d+\s*(?:to|[-–—])\s*\d+\s+are based on the following (?:passage|text)\b)",
    re.I,
)
NUMBER = re.compile(
    r"^(?:Q(?:uestion)?\s*)?[(（]?(\d{1,4})[.)）、．:：]\s*(?!\d)", re.I
)
OPTION = re.compile(r"(?<!\S)(?:[(（\[]([A-H])[)）\]]|([A-H])[.．、)）:：])\s*")
GAP = re.compile(
    r"(?<!_)_+\s*[(（]?(\d{1,4})[.)）．]?\s*_*|[(（](\d{1,4})[)）]\s*_*|\b(\d{1,4})[.．]?\s*_{2,}"
)
KEY = re.compile(
    r"^(?:answer key|answers|参考答案|答案汇总|答案)\s*[:：]?\s*(?=\d|$)", re.I
)
INLINE = re.compile(r"^(?:answer|答案|参考答案)\s*[:：]\s*(.+)$", re.I)
SCRIPT = re.compile(
    r"^(?:listening script|transcript|script|听力原文|听力材料)\s*[:：]?\s*", re.I
)
DIRECTIONS = re.compile(
    r"^(?:directions?|instructions?|作答说明|答题要求|答题说明)\s*[:：]", re.I
)


def heading(line):
    if len(line) > 160:
        return ""
    title = PREFIX.sub("", line)
    title = re.split(r"[(（]|(?<!\s)\s+\d+\s*(?:points|分)", title, 1)[0].strip(" :：.")
    for name, pattern in TOPICS.items():
        if re.fullmatch(pattern, title, re.I):
            return name
    return ""


def is_english(lines):
    for i, line in enumerate(lines[:12]):
        # A Chinese reading heading can introduce either language.
        topic = heading(line)
        if (topic == "阅读理解" and "阅读理解" in line) or READING_GUIDE.fullmatch(
            line
        ):
            for following in lines[i + 1 :]:
                if (
                    DIRECTIONS.match(following)
                    or LETTER.match(following)
                    or READING_GUIDE.fullmatch(following)
                ):
                    continue
                return bool(
                    PASSAGE.match(following)
                    or re.search("[A-Za-z]{2,}", following)
                    and not re.search(r"[\u4e00-\u9fff]{2,}", following)
                )
            return False
        if topic or PASSAGE.match(line) or READ_PASSAGE.match(line):
            return True
        if NUMBER.match(line):
            break
    return False


def english_chunks(text):
    """Keep a complete reading or cloze section together for AI extraction."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not is_english(lines):
        return None
    for i, line in enumerate(lines):
        if KEY.match(line):
            if len("\n".join(lines[i:])) > 4000:
                raise ValueError("卷末答案超过 4000 字符，请分批上传对应题目和答案")
            return [text]
    if len(text) <= 12000:
        return [text]
    chunks = []
    start = 0
    seen = False
    for i, line in enumerate(lines):
        if heading(line):
            if seen and not heading(lines[i - 1]):
                chunks.append("\n".join(lines[start:i]))
                start = i
            seen = True
    chunks.append("\n".join(lines[start:]))
    return chunks


def sections(lines):
    topic = parent = label = ""
    body = []
    directions = []
    for line in lines:
        name = heading(line)
        prefix = PREFIX.match(line)
        instruction = READ_PASSAGE.match(line) or READING_GUIDE.fullmatch(line)
        if instruction and (not topic or topic == "阅读理解"):
            if body and not DIRECTIONS.match(body[-1]):
                yield topic, label, body
                label = ""
                body = []
            topic = parent = "阅读理解"
            directions = [line if DIRECTIONS.match(line) else "Directions: " + line]
            body.extend(directions)
            continue
        passage = PASSAGE.fullmatch(line) or (
            topic == "阅读理解" and LETTER.match(line)
        )
        if passage and not topic:
            name = "阅读理解"
        if name or (topic and (passage or (prefix and not line[prefix.end() :]))):
            if body and topic:
                if (
                    passage
                    and topic == "阅读理解"
                    and not PASSAGE.match(label)
                    and not LETTER.match(label)
                    and not any(NUMBER.match(s) or OPTION.match(s) for s in body)
                ):
                    # Section-wide instructions preceding the first lettered passage.
                    directions = ["\n".join(body)]
                    if not DIRECTIONS.match(directions[0]):
                        directions[0] = "Directions: " + directions[0]
                else:
                    yield topic, label, body
            if name:
                if not prefix or (prefix[1] or "").lower() != "section":
                    parent = name
                topic = name
                directions = []
            elif not passage:
                topic = parent
                directions = []
            label = line if passage or prefix or line in ("七选五", "选词填空") else ""
            body = directions.copy()
        elif topic:
            if DIRECTIONS.match(line):
                directions = [line]
            body.append(line)
    if topic and body:
        yield topic, label, body


def split_options(text):
    markers = list(OPTION.finditer(text))
    if not markers:
        return text, []
    stem = text[: markers[0].start()].strip()
    options = []
    for i, m in enumerate(markers):
        letter = m[1] or m[2]
        if i == 0 and letter == "B" and stem:
            # Word automatic numbering sometimes drops just the A marker.
            options.append(stem)
            stem = ""
        if ord(letter) != 65 + len(options):
            return text, []
        end = markers[i + 1].start() if i + 1 < len(markers) else len(text)
        options.append(text[m.end() : end].strip())
    return stem, options


def blocks(lines):
    start = 0
    for i, line in enumerate(lines):
        if match := INLINE.match(line):
            group = list(option_blocks(lines[start:i]))
            for j, (prompt, opts) in enumerate(group):
                yield prompt, opts, match[1] if j == len(group) - 1 else ""
            start = i + 1
    for prompt, opts in option_blocks(lines[start:]):
        yield prompt, opts, ""


def option_blocks(lines):
    """Separate prompts from option runs, including unlabeled prompts."""
    pending = []
    i = 0
    while i < len(lines):
        line = lines[i]
        m = NUMBER.match(line)
        content = line[m.end() :] if m else line
        marker = OPTION.search(content)
        if (
            not marker
            and i + 1 < len(lines)
            and re.match(r"^B[.．、)）]", lines[i + 1])
        ):
            content = "A. " + content
            marker = OPTION.match(content)
        if not marker:
            if m and pending and NUMBER.match(pending[0]):
                yield pending, []
                pending = []
            pending.append(line)
            i += 1
            continue
        run = [content]
        i += 1
        while (
            i < len(lines)
            and (opt := OPTION.match(lines[i]))
            and (opt[1] or opt[2]) != "A"
        ):
            run.append(lines[i])
            i += 1
        stem, opts = split_options("\n".join(run))
        if m or stem:
            pending.append((m[0] if m else "") + stem)
        yield pending, opts
        pending = []
    if pending:
        yield pending, []


def questions(topic, label, lines):
    chapter = "英语 · " + topic
    if label:
        chapter += " · " + label[:50]
    instructions = []
    for line in lines:
        if not DIRECTIONS.match(line):
            break
        instructions.append(line)
    lines = lines[len(instructions) :]
    directions = "\n".join(instructions)
    if topic == "写作":
        situation = ""
        if lines and re.match(
            r"^(?:situation|background|情景|背景)[:：]", lines[0], re.I
        ):
            parts = re.split(
                r"(?<=[.!?。])\s+(?=(?:write|compose|draft)\b)",
                lines[0],
                maxsplit=1,
                flags=re.I,
            )
            if len(parts) > 1 or len(lines) > 1 or directions:
                situation = parts[0]
                lines = parts[1:] + lines[1:]
        # A writing prompt can consist entirely of a Directions paragraph.
        yield (
            "",
            dict(
                chapter=chapter,
                kind="论述题",
                stem="\n".join(lines) or DIRECTIONS.sub("", directions),
                material=situation,
                directions=directions if lines else "",
            ),
        )
        return
    if not lines:
        return
    material = []
    if topic in ("完形填空", "语法填空") or "七选五" in label:
        start = next(
            (
                i
                for i, s in enumerate(lines)
                if NUMBER.match(s)
                and (
                    OPTION.search(s)
                    or (i + 1 < len(lines) and OPTION.match(lines[i + 1]))
                )
            ),
            len(lines),
        )
        bank = []
        if start == len(lines):
            bank_start = next((i for i, s in enumerate(lines) if OPTION.match(s)), None)
            if bank_start is not None:
                _, bank = split_options("\n".join(lines[bank_start:]))
                if len(bank) >= 2:
                    start = bank_start
        passage = "\n".join(lines[:start])
        gaps = list(dict.fromkeys(m[1] or m[2] or m[3] for m in GAP.finditer(passage)))
        if gaps:
            choices = {}
            for prompt, opts, answer in blocks(lines[start:]):
                if prompt and (num := NUMBER.match(prompt[0])):
                    choices[num[1]] = opts, answer
            for n in gaps:
                opts, answer = choices.get(n, (bank, ""))
                yield (
                    n,
                    dict(
                        chapter=chapter,
                        kind="单选题" if opts else "填空题",
                        options=opts,
                        answer=answer,
                        stem=f"第 {n} 空",
                        material=passage,
                        directions=directions,
                    ),
                )
            return
    if topic == "听力":
        script = next((i for i, s in enumerate(lines) if SCRIPT.match(s)), None)
        if script is not None:
            end = next(
                (i for i in range(script + 1, len(lines)) if NUMBER.match(lines[i])),
                len(lines),
            )
            material = [SCRIPT.sub("", lines[script]), *lines[script + 1 : end]]
            lines = lines[:script] + lines[end:]
    first = next((i for i, s in enumerate(lines) if NUMBER.match(s)), None)
    if (
        first
        and not material
        # An author's initial such as "A. Green" is not a set of options.
        and sum(len(OPTION.findall(s)) for s in lines[:first]) < 2
    ):
        material, lines = lines[:first], lines[first:]
    if topic == "听力":
        material = [s for s in material if s]
    for prompt, opts, answer in blocks(lines):
        if (
            topic in ("阅读理解", "听力")
            and len(prompt) > 1
            and not NUMBER.match(prompt[0])
            and not material
        ):
            # Preserve wrapped question lines even when Word dropped the number.
            split = next(
                (
                    i
                    for i in range(len(prompt) - 1, 0, -1)
                    if prompt[i][0].isupper()
                    and re.match(
                        r"^(?:what|which|how|when|where|why|who|according to|based on|in the passage|the (?:author|word|writer))\b",
                        prompt[i],
                        re.I,
                    )
                ),
                len(prompt) - 1,
            )
            if opts or prompt[-1].endswith(("?", "？")):
                material.extend(prompt[:split])
                prompt = prompt[split:]
        stem = "\n".join(prompt)
        m = NUMBER.match(stem)
        if not stem and not opts:
            continue
        kind = "单选题" if opts else "填空题" if "__" in stem else "简答题"
        if not opts and re.search(
            r"true\s*(?:or|/)\s*false|判断正误", " ".join([*instructions, stem]), re.I
        ):
            kind = "判断题"
        if topic == "听力":
            stem = stem.strip() or "听录音，选择答案"
        yield (
            m[1] if m else "",
            dict(
                chapter=chapter,
                kind=kind,
                stem=stem,
                options=opts,
                answer=answer,
                directions=directions,
                material="\n".join(material),
            ),
        )


def parse_english(text, question, on_invalid):
    lines = [s.strip() for s in text.splitlines() if s.strip()]
    if not is_english(lines):
        return None
    answers = {}
    for i, line in enumerate(lines):
        if KEY.match(line):
            tail = "\n".join([KEY.sub("", line), *lines[i + 1 :]])
            parts = re.split(r"(?<!\S)(\d{1,4})\s*[.、．:：)）]\s*", tail)
            answers = {n: v.strip() for n, v in zip(parts[1::2], parts[2::2])}
            lines = lines[:i]
            break
    footer = next(
        (
            i
            for i, s in enumerate(lines)
            if re.fullmatch("-{8,}", s)
            and i + 1 < len(lines)
            and "命题人" in lines[i + 1]
        ),
        len(lines),
    )
    items = []
    number = size = 0
    for topic, label, body in sections(lines[:footer]):
        start = len(items)
        for n, fields in questions(topic, label, body):
            if topic != "写作":
                number = int(n) if n else number + 1
                n = str(number)
            items.append((n, fields))
            size += (
                len(fields.get("material", ""))
                + len(fields.get("directions", ""))
                + len(fields["stem"])
            )
            if size > 3_000_000 or len(items) > 20000:
                raise ValueError("英语题目过多，请拆分上传")
        if topic == "阅读理解" and "七选五" not in label and len(items) - start > 1:
            group_id = token_hex(8)
            for order, (_, fields) in enumerate(items[start:], 1):
                if fields["material"]:
                    fields.update(groupId=group_id, groupOrder=order)
    counts = Counter(n for n, _ in items)
    rows = []
    for i, (n, fields) in enumerate(items, 1):
        answer = fields.pop("answer", "") or (
            answers.get(n, "") if counts[n] == 1 else ""
        )
        if fields["kind"] == "单选题" and re.fullmatch(r"[A-H]{2,8}", answer, re.I):
            fields["kind"] = "多选题"
        try:
            rows.append(question(**fields, answer=answer).model_dump())
        except ValueError:
            if on_invalid is None:
                raise
            on_invalid(i, fields["kind"], "请核对英语题干、材料、选项和答案")
    return rows if items else None
