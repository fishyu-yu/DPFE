import { useState } from "react";
import { useStats } from "./stats";
import { useTopics } from "./topics";
import { Line, Button, Popup } from "./common";
import {
  useHome,
  today,
  pct,
  change,
  go,
  start,
  build,
  type Full,
  type Item,
  type Run,
} from "./store";
import "./plan.css";

export function Plan() {
  const { state: s, courses, offline } = useHome(),
    stats = useStats(),
    [editing, E] = useState(false);
  const d = s.examDate,
    days = d
      ? Math.round((Date.parse(d) - Date.parse(today())) / 86400000)
      : null;
  const subjects = ["政治", "英语"] as const;
  const goals = s.targets || { 政治: 20, 英语: 10 };
  const weak =
    stats && stats.total >= 50
      ? stats.topics.filter((t) => t.n >= 10).slice(0, 3)
      : [];
  const wrong = new Set(stats?.wrong);
  const pending = courses.reduce(
    (n, c) =>
      n +
      c.index.filter((i) =>
        stats ? wrong.has(i.id) : s.marks[i.id]?.ok === false,
      ).length,
    0,
  );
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
        <button onClick={() => go("review")}>待复习错题 · {pending} 题</button>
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
              : "刷满 50 题后生成"}
        </small>
      </div>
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
  const enough = [...totals]
    .filter(([, x]) => x.n >= 10)
    .sort(([, a], [, b]) => a.right / a.n - b.right / b.n);
  const small = [...totals].filter(([, x]) => x.n < 10);
  return (
    <section className="studyPlan">
      <div className="sectionHead">
        <h2>知识点正确率</h2>
        <small>百分位 · 样本积累中</small>
      </div>
      {enough.map(([key, x]) => (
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
      {(!totals.size || small.length > 0) && (
        <p className="muted">
          样本不足
          {small.map(([k, x]) => " · " + names.get(k) + "（" + x.n + " 次）")}
        </p>
      )}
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
