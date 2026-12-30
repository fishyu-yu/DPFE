import { useState } from "react";
import { ExamReport, FocusTasks, Selection } from "./examReport";
import { useStats, useStudyDay } from "./stats";
import {
  defaultGoals,
  subjects,
  queue,
  weekly,
  weakTopics,
  schedule,
  remaining,
} from "./studyLoop";
import { useTopics } from "./topics";
import { Line, Button, Popup } from "./common";
import {
  useHome,
  today,
  pct,
  change,
  go,
  start,
  startDaily,
  build,
  type Full,
  type Item,
  type Run,
} from "./store";
import "./plan.css";

export function Plan() {
  const { state: s, courses, offline } = useHome(),
    day = useStudyDay(),
    stats = useStats(day),
    [editing, E] = useState(false);
  const d = s.examDate,
    days = d
      ? Math.round((Date.parse(d) - Date.parse(today())) / 86400000)
      : null;
  const goals = s.targets || defaultGoals;
  const weak = weakTopics(stats ?? undefined);
  const { due } = queue(courses, s, day);
  const { streak, checked } = weekly(s.days, day);
  const fixed = s.daily?.day === day ? s.daily : undefined;
  const plan = schedule(courses, s, day, stats ?? undefined);
  const pending = remaining(plan, courses, s);
  return (
    <section className="studyPlan">
      <div className="sectionHead">
        <h2>今天刷什么</h2>
        <button onClick={() => E(true)}>
          {days === null
            ? "设置考试日期"
            : days < 0
              ? "更新考试日期"
              : days === 0
                ? "今天考试"
                : "距离考试 " + days + " 天"}{" "}
          · 调整目标
        </button>
      </div>
      <div className="cols">
        {subjects.map((subject) => {
          const n =
            stats?.subjects.find((x) => x.subject === subject)?.today || 0;
          return (
            <div key={subject}>
              <div className="listRow">
                <strong>{subject}</strong>
                <small>
                  {stats ? n : "—"} / {goals[subject]} 题
                </small>
              </div>
              <Line n={Math.min(n, goals[subject])} total={goals[subject]} />
            </div>
          );
        })}
      </div>
      <div className="listRow wrap">
        <button onClick={() => go("review")}>今日到期 · {due} 题</button>
        <small>
          薄弱知识点 ·{" "}
          {offline
            ? "联网后更新"
            : weak.length
              ? weak
                  .map(
                    (t) =>
                      t.name + " " + pct(t.correct, t.n) + "（" + t.n + " 次）",
                  )
                  .join("、")
              : "总作答 ≥50、单点 ≥10 后分析"}
        </small>
      </div>
      <div className="listRow wrap">
        {stats === undefined && !fixed ? (
          <small>正在整理题单…</small>
        ) : pending.length ? (
          <button className="dailyStart" onClick={() => startDaily(plan)}>
            {fixed ? "继续" : "开始"}今日题单 · {pending.length} 题
          </button>
        ) : (
          <small>
            {fixed ? "今日题单已完成" : "暂无到期、薄弱或目标科目新题"}
          </small>
        )}
        <button onClick={() => go("stats")}>
          {checked ? "已打卡" : "作答即打卡"} · 连续 {streak} 天 · 周报
        </button>
      </div>
      {plan.items.length > 0 && (fixed || stats !== undefined) && (
        <details
          onToggle={(event) => {
            if (event.currentTarget.open && !fixed) change({ daily: plan });
          }}
        >
          <summary>题单来源 · 到期优先，薄弱补强后按目标补新题</summary>
          <div className="reviewLinks">
            {plan.items.map(({ id, cid, source }, index) => (
              <div className="listRow wrap" key={id}>
                <span>
                  {index + 1}.{" "}
                  {courses.find((course) => course.id === cid)?.name ??
                    "题库不可用"}
                </span>
                <small>{source}</small>
              </div>
            ))}
          </div>
        </details>
      )}
      {Object.entries(s.focus ?? {}).map(([key, item]) => (
        <details key={key}>
          <summary>
            模考专项 ·{" "}
            {courses.find((course) => course.id === item.cid)?.name ??
              "题库不可用"}{" "}
            · {item.tasks.filter((task) => task.done).length}/
            {item.tasks.length} 天
          </summary>
          <FocusTasks
            plan={item}
            edit={(next) => change({ focus: { ...s.focus, [key]: next } })}
          />
        </details>
      ))}
      {editing && (
        <Popup title="考试日期与每日目标" close={() => E(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              change({
                examDate: String(f.get("date")),
                targets: {
                  政治: Number(f.get("政治")),
                  英语: Number(f.get("英语")),
                },
              });
              E(false);
            }}
          >
            <label>
              考试日期
              <input type="date" name="date" defaultValue={d} />
            </label>
            {subjects.map((subject) => (
              <label key={subject}>
                {subject}每日目标
                <input
                  type="number"
                  required
                  min={1}
                  max={20000}
                  name={subject}
                  defaultValue={goals[subject]}
                />
              </label>
            ))}
            <Button>保存目标</Button>
          </form>
        </Popup>
      )}
    </section>
  );
}

export function Report({ c, r, pages }: { c: Full; r: Run; pages: Item[][] }) {
  const { list } = useTopics();
  const names = new Map(list.map((n) => [n.id, n.name]));
  const totals = new Map<string, { n: number; right: number }>();
  const review = pages
    .map((page, index) => ({
      page,
      index,
      wrong: page.filter((item) => r.res[item.id]?.ok === false),
    }))
    .filter((entry) => entry.wrong.length);
  const items = new Map(c.index.map((x) => [x.id, x]));
  for (const id of r.ids) {
    const ok = r.res[id]?.ok;
    if (ok === undefined) continue;
    for (const [key, source] of Object.entries(items.get(id)?.tags || {})) {
      if (source === "pending" || !names.has(key)) continue;
      const row = totals.get(key) || { n: 0, right: 0 };
      row.n++;
      if (ok) row.right++;
      totals.set(key, row);
    }
  }
  const ordered = [...totals].sort(
    ([, a], [, b]) => a.right / a.n - b.right / b.n,
  );
  return (
    <section className="studyPlan">
      <Selection selection={r.selection} />
      <ExamReport course={c} sitting={r.time} />
      <div className="sectionHead">
        <h2>知识点正确率</h2>
        <small>
          同库百分位 ·{" "}
          {!r.comparison
            ? "暂无对比数据"
            : `${r.comparison.percentile == null ? "样本不足" : `第 ${r.comparison.percentile} 百分位`}（历史 ${r.comparison.samples} 场）`}
        </small>
      </div>
      {ordered.map(([key, x]) => (
        <div key={key}>
          <div className="listRow">
            <span>{names.get(key)}</span>
            <small>
              {pct(x.right, x.n)} · {x.n} 次
            </small>
          </div>
          <Line n={x.right} total={x.n} />
        </div>
      ))}
      {!totals.size && <p className="muted">暂无已标注并判分的知识点。</p>}
      {review.length > 0 && (
        <>
          <h2>错题复盘</h2>
          <div className="reviewLinks">
            {review.map(({ page, index, wrong }) => (
              <button
                key={page[0].id}
                onClick={() =>
                  start(
                    c,
                    build(
                      c,
                      "错题复习",
                      page.map((item) => item.id),
                    ),
                  )
                }
              >
                第 {index + 1} 题 · {page[0].chapter}
                {page.length > 1 && ` · 错 ${wrong.length} 小题`}
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
