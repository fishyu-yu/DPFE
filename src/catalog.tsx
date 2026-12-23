import { useEffect, useState } from "react";
import { api, build, start, type Course } from "./store";
type Page = {
  items: { question: string; origin: string; ordinal: number; stem: string }[];
  total: number;
};
export function Catalog({
  course,
  chapter,
  kind,
  topic,
}: {
  course: Course;
  chapter: string;
  kind: string;
  topic: string;
}) {
  const [difficulty, D] = useState(""),
    [year, Y] = useState(""),
    [search, S] = useState("");
  const query = new URLSearchParams({
    chapter,
    kind,
    topic,
    difficulty: difficulty || "0",
    year: year || "0",
    search,
  }).toString();
  return (
    <details>
      <summary>浏览题目与全文搜索</summary>
      <label>
        搜索题干
        <input
          type="search"
          maxLength={200}
          value={search}
          onChange={(e) => S(e.target.value)}
        />
      </label>
      <div className="cols">
        <label>
          难度
          <select value={difficulty} onChange={(e) => D(e.target.value)}>
            <option value="">全部</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          年份
          <input
            type="number"
            value={year}
            onChange={(e) => Y(e.target.value)}
          />
        </label>
      </div>
      <WindowList key={query} query={query} course={course} />
    </details>
  );
}
function WindowList({ course, query }: { course: Course; query: string }) {
  const [offset, O] = useState(0),
    [page, P] = useState<Page & { start: number }>(),
    [error, E] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        api<Page>(
          "catalog/" +
            encodeURIComponent(course.id) +
            "?" +
            query +
            "&offset=" +
            offset,
          undefined,
          undefined,
          { signal: controller.signal },
        )
          .then((result) => {
            P({ ...result, start: offset });
            E("");
          })
          .catch((e) => {
            if (!controller.signal.aborted) E(e.message);
          }),
      offset ? 10 : 150,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [course.id, query, offset]);
  return (
    <>
      {error || !page ? error || "正在读取…" : page.total + " 题"}
      <div
        style={{ height: 288, overflowY: "auto", overflowAnchor: "none" }}
        onScroll={(e) =>
          O(Math.max(0, Math.floor(e.currentTarget.scrollTop / 1440) * 30 - 10))
        }
      >
        {page && (
          <div style={{ height: page.total * 48, paddingTop: page.start * 48 }}>
            {page.items.map((x) => (
              <button
                className="block w-full truncate text-left"
                style={{ height: 48, borderBottom: "1px solid var(--line)" }}
                key={x.question}
                onClick={() =>
                  start(course, build(course, "顺序", [x.question]))
                }
              >
                {x.ordinal + 1}. {x.origin === "AI 生成" ? "[AI 生成] " : ""}
                {x.stem}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
