import { useEffect, useState } from "react";
import { currentServer } from "./apiClient";
import { Button, Empty, Popup, Wait } from "./common";
import { practiceScope } from "./offline";
import {
  api,
  go,
  installContentPack,
  notify,
  offlineBank,
  useHome,
  type Course,
} from "./store";

export interface PackVersion {
  name: string;
  description: string;
  tags: string[];
  count: number;
  notes: string;
  version: number;
}
type Pack = PackVersion & { id: string; updated: number };

function PackRow({ pack, installed }: { pack: Pack; installed?: Course }) {
  const { user } = useHome();
  const [detail, show] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const update = installed && installed.rev < pack.version;
  useEffect(() => {
    let active = true;
    if (installed)
      void offlineBank(
        practiceScope(currentServer(), user),
        installed.id,
        installed.rev,
      ).then((bank) => {
        if (active) setSaved(!!bank);
      });
    return () => {
      active = false;
    };
  }, [user, installed?.id, installed?.rev]);
  async function download() {
    setBusy(true);
    setError("");
    try {
      await installContentPack(pack.id, pack.version, pack.count);
      setSaved(true);
      show(false);
      notify("已保存到我的题库，可离线练习");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "请检查网络和本机空间",
      );
    } finally {
      setBusy(false);
    }
  }
  const action =
    installed && !update && (saved || installed.rev > pack.version) ? (
      <Button
        size="sm"
        variant="outline"
        onClick={() => go("setup/" + installed.id)}
      >
        去练习
      </Button>
    ) : (
      <Button size="sm" disabled={busy} onClick={() => void download()}>
        {busy
          ? "保存中…"
          : error
            ? "重试"
            : update
              ? `更新到 v${pack.version}`
              : "整包下载"}
      </Button>
    );
  const info = (
    <>
      <p>{pack.description}</p>
      <small className="block">{pack.tags.join(" · ")}</small>
      <small className="block">
        {pack.count} 题 · v{pack.version} ·{" "}
        {new Date(pack.updated).toLocaleString("zh-CN")} 更新
      </small>
      {installed && (
        <small className="block">
          我的题库 v{installed.rev}
          {update ? " · 有新版本" : saved ? " · 已下载到本机" : ""}
        </small>
      )}
    </>
  );
  const failure = error && (
    <small className="no" role="alert">
      {error}
    </small>
  );
  return (
    <section className="listRow wrap officialPackRow">
      <div className="min-w-0 break-words">
        <strong>{pack.name}</strong>
        {info}
      </div>
      <div className="row wrap">
        <Button size="sm" variant="outline" onClick={() => show(true)}>
          详情
        </Button>
        {action}
      </div>
      {!detail && failure}
      {detail && (
        <Popup title={pack.name} close={() => show(false)}>
          {info}
          <h3>更新说明</h3>
          <p className="whitespace-pre-wrap">{pack.notes || "暂无说明"}</p>
          <small>
            更新保留同题的进度、笔记、收藏和复习安排。改题重新作答，删除题的记录归档，新增题按新题练习。
          </small>
          {failure}
          {action}
        </Popup>
      )}
    </section>
  );
}

export default function OfficialPacks() {
  const { courses } = useHome();
  const [packs, setPacks] = useState<Pack[]>();
  const [error, setError] = useState("");
  const [reload, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    api<Pack[]>("packs")
      .then((items) => {
        if (active) setPacks(items);
      })
      .catch((reason) => {
        if (active) setError(reason.message);
      });
    return () => {
      active = false;
    };
  }, [reload]);
  return (
    <>
      <div className="pageHead">
        <h1>官方内容包</h1>
        <Button variant="outline" onClick={() => go("courses")}>
          我的题库
        </Button>
      </div>
      <p className="muted my-3">
        由本站管理员发布。整包下载后，可在本机离线刷题。
      </p>
      {error ? (
        <Empty>
          {error}
          <Button onClick={() => retry(reload + 1)}>重试</Button>
        </Empty>
      ) : !packs ? (
        <Wait />
      ) : !packs.length ? (
        <Empty>暂无上架内容包。</Empty>
      ) : (
        packs.map((pack) => (
          <PackRow
            key={pack.id}
            pack={pack}
            installed={courses.find((course) => course.packId === pack.id)}
          />
        ))
      )}
    </>
  );
}
