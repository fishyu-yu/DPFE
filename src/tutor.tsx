import { useEffect, useRef, useState, memo } from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import math from "remark-math";
import katex from "rehype-katex";
import highlight from "rehype-highlight";
import "katex/dist/katex.min.css";
import { Message, MessageContent } from "./components/ui/message";
import { Suggestion } from "./components/ui/suggestion";
import {
  ArrowUp,
  MessageCircle,
  Square,
  X,
  Trash2,
  ChevronDown,
} from "lucide-react";
import {
  stream,
  change,
  getState,
  useHome,
  go,
  notify,
  type Q,
  type Msg,
} from "./store";
import { Button, LoadingLine } from "./common";
export const Rich = memo(function Rich({ text }: { text: string }) {
  return (
    <div className="rich">
      <Markdown
        remarkPlugins={[gfm, math]}
        rehypePlugins={[
          [katex, { trust: false, maxExpand: 600, throwOnError: false }],
          highlight,
        ]}
        components={{
          img: () => null,
          a: ({ children }) => <span>{children}</span>,
        }}
      >
        {text
          .replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => `\n$$\n${t}\n$$\n`)
          .replace(/\\\((.*?)\\\)/g, (_, t) => `$${t}$`)
          .replace(/\$\$([^$\n]+)\$\$/g, (_, t) => `\n\n$$\n${t}\n$$\n`)}
      </Markdown>
    </div>
  );
});
const prompts = [
  "给我提示",
  "这题怎么做",
  "为什么选这个",
  "我为什么错了",
  "逐项分析",
  "通俗解释",
  "相关知识点",
  "记忆口诀",
  "举一反三",
  "批改我的答案",
];
export function Chat({
  q,
  pos,
  submitted,
  draft,
  close,
}: {
  q?: Q;
  pos?: number;
  submitted?: boolean;
  draft?: string;
  close?: () => void;
}) {
  const { ai, guest, state: s } = useHome(),
    key = q?.id || "general",
    history = s.chats[key] || [];
  const [text, T] = useState(""),
    [reply, R] = useState(""),
    [busy, B] = useState(false),
    [more, M] = useState(false),
    [pending, P] = useState("");
  const controller = useRef<AbortController | null>(null),
    area = useRef<HTMLDivElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    const list = area.current;
    if (!list) return;
    // Follow the keyboard only if the reader was already at the latest reply.
    let height = list.clientHeight;
    const observer = new ResizeObserver(() => {
      if (list.scrollHeight - list.scrollTop - height < 8)
        list.scrollTop = list.scrollHeight;
      height = list.clientHeight;
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const e = area.current;
    if (e) e.scrollTop = e.scrollHeight;
  }, [reply, busy, history.length]);
  async function send(message: string) {
    if (!message.trim() || busy) return;
    if (!ai.ready) {
      go("settings");
      return;
    }
    const chats: Msg[] = [
      ...history,
      { role: "user", content: message.trim() },
    ];
    controller.current = new AbortController();
    B(true);
    R("");
    P(message);
    T("");
    M(false);
    try {
      const a = await stream(
        "chat",
        { q, draft, submitted, messages: chats.slice(-8) },
        R,
        controller.current.signal,
      );
      change({
        chats: {
          ...getState().chats,
          [key]: [...chats.slice(-39), { role: "assistant", content: a }],
        },
      });
    } catch (e) {
      if (!controller.current.signal.aborted) {
        notify(e);
        T(message);
      }
    } finally {
      B(false);
      P("");
      R("");
    }
  }
  return (
    <div className={"chat " + (q ? "attached" : "")}>
      <div className="chatHead">
        <MessageCircle />
        <strong>问 AI</strong>
        <span className="grow" />
        {!!history.length && (
          <button
            className="icon"
            aria-label="清除本次对话"
            disabled={busy}
            onClick={() => {
              if (confirm("清空这段对话？"))
                change({ chats: { ...s.chats, [key]: [] } });
            }}
          >
            <Trash2 />
          </button>
        )}
        {close && (
          <button aria-label="关闭问 AI" className="icon" onClick={close}>
            <X />
          </button>
        )}
      </div>
      {q && (
        <small className="context">
          正在看第 {pos} 题 · {q.chapter}
          {!submitted ? " · 提交前只给提示" : ""}
        </small>
      )}
      <div ref={area} className="messages">
        {!history.length && !busy && (
          <div className="chatWelcome">
            <h2>{q ? "这道题哪里不明白？" : "今天想弄懂什么？"}</h2>
            <p>
              {q
                ? "不用复制题目，直接问就好。"
                : "可以直接问知识点，也可以在练习时点「问 AI」，自动带上当前题目。"}
            </p>
          </div>
        )}
        {[
          ...history,
          ...(busy
            ? [
                { role: "user" as const, content: pending },
                { role: "assistant" as const, content: reply || null },
              ]
            : []),
        ].map((m, i) => (
          <Message key={i} from={m.role}>
            <MessageContent>
              {m.role === "assistant" && m.content && (
                <small>AI 生成，仅供参考</small>
              )}
              {m.content === null ? (
                <span className="row muted" role="status">
                  <LoadingLine />
                  正在思考…
                </span>
              ) : (
                <Rich text={m.content} />
              )}
            </MessageContent>
          </Message>
        ))}
        {!ai.ready && (
          <div className="hint">
            尚未连接 AI。配置接口后就能即时提问，普通刷题不受影响。
            <Button variant="outline" onClick={() => go("settings")}>
              设置 AI 接口
            </Button>
          </div>
        )}
      </div>
      <div className="compose">
        {q && (
          <div className="suggestions">
            {prompts.slice(0, more ? 10 : 2).map((p) => (
              <Suggestion
                key={p}
                disabled={busy || !ai.ready}
                suggestion={p}
                onClick={send}
              />
            ))}
            <button
              className="icon"
              onClick={() => M(!more)}
              aria-label="更多提问"
            >
              <ChevronDown />
            </button>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(text);
          }}
        >
          <textarea
            aria-label="输入你的问题"
            enterKeyHint="send"
            placeholder="输入你的问题…"
            rows={2}
            maxLength={2500}
            value={text}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void send(text);
              }
            }}
            onChange={(e) => T(e.target.value)}
          />
          {busy ? (
            <Button
              type="button"
              size="icon"
              aria-label="停止"
              onClick={() => controller.current?.abort()}
            >
              <Square />
            </Button>
          ) : (
            <Button
              aria-label="发送"
              size="icon"
              disabled={!text.trim() || !ai.ready}
            >
              <ArrowUp />
            </Button>
          )}
        </form>
        <small>
          {guest && ai.shared
            ? "提问会将对话及相关题目、草稿发给站点 AI。请核对回答。"
            : "AI 可能出错，请核对关键结论。"}
        </small>
      </div>
    </div>
  );
}
export default function Tutor() {
  return <Chat />;
}
