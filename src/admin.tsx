import { useState, useEffect, lazy, Suspense } from "react";
import { Button, Tabs, Wait, Empty, Popup } from "./common";
import { api, refresh, notify, go, type Full } from "./store";
import { Ellipsis, FileDown, Plus, Trash2 } from "lucide-react";
const Members = lazy(() => import("./members"));
const Backup = lazy(() => import("./backup"));
const Audit = lazy(() => import("./audit"));
const SiteSettings = lazy(() => import("./site_settings"));

type Member = {
  id: string;
  name: string;
  admin: boolean;
  disabled: boolean;
  used: number;
};
type Shared = {
  id: string;
  name: string;
  author: string;
  count: number;
  disabled: boolean;
  public: boolean;
  builtIn: boolean;
};
type AdminData = {
  registration: boolean;
  quota: number;
  invite: boolean;
  shared_ai: boolean;
  users: Member[];
  courses: Shared[];
};
const labels: Record<string, string> = {
  overview: "概览",
  members: "成员",
  banks: "题库",
  site: "站点设置",
  backup: "备份恢复",
  logs: "日志",
};

async function download(c: Shared) {
  const { name, description, questions } = await api<Full>(
    "admin/bank/" + c.id,
  );
  const blob = new Blob(
    [JSON.stringify({ name, description, questions }, null, 2)],
    { type: "application/json" },
  );
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name.replace(/[^\p{L}\p{N}._-]/gu, "_") + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function Banks({
  courses,
  reload,
}: {
  courses: Shared[];
  reload: () => Promise<void>;
}) {
  const [selected, select] = useState<Shared>(),
    [query, Q] = useState(""),
    [busy, B] = useState(false);
  const entries = courses.filter((c) =>
    (c.name + c.author).toLowerCase().includes(query.toLowerCase()),
  );
  async function restrict(c: Shared, rotate = false) {
    const verb = c.disabled ? "恢复共享" : "暂停共享";
    if (
      !confirm(
        rotate
          ? "撤销现有成员的共享权限并更换分享码？课程也将从广场下架。"
          : `${verb}「${c.name}」？${!c.disabled ? "不删除原题和个人记录。" : ""}`,
      )
    )
      return;
    B(true);
    try {
      await api("admin/" + (rotate ? "rotate/" + c.id : "course"), {
        id: c.id,
        disabled: !c.disabled,
      });
      await reload();
      select(undefined);
      notify("共享权限已更新");
    } catch (e) {
      notify(e);
    } finally {
      B(false);
    }
  }
  async function remove(c: Shared) {
    if (
      !confirm(
        `永久删除「${c.name}」及其中全部题目？${
          c.builtIn
            ? "内置题库删除后不会在重启时恢复。"
            : "其他成员也将无法再练习。"
        }`,
      )
    )
      return;
    B(true);
    try {
      await api("admin/bank/" + c.id, undefined, "DELETE");
      await reload();
      select(undefined);
      notify("题库已删除");
    } catch (e) {
      notify(e);
    } finally {
      B(false);
    }
  }
  return (
    <section className="spaced">
      <input
        type="search"
        aria-label="搜索题库"
        placeholder="搜索课程或创建者"
        value={query}
        onChange={(e) => Q(e.target.value)}
      />
      {entries.map((c) => (
        <div className="listRow" key={c.id}>
          <button
            className="text-left min-w-0"
            onClick={() => go("catalog/" + c.id)}
          >
            <strong>{c.name}</strong>
            <small className="block">
              {c.author} · {c.count} 题 ·{" "}
              {c.disabled ? "共享已暂停" : c.public ? "站内公开" : "非公开"}
            </small>
          </button>
          <div className="row">
            <Button
              size="sm"
              variant="outline"
              onClick={() => go("catalog/" + c.id)}
            >
              编辑
            </Button>
            <button
              className="icon"
              aria-label={c.name + "更多操作"}
              onClick={() => select(c)}
            >
              <Ellipsis />
            </button>
          </div>
        </div>
      ))}
      {!entries.length && <Empty>没有匹配的课程。</Empty>}
      {selected && (
        <Popup title={selected.name} close={() => select(undefined)}>
          <Button
            variant="outline"
            onClick={() => download(selected).catch(notify)}
          >
            <FileDown />
            导出 JSON 题库
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => restrict(selected)}
          >
            {selected.disabled ? "恢复共享" : "暂停共享"}
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => restrict(selected, true)}
          >
            撤销共享并更换分享码
          </Button>
          <Button
            variant="ghost"
            className="no"
            disabled={busy}
            onClick={() => remove(selected)}
          >
            <Trash2 />
            删除题库
          </Button>
        </Popup>
      )}
    </section>
  );
}
function Policy({
  data,
  reload,
}: {
  data: AdminData;
  reload: () => Promise<void>;
}) {
  const [busy, B] = useState(false);
  return (
    <form
      className="settingsBlock spaced"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (
          data.registration &&
          !f.has("registration") &&
          !confirm(
            "关闭注册会同时结束所有体验账号的会话，正式账号不受影响。确认关闭？",
          )
        )
          return;
        B(true);
        try {
          await api("admin/settings", {
            registration: f.has("registration"),
            quota: Number(f.get("quota")),
            shared_ai: f.has("shared_ai"),
          });
          await reload();
          notify("站点规则已保存");
        } catch (e) {
          notify(e);
        } finally {
          B(false);
        }
      }}
    >
      <h2>访问与用量</h2>
      <label className="row">
        <input
          name="registration"
          type="checkbox"
          defaultChecked={data.registration}
        />
        允许新用户注册
      </label>
      <small>
        {data.invite
          ? "邀请码已启用，可在成员页更换。"
          : "未设置邀请码，开放注册时允许访客体验。"}
      </small>
      <label className="row">
        <input
          name="shared_ai"
          type="checkbox"
          defaultChecked={data.shared_ai}
        />
        允许成员使用站点 AI
      </label>
      <label>
        每人每天的 AI 请求上限
        <input
          name="quota"
          type="number"
          required
          min={0}
          max={10000}
          defaultValue={data.quota}
        />
        <small>包括个人接口，填 0 暂停调用。额度按北京时间 0 点更新。</small>
      </label>
      <Button disabled={busy}>保存站点设置</Button>
    </form>
  );
}
export default function Admin({ tab = "overview" }: { tab?: string }) {
  const [data, set] = useState<AdminData>(),
    [error, E] = useState("");
  useEffect(() => {
    api<AdminData>("admin")
      .then(set)
      .catch((e) => E(e.message));
  }, []);
  async function reload() {
    set(await api<AdminData>("admin"));
    await refresh();
  }
  if (!data) return <Wait error={error} />;
  const view = Object.hasOwn(labels, tab) ? tab : "overview";
  return (
    <div className="admin">
      <div className="pageHead">
        <h1>管理后台</h1>
        <Button onClick={() => go("catalog")}>
          <Plus />
          导入课程
        </Button>
      </div>
      <Tabs
        items={Object.values(labels)}
        value={labels[view]}
        onChange={(v) =>
          go("admin/" + Object.keys(labels).find((k) => labels[k] === v))
        }
      />
      <Suspense fallback={<Wait />}>
        {view === "members" && <Members users={data.users} reload={reload} />}
        {view === "banks" && <Banks courses={data.courses} reload={reload} />}
        {view === "site" && (
          <div className="settingsBlock">
            <Policy data={data} reload={reload} />
            <SiteSettings reload={reload} />
          </div>
        )}
        {view === "backup" && <Backup />}
        {(view === "overview" || view === "logs") && (
          <Audit overview={view === "overview"} />
        )}
      </Suspense>
    </div>
  );
}
