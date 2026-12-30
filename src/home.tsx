import { native } from "./platform/storage";
import { Plan } from "./plan";
import { lazy, Suspense, useState, useEffect } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Plus,
  Upload,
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
  Wait,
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
const Trend = lazy(() =>
  import("./trend").catch(() => ({
    default: () => (
      <p className="muted">暂时无法加载学习趋势，请联网后刷新。</p>
    ),
  })),
);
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
            <h1>{last ? "接着上次练" : "今天练哪个题库？"}</h1>
            <p>进度保存在本机{!native && "浏览器"}，登录后自动同步。</p>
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
          <small>{courses.length} 个题库</small>
        </div>
        {!!courses.length && (
          <div className="search">
            <Search />
            <input
              type="search"
              placeholder="搜索题库名称或简介"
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
          <Empty>暂时没有公开题库。登录后可以创建题库或用分享码加入。</Empty>
        ) : (
          !filtered.length && (
            <Empty>
              没有匹配的题库。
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
    wrong = a.reduce((count, course) => count + course.wrong, 0);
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
        <Plan />
        <h1>
          {title}，{name}
        </h1>
        {site.announcement && (
          <p className="announcement">{site.announcement}</p>
        )}
        <Empty>
          还没有可练习的题目。
          <Button onClick={() => go("courses")}>加入或创建题库</Button>
        </Empty>
      </>
    );
  const recent = sorted.slice(0, 3);
  const official = courses.filter(
    (course) =>
      course.ownership === "official" &&
      !course.containsAI &&
      !recent.includes(course),
  );
  const tasks = [
      `完成 ${s.goal} 道练习`,
      wrong ? "复习错题" : "回顾今天的练习",
      `巩固${sorted[1]?.name || c.name}`,
    ],
    done = s.tasks[d] || [];
  return (
    <>
      <Plan />
      <div className="hero">
        <div className="welcome">
          <h1>
            {title}，{name}
          </h1>
          <p>
            {near
              ? `距离${near.name}期末还有 ${days} 天。`
              : `今天从 ${c.name} 开始。`}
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
            <span>
              累计 <b>{num} 题</b>
            </span>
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
          <RouteButton path="courses">全部题库</RouteButton>
        </div>
        {recent.map((c) => (
          <CourseRow c={c} key={c.id} home />
        ))}
      </section>
      {official.length > 0 && (
        <section>
          <h2>官方题库</h2>
          {official.map((x) => (
            <CourseRow key={x.id} c={x} home />
          ))}
        </section>
      )}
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
  const { courses, state, officialPacks, offline } = useHome();
  const [tab, T] = useState("全部题库"),
    [search, S] = useState(""),
    [dialog, D] = useState(""),
    [list, L] = useState<Course[]>(),
    [query, setQuery] = useState(""),
    [error, setError] = useState(""),
    [busy, B] = useState(false);
  const showSquare = square || dialog === "题库广场";
  const hasPacks = courses.some((course) => course.packId);
  useEffect(() => {
    if (square || offline || !hasPacks) return;
    void refresh().catch(() => {});
  }, [hasPacks, offline, square]);
  useEffect(() => {
    if (!showSquare) return;
    let active = true;
    setError("");
    L(undefined);
    api<Course[]>("square")
      .then((data) => {
        if (active) L(data);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [showSquare]);
  const joined = new Set(courses.map((c) => c.id));
  const choices = list?.filter((c) =>
    (c.name + c.description).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const items = (square ? (list ?? []) : courses).filter(
    (c) =>
      (c.name + c.description)
        .toLowerCase()
        .includes(search.trim().toLowerCase()) &&
      (tab === "全部题库" ||
        (tab === "我创建的"
          ? c.mine
          : tab === "练习中"
            ? stat(c, state).n > 0 &&
              !(!c.count || stat(c, state).n === c.count)
            : !c.mine)),
  );
  async function submit(value: string, fromSquare = false) {
    if (busy) return;
    B(true);
    try {
      const id =
        dialog === "新建题库"
          ? await api<string>("course/new", { name: value, questions: [] })
          : await api<string>(
              "join",
              fromSquare ? { id: value } : { code: value },
            );
      await refresh();
      D("");
      go((dialog === "新建题库" ? "import/" : "setup/") + id);
    } catch (e) {
      notify(e);
    } finally {
      B(false);
    }
  }
  return (
    <>
      <div className="pageHead courseHead">
        <h1>{square ? "题库广场" : "我的题库"}</h1>
        <div className="row wrap">
          {officialPacks && !offline && (
            <Button variant="outline" onClick={() => go("packs")}>
              官方内容包
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => {
              setQuery("");
              D(square ? "分享码" : "题库广场");
            }}
          >
            <Plus />
            {square ? "用分享码加入" : "添加题库"}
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
          placeholder="搜索题库"
          value={search}
          onChange={(e) => S(e.target.value)}
        />
      </div>
      {!square ? (
        <Tabs
          items={["全部题库", "练习中", "我创建的", "共享题库"]}
          value={tab}
          onChange={T}
        />
      ) : (
        <p className="muted my-5">
          这里展示同一站点中公开的题库。加入后，答题进度独立保存。
        </p>
      )}
      {items.map((c) =>
        joined.has(c.id) ? (
          <CourseRow key={c.id} c={c} />
        ) : (
          <div className="listRow" key={c.id}>
            <strong>
              {c.name} · {c.count} 题
            </strong>
            <Button disabled={busy} onClick={() => submit(c.id, true)}>
              加入题库
            </Button>
          </div>
        ),
      )}
      {square && !list ? (
        <Wait error={error} />
      ) : (
        !items.length && (
          <Empty>没有找到题库，换个关键词或导入自己的题库。</Empty>
        )
      )}
      {dialog && (
        <Popup
          title={square ? "用分享码加入" : "添加题库"}
          close={() => !busy && D("")}
        >
          {!square && (
            <Tabs
              items={["题库广场", "分享码", "新建题库"]}
              value={dialog}
              onChange={(tab) => !busy && D(tab)}
            />
          )}
          {dialog === "题库广场" ? (
            <>
              <div className="search">
                <Search />
                <input
                  type="search"
                  aria-label="搜索广场题库"
                  placeholder="搜索题库名称或简介"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <div className="bankChoices">
                {error ? (
                  <p role="alert">{error}</p>
                ) : !choices ? (
                  <Wait />
                ) : !choices.length ? (
                  <p className="muted">
                    {query.trim()
                      ? "没有匹配的题库，请换个关键词。"
                      : "广场暂无公开题库。"}
                  </p>
                ) : (
                  choices.map((c) => (
                    <div key={c.id} className="listRow">
                      <div className="min-w-0">
                        <strong>{c.name}</strong>
                        <small className="block truncate">
                          {c.count} 题{c.description && " · " + c.description}
                        </small>
                      </div>
                      {joined.has(c.id) ? (
                        <small className="row shrink-0">
                          <Check size={16} />
                          已加入
                        </small>
                      ) : (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => submit(c.id, true)}
                        >
                          加入题库
                        </Button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <form
              key={dialog}
              onSubmit={(e) => {
                e.preventDefault();
                void submit(
                  String(new FormData(e.currentTarget).get("value")).trim(),
                );
              }}
            >
              <label>
                {dialog === "新建题库" ? "题库名称" : "分享码"}
                <input name="value" required maxLength={64} autoFocus />
              </label>
              <Button disabled={busy}>
                {dialog === "新建题库" ? "创建并添加题目" : "加入"}
              </Button>
            </form>
          )}
        </Popup>
      )}
    </>
  );
}
