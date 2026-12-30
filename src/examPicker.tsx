import { useState } from "react";
import { api, build, start, useHome, type Course } from "./store";

interface Choice {
  id: string;
  kind: string;
  groupId?: string;
  chapter: string;
  stem: string;
  origin: string;
  reason: string;
  difficulty: number;
}
interface Preview {
  basis: string;
  strategy: string;
  shortages: string[];
  items: Choice[];
}

function withoutGroup(items: Choice[], remove: Choice) {
  return items.filter((item) =>
    remove.groupId && remove.groupId !== "-"
      ? item.groupId !== remove.groupId
      : item.id !== remove.id,
  );
}

export function ExamPicker({
  course,
  minutes,
  weights,
  topics,
}: {
  course: Course;
  minutes: number;
  weights: Record<string, { n: number; p: number }>;
  topics: { id: string; name: string }[];
}) {
  const { local, offline } = useHome();
  const count = Object.values(weights).reduce((sum, row) => sum + row.n, 0);
  const easy = Math.ceil(count * 0.3),
    hard = Math.floor(count * 0.2);
  const [levels, setLevels] = useState([easy, count - easy - hard, hard]);
  const [preview, set] = useState<Preview>(),
    [busy, wait] = useState(false),
    [notice, warn] = useState("");
  const [subject, select] = useState(""),
    [chapters, choose] = useState<string[]>([]),
    [tags, tag] = useState<string[]>([]),
    [days, avoid] = useState(7);
  if (local || offline || course.ownership === "official")
    return (
      <p className="muted">登录并联网后，可从已加入的普通题库智能选题。</p>
    );
  const points = Object.fromEntries(
    Object.entries(weights).map(([key, value]) => [key, value.p]),
  );
  const kinds = Object.fromEntries(
    Object.entries(weights).map(([key, value]) => [key, value.n]),
  );
  const invalid =
    !count ||
    count > 200 ||
    levels.reduce((sum, value) => sum + value, 0) !== count;
  const summary = (items: Choice[]) =>
    `${items.length} 题 · ${items.reduce((sum, item) => sum + points[item.kind], 0)} 分 · ${minutes} 分钟`;
  async function compose(strategy: string, remove?: Choice) {
    wait(true);
    warn("");
    const current = preview?.items ?? [];
    const keep = remove ? withoutGroup(current, remove) : [];
    const excluded = remove
      ? current.filter((item) => !keep.includes(item))
      : [];
    const quotas = remove
      ? Object.fromEntries(
          Object.keys(kinds).map((key) => [
            key,
            current.filter((item) => item.kind === key).length,
          ]),
        )
      : kinds;
    const target = remove
      ? [0, 1, 2].map(
          (level) =>
            current.filter(
              (item) => Math.sign(item.difficulty - 3) + 1 === level,
            ).length,
        )
      : levels;
    try {
      const result = await api<Preview>(
        `exam/${encodeURIComponent(course.id)}/compose`,
        {
          rev: course.rev,
          kinds: quotas,
          levels: target,
          minutes,
          points,
          days,
          subject,
          chapters,
          topics: tags,
          strategy,
          keep: keep.map((item) => item.id),
          exclude: excluded.map((item) => item.id),
        },
      );
      if (remove && result.items.length !== current.length) {
        warn("没有满足配比的替换题，保留原卷。可放宽条件后重新预览。");
        return;
      }
      if (remove && preview) result.basis = preview.basis + " · 手动换题";
      set(result);
    } catch (error) {
      warn(error instanceof Error ? error.message : "未能组卷，请重试");
    } finally {
      wait(false);
    }
  }
  function begin(data: Preview) {
    const run = build(
      course,
      "模拟考试",
      data.items.map((item) => item.id),
      minutes,
      points,
    );
    const reasons = Object.fromEntries(
      data.items.map((item) => [
        item.id,
        `${item.origin} · ${item.chapter} · ${item.kind} · 难度 ${item.difficulty} · ${item.reason}`,
      ]),
    );
    const basis = [
      course.name,
      `版本 ${course.rev}`,
      summary(data.items),
      data.basis,
      subject,
      ...chapters,
      ...topics
        .filter((item) => tags.includes(item.id))
        .map((item) => item.name),
      ...data.shortages,
    ]
      .filter(Boolean)
      .join(" · ");
    start(course, { ...run, selection: { basis, reasons } });
  }
  return (
    <details className="studyPlan examRows">
      <summary>智能组卷 · 预览、换题、删题</summary>
      <p>
        沿用上方题型数量、分值和时长。按小题计，最多 200 题；材料题整组操作。仅
        AI 预览会发送数量统计。
      </p>
      <form
        onChange={() => {
          set(undefined);
          warn("");
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void compose("weak");
        }}
      >
        <fieldset disabled={busy}>
          <div className="cols">
            <label>
              科目
              <select
                value={subject}
                onChange={(event) => select(event.target.value)}
              >
                <option value="">全库</option>
                {[
                  ...new Set(
                    course.index.map((item) => item.subject).filter(Boolean),
                  ),
                ].map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label>
              避开近期（天）
              <input
                type="number"
                min={0}
                max={365}
                required
                value={days}
                onChange={(event) => avoid(+event.target.value)}
              />
            </label>
          </div>
          <label>
            覆盖章节（可多选）
            <select
              multiple
              value={chapters}
              onChange={(event) =>
                choose(
                  Array.from(
                    event.target.selectedOptions,
                    (item) => item.value,
                  ),
                )
              }
            >
              {[...new Set(course.index.map((item) => item.chapter))].map(
                (name) => (
                  <option key={name}>{name}</option>
                ),
              )}
            </select>
          </label>
          {!!topics.length && (
            <label>
              覆盖知识点（可多选）
              <select
                multiple
                value={tags}
                onChange={(event) =>
                  tag(
                    Array.from(
                      event.target.selectedOptions,
                      (item) => item.value,
                    ),
                  )
                }
              >
                {topics.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="weight">
            {["易 1–2", "中 3", "难 4–5"].map((name, index) => (
              <label key={name}>
                {name}
                <input
                  type="number"
                  required
                  min={0}
                  max={200}
                  value={levels[index]}
                  onChange={(event) =>
                    setLevels(
                      levels.map((old, pos) =>
                        pos === index ? +event.target.value : old,
                      ),
                    )
                  }
                />
              </label>
            ))}
          </div>
          <p>
            {invalid
              ? `请让难度数量合计等于题型总量（${count} 题，限 1–200）`
              : `目标 ${count} 题 · 易中难 ${levels.join(" / ")}`}
          </p>
          <div className="row wrap">
            <button disabled={invalid}>规则预览</button>
            <button
              type="button"
              disabled={invalid}
              className="dailyStart"
              onClick={(event) => {
                if (event.currentTarget.form?.reportValidity())
                  void compose("auto");
              }}
            >
              AI 选题预览
            </button>
          </div>
        </fieldset>
      </form>
      <p role="status">{busy ? "正在组卷…" : notice}</p>
      {preview && (
        <>
          <p>{preview.basis}</p>
          {preview.shortages.length > 0 && (
            <p>
              组卷缺口：{preview.shortages.join("、")}
              。可减少目标、调整难度或缩短避让天数后重选
              {preview.items.length > 0 ? "，也可采用以下缩减卷" : ""}。
            </p>
          )}
          {preview.items.map((item, index) => (
            <div className="examEntry" key={item.id}>
              <strong>
                {index + 1}. {item.stem}
              </strong>
              <p>
                {item.chapter} · {item.kind} · 难度 {item.difficulty} ·{" "}
                {item.reason}
              </p>
              <small>
                {item.origin} · {item.id}
              </small>
              <div className="row wrap">
                <button
                  disabled={busy}
                  onClick={() => compose(preview.strategy, item)}
                >
                  换题
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    set({
                      ...preview,
                      items: withoutGroup(preview.items, item),
                      basis: preview.basis + " · 手动删题",
                    })
                  }
                >
                  删题
                </button>
              </div>
            </div>
          ))}
          <p>实际 {summary(preview.items)}</p>
          <button
            className="dailyStart"
            disabled={!preview.items.length || busy}
            onClick={() => begin(preview)}
          >
            使用预览卷开始
          </button>
        </>
      )}
    </details>
  );
}
