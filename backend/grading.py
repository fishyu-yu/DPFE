import asyncio
import json

from fastapi import HTTPException

from .ai_guard import encode


def subjective(question):
    return not question.get("options") and question["kind"] not in {
        "单选题",
        "多选题",
        "判断题",
        "填空题",
        "编程题",
    }


async def ask(request, user, action, payload):
    async with asyncio.timeout(75):
        chunks = request(action, payload, user)
        return json.loads("".join([part async for part in chunks]))


async def grade(request, user, questions):
    wanted = {
        item["id"]: item
        for item in questions
        if subjective(item) and item["draft"].strip()
    }
    if not wanted:
        return {}
    payload = {"questions": list(wanted.values())}
    if len(wanted) > 8 or len(encode(payload)) > 30000:
        raise HTTPException(
            413,
            "超过单次 8 道已答主观题或 30000 字符（含材料）的限制，本次未发送，请自评",
        )
    reply = await ask(request, user, "grade", payload)
    grades = {}
    for row in reply["grades"]:
        key = row["id"]
        if key not in wanted:
            continue
        item = wanted[key]
        score = row["score"]
        if (
            key in grades
            or type(score) is not int
            or not 0 <= score <= item["maxScore"]
        ):
            raise ValueError()
        reason, suggestion = row["reason"].strip(), row["suggestion"].strip()
        if not reason or not suggestion or max(len(reason), len(suggestion)) > 1000:
            raise ValueError()
        category = row.get("errorType")
        allowed = {"概念不清", "审题失误", "记忆遗漏", "表达不完整"}
        if item["kind"] in ("计算题", "应用题"):
            allowed.add("计算失误")
        grades[key] = dict(
            score=score,
            reason=reason,
            suggestion=suggestion,
            errorType=category if category in allowed else "要点待核对",
            low=not item["answer"].strip() or row.get("confidence") != "high",
        )
    if grades.keys() != wanted.keys():
        raise ValueError()
    return grades
