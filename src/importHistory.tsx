import { exportFile } from "./platform/share";
import { useEffect, useRef, useState } from "react";
import { Download, Trash2 } from "lucide-react";
import { Button, LoadingLine } from "./common";
import { api, notify, type Q } from "./store";

const statusText = {
  queued: "排队中",
  running: "识别中",
  completed: "识别完成",
  partial: "需要核对",
  failed: "识别失败",
};
export interface AnswerDraft {
  importIds?: string[];
  name: string;
  description: string;
  questions: Q[];
}
export interface ImportJob {
  hasOriginal?: boolean;
  id: string;
  filename: string;
  created: number;
  status: keyof typeof statusText;
  report: {
    format: string;
    ai: boolean;
    total: number;
    done: number;
    count: number;
    pageCount?: number;
    kinds: Record<string, number>;
    detected: string[];
    warnings: string[];
    logs: string[];
  };
}

function active(job: ImportJob) {
  return job.status === "queued" || job.status === "running";
}
function download({ status, report, created }: ImportJob) {
  const blob = new Blob(
    [JSON.stringify({ created, status, ...report }, null, 2)],
    {
      type: "application/json",
    },
  );
  void exportFile(
    new File([blob], `import-report-${created}.json`, { type: blob.type }),
  ).catch(notify);
}

