import { useEffect, useState } from "react";
import { Button } from "./common";
import { api, notify } from "./store";

interface Report {
  id: number;
  author: string;
  reporter: string;
  snapshot: string;
  created: number;
  reason: string;
  removed: number;
  muted_until: number | null;
  self: number;
}

const date = (timestamp: number) =>
  new Date(timestamp * 1000).toLocaleString("zh-CN");

export default function ChatReports() {
  const [reports, setReports] = useState<Report[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    setBusy(true);
    setError("");
    try {
      setReports(await api<Report[]>("admin/reports"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);

  async function decide(item: Report, action: "remove" | "mute" | "resolve") {
    if (
      action === "remove" &&
      !confirm("从聊天室删除这条消息？举报快照将保留供处理。")
    )
      return;
    if (action === "mute" && !confirm(`将「${item.author}」禁言 24 小时？`))
      return;
    setBusy(true);
    try {
      await api(`admin/reports/${item.id}`, { action });
      await load();
    } catch (e) {
      notify(e);
      setBusy(false);
    }
  }

  return (
    <section className="settingsBlock" aria-label="待处理举报">
      <div className="sectionHead">
        <h2>待处理举报</h2>
        <Button size="sm" variant="outline" onClick={load} disabled={busy}>
          刷新
        </Button>
      </div>
      {error && (
        <p className="no" role="alert">
          {error}
        </p>
      )}
      {!error && !reports?.length && (
        <p className="muted" role="status">
          {busy ? "正在读取…" : "没有待处理的举报"}
        </p>
      )}
      {reports?.map((item) => (
        <article key={item.id} className="grid gap-3 border-b pb-5">
          <div className="sectionHead">
            <strong>{item.reason}</strong>
            <small>{date(item.created)}</small>
          </div>
          <p>
            <bdi>{item.author}</bdi>：<bdi>{item.snapshot}</bdi>
          </p>
          <small>
            举报人：<bdi>{item.reporter}</bdi>
          </small>
          <div className="row wrap">
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !!item.removed}
              onClick={() => decide(item, "remove")}
            >
              {item.removed ? "消息已删除" : "删除消息"}
            </Button>
            {!item.self &&
              (item.muted_until && item.muted_until * 1000 > Date.now() ? (
                <small>禁言至 {date(item.muted_until)}</small>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => decide(item, "mute")}
                >
                  禁言 24 小时
                </Button>
              ))}
            <Button
              size="sm"
              disabled={busy}
              onClick={() => decide(item, "resolve")}
            >
              标记已处理
            </Button>
          </div>
        </article>
      ))}
      {reports?.length === 50 && (
        <small>按举报时间显示最早 50 条，处理后自动补入后续记录。</small>
      )}
    </section>
  );
}
