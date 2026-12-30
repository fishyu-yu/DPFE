import { useEffect, useState } from "react";
import {
  api,
  change,
  getState,
  notify,
  useHome,
  type Course,
  type Run,
} from "./store";
import { focusDraft, saveFocus, type FocusPlan } from "./studyLoop";
import "./plan.css";

interface Analysis {
  status: string;
  error: string;
  score: number;
  total: number;
  scored: number;
  count: number;
  samples: number;
  percentile: number | null;
  subjective: {
    id: string;
    number: number;
    stem: string;
    draft: string;
    answer: string;
    explanation: string;
    maxScore: number;
    grade?: {
      score: number;
      reason: string;
      suggestion: string;
      low: boolean;
      self?: boolean;
    };
  }[];
  groups: Record<string, { name: string; ids: string[] }[]>;
  evidence: Record<
    string,
    { number: number; stem: string; reason: string; approach: string }
  >;
  weak: { name: string; reason: string; priority: number; ids: string[] }[];
}

export function Selection({ selection }: { selection: Run["selection"] }) {
  if (!selection) return null;
  return (
    <details className="examRows">
      <summary>组卷依据</summary>
      <p>{selection.basis}</p>
      {Object.entries(selection.reasons).map(([key, reason]) => (
        <p key={key}>
          {key} · {reason}
        </p>
      ))}
    </details>
  );
}

function remember(course: Course, sitting: number, data: Analysis) {
  const state = getState(),
    run = state.runs[course.id];
  const current = run?.time === sitting && run.finished;
  const graded = data.subjective.filter((item) => item.grade);
  if (!graded.length) return;
  const history = state.history.map((item) =>
    item.cid === course.id && item.sitting === sitting
      ? { ...item, score: data.score }
      : item,
  );
  if (!current) {
    if (history.some((row, index) => row.score !== state.history[index].score))
      change({ history });
    return;
  }
  const res = { ...run.res };
  for (const item of graded)
    res[item.id] = { ...res[item.id], ok: item.grade!.score === item.maxScore };
  if (
    run.finalScore !== data.score ||
    graded.some((item) => run.res[item.id]?.ok !== res[item.id].ok)
  )
    change({
      history,
      runs: {
        ...state.runs,
        [course.id]: {
          ...run,
          res,
          finalScore: data.score,
          comparison: { samples: data.samples, percentile: data.percentile },
        },
      },
    });
}

