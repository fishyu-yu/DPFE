import { native } from "./platform/storage";
import { useState } from "react";
import { CloudCheck, CloudOff, History } from "lucide-react";
import { Button, Popup } from "./common";
import { backups, equal, restorable } from "./sync";
import {
  flush,
  refresh,
  resolveConflict,
  restoreRound,
  useHome,
  type Run,
  type State,
} from "./store";

function describe(run?: Run) {
  if (!run) return "尚未开始";
  const answered = Object.values(run.res).filter(
    (r) => r.done || (run.end && r.draft),
  ).length;
  return `${run.mode} · ${run.finished ? "已完成" : `第 ${run.pos + 1} / ${run.ids.length} 题`} · 已答 ${answered} 题`;
}

function Compare({ local, cloud }: { local: State; cloud: State }) {
  const { courses } = useHome();
  const changed = courses.filter(
    (c) => !equal(local.runs[c.id], cloud.runs[c.id]),
  );
  return (
    <div className="progressCompare">
      {changed.map((c) => (
        <div key={c.id}>
          <strong>{c.name}</strong>
          <p>本机　{describe(local.runs[c.id])}</p>
          <p>云端　{describe(cloud.runs[c.id])}</p>
        </div>
      ))}
      {local.goal !== cloud.goal && (
        <div>
          <strong>每日刷题目标</strong>
          <p>
            本机 {local.goal} 题　云端 {cloud.goal} 题
          </p>
        </div>
      )}
      {!equal(local.notes, cloud.notes) && (
        <div>
          <strong>笔记有差异</strong>
          <p>
            本机 {Object.keys(local.notes).length} 条　云端{" "}
            {Object.keys(cloud.notes).length} 条
          </p>
        </div>
      )}
      {!changed.length &&
        local.goal === cloud.goal &&
        equal(local.notes, cloud.notes) && (
          <p>两份记录的设置或其他学习数据不一致。</p>
        )}
    </div>
  );
}

type Backup = ReturnType<typeof backups>[number];
function RestoreList({
  choose,
}: {
  choose: (backup: Backup, cid: string) => void;
}) {
  const { user, courses, state } = useHome();
  const [list] = useState(() => {
    try {
      return backups(user);
    } catch {
      return null;
    }
  });
  if (!list)
    return (
      <p>无法读取本机备份，请检查{native ? "本机" : "浏览器"}存储权限。</p>
    );
  const rows = list.flatMap((backup) =>
    courses.flatMap((c) => {
      const run = backup.state.runs[c.id];
      if (!run) return [];
      const current = state.runs[c.id];
      const blocked = !restorable(run, c)
        ? "题库已更新"
        : current?.end && !current.finished
          ? "模考进行中"
          : equal(current, run)
            ? "与当前相同"
            : "";
      return [
        <div className="listRow wrap" key={backup.key + c.id}>
          <div>
            <strong>{c.name}</strong>
            <p>{describe(run)}</p>
            <small>
              {new Date(backup.at).toLocaleString("zh-CN", { hour12: false })}
            </small>
          </div>
          {blocked ? (
            <small>{blocked}</small>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => choose(backup, c.id)}
            >
              预览恢复
            </Button>
          )}
        </div>,
      ];
    }),
  );
  return (
    <>
      <p className="muted">
        {native
          ? "这里只显示当前账号在这台设备上的题库备份。"
          : "只显示此浏览器中当前账号的题库备份。请在发生回退时使用的设备和浏览器上查看。"}
      </p>
      <div>{rows.length ? rows : "暂无可恢复的本机练习记录。"}</div>
    </>
  );
}

