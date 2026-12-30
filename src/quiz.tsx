import { Report } from "./plan";
import { remaining, studyDay } from "./studyLoop";
import { Correction } from "./corrections";
import { questionPages } from "./reading";
import { questionParts } from "./questionParts";
import { optionOrder } from "./optionOrder";
import { ExamMaterial } from "./english";
import { native } from "./platform/storage";
import { useQuestionSwipe } from "./platform/gestures";
import { answerHaptic } from "./platform/haptics";
import { Fragment, lazy, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  ChevronLeft,
  Grid2x2,
  MessageCircle,
  Flag,
  Star,
  NotebookPen,
  Check,
  X,
  Clock3,
  CloudOff,
} from "lucide-react";
import {
  useHome,
  enqueue,
  api,
  change,
  getState,
  start,
  startDaily,
  build,
  go,
  pct,
  record,
  solve,
  notify,
  type Full,
  type Run,
  type Q,
  type Result,
} from "./store";
import { Chat } from "./tutor";
import { Rich, compactStem } from "./Rich";
import { displayStem } from "./javaStem";
import { usePracticeClock } from "./practiceClock";
import { StudyChat } from "./studyRoom";
import {
  SystemShare,
  useFull,
  Wait,
  Line,
  Button,
  Popup,
  LoadingRegion,
  LoadingLine,
} from "./common";
import { modeFor, target, checkOutput } from "./program";
const CodeLab = lazy(() =>
  import("./codeLab").catch(() => ({
    default: () => (
      <p role="status">当前设备暂不支持 Java 在线编译，可在电脑浏览器使用</p>
    ),
  })),
);
const Notes = lazy(() =>
  import("./notes").catch(() => ({
    default: () => <p role="status">暂时无法加载笔记编辑器，请联网后刷新。</p>,
  })),
);
const abc = "ABCDEFGH";
function normFill(v: string) {
  return v
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/π/g, "pi")
    .replace(/[−–—﹣]/g, "-")
    .replace(/\^\(([^()]*)\)/g, "^$1")
    .replace(
      /(arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|ln|log|sqrt|exp)\(([^()]*)\)/g,
      "$1$2",
    )
    .replace(/[{}]/g, "")
    .replace(/[\s\u3000]+/g, "")
    .replace(/[。．]+$/g, "");
}
function grade(q: Q, draft: string, output?: string) {
  if (q.kind === "编程题") return checkOutput(q, output);
  if (!q.answer) return undefined;
  if (q.options.length) return q.answer === draft;
  if (q.kind === "填空题") {
    const v = normFill(draft);
    return (
      !!v &&
      q.answer
        .split("|")
        .map(normFill)
        .some((a) => a === v)
    );
  }
  return undefined;
}
function Timer({ end, finish }: { end: number; finish: () => void }) {
  const [time, T] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => T(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const seconds = Math.max(0, Math.ceil((end - time) / 1000));
  useEffect(() => {
    if (!seconds) finish();
  }, [seconds]);
  return (
    <strong className="row">
      <Clock3 size={16} />
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </strong>
  );
}
export default function Quiz({ id }: { id: string }) {
  const { state } = useHome(),
    r = state.runs[id];
  const { course: c, error } = useFull(
    id,
    false,
    r?.end && !r.finished ? r : undefined,
    true,
  );
  const valid = new Set(c?.index.map((q) => q.id));
  if (!c) return <Wait error={error} />;
  if (!r || r.rev !== c.rev || r.ids.some((id) => !valid.has(id)))
    return (
      <div className="empty">
        题库已更新，请重新开始。
        <Button onClick={() => start(c, build(c))}>开始刷题</Button>
      </div>
    );
  return <Player c={c} r={r} key={r.time} />;
}
function useQuizAsk(toggle: () => void) {
  const [position, setPosition] = useState<{ x: string; y: string }>();
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    left: number;
    top: number;
    moved: boolean;
  } | null>(null);
  if (!native) return { onClick: toggle };
  return {
    style:
      position &&
      ({ "--ask-x": position.x, "--ask-y": position.y } as React.CSSProperties),
    "data-left": position?.x === "10px" ? "" : undefined,
    ref(button: HTMLButtonElement | null) {
      if (!button) return;
      // WebViews may omit click after a drag, or dispatch it to the newly opened sheet.
      function finishTouch(event: TouchEvent) {
        if (!drag.current || event.touches.length) return;
        event.preventDefault();
        if (!drag.current.moved) toggle();
        drag.current = null;
      }
      button.addEventListener("touchend", finishTouch, { passive: false });
      return () => button.removeEventListener("touchend", finishTouch);
    },
    onPointerDown(event: React.PointerEvent<HTMLButtonElement>) {
      if (!event.isPrimary || event.button !== 0) return;
      const button = event.currentTarget;
      drag.current = null;
      if (getComputedStyle(button).position !== "fixed") return;
      const { left, top } = button.getBoundingClientRect();
      button.setPointerCapture(event.pointerId);
      drag.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        left,
        top,
        moved: false,
      };
    },
    onPointerMove(event: React.PointerEvent<HTMLButtonElement>) {
      const start = drag.current;
      const button = event.currentTarget;
      if (
        !start ||
        start.id !== event.pointerId ||
        !button.hasPointerCapture(start.id)
      )
        return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (!start.moved && Math.hypot(dx, dy) < 6) return;
      start.moved = true;
      button.style.setProperty("--ask-x", start.left + dx + "px");
      button.style.setProperty("--ask-y", start.top + dy + "px");
    },
    onPointerUp(event: React.PointerEvent<HTMLButtonElement>) {
      if (drag.current?.id !== event.pointerId || !drag.current.moved) return;
      const { left, top } = event.currentTarget.getBoundingClientRect();
      const x = left + 28 < innerWidth / 2 ? "10px" : "100%";
      // Pointer moves write directly to the node. Snap even on the same edge.
      event.currentTarget.style.setProperty("--ask-x", x);
      setPosition({ x, y: top + "px" });
    },
    onPointerCancel() {
      drag.current = null;
    },
    onClick(event: React.MouseEvent<HTMLButtonElement>) {
      if (!event.detail || !drag.current?.moved) toggle();
      drag.current = null;
    },
  };
}
// Local saves and pending uploads describe the same situation. Keep the
// cooldown across question changes, brief reconnects and reopening a round.
let lastLocalNotice: { user: string; at: number } | undefined;
function LocalSaveNotice({
  user,
  offline,
}: {
  user: string;
  offline: boolean;
}) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const at = performance.now();
    if (lastLocalNotice?.user === user && at - lastLocalNotice.at < 30_000)
      return;
    lastLocalNotice = { user, at };
    setVisible(true);
    const timer = window.setTimeout(() => setVisible(false), 2600);
    return () => clearTimeout(timer);
  }, [user]);

  if (!visible) return null;
  return (
    <div className="quizSaveNotice" role="status">
      <CloudOff size={15} aria-hidden="true" />
      {offline ? "离线练习 · 进度保存在本机" : "进度暂存本机，等待同步"}
    </div>
  );
}

