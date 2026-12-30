import { useEffect, useState } from "react";
import { Button, Empty, Wait } from "./common";
import { api, notify } from "./store";

type Summary = {
  users: number;
  active7: number;
  courses: number;
  questions: number;
  answers7: number;
  aiToday: number;
  ai7: number;
  errors7: number;
};
type Entry = {
  id: number;
  at: number;
  actor: string;
  action: string;
  target: string;
  detail: string;
};
const actions: Record<string, string> = {
  "auth.login": "登录",
  "auth.logout": "退出登录",
  "auth.register": "注册",
  "admin.change": "后台变更",
  "pack.publish": "发布内容包",
  "pack.list": "上架或切换内容包版本",
  "pack.unlist": "下架内容包",
  "pack.edit": "修改内容包说明",
  "ai.call": "调用 AI",
  update: "更新数据",
  error: "请求错误",
};
const timestamp = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  dateStyle: "short",
  timeStyle: "medium",
});

function useAudit<T>(path: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    api<T>(path)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [path, revision]);
  function reload() {
    setData(undefined);
    setError("");
    setRevision((n) => n + 1);
  }
  return { data, error, reload };
}

function Overview() {
  const { data, error } = useAudit<Summary>("audit/overview");
  if (!data) return <Wait error={error} />;
  const metrics: [string, number][] = [
    ["正式用户", data.users],
    ["近 7 天活跃用户", data.active7],
    ["题库总数", data.courses],
    ["题目总数", data.questions],
    ["今日 AI 调用", data.aiToday],
    ["近 7 天 AI 调用", data.ai7],
    ["近 7 天答题（约）", data.answers7],
    ["近 7 天错误", data.errors7],
  ];
  return (
    <section className="settingsBlock mt-6">
      <dl className="grid grid-cols-2 gap-y-5 gap-x-3 sm:grid-cols-4">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt className="muted">{label}</dt>
            <dd className="text-xl font-semibold">
              {value.toLocaleString("zh-CN")}
            </dd>
          </div>
        ))}
      </dl>
      <small>
        按北京时间统计，近 7 天含今天。正式用户答题或调用 AI
        即计为活跃，答题数根据已同步的个人进度估算。
      </small>
    </section>
  );
}

function Logs() {
  const { data: entries, error, reload } = useAudit<Entry[]>("audit/logs");
  const [busy, setBusy] = useState(false);
  if (!entries) return <Wait error={error} />;
  async function clear() {
    if (!confirm("永久删除 30 天前的审计日志？此操作无法撤销。")) return;
    setBusy(true);
    try {
      const { deleted } = await api<{ deleted: number }>("audit/clear", {});
      notify(deleted ? `已清理 ${deleted} 条日志` : "没有需要清理的日志");
      reload();
    } catch (e) {
      notify(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mt-6">
      <div className="sectionHead wrap">
        <h2>审计日志</h2>
        <Button
          variant="outline"
          size="sm"
          disabled={busy || !entries.length}
          onClick={clear}
        >
          {busy ? "清理中…" : "清理 30 天前的日志"}
        </Button>
      </div>
      <small>最近 100 条，按北京时间倒序排列。</small>
      {entries.length ? (
        <ol>
          {entries.map(({ id, actor, at, action, target, detail }) => (
            <li key={id} className="listRow wrap">
              <div className="min-w-0">
                <strong>
                  <bdi>{actor}</bdi>
                </strong>{" "}
                {Object.hasOwn(actions, action) ? actions[action] : action}
                {target && (
                  <>
                    ：<bdi>{target}</bdi>
                  </>
                )}
                {detail && <small className="block">{detail}</small>}
              </div>
              <time className="muted" dateTime={new Date(at).toISOString()}>
                {timestamp.format(at)}
              </time>
            </li>
          ))}
        </ol>
      ) : (
        <Empty>暂无审计日志。</Empty>
      )}
    </section>
  );
}

export default function Audit({ overview = false }: { overview?: boolean }) {
  return overview ? <Overview /> : <Logs />;
}