export function ExamReport({
  course,
  sitting,
}: {
  course: Course;
  sitting: number;
}) {
  const { offline, local, user } = useHome();
  const [data, set] = useState<Analysis>(),
    [busy, setBusy] = useState(""),
    [problem, warn] = useState(""),
    [limit, setLimit] = useState(0);
  const path = `exam/${encodeURIComponent(course.id)}/${sitting}/`;
  const polling = data?.status === "批改中";
  useEffect(() => {
    if (local || offline) return;
    let active = true;
    const read = () =>
      api<Analysis>(path + "report")
        .then((report) => {
          if (active) {
            set(report);
            warn("");
            remember(course, sitting, report);
          }
        })
        .catch(() => {
          if (active) warn("暂无详细分析，仍可查看原成绩和解析。");
        });
    const timer = polling ? window.setInterval(read, 3000) : undefined;
    if (!polling) void read();
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [path, user, offline, local, polling]);
  async function send(action: string, body: unknown) {
    setBusy(action);
    warn("");
    setLimit(0);
    try {
      const report = await api<Analysis>(path + action, body);
      if (
        getState().history.some(
          (item) => item.sitting === sitting && item.cid === course.id,
        )
      ) {
        set(report);
        remember(course, sitting, report);
      }
    } catch {
      warn("未取得结果，请刷新查看状态，或稍后重试。");
    } finally {
      setBusy("");
    }
  }
  if (local || offline)
    return (
      <small>
        {local ? "登录后参加模考可保存详细分析。" : "联网后可查看详细分析。"}
      </small>
    );
  if (!data)
    return <small role="status">{problem || "正在读取考后分析…"}</small>;
  const completed = data.status === "已完成",
    locked = !!busy || polling;
  const plan = limit ? focusDraft(course, data.weak, limit) : undefined;
  return (
    <section className="studyPlan examRows">
      <h2>
        考后分析 · {data.score} / {data.total} 分
      </h2>
      <small>
        已判 {data.scored} / {data.count} 题 · 未判题不参与错因和难点统计
      </small>
      {problem && <p role="alert">{problem}</p>}
      {!!data.subjective.length && (
        <>
          <h3 role="status">
            主观题 · {busy === "grade" ? "批改中" : data.status}
          </h3>
          {!completed && (
            <>
              <p>
                {data.error ||
                  "可先对照参考答案自评。主动批改会发送已答主观题、参考材料和作答；最多 8 题、30000 字符。AI 成功后替换自评分。"}
              </p>
              <button
                className="dailyStart"
                disabled={locked}
                onClick={() => send("grade", {})}
              >
                {data.status === "失败可重试"
                  ? "重试 AI 批改"
                  : "AI 批改主观题"}
              </button>
            </>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              void send("self", {
                scores: Object.fromEntries(
                  data.subjective.map((item) => [
                    item.id,
                    Number(values.get(item.id)),
                  ]),
                ),
              });
            }}
          >
            {data.subjective.map((item) => (
              <div className="examEntry" key={item.id}>
                <strong>
                  第 {item.number} 题 · {item.grade?.score ?? "待评"} /{" "}
                  {item.maxScore} 分{item.grade?.self && "（自评）"}
                </strong>
                <p>{item.stem}</p>
                <details>
                  <summary>作答与参考要点</summary>
                  <p>作答：{item.draft}</p>
                  <p>参考：{item.answer || "暂无参考答案"}</p>
                  <p>{item.explanation}</p>
                </details>
                {(!item.answer || item.grade?.low) && (
                  <p>低置信度 · 仅供参考</p>
                )}
                {item.grade && !item.grade.self && (
                  <>
                    <p>评分理由：{item.grade.reason}</p>
                    <p>改进：{item.grade.suggestion}</p>
                  </>
                )}
                {!completed && (
                  <label>
                    自评分
                    <input
                      disabled={locked}
                      type="number"
                      name={item.id}
                      required
                      min={0}
                      max={item.maxScore}
                      defaultValue={item.grade?.score}
                    />
                  </label>
                )}
              </div>
            ))}
            {!completed && <button disabled={locked}>保存自评</button>}
          </form>
        </>
      )}
      <h3>错点证据</h3>
      {!data.weak.length && (
        <p>
          {data.scored
            ? "已判题目暂无失分。"
            : "判分数据不足，请先自评或批改。"}
        </p>
      )}
      {Object.entries(data.groups).map(
        ([label, groups]) =>
          groups.length > 0 && (
            <div key={label}>
              <small>按{label}</small>
              {groups.map((group, index) => (
                <details key={index}>
                  <summary>
                    {group.name} · {group.ids.length} 题
                  </summary>
                  {group.ids.map((id) => {
                    const item = data.evidence[id];
                    return (
                      <div className="examEntry" key={id}>
                        <strong>
                          第 {item.number} 题 · {item.stem}
                        </strong>
                        <p>错因：{item.reason}</p>
                        <p>思路：{item.approach}</p>
                      </div>
                    );
                  })}
                </details>
              ))}
            </div>
          ),
      )}
      {!!data.weak.length && (
        <>
          <h3>难点优先级</h3>
          <small>
            失分率最多 60 分，平均用时和难度各 10 分，历史失误率 20
            分；缺失项不加分。无标签按章节汇总。
          </small>
          {data.weak.map((topic, index) => (
            <div className="examEntry" key={index}>
              <b>
                {index + 1}. {topic.name} · {topic.priority}
              </b>
              <p>{topic.reason}</p>
            </div>
          ))}
          {!plan ? (
            <button onClick={() => setLimit(5)}>生成专项复习计划</button>
          ) : (
            <>
              <label>
                每日最多题数
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={limit}
                  onChange={(event) =>
                    setLimit(
                      Math.max(
                        1,
                        Math.min(50, Math.floor(+event.target.value)),
                      ),
                    )
                  }
                />
              </label>
              <FocusTasks plan={plan} />
              {plan.tasks.length ? (
                <>
                  <p>
                    追加独立计划，从今天开始，错题衔接 1/3/7/15 天间隔复习。
                  </p>
                  <button
                    className="dailyStart"
                    onClick={() => {
                      change(saveFocus(getState(), plan));
                      setLimit(0);
                      notify("已追加专项计划，可在今日题单查看");
                    }}
                  >
                    确认追加计划
                  </button>
                </>
              ) : (
                <p>题库已更新，没有可复习的原题。</p>
              )}
              <button onClick={() => setLimit(0)}>取消</button>
            </>
          )}
        </>
      )}
    </section>
  );
}

export function FocusTasks({
  plan,
  edit,
}: {
  plan: FocusPlan;
  edit?: (next: FocusPlan) => void;
}) {
  return (
    <div className="examRows">
      {plan.tasks.map((task, index) => {
        function patch(values: Partial<typeof task>) {
          edit?.({
            ...plan,
            tasks: plan.tasks.map((item, position) =>
              position === index ? { ...item, ...values } : item,
            ),
          });
        }
        return (
          <div className="listRow wrap" key={index}>
            <span>
              {task.target} · 重做 {task.ids.length} 题
            </span>
            {edit ? (
              <>
                <input
                  aria-label="调整任务日期"
                  type="date"
                  value={task.day}
                  onChange={(event) => {
                    if (event.target.value) patch({ day: event.target.value });
                  }}
                />
                <button onClick={() => patch({ done: !task.done })}>
                  {task.done ? "已完成 · 撤销" : "标记完成"}
                </button>
              </>
            ) : (
              <small>{task.day}</small>
            )}
          </div>
        );
      })}
    </div>
  );
}
