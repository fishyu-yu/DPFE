import { useEffect, useState } from "react";
import { Download, Send } from "lucide-react";
import { Button, Wait } from "./common";
import { api, notify } from "./store";

type Update = { state: string; message: string; current?: string };
const updates = "admin/update";

export function UpdateSettings() {
  const [status, setStatus] = useState<Update>();
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const running = status?.state === "running";
  useEffect(() => {
    if (status && !running) return;
    let stopped = false;
    let timer: number;
    async function check() {
      try {
        const next = await api<Update>(updates);
        if (stopped) return;
        setStatus(next);
        setError("");
        if (next.state !== "running") return;
      } catch (e) {
        if (stopped) return;
        setError(
          running ? "站点暂时断开，正在重新连接…" : (e as Error).message,
        );
      }
      timer = window.setTimeout(check, 4000);
    }
    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [running, !!status]);

  async function start() {
    if (
      !confirm(
        "检查并部署通过测试的最新版本？有更新时将自动备份并短暂重启，请避开答题时段。",
      )
    )
      return;
    setStarting(true);
    try {
      setStatus(await api<Update>(updates, {}));
      setError("");
    } catch (e) {
      setStatus(undefined);
      notify(e);
    } finally {
      setStarting(false);
    }
  }
  return (
    <section className="spaced">
      <div className="row wrap justify-between">
        <div>
          <h2>系统更新</h2>
          <small>
            GitHub 主分支
            {status?.current && ` · 当前版本 ${status.current.slice(0, 8)}`}
          </small>
        </div>
        <Button
          variant="outline"
          onClick={start}
          disabled={
            !status || starting || running || status.state === "offline"
          }
        >
          <Download />
          {starting || running ? "更新中…" : "一键更新"}
        </Button>
      </div>
      <small role="status" className={status?.state === "failed" ? "no" : ""}>
        {error || status?.message || "正在读取更新状态…"}
      </small>
      {status?.state === "updated" && (
        <Button variant="outline" onClick={() => location.reload()}>
          刷新页面
        </Button>
      )}
    </section>
  );
}

type Mail = {
  host: string;
  port: number;
  security: "ssl" | "starttls";
  sender: string;
  username: string;
};
const mail = "admin/config/mail";

export function MailSettings() {
  const [settings, setSettings] = useState<Mail | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    api<Mail | null>(mail)
      .then(setSettings)
      .catch((e) => setError(e.message));
  }, []);
  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setMessage(await action());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (settings === undefined) return <Wait error={error} />;
  return (
    <form
      key={JSON.stringify(settings)}
      className="spaced"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const body = Object.fromEntries(new FormData(form));
        void run(async () => {
          const saved = await api<Mail>(mail, body);
          form.reset();
          setSettings(saved);
          return "发信邮箱已保存，请发送测试邮件确认能正常收信。";
        });
      }}
    >
      <div>
        <h2>注册验证邮箱</h2>
        <small>
          {settings
            ? `已配置 ${settings.sender}。测试邮件将发往此地址。`
            : "尚未配置。用户收到邮箱验证码后才能自行注册。"}
        </small>
      </div>
      <fieldset disabled={busy} className="[&_input]:text-[16px]!">
        <label>
          发件邮箱
          <input
            name="sender"
            type="email"
            required
            maxLength={254}
            autoCapitalize="none"
            defaultValue={settings?.sender}
            placeholder="study@example.com"
          />
        </label>
        <label>
          SMTP 服务器
          <input
            name="host"
            required
            maxLength={253}
            autoCapitalize="none"
            defaultValue={settings?.host}
            placeholder="smtp.example.com"
          />
        </label>
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <label>
            加密方式
            <select
              name="security"
              defaultValue={settings?.security || "ssl"}
              onChange={(e) => {
                const port = e.currentTarget.form?.elements.namedItem(
                  "port",
                ) as HTMLInputElement;
                port.value = e.currentTarget.value === "ssl" ? "465" : "587";
              }}
            >
              <option value="ssl">SSL/TLS</option>
              <option value="starttls">STARTTLS</option>
            </select>
          </label>
          <label>
            端口
            <input
              name="port"
              type="number"
              required
              min={1}
              max={65535}
              defaultValue={settings?.port || 465}
            />
          </label>
        </div>
        <label>
          SMTP 用户名
          <input
            name="username"
            autoComplete="off"
            autoCapitalize="none"
            required
            maxLength={254}
            defaultValue={settings?.username}
            placeholder="通常与发件邮箱相同"
          />
        </label>
        <label>
          SMTP 授权码或密码
          <input
            name="password"
            type="password"
            autoComplete="new-password"
            required
            maxLength={512}
            placeholder={
              settings
                ? "已加密保存，修改时请重新填写"
                : "使用邮箱服务商提供的授权码"
            }
          />
        </label>
        <div className="row wrap">
          <Button>保存发信邮箱</Button>
          <Button
            type="button"
            variant="outline"
            disabled={!settings}
            onClick={() =>
              void run(async () => {
                await api(mail + "/test", {});
                return "测试邮件已发送，请检查已保存的发件邮箱。";
              })
            }
          >
            <Send />
            发送测试邮件
          </Button>
          {settings && (
            <Button
              type="button"
              variant="outline"
              className="no"
              onClick={() => {
                if (
                  confirm(
                    "清除发信配置后，已发出的验证码立即失效，用户不能自行注册。确认清除？",
                  )
                )
                  void run(async () => {
                    await api(mail, undefined, "DELETE");
                    setSettings(null);
                    return "发信配置已清除。";
                  });
              }}
            >
              清除配置
            </Button>
          )}
        </div>
      </fieldset>
      <small role="status" className={error ? "no" : ""}>
        {busy ? "正在处理…" : error || message}
      </small>
    </form>
  );
}
