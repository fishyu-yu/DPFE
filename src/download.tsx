import { useEffect, useState } from "react";
import { api, notify, refresh, useHome, type Course, type Full } from "./store";
import { currentServer, offlineUser } from "./apiClient";
import { dropBank, practiceScope } from "./offline";
import { packInfo, savePack, removePack } from "./platform/packs";

function bytes(value: number) {
  return value < 1048576
    ? `${Math.ceil(value / 1024)} KB`
    : `${(value / 1048576).toFixed(1)} MB`;
}
export default function Download({ course: c }: { course: Course }) {
  const { user, local, offline } = useHome();
  const scope = practiceScope(currentServer(), user);
  const [file, setFile] = useState<Awaited<ReturnType<typeof packInfo>>>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const outdated = file && file.rev !== c.rev;
  useEffect(() => {
    let active = true;
    void packInfo(scope, c.id)
      .then((info) => {
        if (active) setFile(info);
      })
      .catch(() => {
        if (active) setError("无法读取本机题包");
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [scope, c.id]);
  async function download() {
    setBusy(true);
    setError("");
    try {
      const full = await api<Full>(
        (local ? "public/course/" : "course/") + encodeURIComponent(c.id),
        undefined,
        "GET",
        { signal: AbortSignal.timeout(30000) },
      );
      if (offlineUser() !== user || full.id !== c.id)
        throw Error("账号或题库已切换");
      if (full.rev !== c.rev) {
        await refresh();
        throw Error("题库已更新，请重新下载");
      }
      setFile(await savePack(scope, full));
      notify("题包已保存，可离线练习");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "下载失败，请检查网络及可用空间",
      );
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (
      !confirm(
        `删除「${c.name}」的本机题包和题目缓存？不会删除学习进度或服务器题库。`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await removePack(scope, c.id);
      await dropBank(scope, c.id);
      setFile(undefined);
    } catch {
      setError("删除失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="row wrap packRow">
      <small>
        {c.count} 题
        {file
          ? ` · ${bytes(file.size)} · ${outdated ? "有更新" : "已下载"}`
          : c.size_bytes
            ? ` · 约 ${bytes(c.size_bytes)}`
            : ""}
      </small>
      {(!file || outdated) && (
        <button type="button" onClick={download} disabled={busy || offline}>
          {offline ? "联网后下载" : file ? "更新题包" : "下载到本机"}
        </button>
      )}
      {file && (
        <button type="button" disabled={busy} onClick={remove}>
          删除题包
        </button>
      )}
      {error && (
        <small className="no" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}
