import { Report } from "./plan";
import { Correction } from "./corrections";
import { enqueue, api } from "./store";
import { useRef } from "react";
import { Fragment } from "react";
import { questionParts } from "./questionParts";
import { ExamMaterial } from "./english";
import { useQuestionSwipe } from "./platform/gestures";
import { answerHaptic } from "./platform/haptics";
import { lazy, useEffect, useState } from "react";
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
} from "lucide-react";
import {
  useHome,
  change,
  getState,
  start,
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
import { Chat, Rich } from "./tutor";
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
function Player({ c, r }: { c: Full; r: Run }) {
  const {
      state: s,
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
  usePracticeClock(offline || guest || r.finished ? undefined : user, c.id);
  const single = c.ownership === "official" && (!r.end || r.finished);
  const current = r.ids[r.pos];
  const [loaded, setLoaded] = useState<Q>(),
    [problem, setProblem] = useState("");
  useEffect(() => {
    let active = true;
    if (single && (!r.finished || view)) {
      setProblem("");
      api<Q>(
        "practice/" +
          encodeURIComponent(c.id) +
          "/" +
          encodeURIComponent(current),
      )
        .then((item) => {
          if (active) setLoaded(item);
        })
        .catch((e) => {
          if (active) setProblem(e.message);
        });
    }
    return () => {
      active = false;
    };
  }, [current, single, c.id, view, r.finished]);
  const lookup = new Map(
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
        matches && (!q.answer || q.answer === cached.answer) && !q.explanation;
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
  );
  const qs = r.ids.map((id) => lookup.get(id)!),
    q = questionParts(single && loaded?.id === current ? loaded : qs[r.pos]),
    id = q.id,
    a = r.res[id] || { draft: "" },
    mode = q.kind === "编程题" ? modeFor(q) : undefined,
    auto = mode && target(q),
    last = r.pos === qs.length - 1,
    exam = !!r.end && !r.finished,
    back = r.mode === "背题",
    show = !exam && (a.done || a.shown || back || r.finished),
    fav = s.favs.includes(id);
  const progress = Object.values(r.res).filter((x) =>
    exam ? x.draft : x.done,
  ).length;
  function update(p: Partial<Run>, extra: Parameters<typeof change>[0] = {}) {
    change({ ...extra, runs: { ...s.runs, [c.id]: { ...r, ...p } } });
  }
  function put(o: Partial<Result>, extra: Parameters<typeof change>[0] = {}) {
    if (exam && o.draft !== undefined) o.duration = Date.now() - since.current;
    update({ res: { ...r.res, [id]: { ...a, ...o } } }, extra);
  }
  function jump(pos: number) {
    if (pos < 0 || pos >= qs.length) return;
    update({ pos });
    P("");
    window.scrollTo(0, 0);
  }
  useQuestionSwipe(
    !panel && !chat && !busy && (!r.finished || view),
    r.pos,
    qs.length,
    jump,
  );
  const since = useRef(Date.now());
  useEffect(() => {
    since.current = Date.now();
  }, [id]);
  function submit(draft: string, ok = grade(q, draft, a.output)) {
    if (exam || a.done || r.finished) return;
    if (ok !== undefined) answerHaptic(ok);
    put(
      { done: ok !== undefined, draft, shown: true, ok },
      ok === undefined
        ? {}
        : {
            ...record(s, [[id, ok]]),
            ...enqueue(r, [[id, draft, ok, Date.now() - since.current]]),
          },
    );
  }
  function choose(i: number) {
    if (show) return;
    const val = abc[i];
    if (q.kind === "多选题") {
      put({
        draft: a.draft.includes(val)
          ? a.draft.replace(val, "")
          : [...a.draft, val].sort().join(""),
      });
    } else if (exam) put({ draft: val });
    else submit(val);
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
    if (exam) {
      if (busy) return;
      B(true);
      try {
        const report = await api<{
          score: number;
          total: number;
          questions: Q[];
          results: Record<string, boolean | null>;
        }>("paper/" + encodeURIComponent(c.id), {
          rev: r.rev,
          ids: r.ids,
          points: r.points,
          responses: r.res,
        });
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
      { res, finished: true },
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
              { cid: c.id, at: Date.now(), name: c.name, score, total },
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
    if (!last) jump(r.pos + 1);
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
          '.codeLab, .studyChat, [contenteditable], [role="dialog"]',
        ) ||
        ["INPUT", "TEXTAREA"].includes((e.target as HTMLElement).tagName)
      )
        return;
      if (e.key === "ArrowRight") next();
      if (e.key === "ArrowLeft") jump(r.pos - 1);
      if (/^[1-8]$/.test(e.key) && +e.key <= q.options.length)
        choose(+e.key - 1);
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
      void fill();
  }, [id, show]);
  async function fill() {
    if (!ai.ready) {
      go("settings");
      return;
    }
    B(true);
    try {
      const answer = await solve(q);
      // Keep the stored question identity for existing offline banks.
      const { stem, material, directions } = qs[r.pos];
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
          <b>{r.end ? sum(right) : pct(right.length, scored)}</b>
          <small>{r.end ? `/ ${sum(r.ids)} 分` : "本轮正确率"}</small>
        </div>
        <Line n={right.length} total={qs.length} />
        {r.end && <Report c={c} r={r} wrong={wrong} />}
        <p>
          答对 {right.length} 题　答错 {wrong.length} 题　未判分{" "}
          {qs.length - scored} 题
        </p>
        {r.end && qs.length > scored && (
          <p className="muted">
            主观题及缺少答案的题暂不计分，请对照解析复核。
          </p>
        )}
        <div className="row wrap">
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
            onClick={() => start(c, build(c, "顺序", r.ids))}
          >
            再练一轮
          </Button>
          <SystemShare
            title={c.name}
            label="分享成绩"
            text={`${c.name} · ${r.mode}\n${r.end ? sum(right) + " / " + sum(r.ids) + " 分" : "正确率 " + pct(right.length, scored)}\n答对 ${right.length} 题，答错 ${wrong.length} 题，未判分 ${qs.length - scored} 题`}
          />
          <Button variant="ghost" onClick={() => go("home")}>
            返回首页
          </Button>
        </div>
      </div>
    );
  }
  if (single && loaded?.id !== current) return <Wait error={problem} />;
  const grid = (
    <div className="answerGrid">
      {qs.length > 300 && (
        <label style={{ gridColumn: "1/-1" }}>
          跳至题号
          <input
            type="number"
            min={1}
            max={qs.length}
            onKeyDown={(e) => {
              if (e.key === "Enter") jump(+e.currentTarget.value - 1);
            }}
          />
        </label>
      )}
      {qs.slice(Math.max(0, r.pos - 150), r.pos + 151).map((v, j) => {
        const i = j + Math.max(0, r.pos - 150);
        const x = r.res[v.id];
        return (
          <Fragment key={v.id}>
            {v.groupId &&
              v.groupId !== "-" &&
              v.groupId !== qs[i - 1]?.groupId && (
                <small style={{ gridColumn: "1/-1" }}>
                  材料题组 · 第 {i + 1} 题起
                </small>
              )}
            <button
              title={`第 ${i + 1} 题${x?.ok === true ? "，答对" : x?.ok === false ? "，答错" : ""}`}
              onClick={() => jump(i)}
              aria-current={i === r.pos ? "step" : undefined}
              className={
                (x?.ok === true
                  ? "good"
                  : x?.ok === false
                    ? "bad"
                    : x?.draft
                      ? "chosen"
                      : "") + (x?.flag ? " flagged" : "")
              }
            >
              {i + 1}
            </button>
          </Fragment>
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
            {!offline && !exam && (!local || ai.ready) && (
              <Button
                className={
                  q.material || q.directions ? "quizAsk inBar" : "quizAsk"
                }
                variant="outline"
                size="sm"
                aria-expanded={chat}
                onClick={() => C(!chat)}
              >
                <MessageCircle />问 AI
              </Button>
            )}
          </div>
        </div>
        {offline && !conflict && !storageProblem && (
          <p className="syncAlert" role="status">
            离线练习 · 进度保存在本机
          </p>
        )}
        {(conflict || (!offline && saveProblem) || storageProblem) && (
          <button className="syncAlert" onClick={() => go("settings")}>
            {storageProblem
              ? "本机无法保存，请勿关闭页面"
              : conflict
                ? "同步冲突，当前作答已留在本机"
                : "进度暂存本机，等待同步"}
            <span>
              查看 <ChevronRight size={14} />
            </span>
          </button>
        )}
        <div className="quizMeta">
          {q.origin === "AI 生成" && <b>AI 生成 · </b>}
          <small>
            {q.kind} · {q.chapter} · {q.level}
          </small>
          <small>
            {r.pos + 1} / {qs.length}
          </small>
        </div>
        <Line n={r.pos + 1} total={qs.length} />
        <div className="stem" aria-label="题干">
          {(q.material || q.directions) && (
            <div className="stemLabel">题目</div>
          )}
          {q.chapter.startsWith("英语") ||
          q.kind === "编程题" ||
          /<[%!?/A-Za-z][^>]*>/.test(q.stem) ? (
            <div className="literalStem">{q.stem}</div>
          ) : (
            <Rich text={q.stem} />
          )}
        </div>
        {q.directions && (
          <details
            key={`guide-${q.id}`}
            className="examDirections"
            open={q.kind === "论述题"}
          >
            <summary>作答说明</summary>
            <div>
              {q.directions.replace(
                /^(?:directions?|instructions?|答题要求|作答说明|答题说明)\s*[:：]\s*/i,
                "",
              )}
            </div>
          </details>
        )}
        <ExamMaterial q={q} />
        {q.options.length ? (
          <div className="options">
            {q.options.map((o, i) => {
              let v = abc[i],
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
                  <span>{v}</span>
                  {/<[^>]+>|\$\{/.test(o) ? <div>{o}</div> : <Rich text={o} />}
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
                  : q.kind === "填空题" && !show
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
              <button onClick={() => P("notes")}>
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
              <Rich text={(q.options.length ? "正确答案：" : "") + q.answer} />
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
                <Rich text={q.explanation} />
              </>
            )}
            {q.pitfall && (
              <>
                <h3>易错点</h3>
                <Rich text={q.pitfall} />
              </>
            )}
            {offline && <small>AI 答疑和聊天需联网后使用</small>}
            {!offline &&
              (!local || ai.ready) &&
              (!q.answer || !q.explanation) && (
                <Button variant="outline" disabled={busy} onClick={fill}>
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
        {!offline && !guest && s.danmaku && !exam && !r.finished && (
          <StudyChat user={user} opacity={s.danmakuOpacity} />
        )}
        <div className="quizActions">
          <Button
            variant="outline"
            disabled={!r.pos}
            onClick={() => jump(r.pos - 1)}
          >
            <ChevronLeft />
            上一题
          </Button>
          {!show && !exam && (q.kind === "多选题" || !q.options.length) ? (
            <Button
              disabled={q.kind === "多选题" && !a.draft}
              onClick={() => {
                if (
                  auto &&
                  a.output === undefined &&
                  !confirm(
                    "当前代码还没有运行结果，查看参考答案后将改为自评。继续？",
                  )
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
          ) : (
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
            已答 {progress} / {qs.length}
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
            pos={r.pos + 1}
            submitted={!!show}
            draft={a.draft}
            q={q}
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
            共 {qs.length} 题，已答 {progress} 题。
            {exam ? "交卷后不能再改答案。" : ""}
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
