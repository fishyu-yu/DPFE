import { useEffect, useState } from "react";
import { api, pct, useHome, flush } from "./store";
type Summary = {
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
  }[];
  subjects: { subject: string; n: number; correct: number; today: number }[];
};
export function useStats() {
  const { user, offline } = useHome(),
    [stats, set] = useState<Summary>();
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
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [user, offline]);
  return stats;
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
