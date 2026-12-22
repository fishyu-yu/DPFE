"""Short-lived study activity for the single-worker service. Never included in backups."""

import json
import threading
import time
from collections import deque

from fastapi import HTTPException
from pydantic import BaseModel, Field


class Message(BaseModel):
    user: str
    text: str = Field(min_length=1, max_length=60)


class StudyRoom:
    def __init__(self):
        self.lock = threading.Lock()
        self.tabs = {}
        self.messages = deque(maxlen=120)
        self.cursor = int(time.time() * 1000)
        self.last_sent = {}

    def _expire(self, now):
        self.tabs = {key: item for key, item in self.tabs.items() if now - item[1] < 40}
        while self.messages and now - self.messages[0][0] >= 60:
            self.messages.popleft()
        self.last_sent = {
            user: at for user, at in self.last_sent.items() if now - at < 3
        }

    def forget(self, user, keys):
        with self.lock:
            self.tabs = {k: v for k, v in self.tabs.items() if k[0] not in keys}
            self.last_sent.pop(user, None)
            self.messages = deque(
                (m for m in self.messages if m[2] != user), maxlen=self.messages.maxlen
            )

    def heartbeat(self, token, tab, course):
        with self.lock:
            now = time.monotonic()
            self._expire(now)
            key = token, tab
            self.tabs.pop(key, None)
            if course:
                # A single session cannot grow the presence list without bound.
                siblings = [entry for entry in self.tabs if entry[0] == token]
                if len(siblings) >= 8:
                    del self.tabs[siblings[0]]
                self.tabs[key] = (course, now)

    def online(self, c, viewer):
        with self.lock:
            self._expire(time.monotonic())
            active = [(key[0], item[0]) for key, item in self.tabs.items()]
        if not active:
            return []
        # Resolve membership and course permissions at read time, including revocations.
        rows = c.execute(
            """SELECT p.id,p.name,
                CASE WHEN b.owner=? OR (m.course IS NULL AND (b.visible OR EXISTS
                  (SELECT 1 FROM joined WHERE course=b.id AND user=?)))
                  THEN json_extract(b.body,'$.name') ELSE '私密题库' END
               FROM json_each(?) a
               JOIN sessions s ON s.token=json_extract(a.value,'$[0]')
               JOIN people p ON p.id=s.user
               JOIN courses b ON b.id=json_extract(a.value,'$[1]')
               LEFT JOIN moderated m ON m.course=b.id
               WHERE s.expire>? AND p.disabled=0 AND p.password IS NOT NULL AND p.password_reset=0
                 AND (b.owner=p.id OR (m.course IS NULL AND (b.visible OR EXISTS
                   (SELECT 1 FROM joined WHERE course=b.id AND user=p.id))))
               ORDER BY a.key""",
            (viewer, viewer, json.dumps(active), time.time()),
        )
        people = {
            uid: dict(name=name, course=course, me=uid == viewer)
            for uid, name, course in rows
        }
        return sorted(people.values(), key=lambda person: person["name"])

    def post(self, user, text):
        text = " ".join(text.split())
        if not text:
            raise HTTPException(400, "请输入弹幕内容")
        with self.lock:
            now = time.monotonic()
            self._expire(now)
            if user in self.last_sent:
                raise HTTPException(429, "发送太快，请稍等 3 秒")
            self.last_sent[user] = now
            self.cursor = max(self.cursor + 1, int(time.time() * 1000))
            self.messages.append((now, self.cursor, user, text))
            return self.cursor, text

    def snapshot(self, mid):
        with self.lock:
            self._expire(time.monotonic())
            for _, message_id, user, text in self.messages:
                if message_id == mid:
                    return user, text
        raise HTTPException(404, "消息已过期或已被移除")

    def remove(self, mid, author):
        with self.lock:
            self.messages = deque(
                (m for m in self.messages if m[1:3] != (mid, author)),
                maxlen=self.messages.maxlen,
            )

    def read(self, c, after, hidden):
        with self.lock:
            self._expire(time.monotonic())
            cursor = self.cursor
            new = [
                (mid, uid, text)
                for _, mid, uid, text in self.messages
                if uid not in hidden
            ]
        authors = {}
        if new:
            authors = dict(
                c.execute(
                    """SELECT id,name FROM people WHERE disabled=0 AND password IS NOT NULL
                   AND id IN (SELECT value FROM json_each(?))""",
                    (json.dumps(list({uid for _, uid, _ in new})),),
                )
            )
        return dict(
            cursor=cursor,
            # Clients also remove expired, moderated or blocked lines already on screen.
            visible=[mid for mid, uid, _ in new if uid in authors],
            messages=[
                dict(id=mid, name=authors[uid], text=text)
                for mid, uid, text in new
                if uid in authors and after is not None and mid > after
            ],
        )
