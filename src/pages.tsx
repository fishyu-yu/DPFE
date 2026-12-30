import { questionPages } from "./reading";
import { ExamPicker } from "./examPicker";
import { ExamReport, Selection } from "./examReport";
import { CourseFiles } from "./CourseFiles";
import { Corrections } from "./corrections";
import { Catalog } from "./catalog";
import { SummaryBlock, useStudyDay, WeeklyReport } from "./stats";
import { queue } from "./studyLoop";
import { useTopics } from "./topics";
import { ios, native } from "./platform/storage";
import { version as appVersion } from "../package.json";
import {
  chooseGuest,
  currentServer,
  defaultServer,
  offlineUser,
} from "./apiClient";
import {
  AgreementLinks,
  DeleteAccount,
  RegistrationPrivacy,
} from "./AccountPrivacy";
import { UpdateButton } from "./ClientUpdate";
import { ServerSettings } from "./ServerSettings";
import { lazy, useEffect, useState } from "react";
import type { ThemeMode } from "./main";
import { PasswordChange } from "./members";
import { useForm } from "react-hook-form";
import {
  Form,
  FormField,
  FormItem,
  FormLabel,
  FormControl,
} from "./components/ui/form";
import { Input } from "./components/ui/input";
import {
  ArrowRight,
  Settings2,
  CalendarDays,
  ChartNoAxesCombined,
  Trophy,
  Compass,
  MessageCircle,
  ShieldCheck,
  UsersRound,
  BookOpen,
  Share2,
  ChevronRight,
} from "lucide-react";
import {
  api,
  notify,
  refresh,
  go,
  change,
  today,
  pct,
  stat,
  build,
  start,
  shuffle,
  useHome,
  stream,
  flush,
  flushBeforeAuth,
  type Course,
} from "./store";
import {
  Button,
  Tabs,
  Empty,
  Line,
  Share,
  RouteButton,
  SettingSwitch,
  PreferenceInput,
} from "./common";
import { TrendBlock } from "./home";
import { Subject } from "./art";
import { BlockList, chatRules, defaultOpacity } from "./studyRoom";
import { ProgressSync } from "./progressSync";
const DeviceSettings = lazy(() =>
  import("./deviceSettings").then((m) => ({ default: m.DeviceSettings })),
);
export function Setup({ id, exam = false }: { id: string; exam?: boolean }) {
  const { courses, state: s } = useHome(),
    [which, W] = useState(id || s.last || courses[0]?.id);
  const c = courses.find((x) => x.id === which) || courses[0];
  if (!c)
    return (
      <Empty>
        请先加入题库。<Button onClick={() => go("courses")}>我的题库</Button>
      </Empty>
    );
  return (
    <>
      <div className="pageHead">
        <h1>{exam ? "模拟考试" : "练习设置"}</h1>
        <select
          aria-label="选择题库"
          value={c.id}
          onChange={(e) => W(e.target.value)}
        >
          {courses.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </div>
      <SetupBody key={c.id} c={c} exam={exam} />
    </>
  );
}
function SetupBody({ c, exam }: { c: Course; exam: boolean }) {
  const { list } = useTopics(),
    [topic, setTopic] = useState("");
  const tagged = new Set(c.index.flatMap((q) => Object.keys(q.tags || {})));
  const { state: s } = useHome(),
    [mode, M] = useState("顺序"),
    [part, H] = useState(""),
    [type, T] = useState(""),
    [mins, V] = useState(45),
    [share, S] = useState(false);
  const chapters = [...new Set(c.index.map((q) => q.chapter))],
    types = [...new Set(c.index.map((q) => q.kind))];
  const options = c.index.filter(
    (q) =>
      (!topic || (!!q.tags?.[topic] && q.tags[topic] !== "pending")) &&
      (!part || q.chapter === part) &&
      (!type || type === q.kind) &&
      (mode !== "错题" || !!s.marks[q.id]?.review) &&
      (mode !== "收藏" || s.favs.includes(q.id)),
  );
  const optionsById = new Set(options.map((q) => q.id));
  const allPages = questionPages(c.index);
  const pages = allPages.filter((page) =>
    page.some((q) => optionsById.has(q.id)),
  );
  const [weights, A] = useState(
    Object.fromEntries(
      types.map((t) => [
        t,
        { n: c.index.filter((q) => q.kind === t).length, p: 5 },
      ]),
    ),
  );
  const total = Object.values(weights).reduce((z, o) => z + o.n * o.p, 0);
  return (
    <div className="settingsBlock">
      <div className="listRow wrap">
        <div className="row">
          <Subject id={c.id} />
          <div>
            <strong>{c.name}</strong>
            <small className="block">
              {allPages.length} 题
              {allPages.length !== c.count && `（按小题计 ${c.count} 题）`} ·{" "}
              {c.description || (c.public ? "公开题库" : "个人题库")}
            </small>
          </div>
        </div>
        <div className="row">
          <CourseFiles id={c.id} />
          {c.mine && (
            <Button variant="outline" onClick={() => go("manage/" + c.id)}>
              <Settings2 />
              管理
            </Button>
          )}
          {c.code && (
            <button className="icon" title="分享" onClick={() => S(true)}>
              <Share2 />
            </button>
          )}
        </div>
      </div>
      {!exam ? (
        <>
          <Tabs
            items={["顺序", "随机", "背题", "错题", "收藏"]}
            value={mode}
            onChange={M}
          />
          {tagged.size > 0 && (
            <label>
              知识点
              <select value={topic} onChange={(e) => setTopic(e.target.value)}>
                <option value="">全部知识点</option>
                {list
                  .filter((n) => tagged.has(n.id))
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.year} {n.subject} {n.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <div className="cols">
            <label>
              章节
              <select value={part} onChange={(e) => H(e.target.value)}>
                <option value="">全部章节</option>
                {chapters.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              题型
              <select value={type} onChange={(e) => T(e.target.value)}>
                <option value="">全部题型</option>
                {types.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          </div>
          <Catalog course={c} chapter={part} kind={type} topic={topic} />
          <label>
            考试日期
            <input
              type="date"
              value={s.dates[c.id] || ""}
              onChange={(e) =>
                change({ dates: { ...s.dates, [c.id]: e.target.value } })
              }
            />
          </label>
          <div className="row wrap">
            <Button
              onClick={() =>
                start(
                  c,
                  build(
                    c,
                    mode,
                    (mode === "随机" ? shuffle(pages) : pages)
                      .flat()
                      .map((q) => q.id),
                  ),
                )
              }
            >
              开始{mode === "背题" ? "背题" : "练习"} · {pages.length} 题
              {pages.some((page) => page.length > 1) && "（含阅读整组）"}
              <ArrowRight />
            </Button>
            <Button variant="outline" onClick={() => go("exam/" + c.id)}>
              模拟考试
            </Button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const ids = types.flatMap((t) =>
              shuffle(c.index.filter((q) => q.kind === t))
                .slice(0, weights[t].n)
                .map((q) => q.id),
            );
            start(
              c,
              build(
                c,
                "模拟考试",
                ids,
                mins,
                Object.fromEntries(types.map((t) => [t, weights[t].p])),
              ),
            );
          }}
        >
          <p className="muted">
            随机抽中材料题会补齐整组，题数及总分可能增加。编程题请先编译运行，有预期输出时按结果计分。交卷后可自评或主动批改主观题。
          </p>
          <label>
            时长（分钟）
            <input
              type="number"
              required
              min={1}
              max={240}
              value={mins || ""}
              onChange={(e) => V(+e.target.value)}
            />
          </label>
          <div className="weight">
            <small>题型</small>
            <small>数量</small>
            <small>每题分值</small>
          </div>
          {types.map((t) => (
            <div className="weight" key={t}>
              <b>{t}</b>
              {(["n", "p"] as const).map((k) => (
                <input
                  key={k}
                  aria-label={t + (k === "n" ? "数量" : "分值")}
                  type="number"
                  min={k === "n" ? 0 : 1}
                  required
                  max={
                    k === "n" ? c.index.filter((q) => q.kind === t).length : 100
                  }
                  value={weights[t][k]}
                  onChange={(e) =>
                    A({
                      ...weights,
                      [t]: { ...weights[t], [k]: +e.target.value },
                    })
                  }
                />
              ))}
            </div>
          ))}
          <Button disabled={!total}>开始考试 · 共 {total} 分</Button>
        </form>
      )}
      {exam && (
        <ExamPicker
          key={JSON.stringify([c.rev, weights, mins])}
          course={c}
          minutes={mins}
          weights={weights}
          topics={list.filter((item) => tagged.has(item.id))}
        />
      )}
      {share && <Share c={c} close={() => S(false)} />}
    </div>
  );
}
export function Review({ page }: { page: string }) {
  const { courses, state: s } = useHome();
  const day = useStudyDay();
  const { due, next } = queue(courses, s, day);
  const tab =
    page === "favorites" ? "收藏" : page === "notes" ? "笔记" : "错题本";
  const list = courses
    .map((c) => ({
      c,
      entries: questionPages(c.index)
        .map((items, index) => ({
          items,
          index,
          matches: items.filter((q) =>
            tab === "收藏"
              ? s.favs.includes(q.id)
              : tab === "笔记"
                ? s.notes[q.id]
                : !!s.marks[q.id]?.review,
          ),
        }))
        .filter((entry) => entry.matches.length),
    }))
    .filter((x) => x.entries.length);
  return (
    <>
      <h1>我的复习</h1>
      {tab === "错题本" && (
        <p className="muted my-3">
          今日到期 {due} 题（含逾期） · 下次到期{" "}
          {next ? `${next} 00:00（北京时间）` : "暂无"}
        </p>
      )}
      <div className="withoutSidebar">
        <Tabs
          items={["错题本", "收藏", "笔记"]}
          value={tab}
          onChange={(next) =>
            go(
              next === "收藏"
                ? "favorites"
                : next === "笔记"
                  ? "notes"
                  : "review",
            )
          }
        />
      </div>
      {list.map(({ c, entries }) => {
        const ready =
          tab === "错题本"
            ? entries.flatMap(({ matches }) =>
                matches
                  .filter(({ id }) => s.marks[id].review!.due <= day)
                  .map(({ id }) => id),
              )
            : [];
        return (
          <section key={c.id} className="review">
            <div className="listRow wrap">
              <div className="row">
                <Subject id={c.id} />
                <b>
                  {c.name} · {entries.length} 题
                </b>
              </div>
              {ready.length > 0 && (
                <Button
                  size="sm"
                  onClick={() => start(c, build(c, "到期错题", ready))}
                >
                  复习到期 · {ready.length}
                </Button>
              )}
              <Button
                size="sm"
                onClick={() =>
                  start(
                    c,
                    build(
                      c,
                      tab,
                      entries.flatMap((entry) => entry.items.map((q) => q.id)),
                    ),
                  )
                }
              >
                {tab === "错题本" ? "重练" : "练习"}
                <ChevronRight />
              </Button>
            </div>
            {entries.map(({ items, index, matches }) => (
              <button
                key={items[0].id}
                className="listRow w-full"
                onClick={() =>
                  start(
                    c,
                    build(
                      c,
                      tab,
                      items.map((q) => q.id),
                    ),
                  )
                }
              >
                <div>
                  第 {index + 1} 题 · {items[0].chapter}
                  {tab === "错题本" &&
                    matches.map(({ id }) => (
                      <small className="block" key={id}>
                        {s.marks[id].review!.due} 到期
                      </small>
                    ))}
                  {matches.map(
                    ({ id }) =>
                      s.notes[id] && (
                        <small key={id} className="block">
                          {s.notes[id]}
                        </small>
                      ),
                  )}
                </div>
                <small className="shrink-0">
                  {items.length > 1
                    ? `${matches.length}/${items.length} 小题`
                    : items[0].kind}
                </small>
              </button>
            ))}
          </section>
        );
      })}
      {!list.length && (
        <Empty>
          {tab === "错题本"
            ? "没有待复习的错题。答错的题会自动出现在这里。"
            : `还没有${tab}，可以在刷题时添加。`}
          <Button onClick={() => go("courses")}>去练习</Button>
        </Empty>
      )}
    </>
  );
}
export function Stats() {
  const [opened, open] = useState<number>();
  const { courses, state: s } = useHome();
  return (
    <>
      <div className="sectionHead">
        <h1>学习统计</h1>
        <div className="withoutSidebar">
          <RouteButton path="leaderboard">
            <Trophy />
            排行榜
          </RouteButton>
        </div>
      </div>
      <WeeklyReport />
      <section className="spaced">
        <h2>近 7 天刷题数</h2>
        <TrendBlock />
      </section>
      <h2>题库掌握情况</h2>
      <p className="muted my-3">
        掌握率按已答题目最近一次的结果统计，首次正确率保留最初的作答结果。
      </p>
      {courses.map((c) => {
        const a = stat(c, s);
        return (
          <div className="listRow wrap" key={c.id}>
            <b>{c.name}</b>
            <small>
              已答 {a.n} / {c.count}　首次正确率 {pct(a.first, a.n)}　掌握率{" "}
              {pct(a.right, a.n)}
            </small>
          </div>
        );
      })}
      <section className="spaced">
        <h2>考试记录</h2>
        {s.history.length ? (
          s.history.map((x) => {
            const bank = courses.find((item) => item.id === x.cid);
            return (
              <div key={x.at}>
                <div className="listRow wrap">
                  <b>{x.name}</b>
                  <small>{new Date(x.at).toLocaleDateString()}</small>
                  {x.score} / {x.total} 分
                  {bank && x.sitting != null ? (
                    <button
                      onClick={() => open(opened === x.at ? undefined : x.at)}
                    >
                      {opened === x.at ? "收起" : "考后分析"}
                    </button>
                  ) : (
                    <small>暂无详细分析</small>
                  )}
                </div>
                {opened === x.at && bank && x.sitting != null && (
                  <>
                    <Selection selection={x.selection} />
                    <ExamReport course={bank} sitting={x.sitting} />
                  </>
                )}
              </div>
            );
          })
        ) : (
          <p className="muted mt-3">还没有交卷记录。</p>
        )}
      </section>
    </>
  );
}
async function logout(path = "/#/login") {
  try {
    await flushBeforeAuth();
    const user = offlineUser();
    if (native && user) {
      const { practiceScope } = await import("./offline");
      const { clearPacks } = await import("./platform/packs");
      await clearPacks(practiceScope(currentServer(), user), true).catch(() =>
        notify("未能清除本机题包"),
      );
    }
    await api("auth/logout", {});
    history.replaceState(null, "", path);
    location.reload();
  } catch (error) {
    notify(error);
  }
}
export function Settings({
  mode,
  checkUpdate,
}: {
  mode: ThemeMode;
  checkUpdate: () => void;
}) {
  const { guest, local, canDemo, name, ai, admin, state: s } = useHome(),
    [key, K] = useState(""),
    [model, M] = useState(ai.model),
    [base, B] = useState(ai.base || "https://api.openai.com/v1"),
    [busy, L] = useState(false);
  const opacity = s.danmakuOpacity ?? defaultOpacity;
  async function config(action: string) {
    L(true);
    try {
      if (action === "test") {
        const answer = await stream("test", {});
        notify(answer.slice(0, 50));
      } else {
        await api("config", { base, model, key, clear: action === "clear" });
        K("");
        notify("配置已更新");
      }
      await refresh();
    } catch (e) {
      notify(e);
    } finally {
      L(false);
    }
  }
  return (
    <>
      <h1>设置</h1>
      <div className="settingsBlock">
        <div className="listRow wrap">
          <strong>
            {name} {local ? "· 本机保存" : guest ? "· 体验账号" : ""}
          </strong>
          <div className="row wrap">
            {!guest && (
              <Button variant="ghost" onClick={() => go("login")}>
                切换账号
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => (guest ? go("login") : void logout())}
            >
              {guest ? "登录 / 注册" : "退出登录"}
            </Button>
          </div>
        </div>
        <div className={native ? "listRow appUpdateRow" : "listRow"}>
          <span>{native ? "应用更新" : "移动端"}</span>
          <UpdateButton check={checkUpdate} />
        </div>
        {!local && <Corrections />}
        <SummaryBlock />
        {!local && <ProgressSync />}
        {native && <DeviceSettings />}
        {local && (
          <p className="muted">
            清除{native ? "应用" : "浏览器"}
            数据会删除本机记录。登录或注册后，本机练习会自动合并到该账号。
          </p>
        )}
        <label className="listRow">
          外观
          <select
            style={{ width: "auto" }}
            value={mode}
            onChange={(e) => window.studyTheme.set(e.target.value as ThemeMode)}
          >
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
        {!guest && (
          <div className="listRow">
            <div>
              聊天弹幕
              <p className="muted" id="danmakuInfo">
                消息全站可见，模考期间暂停。{chatRules}
              </p>
            </div>
            <SettingSwitch
              label="聊天弹幕"
              description="danmakuInfo"
              checked={!!s.danmaku}
              onToggle={() => {
                change({ danmaku: !s.danmaku });
                void flush().catch(notify);
              }}
              icon={<MessageCircle />}
            />
          </div>
        )}
        {!guest && <BlockList />}
        {!guest && s.danmaku && (
          <label className="danmakuSetting">
            <span className="row">
              弹幕透明度
              <span
                className="danmakuSample"
                style={{ opacity: opacity / 100 }}
                aria-hidden="true"
              >
                一起加油！
              </span>
              <output>{opacity}%</output>
            </span>
            <input
              type="range"
              aria-label="弹幕透明度"
              min={10}
              max={100}
              step={5}
              value={opacity}
              aria-valuetext={`${opacity}%`}
              onChange={(e) =>
                change({ danmakuOpacity: e.target.valueAsNumber })
              }
            />
          </label>
        )}
        <label>
          每日刷题目标
          <input
            type="number"
            min="1"
            max="999"
            key={s.goal}
            defaultValue={s.goal}
            onBlur={(e) => {
              if (+e.target.value > 0 && e.target.validity.valid)
                change({ goal: +e.target.value });
              else e.target.value = String(s.goal);
            }}
          />
        </label>
        <nav className="settingsLinks withoutSidebar" aria-label="快捷入口">
          <RouteButton path="stats">
            <ChartNoAxesCombined />
            学习统计
          </RouteButton>
          <RouteButton path="leaderboard">
            <Trophy />
            排行榜
          </RouteButton>
          {(!local || ai.ready) && (
            <RouteButton path="tutor">
              <MessageCircle />问 AI
            </RouteButton>
          )}
          {!local && (
            <RouteButton path="square">
              <Compass />
              题库广场
            </RouteButton>
          )}
          {admin && (
            <RouteButton path="admin">
              <ShieldCheck />
              管理后台
            </RouteButton>
          )}
        </nav>
        {!guest && <PasswordChange />}
        <ServerSettings />
        {canDemo && (
          <div className="listRow wrap">
            <small>
              体验账号使用独立的模拟记录，可试用题库导入。游客进度仍保留在本机。
            </small>
            <Button
              variant="outline"
              disabled={busy}
              onClick={async () => {
                L(true);
                try {
                  await api("demo", {});
                  history.replaceState(null, "", "/");
                  location.reload();
                } catch (e) {
                  notify(e);
                  L(false);
                }
              }}
            >
              进入体验账号
            </Button>
          </div>
        )}
        {guest && !local && (
          <Button
            variant="outline"
            onClick={async () => {
              if (!confirm("退出后将无法找回体验账号的自建题库，确定退出？"))
                return;
              await logout("/");
            }}
          >
            退出体验账号
          </Button>
        )}
        {guest && ai.shared && (
          <p className="muted">
            访客共用站点 AI，每天最多 {ai.limit}{" "}
            次。提问时会将当前题目、草稿和本次提问发送给站点配置的 AI 服务。
          </p>
        )}
        {!local && (
          <section className="spaced">
            <h2>AI 接口</h2>
            <p className="muted my-3">
              {ai.ready
                ? ai.shared
                  ? "使用站点配置"
                  : "已配置个人接口"
                : "未连接"}{" "}
              · 今日已调用 {ai.used} / {ai.limit} 次
            </p>
            {ios ? (
              <div className="listRow">
                练习时遇到无答案题，自动请求 AI 补全
                <SettingSwitch
                  label="自动请求 AI 补全"
                  checked={!!s.autoFill}
                  onToggle={() => change({ autoFill: !s.autoFill })}
                />
              </div>
            ) : (
              <label className="row my-4">
                <PreferenceInput
                  checked={!!s.autoFill}
                  onChange={(e) => change({ autoFill: e.target.checked })}
                />
                练习时遇到无答案题，自动请求 AI 补全
              </label>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void config("save");
              }}
            >
              <label>
                接口地址
                <input
                  required
                  type="url"
                  value={base}
                  onChange={(e) => B(e.target.value)}
                />
                <small>
                  兼容 Chat Completions，可填写任意接口地址，例如
                  https://api.openai.com/v1
                </small>
              </label>
              <label>
                模型名称
                <input
                  required
                  placeholder="填写服务商提供的模型 ID"
                  value={model}
                  onChange={(e) => M(e.target.value)}
                />
              </label>
              <label>
                API Key
                <input
                  type="password"
                  autoComplete="off"
                  placeholder={
                    ai.ready ? "已保存，修改时请重新填写" : "仅保存在服务端"
                  }
                  required
                  value={key}
                  onChange={(e) => K(e.target.value)}
                />
              </label>
              <small>
                使用 AI
                时会将相关题目、作答或选定的导入内容发送给该服务，可能产生费用。
              </small>
              <div className="row wrap">
                <Button disabled={busy}>保存配置</Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!ai.ready || (guest && ai.shared) || busy}
                  onClick={() => config("test")}
                >
                  测试已存连接
                </Button>
                {ai.ready && !ai.shared && (
                  <Button
                    type="button"
                    variant="outline"
                    className="no"
                    onClick={() => confirm("移除个人密钥？") && config("clear")}
                  >
                    移除密钥
                  </Button>
                )}
              </div>
            </form>
          </section>
        )}
        {!guest && <DeleteAccount />}
        <AgreementLinks settings />
      </div>
    </>
  );
}
export function ResetPassword({ checkUpdate }: { checkUpdate: () => void }) {
  const { name } = useHome();
  return (
    <div className="login">
      <h1>设置新密码</h1>
      <p>
        {name}，你正在使用管理员提供的临时密码。先设置自己的密码，再重新登录。
      </p>
      <PasswordChange />
      <Button variant="outline" onClick={() => void logout()}>
        退出登录
      </Button>
      <ServerSettings />
      {native && <UpdateButton check={checkUpdate} />}
      <small>
        <AgreementLinks /> DPFE v{appVersion}
      </small>
    </div>
  );
}
export function Login({
  closed,
  guest,
  checkUpdate,
}: {
  checkUpdate: () => void;
  closed?: boolean;
  guest?: boolean;
}) {
  const { site, local, offline } = useHome();
  const [privacyRead, setPrivacyRead] = useState(false);
  const [reg, R] = useState(false),
    [busy, B] = useState(false),
    [error, E] = useState("");
  const form = useForm({
    defaultValues: { name: "", password: "", email: "", code: "" },
  });
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState("");
  const [seconds, setSeconds] = useState(0);
  const email = form.watch("email").trim().toLowerCase();
  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);
  async function sendCode() {
    if (!privacyRead) return;
    E("");
    setSending(true);
    try {
      const { retryAfter } = await api<{ retryAfter: number }>(
        "auth/send-code",
        { email },
      );
      setSent(email);
      setSeconds(retryAfter);
      form.setValue("code", "");
      form.setFocus("code");
    } catch (e) {
      E((e as Error).message);
    } finally {
      setSending(false);
    }
  }
  const brand = (
    <div className="brand">
      <img
        className={site.logo ? "customLogo" : ""}
        src={site.logo || "/icon.svg"}
        alt=""
      />
      <span className="truncate">{site.name}</span>
    </div>
  );
  return (
    <div className="login loginEntry">
      <div className="loginHead">
        {brand}
        <UpdateButton check={checkUpdate} />
      </div>
      {native && currentServer() !== defaultServer && (
        <p className="serverIdentity">当前服务器：{currentServer()}</p>
      )}
      {site.description && <p className="muted">{site.description}</p>}
      {offline && (
        <p className="muted">
          当前离线，登录和注册需要联网。已缓存的题库仍可练习。
        </p>
      )}
      <h1>{reg ? "创建账号" : "登录"}</h1>
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(async (data) => {
            if (reg && !privacyRead) return;
            B(true);
            try {
              await flushBeforeAuth();
              await api(
                "auth/" + (reg ? "register" : "login"),
                reg ? data : { name: data.name, password: data.password },
              );
              history.replaceState(
                null,
                "",
                !reg && location.hash.startsWith("#/admin") ? "/#/admin" : "/",
              );
              location.reload();
            } catch (e) {
              E((e as Error).message);
            } finally {
              B(false);
            }
          })}
        >
          {(["name", "password"] as const).map((n) => (
            <FormField
              key={n}
              control={form.control}
              name={n}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {n === "name" ? "用户名" : "密码（至少 8 位）"}
                  </FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      required
                      type={n === "password" ? "password" : "text"}
                      minLength={n === "password" ? 8 : 2}
                      maxLength={n === "password" ? 128 : 24}
                      autoComplete={
                        n === "name"
                          ? "username"
                          : reg
                            ? "new-password"
                            : "current-password"
                      }
                    />
                  </FormControl>
                </FormItem>
              )}
            />
          ))}
          {reg && (
            <>
              <label>
                邮箱
                <Input
                  {...form.register("email")}
                  type="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  maxLength={254}
                  required
                  readOnly={sending}
                />
              </label>
              <RegistrationPrivacy
                read={privacyRead}
                onChange={setPrivacyRead}
              />
              <div className="grid gap-2">
                <label htmlFor="registration-code">邮箱验证码</label>
                <div className="row">
                  <Input
                    {...form.register("code")}
                    id="registration-code"
                    required
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    placeholder="6 位数字"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      busy ||
                      sending ||
                      !privacyRead ||
                      !email ||
                      (sent === email && seconds > 0)
                    }
                    onClick={sendCode}
                  >
                    {sending
                      ? "发送中…"
                      : sent === email && seconds > 0
                        ? seconds + " 秒后重发"
                        : "发送验证码"}
                  </Button>
                </div>
                {sent && sent === email && (
                  <small role="status">验证码已发送，10 分钟内有效。</small>
                )}
              </div>
            </>
          )}
          {error && (
            <p className="no" role="alert">
              {error}
            </p>
          )}
          {local ? (
            <small>登录后，本机游客进度将合并到此账号。</small>
          ) : (
            guest &&
            reg && <small>注册后保留自建题库，清空体验数据和练习记录。</small>
          )}
          <Button disabled={busy || sending || (reg && !privacyRead)}>
            {reg ? "注册并开始" : "登录"}
            <ArrowRight />
          </Button>
        </form>
      </Form>
      {closed ? (
        <small>注册已关闭，请联系管理员。</small>
      ) : (
        <Button
          variant="outline"
          disabled={busy || sending}
          onClick={() => {
            setPrivacyRead(false);
            R(!reg);
            E("");
          }}
        >
          {reg ? "已有账号，登录" : "注册新账号"}
        </Button>
      )}
      {(guest || native) && (
        <div className="loginOptions">
          {guest && (
            <button
              type="button"
              className="guestEntry"
              disabled={busy || sending}
              onClick={() => (local ? chooseGuest() : go("home"))}
            >
              <UsersRound size={17} />
              {local ? "以游客身份使用" : "返回体验"}
            </button>
          )}
          <ServerSettings login />
        </div>
      )}
      <small>
        <AgreementLinks inline={reg} /> DPFE v{appVersion}
      </small>
    </div>
  );
}
