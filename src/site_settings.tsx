import { useEffect, useState } from "react";
import { Button, Wait } from "./common";
import { api, notify } from "./store";

type Site = {
  name: string;
  description: string;
  announcement: string;
  logo: string;
};
type AI = { base: string; model: string; ready: boolean };
const root = "admin/config/";

async function readLogo(file: File) {
  if (!["image/png", "image/jpeg"].includes(file.type))
    throw Error("Logo 仅支持 PNG 或 JPEG 图片");
  const prefix = `data:${file.type};base64,`;
  if (prefix.length + Math.ceil(file.size / 3) * 4 > 96 * 1024)
    throw Error("Logo 编码后不能超过 96 KB，请缩小图片");
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error("Logo 读取失败"));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

export default function SiteSettings({
  reload,
}: {
  reload: () => Promise<void>;
}) {
  const [site, setSite] = useState<Site>(),
    [ai, setAI] = useState<AI>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");

  useEffect(() => {
    Promise.all([api<Site>(root + "site"), api<AI>(root + "ai")])
      .then(([site, ai]) => {
        setSite(site);
        setAI(ai);
      })
      .catch((e) => setError(e.message));
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      notify(e);
    } finally {
      setBusy(false);
    }
  }

  async function saveAI(form: HTMLFormElement, clear = false) {
    const body = clear
      ? { clear: true }
      : Object.fromEntries(new FormData(form));
    const next = await api<AI>(root + "ai", body);
    form.reset();
    setAI(next);
    await reload();
    notify(
      !clear
        ? "全局 AI 配置已保存"
        : next.ready
          ? "已恢复部署环境中的 AI 配置"
          : "全局 AI 配置已清除",
    );
  }

  async function testAI() {
    const { ok, status } = await api<{ ok: boolean; status: number }>(
      root + "ai/test",
      {},
    );
    notify(
      ok
        ? "连接正常"
        : status
          ? `连接失败（HTTP ${status}）`
          : "连接失败，请检查网络或配置",
    );
    await reload();
  }

  if (!site || !ai) return <Wait error={error} />;
  return (
    <fieldset
      disabled={busy}
      className="settingsBlock [&_input]:text-[16px]! [&_textarea]:text-[16px]!"
    >
      <form
        className="spaced"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            setSite(await api<Site>(root + "site", site));
            await reload();
            notify("站点信息已保存");
          });
        }}
      >
        <h2>站点品牌</h2>
        <label>
          站点名称
          <input
            required
            maxLength={64}
            value={site.name}
            onChange={(e) => setSite({ ...site, name: e.target.value })}
          />
        </label>
        <label>
          站点描述
          <textarea
            maxLength={240}
            rows={2}
            value={site.description}
            onChange={(e) => setSite({ ...site, description: e.target.value })}
          />
        </label>
        <label>
          公告
          <textarea
            maxLength={1000}
            rows={3}
            placeholder="留空不显示公告"
            value={site.announcement}
            onChange={(e) => setSite({ ...site, announcement: e.target.value })}
          />
        </label>
        <label>
          站点 Logo
          <input
            type="file"
            className="min-w-0 max-w-full"
            accept="image/png,image/jpeg"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file)
                void run(async () => {
                  const logo = await readLogo(file);
                  setSite({ ...site, logo });
                });
            }}
          />
          <small>仅支持 PNG 或 JPEG，编码后不超过 96 KB。</small>
        </label>
        {site.logo && (
          <div className="row wrap">
            <img
              src={site.logo}
              alt="站点 Logo 预览"
              className="size-14 object-contain"
            />
            <Button
              type="button"
              variant="outline"
              className="no"
              onClick={() => setSite({ ...site, logo: "" })}
            >
              移除 Logo
            </Button>
          </div>
        )}
        <Button>保存站点品牌</Button>
      </form>
      <form
        key={JSON.stringify(ai)}
        className="spaced"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          void run(() => saveAI(form));
        }}
      >
        <h2>全局 AI</h2>
        <label>
          接口地址
          <input
            required
            type="url"
            name="base"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={512}
            defaultValue={ai.base}
            placeholder="https://api.openai.com/v1"
          />
          <small>填写任意 http/https 接口地址，需兼容 Chat Completions。</small>
        </label>
        <label>
          模型名称
          <input
            required
            name="model"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={119}
            defaultValue={ai.model}
          />
        </label>
        <label>
          API Key
          <input
            required
            type="password"
            name="key"
            autoComplete="new-password"
            maxLength={1999}
            placeholder={
              ai.ready ? "已配置，修改时请重新填写" : "仅保存在服务端"
            }
          />
        </label>
        <small>
          {ai.ready ? "密钥已配置" : "密钥未配置"}。测试已保存的连接会消耗 1
          次今日额度。
        </small>
        <div className="row wrap">
          <Button>保存全局 AI</Button>
          <Button
            type="button"
            variant="outline"
            disabled={!ai.ready}
            onClick={() => void run(testAI)}
          >
            测试已存连接
          </Button>
          <Button
            type="button"
            variant="outline"
            className="no"
            onClick={(event) => {
              const form = event.currentTarget.form;
              if (
                form &&
                confirm(
                  "清除站点保存的 AI 配置？如部署环境已设置 AI，将恢复使用环境配置。",
                )
              )
                void run(() => saveAI(form, true));
            }}
          >
            清除配置
          </Button>
        </div>
      </form>
    </fieldset>
  );
}
