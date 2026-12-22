import { useEffect, useRef, useState } from "react";
import { basicSetup } from "codemirror";
import { EditorView, keymap } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { indentUnit } from "@codemirror/language";
import { indentWithTab } from "@codemirror/commands";
import { completeFromList, snippetCompletion } from "@codemirror/autocomplete";
import { java } from "@codemirror/lang-java";
import { html } from "@codemirror/lang-html";
import { oneDark } from "@codemirror/theme-one-dark";
import { Play, Square, Terminal, FileCode2 } from "lucide-react";
import {
  execute,
  prepare,
  starter,
  javaUnavailable,
  supportsJava,
} from "./java";
import {
  checkOutput,
  counterTask,
  formParams,
  target,
  type Mode,
} from "./program";
import { type Q, type Result, notify } from "./store";
import { LoadingLine } from "./common";
import "./codeLab.css";

const completions = completeFromList([
  snippetCompletion("System.out.println(${value});", {
    label: "sout",
    detail: "System.out.println",
  }),
  snippetCompletion("for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n\t${}\n}", {
    label: "fori",
  }),
  snippetCompletion('request.getParameter("${name}")', {
    label: "getParameter",
  }),
  snippetCompletion("PrintWriter out = response.getWriter();", {
    label: "getWriter",
  }),
  ..."public protected private static void String int boolean double return throws Exception if else while class new System out println request response application".split(
    " ",
  ),
]);

function hint(mode: Mode, stem: string) {
  if (mode === "JDBC")
    return "模拟 JDBC · 只记录 Statement 的 SQL，不连接数据库。按表格顺序写列，每条 INSERT 插入一行。";
  if (mode === "JSP")
    return (
      "模拟 JSP · 支持 HTML、<% … %> 和 <%= … %>。" +
      (counterTask(stem) ? "连续请求两次，读取 application 计数。" : "")
    );
  if (mode === "Servlet")
    return (
      "模拟 Servlet · 上下文 /app，可写方法、方法体或完整类。" +
      formParams(stem)
        .map(([k, v]) => `${k}=${v}`)
        .join("，")
    );
  return "浏览器本地编译 · 支持单文件 Java 或 main 方法体。";
}

