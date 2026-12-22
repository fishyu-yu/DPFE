import { useEffect, useRef, useState } from "react";
import { BookOpen, History, MessageSquareText, Send } from "lucide-react";
import { Button, Popup } from "./common";
import { Popover } from "radix-ui";
import { api, notify, useHome } from "./store";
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
    const visibleIds = seen.current;
    setLanes((old) => {
      const queues = old.map((lane) =>
        lane.filter((line) => visibleIds.has(line.id)),
      );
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

export const chatRules = "禁止骚扰、广告和违规内容，违规可被禁言或停用账号。";

export function BlockList() {
  const [people, setPeople] = useState<{ id: string; name: string }[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    setBusy(true);
    setError("");
    try {
      setPeople(await api("study/blocks"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function unblock(id: string) {
    setBusy(true);
    try {
      await api("study/blocks/" + encodeURIComponent(id), undefined, "DELETE");
      setPeople((old) => old?.filter((person) => person.id !== id));
      notify("已解除拉黑");
    } catch (e) {
      notify(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary className="cursor-pointer py-2">聊天黑名单</summary>
      <small>拉黑后双方互相看不到对方的聊天和弹幕。</small>
      {error ? (
        <p role="alert" className="no">
          {error}
        </p>
      ) : (
        !people?.length && (
          <p className="muted py-2">{busy ? "正在读取…" : "暂无拉黑用户"}</p>
        )
      )}
      {people?.map((p) => (
        <div key={p.id} className="listRow">
          <bdi>{p.name}</bdi>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => unblock(p.id)}
          >
            解除拉黑
          </Button>
        </div>
      ))}
    </details>
  );
}

function MessageActions({
  line,
  onBlock,
}: {
  line: ChatLine;
  onBlock: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reported, setReported] = useState(false);
  const [error, setError] = useState("");
  async function submit(report?: FormData) {
    if (
      !report &&
      !confirm(`拉黑「${line.name}」？双方将互相看不到对方的消息。`)
    )
      return;
    const block = !report || report.has("block");
    setBusy(true);
    setError("");
    try {
      const path =
        "study/messages/" + line.id + (report ? "/report" : "/block");
      await api(path, report ? { reason: report.get("reason"), block } : {});
      if (report) setReported(true);
      if (block) onBlock();
      setOpen(false);
      notify(report ? (block ? "已举报并拉黑" : "举报已提交") : "已拉黑");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="row roomActions">
        <button
          disabled={busy || reported}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {reported ? "已举报" : open ? "取消举报" : "举报"}
        </button>
        <button disabled={busy} onClick={() => submit()}>
          拉黑
        </button>
      </div>
      {open && (
        <form
          className="reportForm"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(new FormData(e.currentTarget));
          }}
        >
          <label>
            举报原因
            <select name="reason" defaultValue="" required>
              <option value="" disabled>
                请选择原因
              </option>
              {["骚扰", "广告", "违规内容", "其他"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <small>举报会将这条消息和你的账号信息交给本站管理员审核。</small>
          <label className="row">
            <input name="block" type="checkbox" />
            同时拉黑对方
          </label>
          <Button disabled={busy}>提交举报</Button>
        </form>
      )}
      {error && (
        <p role="alert" className="no">
          {error}
        </p>
      )}
    </>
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
  const { name } = useHome();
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
        const data = await api<{
          cursor: number;
          messages: ChatLine[];
          visible?: number[];
        }>("study/messages" + query, undefined, undefined, {
          signal: AbortSignal.timeout(6000),
        });
        if (!active) return;
        cursor = data.cursor;
        setFailed(false);
        const allowed = data.visible && new Set(data.visible);
        setLines((old) => {
          const kept = allowed
            ? old.filter(
                (line) => line.id > data.cursor || allowed.has(line.id),
              )
            : old;
          return data.messages.length
            ? mergeLines(kept, data.messages)
            : kept.length === old.length
              ? old
              : kept;
        });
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
          <small className="chatRules">{chatRules}</small>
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
              <small>{chatRules} 可举报或拉黑最近一分钟内的消息发送者。</small>
              <div className="roomLines">
                {!lines.length && <small>还没有新消息</small>}
                {lines.toReversed().map((line) => (
                  <article key={line.id}>
                    <p>
                      <bdi>{line.name}</bdi>：<bdi>{line.text}</bdi>
                    </p>
                    {line.name !== name && (
                      <MessageActions
                        line={line}
                        onBlock={() =>
                          setLines((old) =>
                            old.filter((other) => other.name !== line.name),
                          )
                        }
                      />
                    )}
                  </article>
                ))}
              </div>
            </Popup>
          )}
        </>
      )}
    </section>
  );
}
