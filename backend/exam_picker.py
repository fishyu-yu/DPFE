import asyncio
import json
import time
import unicodedata
from heapq import nlargest
from collections import Counter, defaultdict
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field, model_validator

from . import events, grading

Quantity = Annotated[int, Field(ge=0, le=200)]


class Config(BaseModel):
    rev: int
    minutes: int = Field(ge=1, le=240)
    kinds: dict[str, Quantity] = Field(max_length=20)
    points: dict[str, Annotated[int, Field(ge=1, le=100)]] = Field(max_length=20)
    levels: tuple[Quantity, Quantity, Quantity]
    chapters: list[str] = Field(default_factory=list, max_length=50)
    topics: list[str] = Field(default_factory=list, max_length=50)
    subject: str = ""
    days: int = Field(default=7, ge=0, le=365)
    strategy: Literal["auto", "weak", "breadth"] = "weak"
    exclude: list[str] = Field(default_factory=list, max_length=200)
    keep: list[str] = Field(default_factory=list, max_length=200)

    @model_validator(mode="after")
    def quotas(self):
        if (
            not 1 <= sum(self.levels) == sum(self.kinds.values()) <= 200
            or not self.kinds.keys() <= self.points.keys()
        ):
            raise ValueError("题型与难度总量须相同")
        return self


def prepare(conn, user, bank, config):
    if bank["rev"] != config.rev:
        raise HTTPException(409, "题库已更新，请重新组卷")
    body = json.loads(bank["body"])
    cutoff = int(time.time() * 1000) - config.days * 86400000
    attempts = {
        row[0]: row[1:]
        for row in conn.execute(
            "SELECT question,max(at),count(ok),sum(ok) FROM attempts WHERE user=? AND course=? GROUP BY question",
            (user["id"], bank["id"]),
        )
    }
    marks = json.loads(user["state"]).get("marks", {})
    groups = defaultdict(list)
    blocked = set(config.exclude)
    weak = set()
    for item in body["questions"]:
        key = item["id"]
        group = item.get("groupId")
        groups[("group", group) if group and group != "-" else ("item", key)].append(
            item
        )
        mark = marks.get(key, {})
        at, tries, correct = attempts.get(key, (0, 0, 0))
        item["tags"] = [
            topic
            for topic, source in item.get("tags", {}).items()
            if source != "pending"
        ]
        item["difficulty"] = item.get("difficulty", 3)
        item["level"] = (
            0 if item["difficulty"] < 3 else 1 if item["difficulty"] == 3 else 2
        )
        item["weak"] = bool(
            mark.get("review")
            or mark.get("ok") is False
            or (tries and correct / tries < 0.7)
        )
        if item["weak"]:
            weak.update(item["tags"] or [item["chapter"]])
        mastered = not mark.get("review") and (
            mark.get("ok") is True or (tries >= 2 and correct == tries)
        )
        if (
            mastered
            or (config.days and max(at, mark.get("at", 0)) >= cutoff)
            or (
                config.subject
                and config.subject != events.subject_for(item, body["name"])
            )
            or (config.chapters and item["chapter"] not in config.chapters)
            or (config.topics and not set(item["tags"]).intersection(config.topics))
            or not config.kinds.get(item["kind"])
        ):
            blocked.add(key)
    units = []
    for group in groups.values():
        if any(item["id"] in blocked for item in group):
            continue
        signatures = {
            "".join(
                unicodedata.normalize("NFKC", item.get("material", "") + item["stem"])
                .casefold()
                .split()
            )
            for item in group
        }
        if len(signatures) != len(group):
            continue
        counts = Counter()
        coverage = set()
        for item in group:
            counts[item["kind"]] += 1
            counts[item["level"]] += 1
            coverage.add(("章节", item["chapter"]))
            coverage.update(("知识点", tag) for tag in item["tags"])
            item["weak"] |= bool(weak.intersection(item["tags"] or [item["chapter"]]))
        units.append((group, counts, coverage, signatures))
    return units


