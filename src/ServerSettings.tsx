import { useState } from "react";
import { currentServer, defaultServer, switchServer } from "./apiClient";
import { Button } from "./common";
import { flushBeforeAuth } from "./store";

export function ServerSettings({ open = false }: { open?: boolean }) {
  const [address, setAddress] = useState(currentServer);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <details
      className="serverSettings min-w-0 [overflow-wrap:anywhere]"
      open={open}
    >
      <summary className="cursor-pointer py-3">
        服务器地址 <small className="ml-2">{currentServer()}</small>
      </summary>
      <form
        className="grid gap-3 py-3"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setError("");
          try {
            await flushBeforeAuth();
            await switchServer(address);
          } catch (e) {
            setError((e as Error).message);
            setBusy(false);
          }
        }}
      >
        <label>
          站点根地址
          <input
            type="url"
            required
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </label>
        <small>
          只连接可信的 HTTPS 站点。切换后需重新登录，学习记录不会跨站合并。
        </small>
        {error && (
          <p role="alert" className="no">
            {error}
          </p>
        )}
        <div className="row wrap">
          <Button disabled={busy}>{busy ? "正在检查…" : "检查并保存"}</Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => setAddress(defaultServer)}
          >
            恢复默认地址
          </Button>
        </div>
      </form>
    </details>
  );
}
