import { Corrections } from "./corrections";
import { TopicAdmin } from "./topics";
import { exportFile } from "./platform/share";
import { useState, useEffect, lazy } from "react";
import {
  Button,
  Tabs,
  Wait,
  Empty,
  LoadingRegion,
  PreferenceInput,
} from "./common";
import { api, refresh, notify, go, type Full } from "./store";
import { MailSettings, UpdateSettings } from "./maintenance";
import { FileDown, Plus, Trash2 } from "lucide-react";
const ChatReports = lazy(() => import("./chatReports"));
const Members = lazy(() => import("./members"));
const Backup = lazy(() => import("./backup"));
const Audit = lazy(() => import("./audit"));
const SiteSettings = lazy(() => import("./site_settings"));
const PackAdmin = lazy(() => import("./packAdmin"));

type Member = {
  id: string;
  name: string;
  admin: boolean;
  disabled: boolean;
  used: number;
};
type Shared = {
  packSource: boolean;
  onlineOnly: boolean;
  id: string;
  name: string;
  author: string;
  count: number;
  disabled: boolean;
  public: boolean;
  builtIn: boolean;
};
type AdminData = {
  official_packs: boolean;
  registration: boolean;
  quota: number;
  shared_ai: boolean;
  guest_ai: boolean;
  guest_quota: number;
  users: Member[];
  courses: Shared[];
};
const labels: Record<string, string> = {
  overview: "概览",
  topics: "知识点",
  corrections: "纠错",
  members: "成员",
  banks: "题库",
  packs: "内容包",
  site: "站点设置",
  backup: "备份恢复",
  logs: "日志",
  reports: "举报处理",
};

async function download(c: Shared) {
  const { name, description, questions } = await api<Full>(
    "admin/bank/" + c.id,
  );
  const blob = new Blob(
    [JSON.stringify({ name, description, questions }, null, 2)],
    { type: "application/json" },
  );
  await exportFile(
    new File([blob], name.replace(/[^\p{L}\p{N}._-]/gu, "_") + ".json", {
      type: blob.type,
    }),
  );
}

function Banks({
  courses,
  reload,
}: {
  courses: Shared[];
  reload: () => Promise<void>;
}) {
  const [query, Q] = useState(""),
    [busy, B] = useState(false);
  const entries = courses.filter((c) =>
    (c.name + c.author).toLowerCase().includes(query.toLowerCase()),
  );
  async function restrict(c: Shared, rotate = false) {
    const verb = c.disabled ? "恢复共享" : "暂停共享";
    if (
      !confirm(
        rotate
          ? "撤销现有成员的共享权限并更换分享码？题库也将从广场下架。"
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
        placeholder="搜索题库或创建者"
        value={query}
        onChange={(e) => Q(e.target.value)}
      />
      {entries.map((c) => (
        <div className="listRow wrap" key={c.id}>
          <div>
            <strong>{c.name}</strong>
            <small className="block">
              {c.author} · {c.count} 题 ·{" "}
              {c.disabled ? "共享已暂停" : c.public ? "站内公开" : "非公开"}
            </small>
          </div>
          <div
            className="row wrap adminActions"
            role="group"
            aria-label={c.name}
          >
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => go("catalog/" + c.id)}
            >
              编辑
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => download(c).catch(notify)}
            >
              <FileDown /> 导出 JSON 题库
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => restrict(c)}
            >
              {c.disabled ? "恢复共享" : "暂停共享"}
            </Button>
            {!c.packSource && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => restrict(c, true)}
              >
                撤销共享并更换分享码
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="no"
              disabled={busy}
              onClick={() => remove(c)}
            >
              <Trash2 /> 删除题库
            </Button>
          </div>
        </div>
      ))}
      {!entries.length && <Empty>没有匹配的题库。</Empty>}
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
            official_packs: f.has("official_packs"),
            registration: f.has("registration"),
            quota: Number(f.get("quota")),
            shared_ai: f.has("shared_ai"),
            guest_ai: f.has("guest_ai"),
            guest_quota: Number(f.get("guest_quota")),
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
        <PreferenceInput
          name="official_packs"
          defaultChecked={data.official_packs}
        />
        开放官方内容包
      </label>
      <small>关闭后停止浏览、下载和更新，已安装的题库仍可练习。</small>
      <label className="row">
        <PreferenceInput
          name="registration"
          defaultChecked={data.registration}
        />
        允许新用户注册
      </label>
      <small>注册需验证邮箱。请在下方配置发信邮箱。</small>
      <label className="row">
        <PreferenceInput name="shared_ai" defaultChecked={data.shared_ai} />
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
      <label className="row">
        <PreferenceInput name="guest_ai" defaultChecked={data.guest_ai} />
        允许访客使用站点 AI
      </label>
      <small>
        访客和未配置个人接口的体验账号可以提问和补充解析，会消耗全局 AI
        的额度。上方每人上限为 0 时，所有 AI 调用都会暂停。
      </small>
      <label>
        全站访客每日共享请求上限
        <input
          name="guest_quota"
          type="number"
          required
          min={0}
          max={10000}
          defaultValue={data.guest_quota}
        />
        <small>所有访客共用，填 0 暂停访客调用。北京时间 0 点重置。</small>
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
          导入题库
        </Button>
      </div>
      <Tabs
        items={Object.values(labels)}
        value={labels[view]}
        onChange={(v) =>
          go("admin/" + Object.keys(labels).find((k) => labels[k] === v))
        }
      />
      <LoadingRegion>
        {view === "corrections" && <Corrections admin />}
        {view === "topics" && <TopicAdmin />}
        {view === "members" && <Members users={data.users} reload={reload} />}
        {view === "banks" && <Banks courses={data.courses} reload={reload} />}
        {view === "packs" && (
          <PackAdmin courses={data.courses} reload={reload} />
        )}
        {view === "site" && (
          <div className="settingsBlock">
            <UpdateSettings />
            <Policy data={data} reload={reload} />
            <MailSettings />
            <LoadingRegion>
              <SiteSettings reload={reload} />
            </LoadingRegion>
          </div>
        )}
        {view === "backup" && <Backup />}
        {view === "reports" && <ChatReports />}
        {(view === "overview" || view === "logs") && (
          <Audit overview={view === "overview"} />
        )}
      </LoadingRegion>
    </div>
  );
}
