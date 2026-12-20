import { lazy, Suspense, useState, useEffect } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Plus,
  Upload,
  UsersRound,
  Search,
  ChevronRight,
  SlidersHorizontal,
} from "lucide-react";
import { Illustration } from "./art";
import {
  CourseRow,
  Line,
  LoadingLine,
  Button,
  Popup,
  Empty,
  RouteButton,
  Tabs,
} from "./common";
import {
  api,
  go,
  stat,
  today,
  change,
  pct,
  start,
  useHome,
  refresh,
  notify,
  build,
  current,
  type Course,
} from "./store";
const Trend = lazy(() => import("./trend"));
export function TrendBlock() {
  return (
    <Suspense
      fallback={
        <div className="trend trendWait">
          <LoadingLine />
        </div>
      }
    >
      <Trend />
    </Suspense>
  );
}
export function PublicCourses({ home = false }: { home?: boolean }) {
  const { courses, state, site } = useHome();
  const [query, setQuery] = useState("");
  const last = courses.find((c) => c.id === state.last);
  const featured = last || courses[0];
  const run = last && current(last, state);
  const filtered = courses.filter((c) =>
    (c.name + c.description).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <>
      {home && (
        <div className="hero guestIntro">
          <div className="welcome">
            <h1>{last ? "接着上次练" : "今天练哪门课？"}</h1>
            <p>进度保存在本机浏览器，登录后自动同步。</p>
          </div>
          <Illustration />
          {featured && (
            <div className="guestStart">
              <Button className="primaryCta" onClick={() => start(featured)}>
                {last ? "继续刷题" : "开始刷题"}
                <ArrowRight />
              </Button>
              <span className="truncate">{featured.name}</span>
              <small>
                {run
                  ? `第 ${run.pos + 1} / ${run.ids.length} 题`
                  : `共 ${featured.count} 题`}
              </small>
            </div>
          )}
        </div>
      )}
      {home && site.announcement && (
        <p className="announcement">{site.announcement}</p>
      )}
      <section className={home ? "continue" : ""}>
        <div className="sectionHead">
          {home ? <h2>公开题库</h2> : <h1>公开题库</h1>}
          <small>{courses.length} 门课程</small>
        </div>
        {!!courses.length && (
          <div className="search">
            <Search />
            <input
              type="search"
              placeholder="搜索课程名称或简介"
              aria-label="搜索公开题库"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        )}
        {filtered.map((c) => (
          <CourseRow key={c.id} c={c} />
        ))}
        {!courses.length ? (
          <Empty>
            暂时没有公开题库。登录后可以创建课程或用分享码加入。
            <Button onClick={() => go("login")}>登录</Button>
          </Empty>
        ) : (
          !filtered.length && (
            <Empty>
              没有匹配的课程。
              <Button variant="outline" onClick={() => setQuery("")}>
                清空搜索
              </Button>
            </Empty>
          )
        )}
      </section>
    </>
  );
}
export function Home() {
  const { courses, state: s, name, site } = useHome(),
    d = today(),
    n = s.days[d]?.n || 0;
  const sorted = courses
    .filter((c) => c.count)
    .sort(
      (a, b) =>
        Math.max(stat(b, s).at, s.runs[b.id]?.time || 0) -
        Math.max(stat(a, s).at, s.runs[a.id]?.time || 0),
    );
  const c = sorted.find((x) => x.id === s.last) || sorted[0],
    a = sorted.map((x) => stat(x, s)),
    num = a.reduce((n, x) => n + x.n, 0),
    right = a.reduce((n, x) => n + x.right, 0),
    wrong = num - right;
  const near = sorted
    .filter((x) => s.dates[x.id] >= d)
    .sort((x, y) => s.dates[x.id].localeCompare(s.dates[y.id]))[0];
  const days = near
    ? Math.round((Date.parse(s.dates[near.id]) - Date.parse(d)) / 86400000)
    : 0;
  const hour = new Date().getHours(),
    title =
      hour < 6
        ? "夜深了"
        : hour < 11
          ? "早上好"
          : hour < 14
            ? "中午好"
            : hour < 18
              ? "下午好"
              : "晚上好";
  const [goal, set] = useState(false);
  if (!c)
    return (
      <>
        <h1>
          {title}，{name}
        </h1>
        {site.announcement && (
          <p className="announcement">{site.announcement}</p>
        )}
        <Empty>
          还没有可练习的题目。
          <Button onClick={() => go("courses")}>加入或创建课程</Button>
        </Empty>
      </>
    );
  const tasks = [
      `完成 ${s.goal} 道练习`,
      wrong ? `复习 ${wrong} 道错题` : "回顾今天的练习",
      `巩固${sorted[1]?.name || c.name}`,
    ],
    done = s.tasks[d] || [];
  return (
    <>
      <div className="hero">
        <div className="welcome">
          <h1>
            {title}，{name}
          </h1>
          <p>
            {near
              ? `距离${near.name}期末还有 ${days} 天`
              : "今天从 " + c.name + " 开始"}
            {wrong ? `，先清掉 ${wrong} 道错题。` : "，按自己的节奏来。"}
          </p>
        </div>
        <Illustration />
        <div className="goal">
          <button className="goalLabel" onClick={() => set(true)}>
            今日刷题 <SlidersHorizontal size={14} />
          </button>
          <div className="score">
            <b>{n}</b>
            <small>/ {s.goal} 题</small>
          </div>
          <Line n={n} total={s.goal} />
        </div>
        <div className="heroBottom">
          <div className="inlineStats">
            <span>
              正确率 <b>{pct(s.days[d]?.right || 0, n)}</b>
            </span>
            <span>
              掌握率 <b>{pct(right, num)}</b>
            </span>
            <button onClick={() => go("review")}>
              待复习 <b>{wrong} 题</b>
            </button>
          </div>
          <Button className="primaryCta" onClick={() => start(c)}>
            {s.last ? "继续刷题" : "开始刷题"}
            <ArrowRight />
          </Button>
        </div>
      </div>
      {site.announcement && <p className="announcement">{site.announcement}</p>}
      <section className="continue">
        <div className="sectionHead">
          <h2>继续练习</h2>
          <RouteButton path="courses">全部课程</RouteButton>
        </div>
        {sorted.slice(0, 3).map((c) => (
          <CourseRow c={c} key={c.id} home />
        ))}
      </section>
      <div className="lower">
        <section>
          <div className="sectionHead">
            <h2>今日任务</h2>
            <small>
              {tasks.filter((_, i) => done.includes(String(i))).length} / 3
            </small>
          </div>
          {tasks.map((t, i) => {
            const k = String(i),
              yes = done.includes(k);
            return (
              <div className="task" key={i}>
                <button
                  role="checkbox"
                  aria-checked={yes}
                  className={yes ? "done" : ""}
                  onClick={() =>
                    change({
                      tasks: {
                        ...s.tasks,
                        [d]: yes ? done.filter((x) => x !== k) : [...done, k],
                      },
                    })
                  }
                >
                  <i>{yes && <Check size={14} />}</i>
                  {t}
                </button>
                <button
                  className="icon"
                  aria-label={"打开：" + t}
                  onClick={() =>
                    i === 1
                      ? go(wrong ? "review" : "stats")
                      : start(i === 2 ? sorted[1] || c : c)
                  }
                >
                  <ChevronRight />
                </button>
              </div>
            );
          })}
        </section>
        <section>
          <div className="sectionHead">
            <h2>学习趋势</h2>
            <RouteButton path="stats">近 7 天</RouteButton>
          </div>
          <TrendBlock />
        </section>
      </div>
      {goal && (
        <Popup title="今日目标" close={() => set(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              change({
                goal: Number(new FormData(e.currentTarget).get("goal")),
              });
              set(false);
            }}
          >
            <label>
              每天练习题数
              <input
                name="goal"
                type="number"
                min="1"
                max="999"
                required
                defaultValue={s.goal}
              />
            </label>
            <Button>保存</Button>
          </form>
        </Popup>
      )}
    </>
  );
}
export function Courses({ square = false }: { square?: boolean }) {
  const { courses, state } = useHome();
  const [tab, T] = useState("全部课程"),
    [search, S] = useState(""),
    [dialog, D] = useState(""),
    [list, L] = useState<Course[]>([]),
    [busy, B] = useState(false);
  useEffect(() => {
    if (square) api<Course[]>("square").then(L).catch(notify);
  }, [square]);
  const items = (square ? list : courses).filter(
    (c) =>
      (c.name + c.description)
        .toLowerCase()
        .includes(search.trim().toLowerCase()) &&
      (tab === "全部课程" ||
        (tab === "我创建的"
          ? c.mine
          : tab === "练习中"
            ? stat(c, state).n > 0 &&
              !(!c.count || stat(c, state).n === c.count)
            : !c.mine)),
  );
  async function submit(code: string) {
    if (busy) return;
    B(true);
    try {
      const id =
        dialog === "new"
          ? await api<string>("course/new", { name: code, questions: [] })
          : await api<string>("join", { code });
      await refresh();
      D("");
      go((dialog === "new" ? "import/" : "setup/") + id);
    } catch (e) {
      notify(e);
    } finally {
      B(false);
    }
  }
  return (
    <>
      <div className="pageHead">
        <h1>{square ? "题库广场" : "我的课程"}</h1>
        <div className="row wrap">
          {!square && (
            <Button variant="outline" onClick={() => D("new")}>
              <Plus />
              新建课程
            </Button>
          )}
          <Button variant="outline" onClick={() => D("join")}>
            <UsersRound />
            加入课程
          </Button>
          {!square && (
            <Button onClick={() => go("import")}>
              <Upload />
              导入题库
            </Button>
          )}
        </div>
      </div>
      <div className="search">
        <Search />
        <input
          placeholder="搜索课程"
          value={search}
          onChange={(e) => S(e.target.value)}
        />
      </div>
      {!square ? (
        <Tabs
          items={["全部课程", "练习中", "我创建的", "共享课程"]}
          value={tab}
          onChange={T}
        />
      ) : (
        <p className="muted my-5">
          这里展示同一站点中公开的题库。加入后，答题进度独立保存。
        </p>
      )}
      {items.map((c) =>
        courses.some((x) => x.id === c.id) ? (
          <CourseRow key={c.id} c={c} />
        ) : (
          <div className="listRow" key={c.id}>
            <strong>
              {c.name} · {c.count} 题
            </strong>
            <Button disabled={busy} onClick={() => submit(c.code)}>
              加入课程
            </Button>
          </div>
        ),
      )}
      {!items.length && (
        <Empty>没有找到课程，换个关键词或导入自己的题库。</Empty>
      )}
      {dialog && (
        <Popup
          title={dialog === "new" ? "新建课程" : "加入共享课程"}
          close={() => D("")}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit(
                String(new FormData(e.currentTarget).get("value")).trim(),
              );
            }}
          >
            <label>
              {dialog === "new" ? "课程名称" : "分享码"}
              <input name="value" required maxLength={64} autoFocus />
            </label>
            <Button disabled={busy}>
              {dialog === "new" ? "创建并添加题目" : "加入"}
            </Button>
          </form>
        </Popup>
      )}
    </>
  );
}
