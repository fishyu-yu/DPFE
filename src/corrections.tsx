import { useState, useEffect } from "react";
import { api, notify, go, useHome } from "./store";
import { Popup, Button } from "./common";
export function Correction({
  course,
  question,
}: {
  course: string;
  question: string;
}) {
  const [open, O] = useState(false),
    [kind, K] = useState("题干"),
    [detail, D] = useState("");
  const { local } = useHome();
  return (
    <>
      <button onClick={() => (local ? go("login") : O(true))}>纠错</button>
      {open && (
        <Popup title="提交纠错" close={() => O(false)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api("corrections", { course, question, kind, detail });
                notify("已提交，可在设置中查看结果");
                O(false);
                D("");
              } catch (error) {
                notify(error);
              }
            }}
          >
            <select value={kind} onChange={(e) => K(e.target.value)}>
              <option>题干</option>
              <option>答案</option>
              <option>解析</option>
            </select>
            <textarea
              required
              maxLength={1000}
              placeholder="请描述问题"
              value={detail}
              onChange={(e) => D(e.target.value)}
            />
            <Button>提交纠错</Button>
          </form>
        </Popup>
      )}
    </>
  );
}
type Row = {
  id: number;
  kind: string;
  detail: string;
  result?: string;
  course: string;
  ordinal: number;
  stem: string;
};
export function Corrections({ admin = false }: { admin?: boolean }) {
  const [list, L] = useState<Row[]>([]);
  function reload() {
    api<Row[]>(admin ? "admin/corrections" : "corrections")
      .then((rows) => {
        if (Array.isArray(rows)) L(rows);
      })
      .catch((e) => {
        if (admin) notify(e);
      });
  }
  useEffect(reload, [admin]);
  if (!admin && !list.length) return null;
  return (
    <section>
      <h2>{admin ? "待处理纠错" : "我的纠错"}</h2>
      {!list.length && "暂无待处理记录"}
      {list.map((x) => (
        <div className="listRow wrap" key={x.id}>
          <div>
            {admin && (
              <button onClick={() => go("catalog/" + x.course)}>
                {x.stem
                  ? "第 " + (x.ordinal + 1) + " 题 · " + x.stem.slice(0, 80)
                  : "原题已删除"}
              </button>
            )}
            <p>
              {x.kind} · {x.detail}
            </p>
          </div>
          {admin ? (
            <Button
              onClick={async () => {
                const result = prompt("处理结果（会通知提交者）")?.trim();
                if (result)
                  try {
                    await api("admin/corrections/" + x.id, { result });
                    reload();
                  } catch (e) {
                    notify(e);
                  }
              }}
            >
              处理
            </Button>
          ) : (
            <small>{x.result || "待处理"}</small>
          )}
        </div>
      ))}
    </section>
  );
}