def choose(units, config, strategy):
    quotas = {**config.kinds, **dict(enumerate(config.levels))}
    targets = {("章节", name) for name in config.chapters} | {
        ("知识点", key) for key in config.topics
    }
    pinned = set(config.keep)
    best, best_rank = [], (-1, -1)
    budget = 120000
    visited = set()

    def search(selected, left, covered, used, keep):
        nonlocal best, best_rank, budget
        state = frozenset(selected)
        if state in visited:
            return False
        visited.add(state)
        count = sum(config.levels) - sum(left[level] for level in range(3))
        rank = (count, len(targets & covered))
        if not keep and rank > best_rank:
            best, best_rank = selected, rank
        if count == sum(config.levels):
            return not keep and targets <= covered
        candidates = []
        for index, (group, counts, coverage, signatures) in enumerate(units):
            if used & signatures or any(
                left[key] < value for key, value in counts.items()
            ):
                continue
            if keep and not any(item["id"] in keep for item in group):
                continue
            breadth = len(coverage - covered)
            weakness = sum(item["weak"] for item in group)
            weight = (weakness, breadth) if strategy == "weak" else (breadth, weakness)
            candidates.append((len((targets - covered) & coverage), weight, -index))
        budget -= len(units)
        candidates = nlargest(24 if budget > 0 else 1, candidates)
        for _, _, negative in candidates:
            index = -negative
            group, counts, coverage, signatures = units[index]
            remaining = left.copy()
            for key, value in counts.items():
                remaining[key] -= value
            if search(
                [*selected, index],
                remaining,
                covered | coverage,
                used | signatures,
                keep.difference(item["id"] for item in group),
            ):
                return True
            if budget <= 0:
                break
        return False

    search([], quotas, set(), set(), pinned)
    items, covered = [], set()
    for index in best:
        group, counts, coverage, _ = units[index]
        items.extend(group)
        covered.update(coverage)
        for key, value in counts.items():
            quotas[key] -= value
    missing = [
        f"{('易', '中', '难')[key] if isinstance(key, int) else key}缺 {value} 题"
        for key, value in quotas.items()
        if value
    ]
    missing.extend(
        f"未覆盖{kind}：{value}" for kind, value in sorted(targets - covered)
    )
    if missing and budget <= 0:
        missing.append("已达组合搜索上限，当前为可行预览，不保证最优")
    return items, missing


async def select(pool, config, request, user):
    strategy = config.strategy
    origin = "规则"
    if strategy == "auto" and not pool:
        strategy, origin = "weak", "无候选题，未请求 AI"
    if strategy == "auto" and pool:
        summary = dict(
            groups=len(pool),
            weak=sum(any(item["weak"] for item in unit[0]) for unit in pool),
            levels=config.levels,
            topics=len(config.topics),
            chapters=len(config.chapters),
        )
        try:
            strategy = (await grading.ask(request, user, "strategy", summary))[
                "priority"
            ]
            origin = "AI"
        except Exception:
            strategy, origin = "weak", "AI 不可用，改用规则"
    items, shortages = await asyncio.to_thread(choose, pool, config, strategy)
    preview = []
    for item in items:
        reason = (
            "薄弱补强"
            if item["weak"]
            else "基础保底"
            if item["level"] == 0
            else "题型与难度配比"
        )
        preview.append(
            dict(
                id=item["id"],
                stem=item["stem"],
                chapter=item["chapter"],
                kind=item["kind"],
                groupId=item.get("groupId"),
                origin=item.get("origin", "自编"),
                difficulty=item["difficulty"],
                reason=reason,
            )
        )
    return dict(
        items=preview,
        count=len(items),
        total=sum(config.points[item["kind"]] for item in items),
        minutes=config.minutes,
        shortages=shortages,
        strategy=strategy,
        basis=f"{origin} · {'薄弱优先' if strategy == 'weak' else '覆盖优先'} · 按题型、易中难配额整组选择，避开已掌握及近 {config.days} 天作答，按材料与题干去重",
    )