export function ProgressSync() {
  const {
    user,
    state,
    courses,
    conflict,
    pending,
    saveProblem,
    storageProblem,
    guestPending,
  } = useHome();
  const [panel, setPanel] = useState<"history" | "compare">();
  const [selection, select] = useState<{ backup: Backup; cid: string }>();
  const [choice, choose] = useState<"local" | "cloud">();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const issue = saveProblem || guestPending || storageProblem;
  const label = conflict
    ? "同步冲突"
    : issue
      ? "同步异常"
      : pending
        ? "等待同步"
        : "已同步";
  function close() {
    setPanel(undefined);
    select(undefined);
    choose(undefined);
    setError("");
  }
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
      close();
    } catch (e) {
      choose(undefined);
      setError(e instanceof Error ? e.message : "操作未完成，请重试");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="进度同步" className="progressSync">
      <div className="listRow wrap">
        <div className="row">
          {issue || conflict ? (
            <CloudOff size={17} />
          ) : (
            <CloudCheck size={17} />
          )}
          云端进度{" "}
          <small className={issue || conflict ? "no" : ""}>{label}</small>
        </div>
        {conflict ? (
          <Button size="sm" onClick={() => setPanel("compare")}>
            比较进度
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPanel("history")}
          >
            <History />
            恢复本机进度
          </Button>
        )}
      </div>
      {storageProblem && <p className="no">本机存储不可用，请勿关闭页面。</p>}
      {conflict ? (
        <p className="muted">
          已暂停上传。可以继续作答，选择版本前不会覆盖任一方。
        </p>
      ) : (
        issue && (
          <div className="row wrap">
            <p className="muted">
              {saveProblem ||
                (guestPending
                  ? "有游客记录尚未合并，仍保留在本机。"
                  : "进度尚未保存。")}
            </p>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                act(() => (guestPending ? refresh(true) : flush()))
              }
            >
              重试同步
            </Button>
          </div>
        )
      )}
      {!panel && error && <p role="alert">{error}</p>}
      {panel && (
        <Popup
          title={panel === "compare" ? "比较进度" : "恢复本机进度"}
          close={() => {
            if (!busy) close();
          }}
        >
          {panel === "history" && !selection && (
            <RestoreList
              key={user}
              choose={(backup, cid) => select({ backup, cid })}
            />
          )}
          {panel === "history" && selection && (
            <>
              <div className="progressCompare">
                <strong>
                  {courses.find((c) => c.id === selection.cid)?.name}
                </strong>
                <p>当前　{describe(state.runs[selection.cid])}</p>
                <p>
                  备份　{describe(selection.backup.state.runs[selection.cid])}
                </p>
                <small>
                  {new Date(selection.backup.at).toLocaleString("zh-CN", {
                    hour12: false,
                  })}
                </small>
              </div>
              <p>
                将先备份当前记录，再恢复这套题的作答和位置并同步到云端。不会重置其他题库、笔记、收藏或每日统计。
              </p>
              <div className="row wrap">
                <Button
                  disabled={busy}
                  onClick={() =>
                    act(() => restoreRound(selection.backup.key, selection.cid))
                  }
                >
                  确认恢复
                </Button>
                <Button
                  disabled={busy}
                  variant="outline"
                  onClick={() => select(undefined)}
                >
                  返回
                </Button>
              </div>
            </>
          )}
          {panel === "compare" && conflict && (
            <>
              <Compare local={state} cloud={conflict.state} />
              <p>
                {conflict.ancestor
                  ? "冲突的练习记录和统计按所选版本保留，能独立合并的笔记、收藏和设置会保留。"
                  : "这份旧记录缺少合并信息，将使用所选版本的全部学习记录、笔记和设置。"}
                替换前会备份另一份记录，可按题库恢复作答。
              </p>
              {choice ? (
                <div className="row wrap">
                  <Button
                    disabled={busy}
                    onClick={() => act(() => resolveConflict(choice))}
                  >
                    {choice === "local"
                      ? "确认使用本机记录"
                      : "确认使用云端记录"}
                  </Button>
                  <Button
                    disabled={busy}
                    variant="outline"
                    onClick={() => choose(undefined)}
                  >
                    返回
                  </Button>
                </div>
              ) : (
                <div className="row wrap">
                  <Button onClick={() => choose("local")}>保留本机</Button>
                  <Button variant="outline" onClick={() => choose("cloud")}>
                    使用云端
                  </Button>
                </div>
              )}
            </>
          )}
          {error && (
            <p className="no" role="alert">
              {error}
            </p>
          )}
        </Popup>
      )}
    </section>
  );
}
