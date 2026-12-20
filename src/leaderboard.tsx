import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  ArrowDown,
  ArrowDownWideNarrow,
  ArrowUpRight,
  BookOpenCheck,
  Check,
  ChevronDown,
  ChevronsUpDown,
  CircleCheck,
  Clock3,
  Info,
  LocateFixed,
  Percent,
  Repeat2,
  Search,
  X,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu";
import { api, flush, go, useHome } from "./store";
import { flushClock } from "./practiceClock";
import { Button, Empty, Popup, Wait } from "./common";
import "./leaderboard.css";

interface Entry {
  name: string;
  me: boolean;
  questions: number;
  attempts: number;
  correct: number;
  seconds: number;
}

const metrics = {
  questions: { label: "刷题数", hint: "同一道题只计一次", icon: BookOpenCheck },
  attempts: { label: "作答次数", hint: "包括重复练习", icon: Repeat2 },
  correct: { label: "答对次数", hint: "累计答对的次数", icon: CircleCheck },
  accuracy: { label: "正确率", hint: "答对次数 ÷ 作答次数", icon: Percent },
  seconds: { label: "刷题时长", hint: "练习和模考的活跃时间", icon: Clock3 },
};
type Metric = keyof typeof metrics;
const keys = Object.keys(metrics) as Metric[];
const highlights = [
  ["questions", "刷题最多"],
  ["accuracy", "正确率最高"],
  ["seconds", "刷题最久"],
] as const;

function value(entry: Entry, key: Metric) {
  if (key !== "accuracy") return entry[key];
  return entry.attempts ? entry.correct / entry.attempts : -1;
}

function display(entry: Entry, key: Metric) {
  const n = value(entry, key);
  if (key === "accuracy") return n < 0 ? "—" : `${+(100 * n).toFixed(1)}%`;
  if (key === "seconds") {
    const h = Math.floor(n / 3600),
      m = Math.floor(n / 60) % 60;
    return `${h ? h + "时" : ""}${h || m ? m + "分" : ""}${n % 60}秒`;
  }
  return n.toLocaleString("zh-CN");
}

