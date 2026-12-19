import { useState, useEffect } from "react";
import { Button, Tabs, Wait, Empty } from "./common";
import { api, refresh, notify, go } from "./store";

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
};
type AdminData = {
  registration: boolean;
  quota: number;
  invite: boolean;
  shared_ai: boolean;
  configured: boolean;
  users: Member[];
  courses: Shared[];
};
export default function Admin() {
  const [data, set] = useState<AdminData>(),
    [error, E] = useState(""),
    [busy, B] = useState(false),
    [tab, T] = useState("成员");
  useEffect(() => {
    api<AdminData>("admin")
      .then(set)
      .catch((e) => E(e.message));
  }, []);
  if (!data) return <Wait error={error} />;
  async function save(action: string, body: unknown) {
    B(true);
    try {
      await api("admin/" + action, body);
      set(await api<AdminData>("admin"));
      await refresh();
      notify("已更新");
    } catch (e) {
      notify(e);
    } finally {
      B(false);
    }
  }
  const moderation = (v: Member | Shared, type: "user" | "course") => {
    const verb = v.disabled ? "恢复" : type === "user" ? "停用" : "暂停共享";
    return (
      <Button
        disabled={busy}
        size="sm"
        variant="outline"
        onClick={() => {
          if (confirm(`确认${verb}「${v.name}」？`))
            void save(type, { id: v.id, disabled: !v.disabled });
        }}
      >
        {verb}
      </Button>
    );
  };
  return (
    <>
      <div className="pageHead">
        <h1>管理后台</h1>
        <Button onClick={() => go("import")}>导入课程</Button>
      </div>
      <p className="muted">
        {data.users.length} 个正式账号 · 今日共调用 AI{" "}
        {data.users.reduce((n, u) => n + u.used, 0)} 次
      </p>
      <Tabs items={["成员", "共享题库", "站点设置"]} value={tab} onChange={T} />
      {tab === "成员" &&
        data.users.map((u) => (
          <div className="listRow" key={u.id}>
            <div>
              <strong>{u.name}</strong>
              <small className="block">
                {u.admin ? "管理员" : u.disabled ? "已停用" : "成员"} · 今日 AI{" "}
                {u.used} 次
              </small>
            </div>
            {!u.admin && moderation(u, "user")}
          </div>
        ))}
      {tab === "共享题库" &&
        (data.courses.length ? (
          data.courses.map((c) => (
            <div className="listRow" key={c.id}>
              <div>
                <strong>{c.name}</strong>
                <small className="block">
                  {c.author} · {c.count} 题{c.disabled ? " · 已暂停" : ""}
                </small>
              </div>
              {moderation(c, "course")}
            </div>
          ))
        ) : (
          <Empty>暂时没有公开或已分享的自建课程。</Empty>
        ))}
      {tab === "站点设置" && (
        <form
          className="settingsBlock mt-6"
          onSubmit={(e) => {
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
            void save("settings", {
              quota: Number(f.get("quota")),
              shared_ai: f.has("shared_ai"),
              registration: f.has("registration"),
            });
          }}
        >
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
              ? "已启用邀请码，部署环境中可更换。"
              : "未设置邀请码，开启注册时允许游客体验。"}
          </small>
          <label className="row">
            <input
              name="shared_ai"
              type="checkbox"
              defaultChecked={data.shared_ai}
            />
            允许成员使用站点 AI
          </label>
          <small>
            {data.configured
              ? "已配置站点服务。关闭后仅可使用个人接口。"
              : "尚未配置站点接口。请在部署环境设置 AI_BASE、AI_MODEL 和 AI_KEY。"}
          </small>
          <label>
            每人每天的 AI 请求上限
            <input
              type="number"
              min={0}
              max={10000}
              name="quota"
              required
              defaultValue={data.quota}
            />
            <small>
              包括个人接口，填 0 暂停调用。额度按北京时间 0 点更新。
            </small>
          </label>
          <Button disabled={busy}>保存站点设置</Button>
        </form>
      )}
    </>
  );
}
