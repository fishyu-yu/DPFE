import { UpdateButton, useClientUpdate } from "./ClientUpdate";
import { usePullToRefresh } from "./platform/gestures";
import { gateEnabled, watchIdle } from "./platform/biometrics";
import { version as appVersion } from "../package.json";
import { ios, native } from "./platform/storage";
import { installExternalLinks } from "./platform/externalLinks";
import { onBackButton, exitApp } from "./platform/backButton";
import {
  AgreementLinks,
  AgreementPage,
  agreementNames,
  isAgreement,
} from "./AccountPrivacy";
import { statusBar } from "./platform/statusBar";
import { LaunchCover } from "./platform/LaunchCover";
import { DynamicIslandBrand } from "./platform/DynamicIslandBrand";
import {
  initClient,
  capabilities,
  needsUpgrade,
  outdated,
  offlineUser,
  currentServer,
} from "./apiClient";
import { ServerSettings } from "./ServerSettings";
import { installKeyboard } from "./platform/keyboard";
import { createRoot } from "react-dom/client";
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  House,
  LibraryBig,
  ShieldCheck,
  ClipboardList,
  NotebookTabs,
  Star,
  ChartNoAxesCombined,
  MessageCircle,
  Search,
  Settings as Gear,
  ChevronRight,
  BookOpenCheck,
  Moon,
  Sun,
  CalendarDays,
  UserRound,
  PanelLeft,
  ArrowLeft,
  NotebookPen,
  Compass,
  Trophy,
  type LucideIcon,
} from "lucide-react";
import {
  SidebarHeader,
  SidebarGroup,
  SidebarFooter,
  SidebarGroupLabel,
  SidebarContent,
} from "./components/ui/sidebar";
const IOSDock = lazy(() => import("./platform/IOSDock"));
const Unlock = lazy(() => import("./unlock"));
const NativeRuntime = lazy(() =>
  import("./deviceSettings").then((m) => ({ default: m.NativeRuntime })),
);
const homePages = () => import("./home");
const Home = lazy(() => homePages().then((m) => ({ default: m.Home })));
const PublicCourses = lazy(() =>
  homePages().then((m) => ({ default: m.PublicCourses })),
);
const Courses = lazy(() => homePages().then((m) => ({ default: m.Courses })));
import {
  useHome,
  notify,
  refresh,
  reconnect,
  start,
  go,
  stat,
  shortcutPages,
  backFromShortcut,
} from "./store";
import { Button, LoadingMark, LoadingRegion, Popup, Wait } from "./common";
import { Avatar } from "./art";
const OnlineStudents = lazy(() =>
  import("./studyRoom").then((m) => ({ default: m.OnlineStudents })),
);
import "./style.css";
const ResetPassword = lazy(() =>
  pages().then((p) => ({ default: p.ResetPassword })),
);
const Admin = lazy(() => import("./admin"));
const OfficialPacks = lazy(() => import("./officialPacks"));
const Leaderboard = lazy(() => import("./leaderboard"));
const Quiz = lazy(() => import("./quiz")),
  Tutor = lazy(() => import("./tutor")),
  Bank = lazy(() => import("./bank"));
const pages = () => import("./pages");
const Settings = lazy(() => pages().then((p) => ({ default: p.Settings }))),
  Login = lazy(() => pages().then((p) => ({ default: p.Login }))),
  Setup = lazy(() => pages().then((p) => ({ default: p.Setup }))),
  Review = lazy(() => pages().then((p) => ({ default: p.Review }))),
  Stats = lazy(() => pages().then((p) => ({ default: p.Stats })));
