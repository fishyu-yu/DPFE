import re
from datetime import date

from fastapi import HTTPException

from .srs import advance


def validate(cards):
    try:
        if not isinstance(cards, dict):
            raise ValueError
        for key, card in cards.items():
            word = card["word"]
            if (
                not re.fullmatch(r"[a-zA-Z][a-zA-Z'-]{0,79}", word)
                or key != "en:" + word.lower()
            ):
                raise ValueError
            for field, limit in (
                ("meaning", 300),
                ("example", 500),
                ("source", 240),
                ("cid", 100),
                ("qid", 60),
            ):
                value = card[field]
                if (
                    not isinstance(value, str)
                    or not value.strip()
                    or len(value) > limit
                ):
                    raise ValueError
            schedule = {}
            if not isinstance(card["log"], list):
                raise ValueError
            advance(schedule, False, date.fromisoformat(card["day"]))
            for stamp, known in card["log"]:
                day = date.fromisoformat(stamp)
                if type(known) is not bool or schedule["review"]["due"] > stamp:
                    raise ValueError
                advance(schedule, known, day)
            if any(
                card.get(field) != schedule.get(field)
                for field in ("review", "reviewed")
            ):
                raise ValueError
    except (ValueError, KeyError, TypeError, OverflowError):
        raise HTTPException(422, "生词或复习记录格式不正确") from None
