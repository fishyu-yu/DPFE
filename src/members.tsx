import { useEffect, useState } from "react";
import { Button, Popup } from "./common";
import { api, flush, notify, useHome } from "./store";

type Member = {
  id: string;
  name: string;
  disabled: boolean;
  admin: boolean;
  used: number;
};
type Policy = { generated: boolean; limit: number };
const path = "admin/members";

function Credentials({
  mode,
  save,
}: {
  mode: "新增成员" | "重置密码" | "修改密码";
  save: (body: {
    name?: string;
    current?: string;
    password: string;
  }) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const own = mode === "修改密码";
  return (
    <form
      className="settingsBlock"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const password = String(data.get("password"));
        if (password !== data.get("repeat")) {
          setError("两次输入的密码不一致");
          return;
        }
        setBusy(true);
        setError("");
        try {
          await save({
            ...(mode === "新增成员" && {
              name: String(data.get("name")).trim(),
            }),
            ...(own && { current: String(data.get("current")) }),
            password,
          });
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {mode === "新增成员" && (
        <label>
          用户名
          <input
            name="name"
            required
            minLength={2}
            maxLength={24}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
          />
        </label>
      )}
      {own && (
        <label>
          当前密码
          <input
            type="password"
            autoComplete="current-password"
            name="current"
            required
            maxLength={128}
          />
        </label>
      )}
      <label>
        {own ? "新密码" : "初始密码"}（8–128 位）
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={128}
        />
      </label>
      <label>
        再次输入密码
        <input
          name="repeat"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={128}
        />
      </label>
      <small>
        {own
          ? "修改后，所有设备都需要重新登录。"
          : (mode === "重置密码" ? "该成员将退出所有设备。" : "") +
            "请私下告知初始密码。成员下次登录时需设置新密码。"}
      </small>
      {error && (
        <p className="no" role="alert">
          {error}
        </p>
      )}
      <Button disabled={busy}>{own ? "修改并重新登录" : mode}</Button>
    </form>
  );
}

export function PasswordChange() {
  const { guest, reset } = useHome();
  const [open, setOpen] = useState(false);
  if (guest) return null;
  const form = (
    <Credentials
      mode="修改密码"
      save={async (body) => {
        if (!reset) await flush();
        await api("password", body);
        history.replaceState(null, "", "/#/login");
        location.reload();
      }}
    />
  );
  if (reset) return form;
  return (
    <div className="listRow wrap">
      登录密码
      <Button variant="outline" onClick={() => setOpen(true)}>
        修改密码
      </Button>
      {open && (
        <Popup title="修改密码" close={() => setOpen(false)}>
          {form}
        </Popup>
      )}
    </div>
  );
}

export default function Members({
  users,
  reload,
}: {
  users: Member[];
  reload: () => Promise<void>;
}) {
  const { user, invite } = useHome();
  const [policy, setPolicy] = useState<Policy>(),
    [popup, show] = useState<
      "新增成员" | "邀请码" | "注册上限" | "管理成员" | "重置密码"
    >(),
    [member, select] = useState<Member>(),
    [code, setCode] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api<Policy>(path).then(setPolicy).catch(notify);
  }, []);
  function close() {
    show(undefined);
    setCode("");
  }
  async function save(action: string, body: unknown, message: string) {
    setBusy(true);
    try {
      await api(action, body);
      close();
      notify(message);
      await reload().catch(notify);
    } finally {
      setBusy(false);
    }
  }
  async function rotate() {
    if (
      !policy ||
      !confirm("生成后仅新邀请码有效，所有体验账号将退出。确认生成？")
    )
      return;
    setBusy(true);
    try {
      const result = await api<{ invite: string }>(path + "/invite", {});
      setCode(result.invite);
      setPolicy({ ...policy, generated: true });
      await reload();
    } catch (err) {
      notify(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="settingsBlock mt-5">
      <div className="row wrap">
        <Button disabled={busy} onClick={() => show("新增成员")}>
          新增成员
        </Button>
        <Button
          variant="outline"
          disabled={busy || !policy}
          onClick={() => show("邀请码")}
        >
          邀请码
        </Button>
        <Button
          variant="outline"
          disabled={busy || !policy}
          onClick={() => show("注册上限")}
        >
          注册上限{policy?.limit ? ` ${policy.limit}` : ""}
        </Button>
      </div>
      <div>
        {users.map((u) => (
          <div key={u.id} className="listRow wrap">
            <div className="min-w-0 break-all">
              <strong>
                {u.name}
                {user === u.id && "（我）"}
              </strong>
              <small className="block">
                {u.admin ? "管理员" : u.disabled ? "已停用" : "成员"} · 今日 AI{" "}
                {u.used} 次
              </small>
            </div>
            {user !== u.id && (
              <div className="row">
                <Button
                  disabled={busy}
                  variant="outline"
                  onClick={() => {
                    select(u);
                    show("管理成员");
                  }}
                >
                  管理
                </Button>
                {!u.admin && (
                  <Button
                    disabled={busy}
                    variant="outline"
                    onClick={() => {
                      const verb = u.disabled ? "启用" : "停用";
                      if (
                        confirm(
                          `确认${verb}「${u.name}」？${u.disabled ? "" : "该成员将退出所有设备。"}`,
                        )
                      )
                        void save(
                          "admin/user",
                          { id: u.id, disabled: !u.disabled },
                          `已${verb}`,
                        ).catch(notify);
                    }}
                  >
                    {u.disabled ? "启用" : "停用"}
                  </Button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {popup && (
        <Popup
          title={popup}
          close={() => {
            if (!busy) close();
          }}
        >
          {(popup === "管理成员" || popup === "重置密码") && member && (
            <strong className="break-all">{member.name}</strong>
          )}
          {popup === "管理成员" && member && (
            <div className="settingsBlock">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => show("重置密码")}
              >
                重置密码
              </Button>
              {member.disabled && !member.admin ? (
                <small>启用成员后才能设为管理员。</small>
              ) : (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    const verb = member.admin ? "撤销管理员权限" : "设为管理员";
                    if (
                      confirm(
                        `确认对「${member.name}」${verb}？该成员需重新登录。`,
                      )
                    )
                      void save(
                        path + "/role",
                        { id: member.id, admin: !member.admin },
                        "成员权限已更新",
                      ).catch(notify);
                  }}
                >
                  {member.admin ? "撤销管理员权限" : "设为管理员"}
                </Button>
              )}
            </div>
          )}
          {popup === "新增成员" && (
            <Credentials
              mode={popup}
              save={(body) => save(path + "/create", body, "已新增成员")}
            />
          )}
          {popup === "重置密码" && member && (
            <Credentials
              mode={popup}
              save={(body) =>
                save(path + "/reset", { ...body, id: member.id }, "密码已重置")
              }
            />
          )}
          {popup === "注册上限" && policy && (
            <form
              className="settingsBlock"
              onSubmit={async (e) => {
                e.preventDefault();
                const limit = Number(
                  new FormData(e.currentTarget).get("limit"),
                );
                try {
                  await save(path + "/limit", { limit }, "注册上限已更新");
                  setPolicy({ ...policy, limit });
                } catch (err) {
                  notify(err);
                }
              }}
            >
              <label>
                正式账号总数上限
                <input
                  type="number"
                  inputMode="numeric"
                  name="limit"
                  required
                  min={0}
                  max={1000000}
                  defaultValue={policy.limit}
                />
              </label>
              <small>
                已有 {users.length} 个账号，含管理员和停用成员。填 0
                不限人数。达到上限后仅管理员可新增成员。
              </small>
              <Button disabled={busy}>保存上限</Button>
            </form>
          )}
          {popup === "邀请码" &&
            policy &&
            (code ? (
              <>
                <p>新邀请码仅显示一次，请在关闭前复制。</p>
                <input
                  aria-label="新邀请码"
                  readOnly
                  value={code}
                  onFocus={(e) => e.target.select()}
                />
                <Button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(code);
                      notify("已复制邀请码");
                    } catch {
                      notify("请长按邀请码复制");
                    }
                  }}
                >
                  复制邀请码
                </Button>
              </>
            ) : (
              <>
                <p>
                  {policy.generated
                    ? "已启用后台邀请码，换码后旧码立即失效。"
                    : invite
                      ? "当前使用环境邀请码，生成后将改用后台邀请码。"
                      : "生成后，注册需填写邀请码，访客将无法体验。"}
                </p>
                <Button disabled={busy} onClick={rotate}>
                  {policy.generated ? "更换邀请码" : "生成邀请码"}
                </Button>
              </>
            ))}
        </Popup>
      )}
    </div>
  );
}