export type ThemeMode = "system" | "light" | "dark";
declare global {
  interface Window {
    studyTheme: {
      subscribe: (listener: () => void) => () => void;
      getSnapshot: () => { mode: ThemeMode; dark: boolean };
      set: (mode: ThemeMode) => void;
    };
  }
}
type Nav = [string, string, LucideIcon];
const groups: [string, Nav[]][] = [
  [
    "学习空间",
    [
      ["home", "首页", House],
      ["courses", "我的题库", LibraryBig],
      ["quick", "刷题", BookOpenCheck],
      ["exam", "模拟考试", ClipboardList],
      ["tutor", "问 AI", MessageCircle],
    ],
  ],
  [
    "我的复习",
    [
      ["review", "错题本", NotebookTabs],
      ["favorites", "收藏夹", Star],
      ["notes", "笔记", NotebookPen],
      ["stats", "学习统计", ChartNoAxesCombined],
    ],
  ],
  [
    "发现",
    [
      ["square", "题库广场", Compass],
      ["leaderboard", "排行榜", Trophy],
    ],
  ],
  ["系统", [["settings", "设置", Gear]]],
];
const mobile: Nav[] = [
  ["home", "首页", House],
  ["courses", "题库", LibraryBig],
  ["quick", "刷题", BookOpenCheck],
  ["review", "复习", NotebookTabs],
  ["settings", "我的", UserRound],
];
const titles: Record<string, string> = {
  ...Object.fromEntries(groups.flatMap((g) => g[1].map(([p, t]) => [p, t]))),
  ...agreementNames,
  admin: "管理后台",
  packs: "官方内容包",
  quiz: "刷题",
  setup: "题库练习",
  manage: "题库管理",
  catalog: "管理题库",
  import: "导入题库",
};
function animateDockIcon(button: HTMLButtonElement) {
  const icon = button.querySelector("svg");
  if (!icon || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const transform = getComputedStyle(icon).transform;
  icon.getAnimations().forEach((animation) => animation.cancel());
  icon.animate(
    [
      {
        transform,
        easing: getComputedStyle(icon).getPropertyValue("--ease-out"),
      },
      {
        transform: "translateY(-2px) scale(1.13)",
        offset: 0.38,
        easing: "ease-in-out",
      },
      { transform: "translateY(0) scale(1)" },
    ],
    { duration: 250 },
  );
}
function Notice() {
  const [text, T] = useState("");
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let id: number;
    const handler = (e: Event) => {
      T((e as CustomEvent).detail);
      setVisible(true);
      clearTimeout(id);
      id = window.setTimeout(() => setVisible(false), 4200);
    };
    window.addEventListener("notice", handler);
    return () => {
      window.removeEventListener("notice", handler);
      clearTimeout(id);
    };
  }, []);
  return (
    <div className="notice" role="status" inert={!visible}>
      {text}
    </div>
  );
}
function App() {
  const h = useHome(),
    [hash, H] = useState(location.hash),
    [search, S] = useState(false),
    [query, Q] = useState(""),
    { dark, mode } = useSyncExternalStore(
      window.studyTheme.subscribe,
      window.studyTheme.getSnapshot,
    ),
    [fold, F] = useState(false),
    [err, E] = useState(""),
    [dismissed, dismiss] = useState(false),
    [gate, setGate] = useState(false),
    [locked, setLocked] = useState(false);
  const [, page = "home", id] = hash.split("/"),
    quiz = page === "quiz",
    title = titles[page] || "首页";
  const update = useClientUpdate();
  const lastBack = useRef(0);
  const handleBack = useEffectEvent((canGoBack: boolean) => {
    if (locked) return;
    const close = document.querySelector<HTMLElement>(
      '[data-state="open"] [data-slot="dialog-close"], .sheetShade',
    );
    if (close) {
      close.click();
      return;
    }
    const run = quiz && h?.state?.runs[id];
    if (
      run &&
      !run.finished &&
      !confirm(
        run.end
          ? "退出本次模考？计时将继续，已答进度会保留。"
          : "退出刷题？已答进度会保留。",
      )
    )
      return;
    if (page !== "home" && canGoBack) {
      history.back();
      return;
    }
    if (page !== "home" && page !== "login" && !h?.login) {
      go("home");
      return;
    }
    const now = Date.now();
    if (now - lastBack.current < 2000) exitApp();
    else {
      lastBack.current = now;
      notify("再按一次返回键退出");
    }
  });
  useEffect(() => onBackButton((canGoBack) => handleBack(canGoBack)), []);
  useEffect(() => statusBar(dark), [dark]);
  useEffect(() => {
    document.title =
      title + " · " + (h?.site.name || "DPFE") + " · Whale Network Inc.";
    document
      .querySelector("link[rel=icon]")
      ?.setAttribute("href", h?.site.logo || "/icon.svg");
  }, [title, h?.site]);
  useEffect(() => {
    void initClient()
      .then(async () => {
        const user = offlineUser();
        if (
          native &&
          user &&
          (await gateEnabled(JSON.stringify([currentServer(), user])).catch(
            () => true,
          ))
        ) {
          setGate(true);
          setLocked(true);
          return;
        }
        await refresh();
      })
      .catch((e) => E(e.message));
    function hashchange() {
      lastBack.current = 0;
      H(location.hash);
      S(false);
      Q("");
      window.scrollTo(0, 0);
    }
    function keyboard(e: KeyboardEvent) {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        S(true);
      }
    }
    window.addEventListener("hashchange", hashchange);
    window.addEventListener("keydown", keyboard);
    return () => {
      window.removeEventListener("hashchange", hashchange);
      window.removeEventListener("keydown", keyboard);
    };
  }, []);
  useEffect(() => {
    const changed = (e: Event) => setGate(Boolean((e as CustomEvent).detail));
    window.addEventListener("dpfe-gate", changed);
    return () => window.removeEventListener("dpfe-gate", changed);
  }, []);
  useEffect(() => {
    if (native && gate)
      return watchIdle(() => {
        S(false);
        setLocked(true);
      });
  }, [gate]);
  const canPull = usePullToRefresh(
    !!h && !locked && !h.login && !h.reset && !search,
    page,
    async () => {
      try {
        await refresh();
        return true;
      } catch {
        notify("暂时无法刷新，已保留本机内容");
        return false;
      }
    },
  );
  if (locked)
    return (
      <Unlock
        onSuccess={() => {
          setLocked(false);
          if (!h) void refresh().catch((e) => E(e.message));
        }}
      />
    );
  if (isAgreement(page)) return <AgreementPage page={page} section={id} />;
  if (!h)
    return err ? (
      <div className="login">
        <h1>{native && err === outdated ? "选择服务器" : "无法连接服务器"}</h1>
        <p role="alert">{err}</p>
        {update.dialog}
        <ServerSettings login open={err === outdated} />
        <Button onClick={() => location.reload()}>重新连接</Button>
        {native && <UpdateButton check={update.manual} />}
        <AgreementLinks />
      </div>
    ) : (
      <Wait />
    );
  if (
    native &&
    !dismissed &&
    !quiz &&
    needsUpgrade(capabilities()?.min_client_version)
  )
    return (
      <Popup title="建议升级 App" close={() => dismiss(true)}>
        <p>
          当前站点建议使用 v{capabilities()?.min_client_version}{" "}
          或更新版本。你仍可使用当前版本。
        </p>
        <UpdateButton
          check={() => {
            dismiss(true);
            if (
              !["home", "settings", "login"].includes(page) &&
              !h.login &&
              !h.reset
            )
              go("settings");
            update.manual();
          }}
        />
        <Button onClick={() => dismiss(true)}>继续使用</Button>
      </Popup>
    );
  if (h.reset)
    return (
      <>
        <ResetPassword checkUpdate={update.manual} />
        {native && update.dialog}
      </>
    );
  const requiresNetwork =
    h.offline &&
    [
      "tutor",
      "leaderboard",
      "square",
      "packs",
      "import",
      "catalog",
      "manage",
      "admin",
    ].includes(page);
  if (
    h.login ||
    page === "login" ||
    (page === "admin" && h.guest && !requiresNetwork) ||
    (!requiresNetwork &&
      h.local &&
      ((page === "tutor" && !h.ai.ready) ||
        ["import", "manage", "catalog"].includes(page)))
  )
    return (
      <>
        <Login closed={h.closed} guest={h.guest} checkUpdate={update.manual} />
        {update.dialog}
      </>
    );
  const { courses, state: s } = h,
    count = courses.reduce((n, c) => n + stat(c, s).wrong, 0);
  const visibleGroups = groups
    .map<[string, Nav[]]>(([label, links]) => [
      label,
      links.filter(([p]) => {
        return !h.local || (p !== "square" && (p !== "tutor" || h.ai.ready));
      }),
    ])
    .filter(([, links]) => links.length);
  const active = quiz
    ? "quick"
    : ["import", "setup", "manage", "packs"].includes(page)
      ? "courses"
      : page;
  const mobileActive = ["favorites", "notes", "stats"].includes(page)
    ? "review"
    : active;
  function navigate(p: string) {
    S(false);
    Q("");
    if (p === "quick") {
      const c =
        courses.find((x) => x.id === s.last && x.count) ||
        courses.find((x) => x.count);
      if (c) start(c);
      else go("courses");
    } else go(p);
  }
  const toggle = () => {
    window.studyTheme.set(dark ? "light" : "dark");
    if (mode === "system")
      notify(
        `已切换为${dark ? "浅色" : "深色"}，可在设置的「外观」恢复跟随系统`,
      );
  };
  const link = ([p, t, Icon]: Nav, bar = false) => (
    <button
      key={p}
      className={
        "navlink " + (p === (bar ? mobileActive : active) ? "active" : "")
      }
      onClick={(event) => {
        if (native && bar && event.detail) {
          animateDockIcon(event.currentTarget);
        }
        navigate(p);
      }}
    >
      <Icon />
      {h.local && p === "courses" && !bar ? "公开题库" : t}
      {!bar && p === "review" && count > 0 && <small>{count}</small>}
    </button>
  );
  const content = () => {
    if (requiresNetwork)
      return <Wait error={`${title}需要联网，已缓存的题库仍可继续练习。`} />;
    switch (page) {
      case "packs":
        if (h.officialPacks && !h.local) return <OfficialPacks />;
        return h.local ? <PublicCourses /> : <Courses />;
      case "courses":
      case "square":
        return h.local ? (
          <PublicCourses />
        ) : (
          <Courses square={page === "square"} />
        );
      case "setup":
      case "exam":
        return <Setup id={id} exam={page === "exam"} />;
      case "favorites":
      case "notes":
      case "review":
        return <Review page={page} />;
      case "stats":
        return <Stats />;
      case "leaderboard":
        return <Leaderboard />;
      case "quiz":
        return <Quiz id={id} />;
      case "tutor":
        return <Tutor />;
      case "import":
      case "manage":
        return <Bank id={id} manage={page === "manage"} />;
      case "catalog":
        return h.admin ? (
          <Bank id={id} manage={!!id} adminMode />
        ) : (
          <Wait error="仅管理员可以访问" />
        );
      case "admin":
        return h.admin ? <Admin tab={id} /> : <Wait error="仅管理员可以访问" />;
      case "settings":
        return <Settings mode={mode} checkUpdate={update.manual} />;
      default:
        return h.local ? <PublicCourses home /> : <Home />;
    }
  };
  return (
    <div
      className={
        "shell " + (fold || quiz ? "fold " : "") + (quiz ? "practice" : "")
      }
    >
      {(page === "home" || page === "settings") && !search && update.dialog}
      {native && (
        <Suspense fallback={null}>
          <NativeRuntime key={h.user} />
        </Suspense>
      )}
      {!fold && !quiz && (
        <aside className="sidebar">
          <SidebarHeader className="sideHead">
            <button onClick={() => go("home")} className="brand">
              <img
                className={h.site.logo ? "customLogo" : ""}
                src={h.site.logo || "/icon.svg"}
                alt=""
              />
              <span className="truncate">{h.site.name}</span>
            </button>
            <button className="finder" onClick={() => S(true)}>
              <Search />
              搜索<kbd>⌘ K</kbd>
            </button>
          </SidebarHeader>
          <SidebarContent className="sideContent">
            {visibleGroups.map(([label, links]) => (
              <SidebarGroup key={label} className="sideGroup">
                <SidebarGroupLabel>{label}</SidebarGroupLabel>
                {links.map((n) => link(n))}
                {h.admin &&
                  label === "系统" &&
                  link(["admin", "管理后台", ShieldCheck])}
              </SidebarGroup>
            ))}
          </SidebarContent>
          <SidebarFooter className="sideFoot">
            <button className="row" onClick={() => go("settings")}>
              <Avatar />
              <div className="grow min-w-0 text-left">
                <strong>{h.name}</strong>
                <small>
                  {h.local
                    ? "仅保存在本机"
                    : h.guest
                      ? "体验账号"
                      : h.admin
                        ? "管理员"
                        : "个人账号"}
                </small>
              </div>
              <ChevronRight size={16} />
            </button>
            <small className="legal">v{appVersion} · Whale Network Inc.</small>
          </SidebarFooter>
        </aside>
      )}
      <div className="canvas">
        {!quiz && (
          <header>
            <div className="headerIdentity">
              {shortcutPages.has(page) ? (
                <button
                  className="icon pageBack"
                  aria-label="返回上一页"
                  onClick={backFromShortcut}
                >
                  <ArrowLeft aria-hidden="true" />
                  返回
                </button>
              ) : (
                <button className="brand mobileOnly" onClick={() => go("home")}>
                  <img
                    className={h.site.logo ? "customLogo" : ""}
                    src={h.site.logo || "/icon.svg"}
                    alt=""
                  />
                  <span className="truncate">{h.site.name}</span>
                </button>
              )}
              <div className="row deskOnly">
                <button
                  className="icon"
                  title="切换侧边栏"
                  onClick={() => F(!fold)}
                >
                  <PanelLeft />
                </button>
                <span className="divide" />
                <span>
                  {h.local && page === "courses" ? "公开题库" : title}
                </span>
              </div>
              {h.offline ? (
                <button
                  className="offlineBadge"
                  onClick={() => void reconnect()}
                  title="已缓存的题库可离线使用，点按重试连接"
                >
                  离线
                </button>
              ) : (
                !h.guest && <OnlineStudents key={h.user} />
              )}
            </div>
            <div className="headerRight">
              <span className="row date">
                <CalendarDays />
                {new Date().toLocaleDateString("zh-CN", {
                  month: "long",
                  day: "numeric",
                  weekday: "short",
                })}
              </span>
              <button
                className="icon mobileOnly"
                title="搜索"
                onClick={() => S(true)}
              >
                <Search />
              </button>
              <button
                className="icon"
                aria-label={dark ? "浅色模式" : "深色模式"}
                onClick={toggle}
              >
                {dark ? <Sun /> : <Moon />}
              </button>
              {page !== "settings" &&
                page !== "tutor" &&
                (!h.local || h.ai.ready) && (
                  <button
                    className="icon mobileOnly"
                    title="问 AI"
                    onClick={() => go("tutor")}
                  >
                    <MessageCircle />
                  </button>
                )}
              {h.local && page !== "settings" && (
                <Button size="sm" onClick={() => go("login")}>
                  登录
                </Button>
              )}
            </div>
          </header>
        )}
        <main
          className={page === "tutor" ? "tutorPage" : ""}
          data-native-nav={native && !quiz ? page : undefined}
        >
          {canPull && (
            <div className="pullIndicator" role="status">
              <LoadingMark />
              <span className="pullHint">下拉刷新</span>
              <span className="pullReady">松开刷新</span>
              <span className="pullBusy">正在刷新</span>
              <span className="pullDone">已刷新</span>
            </div>
          )}
          <LoadingRegion key={hash}>{content()}</LoadingRegion>
        </main>
        {!quiz && (
          <footer className="mobileOnly">
            {h.site.name} v{appVersion} · Whale Network Inc.
          </footer>
        )}
      </div>
      {!quiz && page !== "exam" && (
        <nav
          className={ios ? "bottomNav iosDock" : "bottomNav"}
          aria-label="底部导航"
        >
          {ios ? (
            <Suspense fallback={null}>
              <IOSDock
                tabs={mobile}
                active={mobileActive}
                page={page}
                dark={dark}
                navigate={navigate}
              />
            </Suspense>
          ) : (
            mobile.map((n) => link(n, true))
          )}
        </nav>
      )}
      {search && (
        <Popup title="搜索题库和功能" close={() => S(false)}>
          <input
            autoFocus
            value={query}
            onChange={(e) => Q(e.target.value)}
            placeholder="题库名称、错题本、模拟考试…"
          />
          <div className="searchList">
            {courses
              .filter((c) => c.name.includes(query))
              .map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    S(false);
                    start(c);
                  }}
                >
                  <BookOpenCheck />
                  {c.name}
                  <small>直接练习</small>
                </button>
              ))}
            {visibleGroups
              .flatMap((g) => g[1])
              .filter(([, t]) => t.includes(query))
              .map(([p, t, I]) => (
                <button key={p} onClick={() => navigate(p)}>
                  <I />
                  {t}
                </button>
              ))}
          </div>
        </Popup>
      )}
    </div>
  );
}

const webOrigin = import.meta.env.DPFE_FRONTEND_ORIGIN;
const wrongHost = !native && webOrigin && webOrigin !== location.origin;
if (
  !native &&
  !wrongHost &&
  import.meta.env.PROD &&
  "serviceWorker" in navigator
) {
  void navigator.serviceWorker
    .register("/offline-worker.js")
    .catch(() => notify("当前浏览器无法离线加载页面"));
}
if (native) document.documentElement.dataset.native = ios ? "ios" : "android";
installKeyboard();
installExternalLinks(notify);
createRoot(document.getElementById("root")!).render(
  <>
    {ios && /\biPhone\b/.test(navigator.userAgent) && <DynamicIslandBrand />}
    {native && <LaunchCover />}
    <Notice />
    {wrongHost ? (
      <div className="login" role="alert">
        <h1>当前域名未启用</h1>
        <p>此版本仅在 {webOrigin} 提供服务，未连接后端。</p>
      </div>
    ) : (
      <LoadingRegion>
        <App />
      </LoadingRegion>
    )}
  </>,
);
