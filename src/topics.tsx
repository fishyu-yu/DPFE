import { useEffect, useState } from "react";
import { api, notify, type Item } from "./store";
const blank = {
  id: "",
  parent: null as string | null,
  subject: "政治",
  year: 2026,
  name: "",
  position: 0,
  enabled: true,
};
type Node = typeof blank;
export function useTopics(all = false) {
  const [nodes, set] = useState<Node[]>([]);
  const reload = () =>
    api<Node[]>("topics")
      .then((nodes) => {
        if (Array.isArray(nodes)) set(nodes);
      })
      .catch(() => {});
  useEffect(() => {
    void reload();
  }, []);
  function tree(parent: string | null, prefix: string): Node[] {
    return nodes
      .filter((n) => n.parent === parent && (all || n.enabled))
      .flatMap((n) => {
        const name = prefix + n.name;
        return [{ ...n, name }, ...tree(n.id, name + " / ")];
      });
  }
  return { nodes, list: tree(null, ""), reload };
}
function title(n: Node) {
  return [n.year, n.subject, n.name, n.enabled ? "" : "（停用）"].join(" ");
}
export function TopicAdmin() {
  const { nodes, list, reload } = useTopics(true);
  const [n, set] = useState(blank);
  function update(p: Partial<Node>) {
    set({ ...n, ...p });
  }
  async function save(remove = false) {
    try {
      if (remove) {
        if (!confirm("删除该节点？")) return;
        await api(
          "admin/topic/" + encodeURIComponent(n.id),
          undefined,
          "DELETE",
        );
      } else await api("admin/topic", n);
      set(blank);
      await reload();
    } catch (e) {
      notify(e);
    }
  }
  return (
    <div className="settingsBlock">
      <label>
        大纲节点
        <select
          value={n.id}
          onChange={(e) =>
            set(nodes.find((x) => x.id === e.target.value) || blank)
          }
        >
          <option value="">新增</option>
          {list.map((x) => (
            <option key={x.id} value={x.id}>
              {title(x)}
            </option>
          ))}
        </select>
      </label>
      <div className="cols">
        <label>
          科目
          <select
            value={n.subject}
            onChange={(e) => update({ subject: e.target.value, parent: null })}
          >
            <option>政治</option>
            <option>英语</option>
          </select>
        </label>
        <label>
          大纲年份（含子节点）
          <input
            type="number"
            value={n.year}
            onChange={(e) => update({ year: +e.target.value, parent: null })}
          />
        </label>
      </div>
      <label>
        上级
        <select
          value={n.parent || ""}
          onChange={(e) => update({ parent: e.target.value || null })}
        >
          <option value="">根节点</option>
          {list
            .filter(
              (x) =>
                x.subject === n.subject && x.year === n.year && x.id !== n.id,
            )
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
        </select>
      </label>
      <label>
        名称
        <input
          value={n.name}
          onChange={(e) => update({ name: e.target.value })}
        />
      </label>
      <label>
        排序
        <input
          type="number"
          value={n.position}
          onChange={(e) => update({ position: +e.target.value })}
        />
      </label>
      <div className="row">
        <label>
          <input
            type="checkbox"
            checked={!!n.enabled}
            onChange={(e) => update({ enabled: e.target.checked })}
          />
          启用
        </label>
        <button onClick={() => save()}>保存节点</button>
        {n.id && <button onClick={() => save(true)}>删除</button>}
      </div>
    </div>
  );
}
export function TagEditor({
  tags = {},
  change,
}: {
  tags: Item["tags"];
  change: (t: Item["tags"]) => void;
}) {
  const { list, nodes } = useTopics();
  return (
    <>
      <label>
        知识点
        <select
          value=""
          onChange={(e) => change({ ...tags, [e.target.value]: "manual" })}
        >
          <option disabled value="">
            添加标注
          </option>
          {list.map((n) => (
            <option key={n.id} value={n.id}>
              {title(n)}
            </option>
          ))}
        </select>
      </label>
      {Object.entries(tags).map(([k, v]) => (
        <div key={k} className="row">
          {nodes.find((n) => n.id === k)?.name || k} ·{" "}
          {v === "pending" ? (
            <button
              type="button"
              onClick={() => change({ ...tags, [k]: "manual" })}
            >
              确认 AI 建议
            </button>
          ) : v === "import" ? (
            "导入"
          ) : (
            "人工"
          )}
          <button
            type="button"
            onClick={() => {
              const next = { ...tags };
              delete next[k];
              change(next);
            }}
          >
            移除
          </button>
        </div>
      ))}
    </>
  );
}
