import { Capacitor, registerPlugin } from "@capacitor/core";
import { ArrowUpCircle, Download, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { version as current } from "../package.json";
import { needsUpgrade } from "./apiClient";
import { Button, LoadingLine, Popup } from "./common";
import { native } from "./platform/storage";
import { flushBeforeAuth } from "./store";

const installer = registerPlugin<{
  install(options: { version: string }): Promise<void>;
}>("DPFEUpdate");
const android = native && Capacitor.getPlatform() === "android";
const releases = "https://github.com/fishyu-yu/DPFE/releases/latest";
const interval = 6 * 60 * 60 * 1000;

type Result =
  "checking" | "failed" | "no-apk" | "current" | { version: string };

async function latest(): Promise<Result> {
  // Never take an executable URL from a configurable study server.
  const response = await fetch(
    "https://api.github.com/repos/fishyu-yu/DPFE/releases/latest",
    {
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!response.ok) throw Error();
  const data = await response.json();
  const version = /^v(\d+\.\d+\.\d+)$/.exec(data.tag_name)?.[1];
  if (!version || data.prerelease || data.draft) throw Error();
  const newer = needsUpgrade(version);
  if (!newer && version !== current) return "current";
  if (
    android &&
    !data.assets?.some(
      (asset: { name: string }) => asset.name === `DPFE-v${version}.apk`,
    )
  )
    return "no-apk";
  return newer ? { version } : "current";
}

export function useClientUpdate() {
  const [result, show] = useState<Result | null>(null);
  const pending = useRef<{ manual: boolean } | null>(null);
  const last = useRef(0);
  async function check(manual = false) {
    if (!native) return;
    if (
      !manual &&
      (!navigator.onLine ||
        document.hidden ||
        Date.now() - last.current < interval)
    )
      return;
    if (manual) show("checking");
    if (pending.current) {
      if (manual) pending.current.manual = true;
      return;
    }
    const request = { manual };
    pending.current = request;
    const next = await latest().catch(() => "failed" as const);
    if (pending.current !== request) return;
    pending.current = null;
    if (next !== "failed") last.current = Date.now();
    if (typeof next === "object" || request.manual) show(next);
  }
  useEffect(() => {
    if (!android) return;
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
  const manual = () => void check(true);
  return {
    manual,
    dialog: native && result && (
      <UpdateDialog
        result={result}
        retry={manual}
        close={() => {
          pending.current = null;
          show(null);
        }}
      />
    ),
  };
}

export function UpdateButton({ check }: { check: () => void }) {
  if (!native)
    return (
      <a
        className="appDownload"
        href={releases}
        target="_blank"
        rel="noopener noreferrer"
      >
        <Download size={17} />
        下载 App
      </a>
    );
  return (
    <button type="button" className="checkUpdate" onClick={check}>
      <ArrowUpCircle size={17} />
      检查更新
    </button>
  );
}

function UpdateDialog({
  result,
  retry,
  close,
}: {
  result: Result;
  retry: () => void;
  close: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const version = typeof result === "object" ? result.version : "";
  async function install() {
    setBusy(true);
    setError("");
    try {
      await flushBeforeAuth();
      await installer.install({ version });
      close();
    } catch (e) {
      setError((e as Error).message || "更新失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }
  const title = version
    ? `发现新版本 v${version}`
    : result === "checking"
      ? "正在检查更新…"
      : result === "current"
        ? "当前已是最新可用版本"
        : result === "no-apk"
          ? "本版暂无安卓安装包"
          : "无法检查更新";
  return (
    <Popup title={title} close={close}>
      <div className="updateDetails">
        <div className="row wrap">
          <small>当前版本 v{current}</small>
          <a href={releases} target="_blank" rel="noreferrer">
            GitHub Releases <ExternalLink size={14} />
          </a>
        </div>
        {result === "checking" && <LoadingLine />}
        {result === "failed" && (
          <p role="alert">请检查网络连接，或稍后重试。</p>
        )}
        {result === "no-apk" && (
          <p role="status">
            可继续使用当前版本，或前往 GitHub Releases 查看发布说明。
          </p>
        )}
        {version && (
          <p>
            {android
              ? "从 GitHub 下载并校验安装包后，请在系统提示中确认安装。"
              : "请前往 GitHub Releases 查看新版。未签名的 IPA 需签名后才能安装。"}
          </p>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {result !== "checking" && (
        <div className="row wrap updateActions">
          {version && android && (
            <Button disabled={busy} onClick={install}>
              {busy ? "正在更新…" : "下载更新"}
            </Button>
          )}
          {(result === "failed" || result === "no-apk") && (
            <Button onClick={retry}>重新检查</Button>
          )}
          <Button variant="outline" onClick={close}>
            {version ? "稍后再说" : "知道了"}
          </Button>
        </div>
      )}
    </Popup>
  );
}
