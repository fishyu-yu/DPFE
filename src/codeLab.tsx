import { useEffect, useRef, useState } from "react";
import { basicSetup } from "codemirror";
import { native } from "./platform/storage";
import { EditorView, keymap } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { indentUnit } from "@codemirror/language";
import { indentWithTab, indentSelection } from "@codemirror/commands";
import { completeFromList, snippetCompletion } from "@codemirror/autocomplete";
import { java } from "@codemirror/lang-java";
import { html } from "@codemirror/lang-html";
import { oneDark } from "@codemirror/theme-one-dark";
import { Play, Square, Terminal, FileCode2, CircleAlert } from "lucide-react";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { localJava as engine, starter, javaUnavailable } from "./java";
import { syntaxIssues } from "./javaLint";
import type { Issue } from "./javaSource";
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
  snippetCompletion("public static void main(String[] args) {\n\t${}\n}", {
    label: "psvm",
    detail: "main 方法",
  }),
  snippetCompletion("import java.util.${Scanner};", {
    label: "import",
    detail: "导入类",
  }),
  snippetCompletion("if (${condition}) {\n\t${}\n}", {
    label: "if",
    detail: "条件判断",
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
  ..."public protected private static void String int boolean double return throws Exception else while class new System out println request response application Scanner ArrayList List HashMap Map Arrays Collections Math StringBuilder".split(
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
  const [input, setInput] = useState(q.stdin || "");
  const custom = input !== (q.stdin || "");
  // This snapshot is display-only. Editing invalidates the graded output in save().
  const [last, setLast] = useState<{
    output?: string;
    error?: string;
    stale?: boolean;
    compileError?: boolean;
  }>(() =>
    engine.available() ? { output: answer.output } : { error: javaUnavailable },
  );
  const { error, output, stale } = last;
  const expected = target(q);
  const ok = !stale && !custom && !exam ? checkOutput(q, output) : undefined;
  const status =
    phase ||
    (stale
      ? "待重新运行"
      : error
        ? last.compileError
          ? "编译失败"
          : "未完成"
        : ok === true
          ? "输出匹配"
          : ok === false
            ? "输出不匹配"
            : output !== undefined
              ? "运行完成"
              : "");
  const [problems, setProblems] = useState(false);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const issueList = useRef<HTMLElement>(null);
  const timer = useRef<number | undefined>(undefined);
  function invalidate() {
    controller.current?.abort();
    setLast((prev) =>
      prev.output !== undefined || prev.error ? { ...prev, stale: true } : prev,
    );
  }
  function jump(issue: Issue) {
    const view = editor.current;
    if (!view || issue.to > view.state.doc.length) return;
    view.dispatch({
      selection: { anchor: issue.from, head: issue.to },
      scrollIntoView: true,
    });
    view.focus();
  }
  function check(view: EditorView) {
    clearTimeout(timer.current);
    setIssues([]);
    if (!locked && (mode === "Java" || mode === "JDBC"))
      timer.current = window.setTimeout(
        () => setIssues(syntaxIssues(view.state)),
        300,
      );
  }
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
          { key: "Mod-Alt-l", run: indentSelection },
          indentWithTab,
        ]),
        basicSetup,
        native ? EditorView.lineWrapping : [],
        oneDark,
        lintGutter(),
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
          if (update.selectionSet || update.docChanged) {
            const pos = update.state.selection.main.head;
            const line = update.state.doc.lineAt(pos);
            setCursor({ line: line.number, column: pos - line.from + 1 });
          }
          if (!update.docChanged) return;
          invalidate();
          check(update.view);
          callbacks.current.save({
            draft: update.state.doc.toString(),
            output: undefined,
          });
        }),
      ],
    }));
    check(view);
    return () => {
      clearTimeout(timer.current);
      controller.current?.abort();
      controller.current = null;
      editor.current = null;
      view.destroy();
    };
  }, [locked, mode]);

  useEffect(() => {
    const view = editor.current;
    if (view)
      view.dispatch(
        setDiagnostics(
          view.state,
          issues.map((issue) =>
            issue.from === issue.to &&
            issue.from > view.state.doc.lineAt(issue.from).from
              ? { ...issue, from: issue.from - 1 }
              : issue,
          ),
        ),
      );
  }, [issues]);

  async function run() {
    if (locked || controller.current) return;
    const draft = editor.current?.state.doc.toString();
    if (!draft?.trim()) {
      notify("请先输入代码");
      return;
    }
    const token = new AbortController();
    controller.current = token;
    setPhase("正在加载编译器…");
    setProblems(false);
    if (!custom) callbacks.current.save({ draft, output: undefined });
    try {
      const value = await engine.run(
        { mode, stem: q.stem, draft, input },
        token.signal,
        () => setPhase("正在编译运行…"),
      );
      if (token.signal.aborted) return;
      clearTimeout(timer.current);
      setIssues(value.issues);
      setLast({
        output: value.output,
        error: value.error,
        compileError: value.issues.some((i) => i.severity === "error"),
      });
      if (!custom && !value.error)
        callbacks.current.save({ draft, output: value.output });
    } catch (e) {
      if (!token.signal.aborted)
        setLast({ error: e instanceof Error ? e.message : String(e) });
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
                setLast({ error: "已停止运行" });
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
      <div
        ref={mount}
        onClick={(e) => {
          const view = editor.current;
          if (
            !view ||
            !(e.target instanceof Element) ||
            !e.target.closest(".cm-lint-marker")
          )
            return;
          const line = view.lineBlockAtHeight(e.clientY - view.documentTop);
          const issue = issues.find(
            (i) => i.from >= line.from && i.from <= line.to,
          );
          if (issue) {
            setProblems(true);
            const index = issues.indexOf(issue);
            requestAnimationFrame(() => {
              issueList.current?.querySelectorAll("button")[index]?.focus();
            });
          }
        }}
      />
      <div className="labStatus">
        {mode === "Java" && <span>{engine.label}</span>}
        <span>
          行 {cursor.line}，列 {cursor.column}
        </span>
      </div>
      {mode === "Java" && (!locked || input) && (
        <details open={input !== "" || undefined}>
          <summary>标准输入{custom ? "（自测，不计分）" : ""}</summary>
          <textarea
            aria-label="标准输入"
            maxLength={2000}
            readOnly={locked}
            value={input}
            onChange={(e) => {
              invalidate();
              setInput(e.target.value);
            }}
          />
          {custom && (
            <button
              onClick={() => {
                invalidate();
                setInput(q.stdin || "");
              }}
            >
              恢复题目输入
            </button>
          )}
        </details>
      )}
      <div className="labConsole">
        <div className="labTabs">
          <button
            type="button"
            aria-pressed={!problems}
            onClick={() => setProblems(false)}
          >
            <Terminal size={16} />
            控制台
          </button>
          <button
            type="button"
            aria-pressed={problems}
            onClick={() => setProblems(true)}
          >
            <CircleAlert size={15} />
            问题 {issues.length}
          </button>
          {!problems && (
            <>
              {phase && <LoadingLine />}
              <span
                className={
                  error || ok === false ? "failed" : ok ? "passed" : ""
                }
              >
                {status}
              </span>
            </>
          )}
        </div>
        {problems ? (
          <section ref={issueList} className="labIssues" aria-label="代码问题">
            {!issues.length && (
              <p>
                {mode === "Java" || mode === "JDBC"
                  ? "暂无问题。编译运行可检查类型和引用。"
                  : "暂无问题。编译运行后显示错误位置。"}
              </p>
            )}
            {issues.map((issue, index) => {
              const doc = editor.current?.state.doc;
              if (!doc || issue.from > doc.length) return null;
              const line = doc.lineAt(issue.from);
              return (
                <button
                  type="button"
                  key={index}
                  onClick={() => jump(issue)}
                  className={issue.severity === "error" ? "failed" : "warning"}
                >
                  <strong>
                    {issue.source} · 第 {line.number} 行
                    {!issue.lineOnly && `，第 ${issue.from - line.from + 1} 列`}
                  </strong>
                  {issue.message}
                </button>
              );
            })}
          </section>
        ) : (
          <section role="status">
            {stale && <p>代码或输入已修改，以下为上次运行记录。</p>}
            {error ? (
              <pre className="failed">{error}</pre>
            ) : output !== undefined ? (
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
          </section>
        )}
      </div>
    </section>
  );
}
