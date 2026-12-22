export interface StudySummary {
  loggedIn: boolean;
  day: string;
  done: number;
  goal: number;
  wrong: number;
  exam: string;
}
export interface ExamDate {
  id: string;
  name: string;
  date: string;
}
export interface Reminder {
  id: number;
  title: string;
  body: string;
  schedule: { at: Date };
  extra: { route: string };
}
export const reminderBase = 140000;

export function planReminders(
  summary: StudySummary,
  times: string[],
  exams: ExamDate[],
  now = new Date(),
) {
  const daily: Reminder[] = [];
  const countdown: Reminder[] = [];
  const slots = [
    ...new Set(times.filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))),
  ].sort();
  if (!slots.length) return [];
  const { goal, done, wrong } = summary;
  const left = Math.max(0, goal - done);
  const active = goal > 0 || wrong > 0;
  for (let day = 0; day < 60; day++) {
    if (!day && goal > 0 && !left) continue;
    for (const time of slots) {
      const [hour, minute] = time.split(":").map(Number);
      const at = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + day,
        hour,
        minute,
      );
      if (at <= now) continue;
      const body =
        day || !active
          ? "抽点时间，继续今天的练习。"
          : [
              left && `今日目标还差 ${left} 题`,
              wrong && `有 ${wrong} 道错题待复习`,
            ]
              .filter(Boolean)
              .join("，") + "。";
      daily.push({
        id: 0,
        title: "学习提醒",
        body,
        schedule: { at },
        extra: { route: wrong ? "review" : "practice" },
      });
    }
  }
  for (const exam of exams) {
    for (const days of [30, 7, 3, 1]) {
      const at = new Date(`${exam.date}T${slots[0]}:00`);
      at.setDate(at.getDate() - days);
      if (!Number.isFinite(+at) || at <= now) continue;
      countdown.push({
        id: 0,
        title: "考试倒计时",
        body: `距离${exam.name}考试还有 ${days} 天，记得复习。`,
        schedule: { at },
        extra: { route: "setup/" + exam.id },
      });
    }
  }
  // Leave headroom under iOS's 64 pending requests; refill on resume or study changes.
  const byTime = (a: Reminder, b: Reminder) => +a.schedule.at - +b.schedule.at;
  const priority = countdown.sort(byTime).slice(0, 48);
  return [...priority, ...daily.slice(0, 60 - priority.length)]
    .sort(byTime)
    .map((v, i) => ({ ...v, id: reminderBase + i }));
}
