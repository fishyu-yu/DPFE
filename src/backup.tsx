import { apiBase, request, usesTokens } from "./apiClient";
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Button, Popup } from "./common";
import { api, notify } from "./store";

const endpoint = "admin/backup";
const confirmation = "恢复数据库";

type BackupInfo = {
  id: string;
  created_at: string;
  size: number;
  automatic: boolean;
};

export default function Backup() {
  const [backups, setBackups] = useState<BackupInfo[]>();
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File>();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    try {
      setBackups(await api<BackupInfo[]>(endpoint));
    } catch (error) {
      notify(error);
      setBackups(undefined);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function create() {
    setBusy(true);
    try {
      await api(endpoint, {});
      notify("已在服务器保存加密备份");
      await load();
    } catch (error) {
      notify(error);
    } finally {
      setBusy(false);
    }
  }

  async function restore(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    const data = new FormData(event.currentTarget);
    if (data.get("confirm") !== confirmation) {
      setError(`请输入“${confirmation}”`);
      return;
    }
    data.set("file", file);
    setBusy(true);
    setError("");
    try {
      await api(endpoint + "/restore", data);
      alert("数据库已恢复，所有会话已撤销。请使用备份时的账号和密码重新登录。");
      history.replaceState(null, "", "/#/login");
      location.reload();
    } catch (error) {
      setError(error instanceof Error ? error.message : "未能恢复，请稍后重试");
      setBusy(false);
    }
  }

  return (
    <section className="settingsBlock spaced">
      <div className="listRow wrap">
        <h2>服务器备份</h2>
        <Button disabled={busy} onClick={create}>
          {busy && !confirming ? "正在创建…" : "创建加密备份"}
        </Button>
      </div>
      <small>
        服务器保留最近 5 份手动备份和 3
        份恢复前快照。下载文件已加密，不含会话和站点密钥。请单独保管原站点密钥，丢失后将无法恢复。
      </small>
      <div>
        {!backups ? (
          <Button variant="outline" disabled={busy} onClick={load}>
            重新读取备份列表
          </Button>
        ) : !backups.length ? (
          <p className="muted">还没有备份。</p>
        ) : (
          backups.map((item) => {
            const date = new Date(item.created_at).toLocaleString("zh-CN");
            return (
              <div className="listRow" key={item.id}>
                <div>
                  <strong>{date}</strong>
                  <small className="block">
                    {item.automatic ? "恢复前快照" : "手动备份"} ·{" "}
                    {(item.size / 1024 / 1024).toFixed(2)} MB
                  </small>
                </div>
                <Button asChild size="sm" variant="outline">
                  <a
                    href={`${apiBase()}${endpoint}/${encodeURIComponent(item.id)}`}
                    onClick={async (event) => {
                      if (!usesTokens()) return;
                      event.preventDefault();
                      try {
                        const response = await request(
                          `${endpoint}/${encodeURIComponent(item.id)}`,
                        );
                        if (!response.ok) throw Error("下载失败");
                        const link = document.createElement("a");
                        link.href = URL.createObjectURL(await response.blob());
                        link.download = `${item.id}.dppffe`;
                        link.click();
                        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
                      } catch (e) {
                        notify(e);
                      }
                    }}
                    download
                    aria-label={`下载 ${date} 的加密备份`}
                  >
                    <Download /> 下载
                  </a>
                </Button>
              </div>
            );
          })
        )}
      </div>
      <h2>从文件恢复</h2>
      <p className="muted">
        仅接受本站创建、数据库结构与当前版本一致的加密文件。要恢复服务器中的备份，请先下载，再选择该文件。
      </p>
      <label>
        备份文件（最大 48 MB）
        <input
          type="file"
          className="max-w-full min-w-0"
          accept=".dppffe,application/octet-stream"
          disabled={busy}
          onChange={(event) => {
            const selected = event.target.files?.[0];
            if (
              selected &&
              (!selected.size || selected.size > 48 * 1024 * 1024)
            ) {
              notify("请使用不超过 48 MB 的非空备份文件");
              event.target.value = "";
              setFile(undefined);
            } else setFile(selected);
          }}
        />
      </label>
      <Button
        variant="outline"
        disabled={busy || !file}
        onClick={() => {
          setError("");
          setConfirming(true);
        }}
      >
        核对恢复风险
      </Button>
      {file && confirming && (
        <Popup
          title="确认覆盖全站数据？"
          close={() => {
            if (!busy) setConfirming(false);
          }}
        >
          <form onSubmit={restore}>
            <p>将从「{file.name}」恢复。服务器会先自动保存当前数据库快照。</p>
            <p style={{ color: "var(--red)" }}>
              所有账号、密码、权限、题库、学习记录和站点设置都会回到备份时的状态。所有人将被登出，请先确认你能使用备份中的管理员账号登录。
            </p>
            <label>
              当前管理员密码
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                required
                maxLength={128}
                disabled={busy}
              />
            </label>
            <label>
              请输入“{confirmation}”确认覆盖
              <input
                name="confirm"
                required
                autoComplete="off"
                disabled={busy}
              />
            </label>
            {error && (
              <p role="alert" style={{ color: "var(--red)" }}>
                {error}
              </p>
            )}
            <div className="row wrap">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirming(false)}
              >
                取消
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "正在恢复，请勿关闭…" : "覆盖并恢复数据库"}
              </Button>
            </div>
          </form>
        </Popup>
      )}
    </section>
  );
}
