import { ArrowLeft, ChevronRight } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Button, Popup } from "./common";
import { api, discardAccountData, useHome, notify } from "./store";
import { clearSession, currentServer } from "./apiClient";
import { native } from "./platform/storage";

export function DeleteAccount() {
  const { user, name } = useHome();
  const [open, show] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      <div className="listRow">
        <span>账号与数据</span>
        <Button
          className="no"
          variant="outline"
          onClick={() => {
            setError("");
            show(true);
          }}
        >
          删除账号
        </Button>
      </div>
      {open && (
        <Popup
          title="永久删除账号"
          close={() => {
            if (!busy) show(false);
          }}
        >
          <p>
            将从 {currentServer()} 删除「{name}
            」的账号、学习记录、笔记、对话与个人接口配置，并退出所有设备。此操作无法撤销。
          </p>
          <p className="muted">
            自建题库及原始文件会保留，解除作者关联，公开状态、分享码和其他人的加入关系不变。请先删除不想保留的题库。已有加密备份按站点轮换规则保留。
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const password = new FormData(e.currentTarget).get("password");
              setBusy(true);
              try {
                await api("account", { user, password }, "DELETE");
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
                return;
              }
              try {
                discardAccountData(user);
                if (native) {
                  const { practiceScope } = await import("./offline");
                  await import("./platform/packs")
                    .then((m) =>
                      m.clearPacks(practiceScope(currentServer(), user)),
                    )
                    .catch(() => notify("请手动清理本机题包"));
                }
                await clearSession();
              } finally {
                history.replaceState(null, "", "/#/login");
                location.reload();
              }
            }}
          >
            <label>
              当前密码
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
                minLength={8}
                maxLength={128}
              />
            </label>
            {error && (
              <p role="alert" className="no">
                {error}
              </p>
            )}
            <div className="row wrap">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => show(false)}
              >
                取消
              </Button>
              <Button disabled={busy}>
                {busy ? "正在删除…" : "确认永久删除"}
              </Button>
            </div>
          </form>
        </Popup>
      )}
    </>
  );
}

export const agreementNames = {
  privacy: "隐私政策",
  terms: "服务条款",
  delete: "账号删除说明",
};
type Policy = keyof typeof agreementNames;
const policies = Object.keys(agreementNames) as Policy[];
const Reader = lazy(() => import("./AgreementReader"));

export function isAgreement(page: string): page is Policy {
  return policies.some((key) => key === page);
}

type Destination = { page: Policy; section?: string };
type Follow = (target: Destination) => void;

function Links({ active, follow }: { active?: Policy; follow?: Follow }) {
  return (
    <span className={active ? "agreementTabs" : "agreementLinks"}>
      {policies.map((page) => (
        <a
          key={page}
          href={"#/" + page}
          aria-current={active === page ? "page" : undefined}
          onClick={
            follow
              ? (e) => {
                  e.preventDefault();
                  follow({ page });
                }
              : undefined
          }
        >
          {agreementNames[page]}
        </a>
      ))}
    </span>
  );
}

function DocumentText({
  target,
  follow,
}: {
  target: Destination;
  follow?: Follow;
}) {
  return (
    <>
      <Links active={target.page} follow={follow} />
      <Suspense fallback={<small>正在打开…</small>}>
        <Reader page={target.page} section={target.section} follow={follow} />
      </Suspense>
    </>
  );
}

function AgreementDialog({
  initial,
  close,
  registration = false,
}: {
  initial: Policy;
  close: () => void;
  registration?: boolean;
}) {
  const [target, setTarget] = useState<Destination>({ page: initial });
  return (
    <Popup wide title={agreementNames[target.page]} close={close}>
      <DocumentText target={target} follow={setTarget} />
      <Button type="button" variant="outline" onClick={close}>
        {registration ? "返回注册" : "完成"}
      </Button>
    </Popup>
  );
}

export function AgreementLinks({
  inline = false,
  settings = false,
}: {
  inline?: boolean;
  settings?: boolean;
}) {
  const [open, setOpen] = useState<Policy>();
  return (
    <>
      {native && settings ? (
        <button
          type="button"
          className="listRow agreementEntry"
          onClick={() => setOpen("privacy")}
        >
          隐私与服务条款 <ChevronRight size={17} />
        </button>
      ) : (
        <Links
          follow={native || inline ? ({ page }) => setOpen(page) : undefined}
        />
      )}
      {open && (
        <AgreementDialog
          initial={open}
          registration={inline}
          close={() => setOpen(undefined)}
        />
      )}
    </>
  );
}

export function AgreementPage({ page, section }: Destination) {
  return (
    <article className="agreementPage">
      <button
        className="row"
        type="button"
        onClick={() =>
          history.length > 1 ? history.back() : location.replace("/#/login")
        }
      >
        <ArrowLeft size={16} />
        返回
      </button>
      <h1>{agreementNames[page]}</h1>
      <DocumentText target={{ page, section }} />
    </article>
  );
}

export function RegistrationPrivacy({
  read,
  onChange,
}: {
  read: boolean;
  onChange: (read: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="row text-sm">
        <label className="row">
          <input
            type="checkbox"
            required
            checked={read}
            onChange={(e) => onChange(e.target.checked)}
            aria-label="我已阅读隐私政策"
          />
          我已阅读
        </label>
        <button
          type="button"
          className="text-ring underline underline-offset-4"
          onClick={() => setOpen(true)}
        >
          《隐私政策》
        </button>
      </div>
      {open && (
        <AgreementDialog
          initial="privacy"
          registration
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}
