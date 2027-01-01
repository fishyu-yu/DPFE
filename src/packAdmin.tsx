import { useEffect, useState } from "react";
import { Button, PreferenceInput, Wait } from "./common";
import { api, go, notify } from "./store";
import type { PackVersion } from "./officialPacks";

type Pack = {
  id: string;
  source: string;
  current: number;
  enabled: number;
  versions: PackVersion[];
};
type Draft = { pack?: Pack; metadata?: boolean };
type Bank = {
  onlineOnly: boolean;
  id: string;
  name: string;
  count: number;
  disabled: boolean;
  author: string;
};

export default function PackAdmin({
  courses,
  reload,
}: {
  courses: Bank[];
  reload: () => Promise<void>;
}) {
  const [packs, setPacks] = useState<Pack[]>();
  const [draft, edit] = useState<Draft>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api<Pack[]>("admin/packs").then(setPacks);
  useEffect(() => {
    void load().catch((reason) => setError(reason.message));
  }, []);
  async function send(path: string, data: unknown) {
    setBusy(true);
    try {
      await api("admin/packs/" + path, data);
      edit(undefined);
      await load();
      await reload();
      notify("内容包已保存");
    } catch (reason) {
      notify(reason);
    } finally {
      setBusy(false);
    }
  }
  if (!packs) return <Wait error={error} />;
  if (draft) {
    const { pack, metadata } = draft;
    const current = pack?.versions.find(
      (item) => item.version === pack.current,
    );
    const next = pack ? pack.versions[0].version + 1 : 1;
    return (
      <fieldset disabled={busy} className="settingsBlock">
        <form
          className="spaced"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const fields = {
              name: form.get("name"),
              description: form.get("description"),
              notes: form.get("notes"),
              tags: String(form.get("tags"))
                .split(/[,，、]/)
                .map((tag) => tag.trim())
                .filter(Boolean),
              version: Number(form.get("version")),
            };
            if (metadata && pack) void send(`${pack.id}/metadata`, fields);
            else
              void send("publish", {
                ...fields,
                source: pack?.source ?? form.get("source"),
                pack: pack?.id,
                enabled: form.has("enabled"),
              });
          }}
        >
          <h2>{metadata ? "修改说明" : pack ? "发布新版本" : "发布内容包"}</h2>
          {!metadata && (
            <>
              <small>
                仅发布可分发的自编题目，不得包含真题或机构内容。发布只复制题目，不附带源文件、分享码或个人记录。
              </small>
              {pack ? (
                <p>
                  源题库：
                  {courses.find((bank) => bank.id === pack.source)?.name ??
                    "已删除"}
                </p>
              ) : (
                <label>
                  源题库
                  <select name="source" required defaultValue="">
                    <option value="" disabled>
                      选择题库
                    </option>
                    {courses
                      .filter(
                        (bank) =>
                          bank.count && !bank.disabled && !bank.onlineOnly,
                      )
                      .map((bank) => (
                        <option key={bank.id} value={bank.id}>
                          {bank.name} · {bank.author} · {bank.count} 题
                        </option>
                      ))}
                  </select>
                </label>
              )}
            </>
          )}
          <label>
            包名
            <input
              name="name"
              required
              maxLength={64}
              defaultValue={current?.name}
            />
          </label>
          <label>
            简介
            <textarea
              name="description"
              rows={2}
              maxLength={240}
              defaultValue={current?.description}
            />
          </label>
          <label>
            科目 / 大纲标签
            <input
              name="tags"
              placeholder="用逗号分隔"
              defaultValue={current?.tags.join("，")}
            />
          </label>
          <label>
            版本号
            <input
              type="number"
              name="version"
              required
              min={metadata ? 1 : next}
              readOnly={metadata}
              defaultValue={metadata ? current?.version : next}
            />
          </label>
          <label>
            更新说明
            <textarea
              name="notes"
              rows={3}
              maxLength={1000}
              defaultValue={metadata ? current?.notes : ""}
            />
          </label>
          {!metadata && (
            <label className="row">
              <PreferenceInput
                name="enabled"
                defaultChecked={!pack || !!pack.enabled}
              />
              发布后上架
            </label>
          )}
          <div className="row">
            <Button>{metadata ? "保存说明" : "确认发布"}</Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => edit(undefined)}
            >
              取消
            </Button>
          </div>
        </form>
      </fieldset>
    );
  }
  return (
    <fieldset disabled={busy} className="spaced">
      <div className="sectionHead">
        <h2>官方内容包</h2>
        <Button onClick={() => edit({})}>发布内容包</Button>
      </div>
      {packs.map((pack) => {
        const current = pack.versions.find(
          (item) => item.version === pack.current,
        )!;
        const select = (version: number, enabled: boolean) =>
          send(`${pack.id}/select`, { version, enabled });
        return (
          <section className="listRow wrap" key={pack.id}>
            <div>
              <strong>
                {current.name} · v{pack.current}
              </strong>
              <small className="block">
                {pack.enabled ? "已上架" : "已下架"} · {current.count} 题 ·{" "}
                {current.tags.join(" · ")}
              </small>
            </div>
            <div className="row wrap adminActions">
              <Button
                size="sm"
                variant="outline"
                onClick={() => go("catalog/" + pack.source)}
              >
                编辑源题库
              </Button>
              <Button size="sm" onClick={() => edit({ pack })}>
                发布新版本
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => edit({ pack, metadata: true })}
              >
                修改说明
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void select(pack.current, !pack.enabled)}
              >
                {pack.enabled ? "下架" : "上架"}
              </Button>
            </div>
            <details className="w-full">
              <summary>版本记录 · {pack.versions.length}</summary>
              {pack.versions.map((item) => (
                <div key={item.version} className="listRow wrap">
                  <span>
                    v{item.version} · {item.count} 题 · {item.notes}
                  </span>
                  {item.version === pack.current ? (
                    <small>当前版本</small>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        if (
                          confirm(
                            `切换到 v${item.version}？不会覆盖用户已安装的版本。`,
                          )
                        )
                          void select(item.version, !!pack.enabled);
                      }}
                    >
                      切换到 v{item.version}
                    </Button>
                  )}
                </div>
              ))}
            </details>
          </section>
        );
      })}
    </fieldset>
  );
}