interface Props {
  q: Q;
  mode: Mode;
  answer: Partial<Result>;
  exam: boolean;
  locked: boolean;
  save: (result: Partial<Result>) => void;
}
export default function CodeLab({
  q,
  mode,
  answer,
  exam,
  locked,
  save,
}: Props) {
  const mount = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const controller = useRef<AbortController | null>(null);
  const [phase, setPhase] = useState("");
  const [error, setError] = useState(() =>
    supportsJava() ? "" : javaUnavailable,
  );
  const [input, setInput] = useState(q.stdin || "");
  const [trial, setTrial] = useState<string>();
  const custom = input !== (q.stdin || "");
  const output = custom ? trial : answer.output;
  const expected = target(q);
  const ok = !custom && !exam ? checkOutput(q, output) : undefined;
  const callbacks = useRef({ save, run });
  callbacks.current = { save, run };
  useEffect(() => {
    const view = (editor.current = new EditorView({
      parent: mount.current!,
      doc: answer.draft ?? (locked ? "" : starter(mode, q.stem)),
      extensions: [
        keymap.of([
          {
            key: "Mod-Enter",
            run: () => {
              void callbacks.current.run();
              return true;
            },
          },
          indentWithTab,
        ]),
        ...(window.matchMedia("(max-width: 520px)").matches
          ? [EditorView.lineWrapping]
          : []),
        basicSetup,
        oneDark,
        indentUnit.of("    "),
        mode === "JSP" ? html() : java(),
        EditorState.languageData.of(() => [{ autocomplete: completions }]),
        EditorView.contentAttributes.of({
          "aria-label": "代码编辑器",
          spellcheck: "false",
        }),
        EditorState.readOnly.of(locked),
        EditorView.editable.of(!locked),
        EditorState.changeFilter.of((tr) => {
          if (tr.newDoc.length <= 12000) return true;
          notify("代码最多 12000 个字符");
          return false;
        }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          controller.current?.abort();
          setError("");
          setTrial(undefined);
          callbacks.current.save({
            draft: update.state.doc.toString(),
            output: undefined,
          });
        }),
      ],
    }));
    return () => {
      controller.current?.abort();
      controller.current = null;
      editor.current = null;
      view.destroy();
    };
  }, [locked, mode]);

  async function run() {
    if (locked || controller.current) return;
    const draft = editor.current?.state.doc.toString();
    if (!draft?.trim()) {
      setError("请先输入代码");
      return;
    }
    const token = new AbortController();
    controller.current = token;
    setPhase("正在加载编译器…");
    setError("");
    setTrial(undefined);
    if (!custom) callbacks.current.save({ draft, output: undefined });
    try {
      const value = await execute(
        prepare(mode, q.stem, draft),
        input,
        token.signal,
        () => setPhase("正在编译运行…"),
      );
      if (token.signal.aborted) return;
      if (custom) setTrial(value);
      else callbacks.current.save({ draft, output: value });
    } catch (e) {
      if (!token.signal.aborted)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (controller.current === token) {
        controller.current = null;
        setPhase("");
      }
    }
  }
  return (
    <section className="codeLab" aria-label="Java 在线练习">
      <div className="labBar">
        <span>
          <FileCode2 size={16} />
          {mode === "Java"
            ? "Main.java"
            : mode === "JSP"
              ? "index.jsp"
              : mode + " · Java"}
        </span>
        {!locked && (
          <button
            type="button"
            className={phase ? "stop" : ""}
            onClick={() => {
              if (phase) {
                controller.current?.abort();
                setError("已停止运行");
              } else void run();
            }}
          >
            {phase ? (
              <>
                <Square size={14} />
                停止
              </>
            ) : (
              <>
                <Play size={14} fill="currentColor" />
                编译运行<kbd>Ctrl ↵</kbd>
              </>
            )}
          </button>
        )}
      </div>
      <div ref={mount} />
      {mode === "Java" && (!locked || input) && (
        <details open={input !== "" || undefined}>
          <summary>标准输入{custom ? "（自测，不计分）" : ""}</summary>
          <textarea
            aria-label="标准输入"
            maxLength={2000}
            readOnly={locked}
            value={input}
            onChange={(e) => {
              controller.current?.abort();
              setError("");
              setTrial(undefined);
              setInput(e.target.value);
            }}
          />
          {custom && (
            <button
              onClick={() => {
                controller.current?.abort();
                setInput(q.stdin || "");
                setError("");
              }}
            >
              恢复题目输入
            </button>
          )}
        </details>
      )}
      <div className="labConsole" role="status">
        <div>
          <Terminal size={16} />
          控制台
          {phase && <LoadingLine />}
          <span
            className={error || ok === false ? "failed" : ok ? "passed" : ""}
          >
            {phase ||
              (error
                ? "未完成"
                : ok === true
                  ? "输出匹配"
                  : ok === false
                    ? "输出不匹配"
                    : output !== undefined
                      ? "运行完成"
                      : "")}
          </span>
        </div>
        {error ? (
          <pre className="failed">{error}</pre>
        ) : !phase && output !== undefined ? (
          <>
            <pre>{output || "（无输出）"}</pre>
            {ok === false && (
              <>
                <div>预期输出</div>
                <pre>{expected}</pre>
              </>
            )}
          </>
        ) : (
          <p>{hint(mode, q.stem)}</p>
        )}
        {!locked && expected && (
          <p>
            {exam
              ? "考试按最后一次题目输入的运行结果判分，修改代码后请重新运行。"
              : custom
                ? "自测不参与判分，提交时使用题目输入的运行结果。"
                : "可反复运行，提交后计分。"}
          </p>
        )}
        {!expected && <p>本题没有确定的输出，请对照参考答案自评。</p>}
      </div>
    </section>
  );
}