function Player({ c, r }: { c: Full; r: Run }) {
  const {
      state: s,
      courses,
      ai,
      local,
      guest,
      user,
      conflict,
      offline,
      pending,
      saveProblem,
      storageProblem,
    } = useHome(),
    [panel, P] = useState(""),
    [chat, C] = useState(false),
    [view, V] = useState(false),
    [busy, B] = useState(false);
  const ask = useQuizAsk(() => C((open) => !open));
  usePracticeClock(offline || guest || r.finished ? undefined : user, c.id);
  const single = c.ownership === "official" && (!r.end || r.finished);
  const current = r.ids[r.pos];
  const lookup = useMemo(
    () =>
      new Map(
        c.questions.map((q) => {
          const cached = r.end ? undefined : s.extra[q.id];
          const matches =
            cached?.stem === q.stem &&
            (cached.material || "") === (q.material || "") &&
            (cached.directions || "") === (q.directions || "") &&
            cached.kind === q.kind &&
            cached.stdin === q.stdin &&
            cached.expected === q.expected &&
            JSON.stringify(cached.options) === JSON.stringify(q.options);
          const use =
            matches &&
            (!q.answer || q.answer === cached.answer) &&
            !q.explanation;
          return [
            q.id,
            use
              ? {
                  ...q,
                  ...cached,
                  ai_explanation: !!(
                    cached.ai_explanation ||
                    cached.explanation ||
                    cached.pitfall
                  ),
                  source: q.answer ? q.source : cached.source || q.source,
                }
              : !q.answer && matches
                ? { ...q, ...cached }
                : q,
          ];
        }),
      ),
    [c.questions, r.end, s.extra],
  );
  const qs = useMemo(() => r.ids.map((id) => lookup.get(id)!), [r.ids, lookup]);
  const { pages, positions } = useMemo(() => {
    return {
      pages: questionPages(qs),
      positions: new Map(r.ids.map((id, i) => [id, i])),
    };
  }, [qs, r.ids]);
  const pageIndex = pages.findIndex((page) =>
    page.some((item) => item.id === current),
  );
  const page = pages[pageIndex],
    grouped = page.length > 1;
  const [loaded, setLoaded] = useState<Map<string, Q>>(),
    [problem, setProblem] = useState("");
  useEffect(() => {
    let active = true;
    if (single && (!r.finished || view)) {
      setProblem("");
      const url = "practice/" + encodeURIComponent(c.id) + "/";
      api<Q | Q[]>(
        url + encodeURIComponent(page[0].id) + (grouped ? "?group=true" : ""),
      )
        .then(async (result) => {
          // Older servers only support one question per request.
          const items = Array.isArray(result)
            ? result
            : [
                result,
                ...(await Promise.all(
                  page
                    .slice(1)
                    .map((item) => api<Q>(url + encodeURIComponent(item.id))),
                )),
              ];
          const data = new Map(items.map((item) => [item.id, item]));
          if (page.some((item) => !data.has(item.id)))
            throw Error("题库已更新，请重新开始");
          if (active) setLoaded(data);
        })
        .catch((e) => {
          if (active) setProblem(e.message);
        });
    }
    return () => {
      active = false;
    };
  }, [page, grouped, single, c.id, view, r.finished]);
  const visible = page.map((item) =>
    questionParts((single && loaded?.get(item.id)) || lookup.get(item.id)!),
  );
  const q = visible.find((item) => item.id === current)!,
    id = q.id,
    last = pageIndex === pages.length - 1,
    exam = !!r.end && !r.finished,
    back = r.mode === "背题";
  const hasGroups = pages.length !== qs.length;
  const sharedGuide = visible.every(
    (item) => item.directions === visible[0].directions,
  );
  const { a, show } = actions(q);
  const progress = Object.values(r.res).filter((x) =>
    exam ? x.draft : x.done,
  ).length;
  function update(p: Partial<Run>, extra: Parameters<typeof change>[0] = {}) {
    change({ ...extra, runs: { ...s.runs, [c.id]: { ...r, ...p } } });
  }
  function jump(index: number) {
    if (!pages[index]) return;
    const pos = positions.get(pages[index][0].id)!;
    update({ pos });
    P("");
    window.scrollTo(0, 0);
  }
  useQuestionSwipe(
    !panel && !chat && !busy && (!r.finished || view),
    pageIndex,
    pages.length,
    jump,
  );
  const since = useRef(Date.now());
  useEffect(() => {
    since.current = Date.now();
  }, [id, pageIndex]);
  function actions(q: Q) {
    const id = q.id,
      pos = positions.get(id)!,
      a = r.res[id] || { draft: "" };
    const show = !exam && (a.done || a.shown || back || r.finished);
    function put(o: Partial<Result>, extra: Parameters<typeof change>[0] = {}) {
      if (exam && o.draft !== undefined)
        o.duration = Date.now() - since.current;
      update({ pos, res: { ...r.res, [id]: { ...a, ...o } } }, extra);
    }
    function submit(draft: string, ok = grade(q, draft, a.output)) {
      if (exam || a.done || r.finished) return;
      if (ok !== undefined) answerHaptic(ok);
      put(
        { done: ok !== undefined, draft, shown: true, ok },
        ok === undefined
          ? {}
          : {
              ...record(s, [[id, ok]], r.sources),
              ...enqueue(r, [[id, draft, ok, Date.now() - since.current]]),
            },
      );
    }
    function choose(i: number) {
      if (show) return;
      const val = optionOrder(r, q).original(i);
      if (q.kind === "多选题") {
        put({
          draft: a.draft.includes(val)
            ? a.draft.replace(val, "")
            : [...a.draft, val].sort().join(""),
        });
      } else if (exam) put({ draft: val });
      else submit(val);
    }
    return { pos, a, show, submit, choose, put };
  }
  async function finish() {
    if (r.finished) {
      V(false);
      return;
    }
    const res = { ...r.res };
    let total = 0,
      score = 0;
    const records: [string, boolean][] = [];
    let comparison: Run["comparison"];
    if (exam) {
      if (busy) return;
      B(true);
      try {
        const report = await api<{
          score: number;
          samples: number;
          percentile: number | null;
          total: number;
          questions: Q[];
          results: Record<string, boolean | null>;
        }>("paper/" + encodeURIComponent(c.id), {
          rev: r.rev,
          ids: r.ids,
          points: r.points,
          responses: r.res,
          sitting: r.time,
        });
        if (Number.isInteger(report.samples))
          comparison = {
            samples: report.samples,
            percentile: report.percentile,
          };
        score = report.score;
        total = report.total;
        for (const item of report.questions) {
          const ok = report.results[item.id] ?? undefined;
          res[item.id] = {
            ...(res[item.id] || { draft: "" }),
            done: true,
            shown: true,
            ok,
          };
          if (ok !== undefined) records.push([item.id, ok]);
        }
      } catch (e) {
        notify(e);
        return;
      } finally {
        B(false);
      }
    }
    update(
      { res, finished: true, comparison },
      exam
        ? {
            ...record(s, records),
            ...enqueue(
              r,
              qs.map((item) => [
                item.id,
                res[item.id].draft,
                res[item.id].ok,
                res[item.id].duration || 0,
              ]),
            ),
            history: [
              {
                cid: c.id,
                at: Date.now(),
                sitting: r.time,
                selection: r.selection,
                name: c.name,
                score,
                total,
              },
              ...s.history,
            ].slice(0, 80),
          }
        : {},
    );
    V(false);
    P("");
    C(false);
    window.scrollTo(0, 0);
  }
  function next() {
    if (!last) jump(pageIndex + 1);
    else if ((!exam && progress === qs.length) || r.finished) finish();
    else P("finish");
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        panel ||
        chat ||
        busy ||
        r.finished ||
        e.metaKey ||
        e.ctrlKey ||
        (e.target as HTMLElement).closest?.(
          '.codeLab, .studyChat, pre, .tableScroll, .katex, .katex-display, [contenteditable], [role="dialog"]',
        ) ||
        ["INPUT", "TEXTAREA"].includes((e.target as HTMLElement).tagName)
      )
        return;
      if (e.key === "ArrowRight") jump(pageIndex + 1);
      if (e.key === "ArrowLeft") jump(pageIndex - 1);
      if (/^[1-8]$/.test(e.key)) {
        const item = (e.target as HTMLElement).closest<HTMLElement>(
          ".readingItem",
        );
        const target = item ? visible[Number(item.dataset.index)] : q;
        if (+e.key <= target.options.length) actions(target).choose(+e.key - 1);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  useEffect(() => {
    if (
      !offline &&
      show &&
      !q.answer &&
      ai.ready &&
      !busy &&
      !r.finished &&
      s.autoFill
    )
      void fill(q);
  }, [id, show]);
  async function fill(q: Q) {
    if (!ai.ready) {
      go("settings");
      return;
    }
    B(true);
    try {
      const answer = await solve(q);
      // Keep the stored question identity for existing offline banks.
      const { stem, material, directions } = lookup.get(q.id)!;
      change({
        extra: {
          ...getState().extra,
          [q.id]: { ...answer, stem, material, directions },
        },
      });
      notify("已生成参考答案，请核对");
    } catch (e) {
      notify(e);
    } finally {
      B(false);
    }
  }
  if (r.finished && !view) {
    const daily =
      r.sources && s.daily?.day === studyDay() ? s.daily : undefined;
    const wrong = r.ids.filter((k) => r.res[k]?.ok === false),
      right = r.ids.filter((k) => r.res[k]?.ok === true),
      scored = wrong.length + right.length;
    const sum = (keys: string[]) =>
      keys.reduce((n, k) => n + (r.points?.[lookup.get(k)!.kind] || 1), 0);
    return (
      <div className="results">
        <small>
          {c.name} · {r.mode}
        </small>
        <h1>{r.end ? "已交卷" : "本轮完成"}</h1>
        {r.end && (offline || pending || saveProblem || conflict) && (
          <p className="muted" role="status">
            {local
              ? "成绩已保存在本机，登录后同步"
              : "成绩待同步，已保存在本机"}
          </p>
        )}
        <div className="score">
          <b>
            {r.end ? (r.finalScore ?? sum(right)) : pct(right.length, scored)}
          </b>
          <small>{r.end ? `/ ${sum(r.ids)} 分` : "本轮正确率"}</small>
        </div>
        <Line n={right.length} total={qs.length} />
        {r.end && <Report c={c} r={r} pages={pages} />}
        <p>
          {hasGroups && "按小题统计，"}答对 {right.length} 题　答错{" "}
          {wrong.length} 题　未判分 {qs.length - scored} 题
        </p>
        {r.end && qs.length > scored && (
          <p className="muted">
            主观题及缺少答案的题暂不计分，请对照解析复核。
          </p>
        )}
        <div className="row wrap">
          {daily && remaining(daily, courses, s).length > 0 && (
            <Button onClick={() => startDaily(daily)}>继续今日题单</Button>
          )}
          <Button
            onClick={() => {
              V(true);
              jump(0);
            }}
          >
            查看解析
          </Button>
          {wrong.length > 0 && (
            <Button
              variant="outline"
              onClick={() => start(c, build(c, "错题", wrong))}
            >
              只刷错题
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() =>
              start(
                c,
                build(c, r.mode === "随机" && !r.end ? "随机" : "顺序", r.ids),
              )
            }
          >
            再练一轮
          </Button>
          <SystemShare
            title={c.name}
            label="分享成绩"
            text={`${c.name} · ${r.mode}\n${r.end ? (r.finalScore ?? sum(right)) + " / " + sum(r.ids) + " 分" : "正确率 " + pct(right.length, scored)}\n答对 ${right.length} 题，答错 ${wrong.length} 题，未判分 ${qs.length - scored} 题`}
          />
          <Button variant="ghost" onClick={() => go("home")}>
            返回首页
          </Button>
        </div>
      </div>
    );
  }
  if (single && page.some((item) => !loaded?.has(item.id)))
    return <Wait error={problem} />;
  function guide(q: Q) {
    if (!q.directions) return null;
    return (
      <details
        key={`guide-${q.id}`}
        className="examDirections"
        open={q.kind === "论述题"}
      >
        <summary>作答说明</summary>
        <Rich
          text={q.directions.replace(
            /^(?:directions?|instructions?|答题要求|作答说明|答题说明)\s*[:：]\s*/i,
            "",
          )}
        />
      </details>
    );
  }
  function submitButton(q: Q) {
    const { a, show, submit } = actions(q);
    if (show || exam || (q.kind !== "多选题" && q.options.length)) return null;
    const auto = q.kind === "编程题" && modeFor(q) && target(q);
    return (
      <Button
        disabled={q.kind === "多选题" && !a.draft}
        onClick={() => {
          if (
            auto &&
            a.output === undefined &&
            !confirm("当前代码还没有运行结果，查看参考答案后将改为自评。继续？")
          )
            return;
          submit(a.draft);
        }}
      >
        {auto && a.output !== undefined
          ? "提交结果"
          : !q.options.length && q.kind !== "填空题"
            ? "查看答案"
            : "提交答案"}
      </Button>
    );
  }
  function renderItem(q: Q, index: number) {
    const { display, original } = optionOrder(r, q);
    const { pos, a, show, submit, choose, put } = actions(q);
    const id = q.id,
      fav = s.favs.includes(id);
    const mode = q.kind === "编程题" ? modeFor(q) : undefined,
      auto = mode && target(q);
    const stem = displayStem(q.stem);
    const content = (
      <>
        {r.sources?.[id] && (
          <small className="block">今日题单 · {r.sources[id]}</small>
        )}
        {(!grouped || !sharedGuide) && guide(q)}
        {!grouped && <ExamMaterial q={q} />}
        <div
          className={compactStem(stem) ? "stem compact" : "stem"}
          aria-label="题干"
        >
          {grouped && (
            <div className="stemLabel">
              第 {index + 1} 小题 · {q.kind} · {q.level}
            </div>
          )}
          <Rich text={stem} />
        </div>
        {q.options.length ? (
          <div className="options">
            {display.options.map((o, i) => {
              const v = original(i),
                picked = a.draft.includes(v),
                right = show && q.answer.includes(v),
                wrong = show && !!q.answer && !right && picked;
              return (
                <button
                  key={i}
                  disabled={!!show}
                  aria-pressed={picked}
                  className={
                    right ? "good" : wrong ? "bad" : picked ? "chosen" : ""
                  }
                  onClick={() => choose(i)}
                >
                  <span>{abc[i]}</span>
                  <Rich option text={o} />
                  {right ? <Check /> : wrong ? <X /> : null}
                </button>
              );
            })}
          </div>
        ) : mode && !back ? (
          <LoadingRegion>
            <CodeLab
              key={`${id}-${!!show}`}
              q={q}
              mode={mode}
              answer={r.res[id] ?? {}}
              locked={!!show}
              exam={exam}
              save={put}
            />
          </LoadingRegion>
        ) : (
          !back && (
            <textarea
              className={
                q.kind === "编程题"
                  ? "code"
                  : q.kind === "填空题" && !show && !grouped
                    ? "fillAnswer"
                    : ""
              }
              aria-label="作答"
              rows={q.kind === "填空题" ? 2 : 6}
              readOnly={!!show}
              placeholder={
                q.kind === "填空题"
                  ? "填入答案"
                  : "写下你的思路，或直接对照答案自评…"
              }
              maxLength={5000}
              value={a.draft}
              onChange={(e) => put({ draft: e.target.value })}
            />
          )
        )}
        <div className="questionTools" style={{ flexWrap: "wrap" }}>
          {grouped && !offline && !exam && (!local || ai.ready) && (
            <button
              onClick={() => {
                update({ pos });
                C(true);
              }}
            >
              <MessageCircle />问 AI
            </button>
          )}
          <Correction key={id} course={c.id} question={id} />
          <button
            title="标记待检查"
            className={a.flag ? "marked" : ""}
            onClick={() => put({ flag: !a.flag })}
          >
            <Flag fill={a.flag ? "currentColor" : "none"} />
            标记
          </button>
          {!exam && (
            <>
              <button
                className={fav ? "activeText" : ""}
                onClick={() =>
                  change({
                    favs: fav
                      ? s.favs.filter((k) => k !== id)
                      : [...s.favs, id],
                  })
                }
              >
                <Star fill={fav ? "currentColor" : "none"} />
                {fav ? "已收藏" : "收藏"}
              </button>
              <button
                onClick={() => {
                  update({ pos });
                  P("notes");
                }}
              >
                <NotebookPen />
                {s.notes[id] ? "查看笔记" : "笔记"}
              </button>
            </>
          )}
        </div>
        {show && (
          <div key={id} className="feedback">
            <div className="sectionHead">
              <strong
                className={a.ok === true ? "yes" : a.ok === false ? "no" : ""}
              >
                {a.ok === true
                  ? "答对了"
                  : a.ok === false
                    ? "答错了"
                    : "参考答案"}
              </strong>
              <small>
                {q.explanationSource && <span>{q.explanationSource} · </span>}
                {q.source === "AI 生成" || q.ai_explanation
                  ? "AI 生成，仅供参考"
                  : q.source}
              </small>
            </div>
            {auto && (
              <div className="rich">
                预期输出<pre>{auto}</pre>
              </div>
            )}
            {q.answer &&
            !q.answer.startsWith("```") &&
            (q.kind === "编程题" ||
              /<[^>]+>/.test(q.answer) ||
              (q.kind === "简答题" && q.chapter.includes("问答题"))) ? (
              <div className="rich">
                <pre>{q.answer}</pre>
              </div>
            ) : q.answer ? (
              <Rich
                text={(q.options.length ? "正确答案：" : "") + display.answer}
              />
            ) : auto ? null : (
              <p>暂无参考答案，可先自行判断。</p>
            )}
            {!a.done && !r.finished && (
              <div className="row my-4">
                <Button
                  variant="outline"
                  onClick={() => submit(a.draft, false)}
                >
                  没掌握
                </Button>
                <Button onClick={() => submit(a.draft, true)}>掌握了</Button>
              </div>
            )}
            <p>
              <b>考点</b>　{q.chapter}
            </p>
            {q.explanation && (
              <>
                <h3>详细解析</h3>
                <Rich text={display.explanation} />
              </>
            )}
            {q.pitfall && (
              <>
                <h3>易错点</h3>
                <Rich text={display.pitfall} />
              </>
            )}
            {offline && <small>AI 答疑和聊天需联网后使用</small>}
            {!offline &&
              (!local || ai.ready) &&
              (!q.answer || !q.explanation) && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => fill(q)}
                >
                  {busy && <LoadingLine />}
                  {busy
                    ? "正在生成…"
                    : ai.ready
                      ? "AI 补充答案与解析"
                      : "连接 AI 补充解析"}
                </Button>
              )}
          </div>
        )}
      </>
    );
    return grouped ? (
      <section
        className="readingItem"
        data-index={index}
        key={id}
        aria-label={`第 ${index + 1} 小题`}
      >
        {content}
        {submitButton(q)}
      </section>
    ) : (
      <Fragment key={id}>{content}</Fragment>
    );
  }
  const grid = (
    <div className="answerGrid">
      {pages.length > 300 && (
        <label style={{ gridColumn: "1/-1" }}>
          跳至题号
          <input
            type="number"
            min={1}
            max={pages.length}
            onKeyDown={(e) => {
              if (e.key === "Enter") jump(+e.currentTarget.value - 1);
            }}
          />
        </label>
      )}
      {pages
        .slice(Math.max(0, pageIndex - 150), pageIndex + 151)
        .map((v, j) => {
          const i = j + Math.max(0, pageIndex - 150);
          const results = v.map((item) => r.res[item.id]);
          const wrong = results.some((x) => x?.ok === false),
            right = results.every((x) => x?.ok === true);
          const answered = results.filter((x) =>
            exam ? x?.draft : x?.done,
          ).length;
          return (
            <button
              key={v[0].id}
              title={`第 ${i + 1} 题${right ? "，答对" : wrong ? "，答错" : ""}`}
              onClick={() => jump(i)}
              aria-current={i === pageIndex ? "step" : undefined}
              className={
                (right
                  ? "good"
                  : wrong
                    ? "bad"
                    : answered || results.some((x) => x?.draft)
                      ? "chosen"
                      : "") + (results.some((x) => x?.flag) ? " flagged" : "")
              }
            >
              {i + 1}
              {v.length > 1 && (
                <span>
                  {answered}/{v.length}
                </span>
              )}
            </button>
          );
        })}
    </div>
  );
  return (
    <div className={"quiz " + (chat ? "withChat" : "")}>
      <div className="quizMain">
        <div className="quizBar">
          <button className="row min-w-0" onClick={() => go("home")}>
            <ArrowLeft size={18} />
            <strong className="truncate">{c.name}</strong>
          </button>
          <div className="row">
            {exam && <Timer end={r.end!} finish={finish} />}
            <button className="icon" title="答题卡" onClick={() => P("grid")}>
              <Grid2x2 />
            </button>
            {exam ? (
              <Button size="sm" onClick={() => P("finish")}>
                交卷
              </Button>
            ) : (
              local && (
                <Button variant="outline" size="sm" onClick={() => go("login")}>
                  登录同步
                </Button>
              )
            )}
            {!grouped && !offline && !exam && (!local || ai.ready) && (
              <Button
                className={
                  q.material || q.directions ? "quizAsk inBar" : "quizAsk"
                }
                variant="outline"
                size="sm"
                aria-expanded={chat}
                {...ask}
              >
                <MessageCircle />问 AI
              </Button>
            )}
          </div>
          {(offline || saveProblem) && !conflict && !storageProblem && (
            <LocalSaveNotice user={user} offline={!!offline} />
          )}
        </div>
        {(conflict || storageProblem) && (
          <button className="syncAlert" onClick={() => go("settings")}>
            {storageProblem
              ? "本机无法保存，请勿关闭页面"
              : "同步冲突，当前作答已留在本机"}
            <span>
              查看 <ChevronRight size={14} />
            </span>
          </button>
        )}
        <div className="quizMeta">
          {visible.some((item) => item.origin === "AI 生成") && (
            <b>AI 生成 · </b>
          )}
          <small>
            {grouped
              ? `${visible[0].chapter} · ${page.length} 小题`
              : `${q.kind} · ${q.chapter} · ${q.level}`}
          </small>
          <small>
            {pageIndex + 1} / {pages.length}
          </small>
        </div>
        <Line n={pageIndex + 1} total={pages.length} />
        {grouped && (
          <>
            {sharedGuide && guide(visible[0])}
            <ExamMaterial q={visible[0]} continuous />
          </>
        )}
        {visible.map(renderItem)}
        {!offline && !guest && s.danmaku && !exam && !r.finished && (
          <StudyChat user={user} opacity={s.danmakuOpacity} />
        )}
        <div className="quizActions">
          <Button
            variant="outline"
            disabled={!pageIndex}
            onClick={() => jump(pageIndex - 1)}
          >
            <ChevronLeft />
            上一题
          </Button>
          {(!grouped && submitButton(q)) || (
            <Button onClick={next}>
              {last
                ? exam
                  ? "交卷"
                  : r.finished
                    ? "返回结果"
                    : "完成本轮"
                : "下一题"}
              <ChevronRight />
            </Button>
          )}
        </div>
      </div>
      {!chat ? (
        <aside className="answerSide">
          <h2>答题卡</h2>
          <small>
            {hasGroups ? "已答小题" : "已答"} {progress} / {qs.length}
          </small>
          {grid}
        </aside>
      ) : (
        <>
          <button
            className="sheetShade"
            aria-label="收起问 AI"
            onClick={() => C(false)}
          />
          <Chat
            key={id}
            pos={pageIndex + 1}
            submitted={!!show}
            draft={optionOrder(r, q).answer(a.draft)}
            q={optionOrder(r, q).display}
            close={() => C(false)}
          />
        </>
      )}
      {panel === "grid" && (
        <Popup title="答题卡" close={() => P("")}>
          {grid}
        </Popup>
      )}
      {panel === "notes" && (
        <Popup title="本题笔记" close={() => P("")}>
          <LoadingRegion>
            <Notes id={id} close={() => P("")} />
          </LoadingRegion>
        </Popup>
      )}
      {panel === "finish" && (
        <Popup title={exam ? "确认交卷？" : "结束本轮？"} close={() => P("")}>
          <p>
            共 {pages.length} 题，{hasGroups && "按小题统计，"}已答 {progress} /{" "}
            {qs.length}。{exam ? "交卷后不能再改答案。" : ""}
            {exam &&
              qs.some(
                (v) =>
                  v.kind === "编程题" &&
                  target(v) &&
                  r.res[v.id]?.draft &&
                  r.res[v.id].output === undefined,
              ) &&
              "有编程题已作答但未成功运行，将暂不判分。"}
          </p>
          <Button onClick={finish}>{exam ? "确认交卷" : "查看结果"}</Button>
        </Popup>
      )}
    </div>
  );
}
