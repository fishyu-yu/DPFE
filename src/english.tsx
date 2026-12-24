import Markdown from "react-markdown";
import "./english.css";
import { useEffect, useState, useRef } from "react";
import type { Q } from "./store";

function Listening({ script, id }: { script: string; id: string }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(false);
  const speech = window.speechSynthesis;
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  useEffect(() => {
    setPlaying(false);
    setError("");
    return () => speech?.cancel();
  }, [id, speech]);
  function speak() {
    speech.cancel();
    setError("");
    if (playing) {
      setPlaying(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(script);
    utterance.lang = "en-US";
    utterance.rate = 0.9;
    utterance.onend = () => setPlaying(false);
    utterance.onerror = (e) => {
      setPlaying(false);
      if (!["canceled", "interrupted"].includes(e.error))
        setError("朗读不可用，请检查设备英语语音包或选择录音。");
    };
    setPlaying(true);
    speech.speak(utterance);
  }
  return (
    <section className="examMaterial" aria-label="听力练习">
      <label>
        选择本机录音（仅本次练习使用，不上传）
        <input
          type="file"
          accept="audio/*"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              speech?.cancel();
              setPlaying(false);
              setError("");
              setUrl(URL.createObjectURL(file));
            }
          }}
        />
      </label>
      {url && (
        <audio
          controls
          src={url}
          onError={() => setError("无法播放此录音，请更换音频格式。")}
          onPlay={() => {
            speech?.cancel();
            setPlaying(false);
          }}
        />
      )}
      {script && (
        <>
          {!url &&
            (speech ? (
              <button type="button" onClick={speak}>
                {playing ? "停止朗读" : "朗读听力原文"}
              </button>
            ) : (
              <small>当前设备不支持朗读，可选择本机录音。</small>
            ))}
          <details key={id}>
            <summary>查看听力原文</summary>
            {script}
          </details>
        </>
      )}
      {error && <small role="alert">{error}</small>}
    </section>
  );
}

export function ExamMaterial({
  q,
  continuous = false,
}: {
  q: Q;
  continuous?: boolean;
}) {
  if (q.chapter.includes("听力"))
    return <Listening script={q.material || ""} id={q.id} />;
  if (!q.material) return null;
  return <Passage key={q.id} q={q} text={q.material} continuous={continuous} />;
}

function Passage({
  q,
  text,
  continuous,
}: {
  q: Q;
  text: string;
  continuous: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(continuous);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const mark = el.querySelector("mark");
    const measure = () => {
      if (!expanded && el.clientHeight) {
        setLong(el.scrollHeight > el.clientHeight + 1);
        if (mark) el.scrollTop = mark.offsetTop - el.clientHeight / 2;
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded, text]);
  const number = !continuous && q.stem.match(/^第\s*(\d+)\s*空/)?.[1];
  const parts = number
    ? text.split(
        new RegExp(
          `(_+\\s*[(（]?${number}(?!\\d)[.)）．]?\\s*_*|[(（]${number}[)）]_*|\\b${number}[.．]?\\s*_{2,})`,
        ),
      )
    : [text];
  return (
    <details className="examMaterial" key={q.id} open>
      <summary>
        {number
          ? "填空原文"
          : continuous || q.chapter.includes("阅读")
            ? "阅读原文"
            : "题目材料"}
      </summary>
      <div
        tabIndex={0}
        ref={box}
        className={expanded ? "passageBody expanded" : "passageBody"}
      >
        {!number && q.groupId ? (
          <Markdown
            skipHtml
            components={{
              img: ({ src, alt }) =>
                typeof src === "string" && src.startsWith("https://") ? (
                  <PassageImage src={src} alt={alt} />
                ) : null,
            }}
          >
            {text}
          </Markdown>
        ) : (
          parts.map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))
        )}
      </div>
      {long && (
        <button
          type="button"
          className="passageToggle"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "恢复分区阅读" : "展开全文"}
        </button>
      )}
    </details>
  );
}

function PassageImage({ src, alt }: { src: string; alt?: string }) {
  const [url, set] = useState("");
  if (!url)
    return (
      <button
        onClick={async () => {
          try {
            const r = await fetch(src, {
              credentials: "omit",
              referrerPolicy: "no-referrer",
            });
            if (
              !r.ok ||
              !/^image\/(png|jpeg|webp|gif)$/i.test(
                r.headers.get("Content-Type") || "",
              )
            )
              throw Error();
            const blob = await r.blob();
            if (blob.size > 3000000) throw Error();
            const reader = new FileReader();
            reader.onload = () => set(String(reader.result));
            reader.readAsDataURL(blob);
          } catch {
            set("failed");
          }
        }}
      >
        加载外部图片 · {alt || "插图"}
      </button>
    );
  return url === "failed" ? (
    <a rel="noreferrer" target="_blank" href={src}>
      查看原图 · {alt}
    </a>
  ) : (
    <img src={url} alt={alt} style={{ maxWidth: "100%" }} />
  );
}