export function ImportHistory({
  importIds,
  submitted,
  busy,
  append,
}: {
  importIds: string[];
  submitted?: ImportJob;
  busy: boolean;
  append: (job: ImportJob, rows: Q[], draft?: AnswerDraft) => void;
}) {
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [reload, refresh] = useState(0);
  const [error, setError] = useState(false);
  const [opened, setOpened] = useState<string[]>([]);
  const [loading, setLoading] = useState("");
  const [expanded, expand] = useState(false);
  const attempted = useRef("");
  // Use edits made while a large result was downloading.
  const latestAppend = useRef(append);
  useEffect(() => {
    latestAppend.current = append;
  }, [append]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function load() {
      try {
        const rows = await api<ImportJob[]>("imports", undefined, "GET", {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setError(false);
        setJobs(rows);
        if (rows.some(active))
          timer = window.setTimeout(
            load,
            rows.some((j) => active(j) && !j.report.ai) ? 650 : 2200,
          );
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [submitted, reload]);

  async function preview(job: ImportJob) {
    setLoading(job.id);
    try {
      const { questions, draft } = await api<{
        questions: Q[];
        draft?: AnswerDraft;
      }>(`imports/${job.id}`);
      latestAppend.current(job, questions, draft);
      setOpened((prev) => [...prev, job.id]);
    } catch (e) {
      notify(e);
    } finally {
      setLoading("");
    }
  }
  useEffect(() => {
    const current = jobs.find((j) => j.id === submitted?.id);
    if (
      !current ||
      active(current) ||
      busy ||
      loading ||
      attempted.current === current.id
    )
      return;
    attempted.current = current.id;
    if (!current.report.ai && current.report.count) void preview(current);
  });

  async function stop(id: string) {
    try {
      await api(`imports/${id}/stop`, {});
    } catch (error) {
      notify(error);
    } finally {
      refresh((n) => n + 1);
    }
  }

  async function remove(job: ImportJob) {
    if (
      !confirm(
        "删除这条导入记录、日志和识别结果？已加入预览或保存的题目不受影响。",
      )
    )
      return;
    try {
      await api(`imports/${job.id}`, undefined, "DELETE");
      refresh((n) => n + 1);
    } catch (e) {
      notify(e);
    }
  }

  if (!jobs.length && !error) return null;
  const shown = expanded
    ? jobs
    : jobs.filter((j, i) => !i || active(j) || j.id === submitted?.id);
  return (
    <section className="importHistory" aria-label="导入记录">
      <div className="row wrap justify-between">
        <h2>导入记录</h2>
        <small>最多 10 条，保留 7 天</small>
      </div>
      {error && (
        <div className="row wrap no" role="alert">
          暂时无法读取导入记录
          <Button
            size="sm"
            variant="outline"
            onClick={() => refresh((n) => n + 1)}
          >
            重新加载
          </Button>
        </div>
      )}
      {shown.map((job) => {
        const { report, status, id } = job;
        const answers = report.format === "answers";
        const count = report.pageCount ?? report.count;
        const added = opened.includes(id);
        const warning =
          report.warnings.find((w) => w.includes("题型不兼容")) ??
          report.warnings[0];
        return (
          <article key={id}>
            <div className="row wrap justify-between">
              <strong>
                {!answers && job.filename === "paste.txt"
                  ? "粘贴的题目"
                  : job.filename}
              </strong>
              <span
                className={report.warnings.length ? "no" : ""}
                role="status"
              >
                {answers
                  ? statusText[status].replace("识别", "补全")
                  : statusText[status]}
                {active(job) &&
                  report.total > 0 &&
                  ` ${report.done}/${report.total} ${answers ? "题" : "段"}`}
              </span>
            </div>
            <small>
              {new Date(job.created * 1000).toLocaleString("zh-CN", {
                month: "numeric",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}{" "}
              · {answers ? "AI 补充缺项" : report.ai ? "AI 识别" : "规则识别"} ·{" "}
              {count} 题
              {count !== report.count && `（按小题计 ${report.count} 题）`}
            </small>
            {active(job) && (
              <div className="row">
                <LoadingLine />
                可离开页面，稍后回来查看结果。
                {answers && (
                  <Button size="sm" variant="outline" onClick={() => stop(id)}>
                    停止
                  </Button>
                )}
              </div>
            )}
            {report.count > 0 && (
              <p>
                {Object.entries(report.kinds)
                  .map(([kind, n]) => `${kind} ${n}`)
                  .join("　")}
              </p>
            )}
            {warning && (
              <p className="importWarning" role="alert">
                {warning}
                {report.warnings.length > 1 &&
                  `（共 ${report.warnings.length} 条提示，详见日志）`}
              </p>
            )}
            {!active(job) && (answers || !!report.count) && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy || !!loading || added}
                onClick={() => preview(job)}
              >
                {added
                  ? "已加入预览"
                  : loading === id
                    ? "加载中…"
                    : answers
                      ? report.count
                        ? "应用补全结果"
                        : "恢复原草稿"
                      : `加入预览（${count} 题）`}
              </Button>
            )}
            <details>
              <summary>{answers ? "补全日志" : "识别日志与题型"}</summary>
              {!answers && (
                <p>
                  文件格式：{report.format.toUpperCase()}。原始题型：
                  {report.detected.join("、") || "未标明"}
                </p>
              )}
              {report.warnings.map((w, i) => (
                <p className="no" key={i}>
                  {w}
                </p>
              ))}
              {report.logs.map((l, i) => (
                <p key={i}>{l}</p>
              ))}
              <small>
                诊断只包含时间、格式、题型、计数和处理日志。提交 Issue
                前请检查内容。
              </small>
              <div className="row wrap">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => download(job)}
                >
                  <Download />
                  下载 Issue 诊断
                </Button>
                {!active(job) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={importIds.includes(job.id)}
                    title={
                      importIds.includes(job.id)
                        ? "请先保存题库，再删除导入记录"
                        : undefined
                    }
                    onClick={() => remove(job)}
                  >
                    <Trash2 />
                    删除记录
                  </Button>
                )}
              </div>
            </details>
          </article>
        );
      })}
      {jobs.length > 1 && (expanded || shown.length < jobs.length) && (
        <Button variant="outline" size="sm" onClick={() => expand(!expanded)}>
          {expanded ? "收起历史记录" : `查看全部 ${jobs.length} 条记录`}
        </Button>
      )}
    </section>
  );
}
