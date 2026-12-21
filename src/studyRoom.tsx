import { useEffect, useRef, useState } from "react";
import { BookOpen, History, MessageSquareText, Send } from "lucide-react";
import { Popup } from "./common";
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

export const defaultOpacity = 75;

function Lane({ line, done }: { line?: ChatLine; done: (id: number) => void }) {
  const duration = line
    ? 8 + Math.max(0, line.name.length + line.text.length - 20) / 8
    : 0;
  useEffect(() => {
    if (!line) return;
    // Reduced motion disables CSS animation and its animationend event.
    const timer = setTimeout(() => done(line.id), duration * 1000);
    return () => clearTimeout(timer);
  }, [line, duration]);
  return (
    <div className="danmakuLane">
      {line && (
        <p
          className="chatLine"
          key={line.id}
          style={{ animationDuration: `${duration}s` }}
        >
          <bdi>{line.name}</bdi>：<bdi>{line.text}</bdi>
        </p>
      )}
    </div>
  );
}

function Danmaku({
  lines,
  opacity,
  visible,
}: {
  lines: ChatLine[];
  opacity: number;
  visible: boolean;
}) {
  const [lanes, setLanes] = useState<ChatLine[][]>([[], [], []]);
  const seen = useRef(new Set<number>());
  useEffect(() => {
    const incoming = lines.filter((line) => !seen.current.has(line.id));
    seen.current = new Set(lines.map((line) => line.id));
    if (!visible) {
      setLanes([[], [], []]);
      return;
    }
    if (!incoming.length) return;
    setLanes((old) => {
      const queues = old.map((lane) => [...lane]);
      for (const line of incoming) {
        const shortest = queues.reduce((a, b) =>
          a.length <= b.length ? a : b,
        );
        // Keep the current flight intact; bursts remain available in history.
        if (shortest.length === 3) shortest.splice(1, 1);
        shortest.push(line);
      }
      return queues;
    });
  }, [lines, visible]);
  function done(id: number) {
    setLanes((old) =>
      old.map((lane) => (lane[0]?.id === id ? lane.slice(1) : lane)),
    );
  }
  return (
    <div
      className="roomLog"
      role="log"
      aria-label="聊天消息"
      aria-relevant="additions"
      style={{ opacity: opacity / 100 }}
    >
      {lanes.map((lane, index) => (
        <Lane key={index} line={lane[0]} done={done} />
      ))}
    </div>
  );
}

export function StudyChat({
  user,
  opacity = defaultOpacity,
}: {
  user: string;
  opacity?: number;
}) {
  const visible = useVisible();
  const [lines, setLines] = useState<ChatLine[]>([]),
    [failed, setFailed] = useState(false),
    [collapsed, setCollapsed] = useState(false),
    [text, setText] = useState(""),
    [history, setHistory] = useState(false),
    [sending, setSending] = useState(false);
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

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (sending || !text.trim()) return;
    setSending(true);
    try {
      const line = await api<ChatLine>("study/messages", {
        user,
        text: text.trim(),
      });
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
        aria-label="全站聊天"
        title={collapsed ? "显示弹幕" : "隐藏弹幕"}
        onClick={() => setCollapsed(!collapsed)}
      >
        <MessageSquareText size={18} />
        {collapsed ? "显示弹幕" : "弹幕"}
      </button>
      <div hidden={collapsed}>
        <Danmaku lines={lines} opacity={opacity} visible={visible} />
      </div>
      {!collapsed && (
        <>
          {failed && <small role="status">连接中断，正在重试…</small>}
          <form onSubmit={send}>
            <input
              ref={input}
              aria-label="聊天内容"
              maxLength={60}
              value={text}
              readOnly={sending}
              placeholder="发一条全站弹幕…"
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
          <button
            className="roomHistory"
            aria-label="查看最近弹幕"
            onClick={() => setHistory(true)}
          >
            <History size={18} />
          </button>
          {history && (
            <Popup title="最近弹幕" close={() => setHistory(false)}>
              <div className="roomLines">
                {!lines.length && <small>还没有新消息</small>}
                {lines.toReversed().map((line) => (
                  <p key={line.id}>
                    <bdi>{line.name}</bdi>：<bdi>{line.text}</bdi>
                  </p>
                ))}
              </div>
            </Popup>
          )}
        </>
      )}
    </section>
  );
}
