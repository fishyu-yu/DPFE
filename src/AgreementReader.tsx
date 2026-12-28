import { createElement, useLayoutEffect, useRef, type ReactNode } from "react";
import snapshot from "../agreement/index.html?raw";
import { agreementNames, isAgreement } from "./AccountPrivacy";
import { currentServer } from "./apiClient";

// Parse the bundled policy snapshot only. Never mount its scripts, menus,
// styles or raw HTML in the privileged App WebView.
const source = new DOMParser().parseFromString(snapshot, "text/html");
const allowed = new Set([
  "p",
  "h2",
  "strong",
  "br",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "a",
]);
type Policy = keyof typeof agreementNames;
type Destination = { page: Policy; section?: string };

export default function AgreementReader({
  page,
  section,
  follow,
}: Destination & { follow?: (target: Destination) => void }) {
  const body = useRef<HTMLDivElement>(null);
  const doc = source.getElementById(page)!;
  useLayoutEffect(() => {
    const root = body.current!;
    const heading =
      section &&
      Array.from(root.querySelectorAll("h2")).find((el) => el.id === section);
    if (heading) heading.scrollIntoView({ block: "start" });
    else root.scrollTop = 0;
  }, [page, section]);

  function render(node: Node, key: number): ReactNode {
    if (node.nodeType === Node.TEXT_NODE) {
      if (
        !node.textContent?.trim() &&
        node.parentElement?.matches("table,thead,tbody,tr")
      )
        return null;
      return node.textContent;
    }
    if (!(node instanceof Element) || !allowed.has(node.localName)) return null;
    const tag = node.localName;
    const children = Array.from(node.childNodes, render);
    if (tag === "br") return <br key={key} />;
    if (tag === "a") {
      const href = node.getAttribute("href") || "";
      if (href.startsWith("#")) {
        const id = href.slice(1);
        const destination = id.split("-")[0];
        if (!isAgreement(destination)) return children;
        const anchor = id === destination ? undefined : id;
        return (
          <a
            key={key}
            href={"#/" + destination + (anchor ? "/" + anchor : "")}
            onClick={
              follow
                ? (e) => {
                    e.preventDefault();
                    follow({ page: destination, section: anchor });
                  }
                : undefined
            }
          >
            {children}
          </a>
        );
      }
      return /^(https:\/\/|mailto:)/.test(href) ? (
        <a key={key} href={href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      ) : (
        children
      );
    }
    if (tag === "table")
      return (
        <div key={key} className="agreementTable" tabIndex={0}>
          <table aria-label={node.getAttribute("aria-label") || undefined}>
            {children}
          </table>
        </div>
      );
    return createElement(
      tag,
      {
        key,
        id: tag === "h2" ? node.id : undefined,
        scope: node.getAttribute("scope") || undefined,
      },
      children,
    );
  }

  return (
    <div ref={body} className="agreementText" tabIndex={0}>
      <small>
        {doc.querySelector(".meta span")?.textContent} ·{" "}
        {doc.querySelector("time")?.textContent}
        <br />
        当前连接：{currentServer()}
      </small>
      {Array.from(doc.children, render)}
      <a
        className="agreementOriginal"
        href={"https://dpfe-agreement.f1shyu.com/#" + page}
        target="_blank"
        rel="noopener noreferrer"
      >
        {agreementNames[page]}网页版 ↗
      </a>
    </div>
  );
}
