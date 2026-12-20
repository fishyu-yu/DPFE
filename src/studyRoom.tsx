import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BookOpen, ChevronDown, MessageCircle, Send } from "lucide-react";
import { Popover } from "radix-ui";
import { api, notify } from "./store";
import { flushClock } from "./practiceClock";
import "./studyRoom.css";

interface Student {
  name: string;
  course: string;
  me: boolean;
}
interface ChatLine {
  id: number;
  name: string;
  text: string;
}

function useVisible() {
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return visible;
}

export function OnlineStudents() {
  const [people, setPeople] = useState<Student[]>(),
    [failed, setFailed] = useState(false),
    [open, setOpen] = useState(false);
  const closing = useRef<number>(undefined);
  const visible = useVisible();
  useEffect(() => {
    if (!visible) return;
    let active = true,
      timer: number;
    async function refresh() {
      try {
        await flushClock();
        if (!active) return;
        const students = await api<Student[]>(
          "study/online",
          undefined,
          undefined,
          { signal: AbortSignal.timeout(6000) },
        );
        if (active) {
          setPeople(students);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      }
      if (active) timer = window.setTimeout(refresh, open ? 5000 : 15000);
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [visible, open]);
  useEffect(() => () => clearTimeout(closing.current), []);

  function desktopMouse(e: React.PointerEvent) {
    return (
      e.pointerType === "mouse" &&
      matchMedia("(min-width: 768px) and (hover: hover)").matches
    );
  }
  function hover(e: React.PointerEvent) {
    if (!desktopMouse(e)) return;
    clearTimeout(closing.current);
    setOpen(true);
  }
  function leave(e: React.PointerEvent) {
    if (desktopMouse(e))
      closing.current = window.setTimeout(() => setOpen(false), 180);
  }
  const count = failed ? "—" : (people?.length ?? "…");
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className="studyCount"
        aria-label={`在线学习 ${count} 人`}
        onPointerEnter={hover}
        onPointerLeave={leave}
      >
        <span className="studyDot" data-active={!failed && !!people?.length} />
        {count} 人在学
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="studyRoster"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onPointerEnter={hover}
          onPointerLeave={leave}
          aria-label="正在学习的同学"
        >
          <div className="sectionHead">
            <h2>正在学习</h2>
            <small>{count} 人</small>
          </div>
          {failed ? (
            <p className="muted">暂时无法获取在线名单，正在重试。</p>
          ) : !people ? (
            <p className="muted">正在加载…</p>
          ) : people.length ? (
            <ul>
              {people.map((person) => (
                <li key={person.name}>
                  <bdi>
                    {person.name}
                    {person.me && "（我）"}
                  </bdi>
                  <span>
                    <BookOpen size={14} />
                    <bdi>{person.course}</bdi>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">还没有同学在刷题。</p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function mergeLines(old: ChatLine[], incoming: ChatLine[]) {
  // A send response and the next poll may contain the same message.
  const byId = new Map([...old, ...incoming].map((line) => [line.id, line]));
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-50);
}

export function StudyChat({ user }: { user: string }) {
  const visible = useVisible();
  const [lines, setLines] = useState<ChatLine[]>([]),
    [failed, setFailed] = useState(false),
    [collapsed, setCollapsed] = useState(false),
    [text, setText] = useState(""),
    [sending, setSending] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!visible) return;
    let active = true,
      timer: number,
      cursor: number | undefined;
    async function read() {
      try {
        const query = cursor === undefined ? "" : "?after=" + cursor;
        const data = await api<{ cursor: number; messages: ChatLine[] }>(
          "study/messages" + query,
          undefined,
          undefined,
          { signal: AbortSignal.timeout(6000) },
        );
        if (!active) return;
        cursor = data.cursor;
        setFailed(false);
        if (data.messages.length)
          setLines((old) => mergeLines(old, data.messages));
        timer = window.setTimeout(read, 2500);
      } catch {
        if (!active) return;
        setFailed(true);
        timer = window.setTimeout(read, 10000);
      }
    }
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [visible]);

  const lastId = lines.at(-1)?.id;
  useLayoutEffect(() => {
    const el = log.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [lastId, collapsed]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (sending || !text.trim()) return;
    setSending(true);
    try {
      const line = await api<ChatLine>("study/messages", {
        user,
        text: text.trim(),
      });
      following.current = true;
      setLines((old) => mergeLines(old, [line]));
      setText("");
      input.current?.focus({ preventScroll: true });
    } catch (e) {
      notify(e);
    } finally {
      setSending(false);
    }
  }
  return (
    <section className="studyChat" aria-label="刷题聊天室">
      <button
        className="roomToggle"
        aria-expanded={!collapsed}
        onClick={() => {
          following.current = true;
          setCollapsed(!collapsed);
        }}
      >
        <MessageCircle size={15} />
        全站聊天
        <ChevronDown size={14} />
      </button>
      {!collapsed && (
        <>
          <div
            className="roomLog"
            ref={log}
            role="log"
            aria-label="聊天消息"
            aria-relevant="additions"
            tabIndex={0}
            onScroll={(e) => {
              const el = e.currentTarget;
              following.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 6;
            }}
          >
            <div className="roomLines">
              {lines.map((line) => (
                <p className="chatLine" key={line.id}>
                  <bdi>{line.name}</bdi>：<bdi>{line.text}</bdi>
                </p>
              ))}
              {failed ? (
                <small>连接中断，正在重试…</small>
              ) : (
                !lines.length && <small>还没有新消息</small>
              )}
            </div>
          </div>
          <form onSubmit={send}>
            <input
              ref={input}
              aria-label="聊天内容"
              maxLength={60}
              value={text}
              readOnly={sending}
              placeholder="和同学聊聊…"
              onChange={(e) => setText(e.target.value)}
              onFocus={(e) =>
                e.currentTarget.form?.scrollIntoView({ block: "nearest" })
              }
              autoComplete="off"
              enterKeyHint="send"
            />
            <button
              type="submit"
              aria-label="发送消息"
              disabled={sending || !text.trim()}
            >
              <Send size={16} />
            </button>
          </form>
        </>
      )}
    </section>
  );
}
