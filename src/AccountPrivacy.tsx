import { useState } from "react";
import { Button, Popup } from "./common";
import { api, discardAccountData, useHome } from "./store";
import { clearSession, currentServer } from "./apiClient";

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
            自建题库会解除作者关联，公开状态、分享码和其他人的加入关系不变。请先删除不想保留的题库。已有加密备份按站点轮换规则保留。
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

export function PrivacyPolicy() {
  return (
    <article className="login privacy">
      <h1>隐私政策</h1>
      <strong>草案 · 待法务确认</strong>
      <p>
        当前服务器：{currentServer()}
        。官方站和自建站由各自的运营者处理数据。运营者名称、联系方式、处理依据、保存期限和适用地区待确认。
      </p>
      <h2>账号与学习数据</h2>
      <p>
        登录后，所选站点保存账号、邮箱、密码校验信息、学习进度、笔记、对话、题库和个人接口配置。App
        在设备安全存储中保存登录令牌。浏览过的题库和学习记录会缓存在本机以供离线使用，请勿在共用设备上保留登录。本机游客进度在登录或注册后可合并到同一站点的账号。
      </p>
      <p>
        其他成员能看到用户名、排行和在线学习状态。公开题库可由访客查看，持分享码者可加入；系统分享只在你操作后启动。
      </p>
      <h2>文件、照片与 AI</h2>
      <p>
        仅在你拍题或选图时访问相机或所选照片。导入文件会发送到当前站点。使用 AI
        时，相关题目、图片、文档文字、草稿或近期对话还会发给站点或你配置的模型服务。请勿上传敏感信息或无权分享的内容。
      </p>
      <h2>删除与保留</h2>
      <p>
        正式账号可在设置中验证密码后删除账号和个人学习数据。自建题库解除作者关联但保留原共享规则；请先移除不想保留的题库。匿名操作记录和既有加密备份按站点规则保留。其他设备的本地副本、第三方服务和已分享内容需另行处理。
      </p>
      <Button
        variant="outline"
        onClick={() =>
          history.length > 1 ? history.back() : location.replace("/#/login")
        }
      >
        返回
      </Button>
    </article>
  );
}
