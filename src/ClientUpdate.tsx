import { Capacitor, registerPlugin } from "@capacitor/core";
import { useEffect, useRef, useState } from "react";
import { version as current } from "../package.json";
import { needsUpgrade } from "./apiClient";
import { Button, Popup } from "./common";
import { native } from "./platform/storage";
import { flushBeforeAuth, notify } from "./store";

const installer = registerPlugin<{
  install(options: { version: string }): Promise<void>;
}>("DPFEUpdate");
const android = Capacitor.getPlatform() === "android";
const interval = 6 * 60 * 60 * 1000;

async function latest() {
  // Never take an executable URL from a configurable study server.
  const response = await fetch(
    native
      ? "https://api.github.com/repos/fishyu-yu/DPFE/releases/latest"
      : "/api/health",
    {
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!response.ok) throw Error();
  const data = await response.json();
  const version = native
    ? /^v(\d+\.\d+\.\d+)$/.exec(data.tag_name)?.[1]
    : data.version;
  if (!version || !/^\d+\.\d+\.\d+$/.test(version)) throw Error();
  if (!needsUpgrade(version)) return "";
  if (
    native &&
    (data.prerelease ||
      data.draft ||
      !data.assets?.some(
        (asset: { name: string }) => asset.name === "DPFE-v" + version + ".apk",
      ))
  )
    return "";
  return version;
}

export function useClientUpdate() {
  const [version, setVersion] = useState("");
  const pending = useRef(false);
  const last = useRef(0);
  async function check(manual = false) {
    if (pending.current || (native && !android)) return;
    if (
      !manual &&
      (!navigator.onLine ||
        document.hidden ||
        Date.now() - last.current < interval)
    )
      return;
    pending.current = true;
    try {
      const next = await latest();
      last.current = Date.now();
      setVersion(next);
      if (manual && !next) notify("当前已是最新可用版本");
    } catch {
      if (manual) notify("无法检查更新，请稍后重试");
    } finally {
      pending.current = false;
    }
  }
  useEffect(() => {
    const auto = () => void check();
    auto();
    document.addEventListener("visibilitychange", auto);
    window.addEventListener("online", auto);
    const timer = window.setInterval(auto, interval);
    return () => {
      document.removeEventListener("visibilitychange", auto);
      window.removeEventListener("online", auto);
      clearInterval(timer);
    };
  }, []);
  return {
    manual: !native || android ? () => void check(true) : undefined,
    dialog: version && (
      <UpdateDialog version={version} close={() => setVersion("")} />
    ),
  };
}

function UpdateDialog({
  version,
  close,
}: {
  version: string;
  close: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function install() {
    setBusy(true);
    setError("");
    try {
      await flushBeforeAuth();
      if (!native) return location.reload();
      await installer.install({ version });
      close();
    } catch (e) {
      setError((e as Error).message || "更新失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Popup title={"发现新版本 v" + version} close={close}>
      <p>
        当前版本 v{current}。
        {native
          ? "将从 GitHub 下载并核对安装包，安装需系统确认。"
          : "刷新后使用新版，请先保存正在编辑的内容。"}
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="row wrap">
        <Button disabled={busy} onClick={install}>
          {busy ? "正在更新…" : native ? "下载更新" : "刷新更新"}
        </Button>
        <Button variant="outline" onClick={close}>
          稍后再说
        </Button>
      </div>
    </Popup>
  );
}
