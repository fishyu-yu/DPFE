import asyncio
import json
import re

from fastapi import HTTPException
from pydantic import BaseModel, Field

from .import_document import Document, ImportFailure
from .questions import Question


class AnswerDraft(BaseModel):
    importIds: list[str] = Field(default_factory=list, max_length=10)
    name: str = Field(max_length=64)
    description: str = Field(default="", max_length=2000)
    questions: list[Question] = Field(min_length=1, max_length=20000)


def missing(q):
    return not q.answer or not q.explanation


def supplement(q, text):
    reply = json.loads(text[text.index("{") : text.rindex("}") + 1])
    if not isinstance(reply, dict):
        raise ValueError()
    fields = {}
    for key in ("answer", "explanation", "pitfall"):
        if not getattr(q, key) and reply.get(key) is not None:
            fields[key] = str(reply[key]).strip()
    if q.options and "answer" in fields:
        fields["answer"] = re.sub(
            r"^(?:正确)?(?:答案|选项)\s*[为是:：]*\s*", "", fields["answer"]
        )
    checked = Question.model_validate({**q.model_dump(), **fields})
    if not checked.answer or (q.answer and not checked.explanation):
        raise ValueError()
    patch = {"id": q.id}
    if not q.answer:
        patch.update(answer=checked.answer, source="AI 生成")
    for key in ("explanation", "pitfall"):
        if fields.get(key):
            patch[key] = fields[key]
            patch["ai_explanation"] = True
    return patch


class Answers(Document):
    def __init__(self, name, target, total):
        super().__init__(name, target)
        self.ext = "answers"
        self.total = total

    async def process(self, row, lock, stream, save):
        draft = AnswerDraft.model_validate_json(row["raw"])
        for index, q in enumerate(draft.questions, 1):
            if not missing(q):
                continue
            # A stop request or account deletion must prevent the next paid call.
            if not await asyncio.to_thread(save, self):
                return
            try:
                async with asyncio.timeout(150):
                    chunks = stream(
                        row["owner"],
                        row["target"],
                        {"q": q.model_dump()},
                        action="solve",
                    )
                    text = ""
                    async for chunk in chunks:
                        text += chunk
                        if len(text) > 42000:
                            raise ValueError()
            except HTTPException as exc:
                raise ImportFailure(str(exc.detail)) from None
            except Exception:
                raise ImportFailure(
                    f"第 {index} 题请求失败，已停止补全，请检查 AI 接口"
                ) from None
            self.done += 1
            try:
                self.rows.append(supplement(q, text))
                self.kinds[q.kind] += 1
            except ValueError:
                self.warn(f"第 {index} 题无法确定答案或解析，请手动核对")
        self.log(f"已补充 {len(self.rows)} 题")
