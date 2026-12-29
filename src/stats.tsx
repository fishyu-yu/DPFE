import { useEffect, useState } from "react";
import { api, pct, useHome, flush } from "./store";
import { queue, studyDay, weekly, weakTopics } from "./studyLoop";
export type Summary = {
  priorTotal: number;
  week: number;
  month: number;
  total: number;
  wrong: string[];
  topics: {
    topic: string;
    name: string;
    n: number;
    correct: number;
    accuracy: number;
    priorAccuracy: number | null;
    priorN: number;
  }[];
  subjects: { subject: string; n: number; correct: number; today: number }[];
};
export function useStudyDay() {
  const [day, setDay] = useState(studyDay());
  useEffect(() => {
    const refresh = () => setDay(studyDay());
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return day;
}
export function useStats(day?: string) {
  const { user, offline } = useHome(),
    [stats, set] = useState<Summary | null>();
  useEffect(() => {
    let active = true;
    set(undefined);
    if (user && !offline)
      void flush(true)
        .then(() => api<Summary>("stats"))
        .then((s) => {
          if (
            active &&
            Array.isArray(s?.subjects) &&
            Array.isArray(s?.topics) &&
            Array.isArray(s?.wrong)
          )
            set(s);
          else if (active) set(null);
        })
        .catch(() => {
          if (active) set(null);
        });
    else set(null);
    return () => {
      active = false;
    };
  }, [user, offline, day]);
  return stats;
}
export function WeeklyReport() {
  const { courses, state, offline } = useHome();
  const day = useStudyDay();
  const stats = useStats(day);
  const { checked, streak, count, right } = weekly(state.days, day);
  const { due, done } = queue(courses, state, day);
  const weak = weakTopics(stats ?? undefined);
  return (
    <section className="studyPlan">
      <div className="sectionHead">
        <h2>本周学习</h2>
        <small>
          {checked ? "今日已打卡" : "今天还未作答"} · 连续学习 {streak} 天
        </small>
      </div>
      <div className="listRow wrap">
        <span>作答 {count} 题</span>
        <span>正确率 {pct(right, count)}</span>
      </div>
      <div className="listRow wrap">
        <span>到期复习完成率</span>
        <span>
          {done + due
            ? `${pct(done, done + due)}（${done}/${done + due}）`
            : "暂无到期任务"}
        </span>
      </div>
      <h3>薄弱知识点变化 · 较周一零点</h3>
      {!weak.length && (
        <p className="muted">
          {offline
            ? "联网后更新"
            : "暂无薄弱点或样本不足（总作答 ≥50、单点 ≥10）"}
        </p>
      )}
      {weak.map((topic) => {
        const delta =
          stats &&
          stats.priorTotal >= 50 &&
          topic.priorN >= 10 &&
          topic.priorAccuracy != null
            ? Math.round(100 * (topic.accuracy - topic.priorAccuracy))
            : null;
        return (
          <div key={topic.topic} className="listRow wrap">
            <span>
              {topic.name} · {pct(topic.correct, topic.n)}
            </span>
            <small>
              {delta === null
                ? "周初样本不足"
                : delta === 0
                  ? "持平"
                  : `${delta > 0 ? "+" : ""}${delta} 个百分点`}
            </small>
          </div>
        );
      })}
    </section>
  );
}
export function SummaryBlock() {
  const s = useStats();
  if (!s) return null;
  return (
    <details>
      <summary>
        近 7 天 {s.week} 次 · 近 30 天 {s.month} 次
      </summary>
      {s.subjects.map((x) => (
        <p key={x.subject}>
          {x.subject} · {x.n} 次，答对 {x.correct || 0} 次
        </p>
      ))}
      {s.topics.map((x) => (
        <p key={x.topic}>
          {x.name} · {pct(x.correct, x.n)}（{x.n} 次）
        </p>
      ))}
    </details>
  );
}
