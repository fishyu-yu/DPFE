import json
import time
from collections import defaultdict

from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field, StrictInt

from . import exam_picker, grading, paper
from .ai_guard import encode


def initialize(conn):
    conn.execute("""CREATE TABLE IF NOT EXISTS exam_submissions(
        user TEXT REFERENCES people ON DELETE CASCADE,
        course TEXT REFERENCES courses ON DELETE CASCADE,
        sitting INTEGER, snapshot TEXT NOT NULL, status TEXT NOT NULL,
        grades TEXT DEFAULT '{}', error TEXT DEFAULT '', updated REAL DEFAULT 0,
        PRIMARY KEY(user,course,sitting))""")


def record_submission(conn, user, course, submission, questions, results, score, total):
    items = []
    for question in questions:
        key = question["id"]
        answer = submission.responses.get(key, paper.Response())
        fields = "id kind chapter stem material directions answer explanation pitfall tags difficulty".split()
        item = {field: question[field] for field in fields if field in question}
        item.update(
            draft=answer.draft,
            duration=answer.duration,
            ok=results[key],
            maxScore=(submission.points or {}).get(question["kind"], 1),
        )
        items.append(item)
    snapshot = encode(dict(rev=submission.rev, items=items, score=score, total=total))
    identity = (user, course, submission.sitting)
    pending = any(grading.subjective(item) and item["ok"] is None for item in items)
    inserted = conn.execute(
        "INSERT OR IGNORE INTO exam_submissions(user,course,sitting,snapshot,status) VALUES(?,?,?,?,?)",
        (*identity, snapshot, "待批改" if pending else "已完成"),
    )
    if not inserted.rowcount and lookup(conn, identity)["snapshot"] != snapshot:
        raise HTTPException(409, "本场已交卷，不能替换作答或分值")


def lookup(conn, identity):
    row = conn.execute(
        "SELECT * FROM exam_submissions WHERE user=? AND course=? AND sitting=?",
        identity,
    ).fetchone()
    if not row:
        raise HTTPException(404, "未找到本场分析；旧记录可查看原成绩")
    return row


def error_detail(item, grade):
    if grade and not grade.get("self"):
        return grade["errorType"], grade["reason"], grade["suggestion"]
    if not item["draft"].strip():
        category, reason = "未作答", "交卷时没有填写答案，不能据此判断掌握程度。"
    elif grade:
        category, reason = "自评失分", "自评未获满分，请逐项核对评分要点。"
    elif item["kind"] == "多选题" and set(item["draft"]) < set(item["answer"]):
        category, reason = "记忆遗漏（疑似）", "漏选了部分正确选项。"
    elif item["kind"] == "编程题":
        category, reason = "输出未通过", "缺少运行结果或与预期输出不符。"
    elif item["kind"] == "填空题":
        category, reason = "结果不符", "规范化后仍不匹配，请检查计算及填写格式。"
    else:
        category, reason = (
            "概念或审题待核对",
            "所选答案不符，仅凭选项无法确定具体错因。",
        )
    approach = item.get("explanation") or (
        "核对参考答案：" + item["answer"]
        if item.get("answer")
        else "缺少解析，请核对题干条件和教材。"
    )
    return (
        category,
        reason + (" 易错点：" + item["pitfall"] if item.get("pitfall") else ""),
        approach,
    )


def status(row):
    if row["status"] == "批改中" and time.time() - row["updated"] > 100:
        return "失败可重试"
    return row["status"]


def report(conn, identity):
    row = lookup(conn, identity)
    snapshot = json.loads(row["snapshot"])
    grades = json.loads(row["grades"])
    user, course, sitting = identity
    history = {
        entry[0]: entry[1:]
        for entry in conn.execute(
            "SELECT question, count(*),sum(ok) FROM attempts WHERE user=? AND course=? AND at<? AND ok IS NOT NULL GROUP BY question",
            identity,
        )
    }
    names = dict(conn.execute("SELECT id,name FROM topics"))
    topics = defaultdict(list)
    groups = {label: defaultdict(list) for label in ("知识点", "题型", "错误类型")}
    evidence, subjective = {}, []
    score = snapshot["score"]
    scored = 0
    for number, item in enumerate(snapshot["items"], 1):
        key, maximum = item["id"], item["maxScore"]
        grade = (
            grades.get(key) if grading.subjective(item) and item["ok"] is None else None
        )
        if grading.subjective(item) and item["ok"] is None:
            subjective.append(
                dict(
                    id=key,
                    number=number,
                    stem=item["stem"],
                    draft=item["draft"],
                    answer=item.get("answer", ""),
                    explanation=item.get("explanation", ""),
                    maxScore=maximum,
                    grade=grade,
                )
            )
        if item["ok"] is None and not grade:
            continue
        earned = grade["score"] if grade else maximum if item["ok"] else 0
        if grade:
            score += earned
        scored += 1
        tags = [
            topic
            for topic, source in item.get("tags", {}).items()
            if source != "pending"
        ] or ["章节：" + item["chapter"]]
        for tag in tags:
            topics[tag].append((item, earned))
        if earned == maximum:
            continue
        category, reason, approach = error_detail(item, grade)
        evidence[key] = dict(
            number=number, stem=item["stem"], reason=reason, approach=approach
        )
        for tag in tags:
            groups["知识点"][tag].append(key)
        groups["题型"][item["kind"]].append(key)
        groups["错误类型"][category].append(key)
    weak = []
    for tag, entries in topics.items():
        lost = [item["id"] for item, earned in entries if earned < item["maxScore"]]
        if not lost:
            continue
        rate = sum(earned for _, earned in entries) / sum(
            item["maxScore"] for item, _ in entries
        )
        durations = [item["duration"] / 1000 for item, _ in entries if item["duration"]]
        levels = [item["difficulty"] for item, _ in entries if item.get("difficulty")]
        prior = [history[item["id"]] for item, _ in entries if item["id"] in history]
        count = sum(pair[0] for pair in prior)
        priority = (1 - rate) * 60
        reasons = [f"得分率 {rate:.0%}（{len(entries)} 题）"]
        if durations:
            seconds = sum(durations) / len(durations)
            priority += min(10, seconds / 12)
            reasons.append(f"有记录均时 {seconds:.1f} 秒")
        else:
            reasons.append("无用时记录")
        if levels:
            level = sum(levels) / len(levels)
            priority += level * 2
            reasons.append(f"平均难度 {level:.1f}/5")
        if count:
            accuracy = sum(pair[1] for pair in prior) / count
            priority += 20 * (1 - accuracy)
            reasons.append(f"同题历史正确率 {accuracy:.0%}（{count} 次）")
        else:
            reasons.append("无同题历史，仅用本次")
        if len(entries) < 2:
            reasons.append("样本不足，仅作提示")
        weak.append(
            dict(
                topic=tag,
                name=names.get(tag, tag),
                priority=round(priority, 2),
                reason=" · ".join(reasons),
                ids=lost,
            )
        )
    weak.sort(key=lambda entry: -entry["priority"])
    return dict(
        score=score,
        total=snapshot["total"],
        scored=scored,
        count=len(snapshot["items"]),
        groups={
            label: [
                dict(name=names.get(key, key), ids=ids) for key, ids in values.items()
            ]
            for label, values in groups.items()
        },
        weak=weak,
        evidence=evidence,
        subjective=subjective,
        status=status(row),
        error=row["error"],
        **paper.comparison(conn, user, course, sitting, score, snapshot["total"]),
    )


