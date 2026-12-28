import { memo, useEffect, useState } from "react";
import Markdown, { type Options } from "react-markdown";
import gfm from "remark-gfm";

const fence = /^ {0,3}(?:`{3,}|~{3,})/m;
export function compactStem(text: string) {
  return fence.test(text) || Array.from(text.trim()).length > 160;
}

// Convert legacy delimiters only outside literal Markdown code.
function prepare(text: string) {
  let delimiter = "";
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => {
      if (delimiter) {
        if (line.trim().startsWith(delimiter)) delimiter = "";
        return line;
      }
      const opening = line.match(fence);
      if (opening) {
        delimiter = opening[0].trim();
        return line;
      }
      if (/^\s*\\[\[\]]\s*$/.test(line)) return "$$";
      return line.replace(
        /`+[^`]*`+|\$\$([^$\n]+)\$\$|\\\((.*?)\\\)|\\\[(.*?)\\\]/g,
        (raw, display, inline, bracket) =>
          inline
            ? `$${inline}$`
            : display || bracket
              ? `\n\n$$\n${display || bracket}\n$$\n\n`
              : raw,
      );
    })
    .join("\n");
}

type Plugins = NonNullable<Options["rehypePlugins"]>;
export const Rich = memo(function Rich({
  text,
  blank,
  option = false,
  images = true,
}: {
  text: string;
  blank?: RegExp;
  option?: boolean;
  images?: boolean;
}) {
  const formula = /\$[^$\n]+\$|\$\$|\\[[(]|```math/.test(text);
  const code = fence.test(text);
  const [math, setMath] = useState<typeof import("./mathPlugins")>();
  const [highlight, setHighlight] = useState<Plugins>();
  useEffect(() => {
    if (formula)
      void Promise.all([
        import("./mathPlugins"),
        import("katex/dist/katex.min.css"),
      ])
        .then(([plugins]) => setMath(plugins))
        .catch(() => {
          /* Offline: keep literal TeX. */
        });
  }, [formula]);
  useEffect(() => {
    if (code)
      void import("rehype-highlight")
        .then((m) => setHighlight([m.default]))
        .catch(() => {
          /* Plain code remains usable offline. */
        });
  }, [code]);
  // Plain multiline text can contain meaningful leading spaces and tabs
  // which CommonMark removes on paragraph continuation lines.
  if (
    !blank &&
    !formula &&
    !code &&
    !/https?:\/\/|[`*~|]|\]\(|^\s*(?:>|#|[-+] |\d+\. )|_\S+_/m.test(text)
  )
    return (
      <div className="rich plain">
        {text
          .replace(/\r\n?/g, "\n")
          .replace(/\n(?:[ \t]*\n)+/g, "\n\n")
          .split("\n\n")
          .map((part, i) => (
            <p key={i}>{part}</p>
          ))}
      </div>
    );
  // Protect the active blank's underscores from Markdown emphasis.
  const source = blank
    ? text.replace(blank, (value) => `[${value.replace(/_/g, "\\_")}](#cloze)`)
    : text;
  return (
    <div className="rich">
      <Markdown
        remarkPlugins={formula && math ? [gfm, math.default] : [gfm]}
        rehypePlugins={[
          ...(formula && math ? math.plugins : []),
          ...(code && highlight ? highlight : []),
        ]}
        components={{
          img: ({ src, alt }) =>
            images && typeof src === "string" && src.startsWith("https://") ? (
              <PassageImage key={src} src={src} alt={alt} option={option} />
            ) : null,
          a: ({ children, href }) =>
            blank && href === "#cloze" ? (
              <mark>{children}</mark>
            ) : option || !images || !href ? (
              <span>{children}</span>
            ) : (
              <a href={href} rel="noopener noreferrer" target="_blank">
                {children}
              </a>
            ),
          table: ({ children }) => (
            <div className="tableScroll">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {formula ? prepare(source) : source}
      </Markdown>
    </div>
  );
});

function PassageImage({
  src,
  alt,
  option,
}: {
  option: boolean;
  src: string;
  alt?: string;
}) {
  const [url, set] = useState("");
  if (!url)
    return (
      <span
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.currentTarget.click();
          }
        }}
        onClick={async (e) => {
          e.stopPropagation();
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
      </span>
    );
  return url === "failed" ? (
    option ? (
      <span>图片加载失败</span>
    ) : (
      <a rel="noopener noreferrer" target="_blank" href={src}>
        查看原图 · {alt}
      </a>
    )
  ) : (
    <img src={url} alt={alt} style={{ maxWidth: "100%" }} />
  );
}
