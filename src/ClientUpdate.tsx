import { Capacitor, registerPlugin } from "@capacitor/core";
import { ArrowUpCircle, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { version as current } from "../package.json";
import { needsUpgrade } from "./apiClient";
import { Button, LoadingLine, Popup } from "./common";
import { native } from "./platform/storage";
import { flushBeforeAuth, notify } from "./store";

const installer = registerPlugin<{
  install(options: { version: string }): Promise<void>;
}>("DPFEUpdate");
const android = Capacitor.getPlatform() === "android";
const releases = "https://github.com/fishyu-yu/DPFE/releases/latest";
const interval = 6 * 60 * 60 * 1000;

type Result = "checking" | "failed" | "current" | { version: string };

async function latest(): Promise<Result> {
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
  if (native && (data.prerelease || data.draft)) throw Error();
  if (!needsUpgrade(version)) return "current";
  if (
    android &&
    !data.assets?.some(
      (asset: { name: string }) => asset.name === `DPFE-v${version}.apk`,
    )
  )
    throw Error();
  return { version };
}

export function useClientUpdate() {
  const [result, show] = useState<Result | null>(null);
  const pending = useRef<{ manual: boolean } | null>(null);
  const last = useRef(0);
  async function check(manual = false) {
    if (
      !manual &&
      (!navigator.onLine ||
        document.hidden ||
        Date.now() - last.current < interval)
    )
      return;
    if (manual && native) show("checking");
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
    if (typeof next === "object" || (native && request.manual)) show(next);
    else if (request.manual)
      notify(
        next === "failed" ? "无法检查更新，请稍后重试" : "当前已是最新可用版本",
      );
  }
  useEffect(() => {
    if (native && !android) return;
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
    dialog: result && (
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
      if (!native) return location.reload();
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
        : "无法检查更新";
  return (
    <Popup title={title} close={close}>
      {!native ? (
        <p>当前版本 v{current}。刷新后使用新版，请先保存正在编辑的内容。</p>
      ) : (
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
          {version && (
            <p>
              {android
                ? "从 GitHub 下载并校验安装包后，请在系统提示中确认安装。"
                : "请前往 GitHub Releases 查看新版。未签名的 IPA 需签名后才能安装。"}
            </p>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {result !== "checking" && (
        <div className={native ? "row wrap updateActions" : "row wrap"}>
          {version && (!native || android) && (
            <Button disabled={busy} onClick={install}>
              {busy ? "正在更新…" : native ? "下载更新" : "刷新更新"}
            </Button>
          )}
          {result === "failed" && <Button onClick={retry}>重新检查</Button>}
          <Button variant="outline" onClick={close}>
            {version ? "稍后再说" : "知道了"}
          </Button>
        </div>
      )}
    </Popup>
  );
}