def save_score(conn, identity):
    data = report(conn, identity)
    conn.execute(
        "UPDATE exam_scores SET score=? WHERE user=? AND course=? AND sitting=?",
        (data["score"], *identity),
    )
    return data


class SelfGrade(BaseModel):
    scores: dict[str, StrictInt] = Field(min_length=1)


def routes(app, db, auth, accessible, request):
    def bank(conn, user, course):
        row = accessible(conn, user, course)
        if (
            row["owner"] not in (user, "system")
            and not conn.execute(
                "SELECT 1 FROM joined WHERE user=? AND course=?", (user, course)
            ).fetchone()
        ):
            raise HTTPException(404, "请先加入题库")
        return row

    @app.post("/api/exam/{course}/compose")
    async def compose(course: str, config: exam_picker.Config, user=Depends(auth)):
        with db() as conn:
            pool = exam_picker.prepare(
                conn, user, bank(conn, user["id"], course), config
            )
        return await exam_picker.select(pool, config, request, user)

    @app.get("/api/exam/{course}/{sitting}/report")
    def get_report(course: str, sitting: int, user=Depends(auth)):
        with db() as conn:
            bank(conn, user["id"], course)
            return report(conn, (user["id"], course, sitting))

    @app.post("/api/exam/{course}/{sitting}/self")
    def self_grade(course: str, sitting: int, body: SelfGrade, user=Depends(auth)):
        identity = (user["id"], course, sitting)
        with db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            bank(conn, user["id"], course)
            row = lookup(conn, identity)
            items = json.loads(row["snapshot"])["items"]
            limits = {
                item["id"]: item["maxScore"]
                for item in items
                if grading.subjective(item) and item["ok"] is None
            }
            if (
                status(row) in ("批改中", "已完成")
                or limits.keys() != body.scores.keys()
                or any(
                    not 0 <= value <= limits[key] for key, value in body.scores.items()
                )
            ):
                raise HTTPException(400, "请仅为待批主观题逐题填写有效分数")
            grades = {
                key: {"score": value, "self": True}
                for key, value in body.scores.items()
            }
            conn.execute(
                "UPDATE exam_submissions SET grades=? WHERE user=? AND course=? AND sitting=?",
                (encode(grades), *identity),
            )
            return save_score(conn, identity)

    @app.post("/api/exam/{course}/{sitting}/grade")
    async def grade(course: str, sitting: int, user=Depends(auth)):
        identity = (user["id"], course, sitting)
        with db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            bank(conn, user["id"], course)
            row = lookup(conn, identity)
            if status(row) in ("批改中", "已完成"):
                return report(conn, identity)
            stamp = time.time()
            conn.execute(
                "UPDATE exam_submissions SET status='批改中',updated=?,error='' WHERE user=? AND course=? AND sitting=?",
                (stamp, *identity),
            )
        fields = "id kind stem directions material answer explanation pitfall draft maxScore".split()
        items = [
            {key: item.get(key, "") for key in fields}
            for item in json.loads(row["snapshot"])["items"]
            if item["ok"] is None and grading.subjective(item)
        ]
        try:
            grades = encode(await grading.grade(request, user, items))
            message = ""
        except Exception as exc:
            grades = row["grades"]
            message = (
                exc.detail
                if isinstance(exc, HTTPException)
                else "AI 超时、不可用或结果不完整，请自评或重试"
            )
        with db() as conn:
            bank(conn, user["id"], course)
            conn.execute(
                "UPDATE exam_submissions SET status=?, grades=?, error=? WHERE user=? AND course=? AND sitting=? AND updated=?",
                (
                    "失败可重试" if message else "已完成",
                    grades,
                    message,
                    *identity,
                    stamp,
                ),
            )
            return save_score(conn, identity)
