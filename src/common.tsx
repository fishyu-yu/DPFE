import type { Run } from "./store";
import { useSimpleGlass } from "./platform/useSimpleGlass";
import { ios, native } from "./platform/storage";
import { shareText } from "./platform/share";
import { currentServer } from "./apiClient";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogTitle } from "./components/ui/dialog";
import { Button } from "./components/ui/button";
import {
  go,
  loadBank,
  api,
  notify,
  useHome,
  start,
  stat,
  current,
  installContentPack,
  type Course,
  type Full,
} from "./store";
import { BookOpen, ChevronRight, Share2, Copy, Check } from "lucide-react";
import { Subject } from "./art";
export { Button };

export function PreferenceInput(props: React.ComponentProps<"input">) {
  if (!ios) return <input type="checkbox" {...props} />;
  return (
    <input
      type="checkbox"
      {...{ switch: "" }}
      role="switch"
      className={
        "switch" in HTMLInputElement.prototype
          ? "iosSwitch"
          : "iosSwitch legacySwitch"
      }
      {...props}
    />
  );
}

const IOSSwitch = lazy(() => import("./platform/IOSSwitch"));

export function SettingSwitch({
  label,
  checked,
  disabled,
  onToggle,
  description,
  icon,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
  description?: string;
  icon?: ReactNode;
}) {
  const attrs = {
    "aria-label": label,
    "aria-describedby": description,
    disabled,
  };
  const simple = useSimpleGlass();
  const system = (
    <label className="row switchTarget">
      <PreferenceInput {...attrs} checked={checked} onChange={onToggle} />
    </label>
  );
  if (ios)
    return simple ? (
      system
    ) : (
      <Suspense fallback={system}>
        <IOSSwitch {...attrs} checked={checked} onChange={onToggle} />
      </Suspense>
    );
  return (
    <Button
      {...attrs}
      variant="outline"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
    >
      {icon}
      {checked ? "已开启" : "已关闭"}
    </Button>
  );
}
export function Popup({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className={"popup " + (wide ? "wide" : "")}
        onOpenAutoFocus={(e) => {
          if (matchMedia("(pointer:coarse)").matches) e.preventDefault();
        }}
      >
        <DialogTitle>{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}
export function Line({ n, total }: { n: number; total: number }) {
  return (
    <div
      className="progress"
      role="progressbar"
      aria-valuenow={n}
      aria-valuemin={0}
      aria-valuemax={Math.max(total, n)}
    >
      <i style={{ transform: `scaleX(${Math.min(1, n / (total || 1))})` }} />
    </div>
  );
}
export function useFull(
  id: string,
  adminMode = false,
  paper?: Run,
  practice = false,
) {
  const { local, user, courses } = useHome();
  const revision = courses.find((c) => c.id === id)?.rev;
  const [course, set] = useState<Full>(),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    set(undefined);
    setError("");
    const fetchBank = paper
      ? api<Full>("paper/" + encodeURIComponent(id), {
          ids: paper.ids,
          rev: paper.rev,
        }).then((b) => ({
          ...b,
          questions: b.questions.map((q) => ({
            ...q,
            answer: "",
            explanation: "",
            pitfall: "",
          })),
        }))
      : practice && courses.find((x) => x.id === id)?.ownership === "official"
        ? Promise.resolve({
            ...courses.find((x) => x.id === id)!,
            questions: courses
              .find((x) => x.id === id)!
              .index.map((x) => ({
                ...x,
                stem: "",
                options: [],
                answer: "",
                level: "",
                explanation: "",
                source: "",
                pitfall: "",
              })),
          } as Full)
        : loadBank(id, adminMode);
    fetchBank
      .then((v) => {
        if (active) set(v);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id, adminMode, local, user, revision, paper?.time]);
  return { course: course?.id === id ? course : undefined, error, set };
}
export function LoadingLine() {
  return <span className="loadingLine" aria-hidden="true" />;
}
// The two strokes of public/icon.svg move independently along their slope.
export function LoadingMark() {
  return (
    <svg className="loadingMark" viewBox="0 0 36 36" aria-hidden="true">
      <path d="M7 24 14 9h7l-7 15z" />
      <path d="M17 27 24 12h5l-7 15z" />
    </svg>
  );
}
export function Wait({ error }: { error?: string }) {
  if (error)
    return (
      <div className="empty" role="alert">
        {error}
        <Button onClick={() => go("courses")}>返回题库</Button>
      </div>
    );
  return (
    <div className="wait" role="status">
      正在加载…
    </div>
  );
}
export function LoadingRegion({ children }: { children: ReactNode }) {
  return (
    <div className="loadingRegion">
      <div className="regionContent">
        <Suspense fallback={<Wait />}>{children}</Suspense>
      </div>
      {/* Keep the mark mounted across the lazy module and its data request. */}
      <div className="loadingIndicator" aria-hidden="true">
        <LoadingMark />
        正在加载…
      </div>
    </div>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty">
      <BookOpen />
      {children}
    </div>
  );
}
export function Tabs({
  items,
  value,
  onChange,
}: {
  items: string[];
  value: string;
  onChange: (s: string) => void;
}) {
  return (
    <div className="tabs">
      {items.map((x) => (
        <button
          key={x}
          type="button"
          aria-pressed={x === value}
          onClick={() => onChange(x)}
        >
          {x}
        </button>
      ))}
    </div>
  );
}
export function SystemShare({
  title,
  text,
  label,
}: {
  title: string;
  text: string;
  label: string;
}) {
  if (!native) return null;
  return (
    <Button
      variant="outline"
      onClick={() => void shareText(title, text).catch(notify)}
    >
      <Share2 />
      {label}
    </Button>
  );
}
export function Share({ c, close }: { c: Course; close: () => void }) {
  const [copied, copy] = useState(false);
  return (
    <Popup title={"分享「" + c.name + "」"} close={close}>
      <p>同伴在「添加题库」中选择「分享码」即可加入。笔记和进度仅自己可见。</p>
      <div className="row">
        <input readOnly value={c.code} onFocus={(e) => e.target.select()} />
        <Button
          onClick={() =>
            navigator.clipboard
              ?.writeText(c.code)
              .then(() => copy(true))
              .catch(() => notify("请长按分享码复制")) ??
            notify("请长按分享码复制")
          }
        >
          {copied ? <Check /> : <Copy />}
          {copied ? "已复制" : "复制"}
        </Button>
      </div>
      <SystemShare
        title={c.name}
        text={`题库「${c.name}」\n站点：${currentServer()}\n在“添加题库”中输入分享码：${c.code}`}
        label="分享题库"
      />
    </Popup>
  );
}
const Download = lazy(() => import("./download"));
export function CourseRow({ c, home = false }: { c: Course; home?: boolean }) {
  const { state: s, officialPacks, offline } = useHome(),
    [updating, setUpdating] = useState(false),
    [share, set] = useState(false);
  const a = stat(c, s),
    r = current(c, s);
  const item =
    c.index.find((q) => q.id === r?.ids[r.pos]) ||
    c.index.find((q) => !s.marks[q.id]) ||
    c.index[0];
  const t = Math.max(a.at, r?.time || 0);
  return (
    <div className="courseRow">
      <button className="courseTitle" onClick={() => go("setup/" + c.id)}>
        <Subject id={c.id} />
        <div className="min-w-0">
          <strong>{c.name}</strong>
          <small>
            {home
              ? item?.chapter || "尚未添加题目"
              : (c.description || "自建题库") + " · " + c.count + " 题"}
          </small>
        </div>
      </button>
      <div className="courseProgress">
        <small>
          {a.n} / {c.count} 题
        </small>
        <Line n={a.n} total={c.count} />
      </div>
      <small className="rowTime">
        {t
          ? Date.now() - t < 60e3
            ? "刚刚"
            : Date.now() - t < 36e5
              ? Math.floor((Date.now() - t) / 60e3) + " 分钟前"
              : Date.now() - t < 864e5
                ? Math.floor((Date.now() - t) / 36e5) + " 小时前"
                : new Date(t).toLocaleDateString()
          : "未练习"}
      </small>
      <div className="row actions">
        <Button variant="outline" size="sm" onClick={() => start(c)}>
          {!c.count ? "导入" : t ? "继续" : "开始"}
          <ChevronRight />
        </Button>
        {!home && c.code && (
          <button className="icon" title="分享题库" onClick={() => set(true)}>
            <Share2 />
          </button>
        )}
      </div>
      {!home && c.packId && (
        <div className="row wrap packRow">
          <small>内容包 v{c.rev}</small>
          {officialPacks && !offline && c.packUpdate && (
            <button
              disabled={updating}
              onClick={async () => {
                setUpdating(true);
                try {
                  await installContentPack(c.packId!, c.packUpdate!);
                  notify("内容包已更新，删题记录已归档");
                } catch (error) {
                  notify(error);
                } finally {
                  setUpdating(false);
                }
              }}
            >
              {updating ? "正在更新…" : `有更新 · 更新到 v${c.packUpdate}`}
            </button>
          )}
        </div>
      )}
      {native &&
        !home &&
        !c.packId &&
        c.ownership !== "official" &&
        c.count > 0 && (
          <Suspense fallback={null}>
            <Download course={c} />
          </Suspense>
        )}
      {share && <Share c={c} close={() => set(false)} />}
    </div>
  );
}
export function RouteButton({
  path,
  children,
}: {
  path: string;
  children: ReactNode;
}) {
  return (
    <Button type="button" variant="outline" size="sm" onClick={() => go(path)}>
      {children}
      <ChevronRight aria-hidden="true" />
    </Button>
  );
}
