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
export interface ImportJob {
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
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `import-report-${created}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function ImportHistory({
  submitted,
  busy,
  append,
}: {
  submitted?: ImportJob;
  busy: boolean;
  append: (job: ImportJob, rows: Q[]) => void;
}) {
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [reload, refresh] = useState(0);
  const [error, setError] = useState(false);
  const [opened, setOpened] = useState<string[]>([]);
  const [loading, setLoading] = useState("");
  const [expanded, expand] = useState(false);
  const attempted = useRef("");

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
      const { questions } = await api<{ questions: Q[] }>(`imports/${job.id}`);
      append(job, questions);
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
        const added = opened.includes(id);
        const warning =
          report.warnings.find((w) => w.includes("题型不兼容")) ??
          report.warnings[0];
        return (
          <article key={id}>
            <div className="row wrap justify-between">
              <strong>
                {job.filename === "paste.txt" ? "粘贴的题目" : job.filename}
              </strong>
              <span
                className={report.warnings.length ? "no" : ""}
                role="status"
              >
                {statusText[status]}
                {active(job) &&
                  report.total > 0 &&
                  ` ${report.done}/${report.total} 段`}
              </span>
            </div>
            <small>
              {new Date(job.created * 1000).toLocaleString("zh-CN", {
                month: "numeric",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}{" "}
              · {report.ai ? "AI 识别" : "规则识别"} · {report.count} 题
            </small>
            {active(job) && (
              <div className="row">
                <LoadingLine />
                可离开页面，稍后回来查看结果。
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
            {!active(job) && !!report.count && (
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
                    : `加入预览（${report.count} 题）`}
              </Button>
            )}
            <details>
              <summary>识别日志与题型</summary>
              <p>
                文件格式：{report.format.toUpperCase()}。原始题型：
                {report.detected.join("、") || "未标明"}
              </p>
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