function MetricMenu({
  metric,
  choose,
}: {
  metric: Metric;
  choose: (key: Metric) => void;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        className="rankTrigger"
        aria-label={`排名依据：${metrics[metric].label}`}
      >
        <ArrowDownWideNarrow size={16} />
        <span>排序：</span>
        <strong>{metrics[metric].label}</strong>
        <ChevronDown size={15} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="rankMenu"
        align="end"
        sideOffset={7}
        collisionPadding={12}
        aria-label="排名依据"
      >
        <DropdownMenuRadioGroup
          value={metric}
          onValueChange={(key) => choose(key as Metric)}
        >
          {keys.map((key) => {
            const { label, hint, icon: Icon } = metrics[key];
            return (
              <DropdownMenuRadioItem
                key={key}
                value={key}
                textValue={label}
                aria-label={label}
              >
                <Icon aria-hidden="true" />
                <div>
                  {label}
                  <small>{hint}</small>
                </div>
                {key === metric && (
                  <Check className="ml-auto" aria-hidden="true" />
                )}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RankHighlights({
  entries,
  choose,
}: {
  entries: Entry[];
  choose: (key: Metric) => void;
}) {
  return (
    <div className="rankHighlights" role="group" aria-label="各项最高成绩">
      {highlights.map(([key, title]) => {
        const Icon = metrics[key].icon;
        const best = entries.reduce((a, b) =>
          value(a, key) >= value(b, key) ? a : b,
        );
        const count = entries.filter(
          (row) => value(row, key) === value(best, key),
        ).length;
        const valid =
          value(best, key) > 0 || (key === "accuracy" && best.attempts > 0);
        return (
          <button
            key={key}
            onClick={() => choose(key)}
            aria-label={`按${metrics[key].label}排名`}
          >
            <span className="rankHighlightLabel">
              <Icon size={16} aria-hidden="true" />
              {title}
              <ArrowUpRight size={14} />
            </span>
            <strong>{valid ? display(best, key) : "—"}</strong>
            <span>
              {!valid ? (
                "暂无记录"
              ) : count > 1 ? (
                `${count} 人并列第一`
              ) : (
                <bdi>{best.name}</bdi>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export default function Leaderboard() {
  const { guest } = useHome();
  const [entries, setEntries] = useState<Entry[]>(),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0),
    [metric, setMetric] = useState<Metric>("questions"),
    [query, setQuery] = useState(""),
    [rules, setRules] = useState(false);
  const ownRow = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    let active = true;
    Promise.all([flush(), flushClock()])
      .then(() => api<Entry[]>("leaderboard"))
      .then((data) => {
        if (active) setEntries(data);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [retry]);
  if (error)
    return (
      <div className="empty" role="alert">
        {error}
        <Button
          onClick={() => {
            setError("");
            setRetry(retry + 1);
          }}
        >
          重试
        </Button>
      </div>
    );
  if (!entries) return <Wait />;

  const rows = [...entries].sort(
    (a, b) =>
      value(b, metric) - value(a, metric) ||
      b.attempts - a.attempts ||
      b.correct - a.correct,
  );
  const ranks: number[] = [];
  for (const [i, row] of rows.entries()) {
    ranks.push(
      i && value(row, metric) === value(rows[i - 1], metric)
        ? ranks[i - 1]
        : i + 1,
    );
  }
  const mine = rows.findIndex((entry) => entry.me);
  const search = query.trim().toLowerCase();
  const results = rows
    .map((entry, i) => ({ entry, rank: ranks[i] }))
    .filter(({ entry }) => entry.name.toLowerCase().includes(search));
  return (
    <section className="leaderboard">
      <div className="rankOverview">
        <div className="rankHeading">
          <h1>刷题排行榜</h1>
          {mine >= 0 && (
            <Button
              variant="outline"
              size="sm"
              className="findRank"
              onClick={() => {
                if (query) flushSync(() => setQuery(""));
                ownRow.current?.scrollIntoView({ block: "center" });
                ownRow.current?.focus({ preventScroll: true });
              }}
            >
              <LocateFixed size={16} />
              我的排名 · 第 {ranks[mine]} 名
            </Button>
          )}
        </div>
        <div className="rankInfo">
          <span>
            {guest
              ? `共 ${rows.length} 人 · 用户名已隐藏`
              : `共 ${rows.length} 名注册用户参与排名`}
          </span>
          <button onClick={() => setRules(true)}>
            <Info size={14} />
            排名规则
          </button>
        </div>
        {rows.length > 0 && (
          <RankHighlights entries={entries} choose={setMetric} />
        )}
      </div>
      {rules && (
        <Popup title="排名与计时规则" close={() => setRules(false)}>
          <p>
            仅统计注册用户的累计练习。按所选指标从高到低排名，同分并列。搜索用户不会改变名次。
          </p>
          <p>
            刷题数按题目去重。重复练习计入作答次数，正确率为答对次数除以已判分的作答次数。尚未作答时显示「—」，模考空白题不计入榜单。
          </p>
          <p>
            时长从计时功能启用后开始累计。切到后台、结束本轮或连续 2
            分钟没有操作会暂停计时。
          </p>
        </Popup>
      )}
      {rows.length ? (
        <>
          <div className="rankControls">
            <div className="rankSearch">
              <Search size={16} />
              <input
                aria-label="搜索榜单用户"
                placeholder={guest ? "搜索匿名编号" : "搜索用户"}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setQuery("");
                }}
              />
              {query && (
                <button aria-label="清空搜索" onClick={() => setQuery("")}>
                  <X size={16} />
                </button>
              )}
            </div>
            <span className="sr-only" role="status">
              按{metrics[metric].label}排名，共 {results.length} 人
            </span>
            <MetricMenu metric={metric} choose={setMetric} />
          </div>
          <table aria-label="刷题排行榜">
            <thead>
              <tr>
                <th scope="col">名次</th>
                <th scope="col">用户</th>
                {keys.map((k) => (
                  <th
                    scope="col"
                    key={k}
                    aria-sort={k === metric ? "descending" : "none"}
                  >
                    <button onClick={() => setMetric(k)}>
                      {metrics[k].label}
                      {k === metric ? <ArrowDown /> : <ChevronsUpDown />}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {results.map(({ entry, rank }) => (
                <tr
                  key={entry.name}
                  className={entry.me ? "rankMe" : ""}
                  ref={entry.me ? ownRow : null}
                  tabIndex={entry.me ? -1 : undefined}
                >
                  <td className="rankNumber">{rank}</td>
                  <th scope="row">
                    <bdi>{entry.name}</bdi>
                    {entry.me && <small>我</small>}
                  </th>
                  {keys.map((k) => (
                    <td key={k} className={k === metric ? "rankPrimary" : ""}>
                      <span>{metrics[k].label}</span>
                      {display(entry, k)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!results.length && (
            <div className="empty">
              没有匹配的用户。
              <Button variant="outline" onClick={() => setQuery("")}>
                查看全部排名
              </Button>
            </div>
          )}
        </>
      ) : (
        <Empty>
          {guest
            ? "还没有人上榜。仅统计正式账号的练习。"
            : "还没有人上榜。开始练习，留下第一条记录。"}
          <Button onClick={() => go("courses")}>去练习</Button>
        </Empty>
      )}
    </section>
  );
}
