import { native } from "./platform/storage";
import { ChevronDown, Server } from "lucide-react";
import { useState } from "react";
import { currentServer, defaultServer, switchServer } from "./apiClient";
import { Button } from "./common";
import { flushBeforeAuth } from "./store";

export function ServerSettings({
  open = false,
  login = false,
}: {
  open?: boolean;
  login?: boolean;
}) {
  const [expanded, setExpanded] = useState(open);
  const [address, setAddress] = useState(
    login && currentServer() === defaultServer ? "" : currentServer,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!native) return null;
  return (
    <details
      className="serverSettings min-w-0 [overflow-wrap:anywhere]"
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="cursor-pointer py-3">
        {login ? (
          <>
            <Server size={16} />
            使用自建服务器
            <ChevronDown size={16} />
          </>
        ) : (
          <>
            服务器地址 <small className="ml-2">{currentServer()}</small>
          </>
        )}
      </summary>
      {expanded && (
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
              inputMode="url"
              placeholder="https://study.example.com"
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
            {(!login || currentServer() !== defaultServer) && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setAddress(defaultServer)}
              >
                恢复默认地址
              </Button>
            )}
          </div>
        </form>
      )}
    </details>
  );
}
