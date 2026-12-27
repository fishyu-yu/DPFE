import { useState } from "react";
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

const agreementSite = "https://dpfe-agreement.f1shyu.com/";

export function AgreementLinks({ online = false }: { online?: boolean }) {
  return (
    <span className="agreementLinks">
      {online ? (
        <a href={`${agreementSite}#privacy`} target="_blank" rel="noreferrer">
          隐私政策网页版
        </a>
      ) : (
        <a href="#/privacy">隐私政策</a>
      )}
      <a href={`${agreementSite}#terms`} target="_blank" rel="noreferrer">
        服务条款（草案）
      </a>
      <a href={`${agreementSite}#delete`} target="_blank" rel="noreferrer">
        账号删除说明
      </a>
    </span>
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
        <Popup wide title="隐私政策" close={() => setOpen(false)}>
          <PrivacyText />
          <Button
            type="button"
            variant="outline"
            onClick={() => setOpen(false)}
          >
            返回注册
          </Button>
        </Popup>
      )}
    </>
  );
}

function PrivacyText() {
  return (
    <>
      <AgreementLinks online />
      <small>DPFE · 更新日期：2026 年 12 月 23 日</small>
      <p>
        当前连接：{currentServer()}。DPFE（Whale Network
        Inc.）提供客户端与官方站。账号和学习数据由你选择的站点在其服务器上处理；自建站由其运营者独立负责，请先了解其部署地区、服务商及保留规则。客户端不会另向官方站复制自建站的学习数据。
      </p>
      <p>
        Android 客户端会向 GitHub 查询 DPFE 正式版本，确认更新后下载 APK。GitHub
        可见网络地址，检查请求不携带本站账号或学习记录。
      </p>
      <h2>账号、设备与学习</h2>
      <p>
        站点用用户名、账号标识、密码校验值和注册邮箱识别账号，使用邮件服务发送验证码。验证码有效期
        10 分钟，发送频率记录按一小时窗口清理。站点用会话维持登录；同源网页使用
        Cookie，网页只连接当前站点，App 令牌保存在系统安全存储中。
      </p>
      <p>
        为提供练习、模考、同步与恢复，站点保存题库、导入结果、答案、错题、收藏、笔记、对话、学习时长、考试日期、目标与偏好。设备保留站点地址、偏好、题库缓存、进度及冲突副本。游客记录保存在本机，同站点登录或注册后可合并到账号。请勿在公用设备保留登录。
      </p>
      <p>
        主动下载的题包按站点与账号分开保存在 App
        私有文件目录。退出登录时可选择清除，保留后需使用原账号重新登录。离线作答以待同步记录暂存，恢复联网后尝试同步。
      </p>
      <h2>共享与聊天</h2>
      <p>
        公开题库可被访客查看，持分享码者可加入。正式成员可见用户名、排行和在线状态；无题库权限的人看不到私密科目名称。关闭弹幕不隐藏在线状态。系统分享由你主动发起，导出文件可能暂存在设备缓存中。
      </p>
      <p>
        全站聊天默认关闭。普通消息在服务器内存保留约一分钟、最多 120
        条。举报会将举报人、作者、消息快照、时间、原因和处理结果存入站点数据库，供管理员核实。删除聊天消息不删除举报证据。黑名单与禁言记录用于双向过滤和限制发言。
      </p>
      <p>
        从其他应用分享给 DPFE 时，Android 在应用私有偏好中暂存文本，iOS
        在共享容器暂存文本或图片。仅保留最后一份，读取时清理超过 24
        小时的内容。导入或丢弃后清除暂存，不会自动交给模型识别。
      </p>
      <h2>导入、相机和 AI</h2>
      <p>
        选择文件、相机或相册后，导入的资料发送至当前站点，拍照默认不存入相册。原文件排队期间暂存，任务开始后移出队列表；导入结果和诊断记录每账号最多
        10 条、最多 7 天，可在导入记录中删除已完成任务。
      </p>
      <p>
        启用 AI
        后，当前站点会按功能将相关题目、整张图片、文档文字、提示词、草稿或近期对话发送给站点或你指定的视觉或语言模型服务商。个人接口密钥由站点加密存储。第三方按各自规则处理数据，请核实接收方，不要上传敏感或未获授权的资料。
      </p>
      <h2>学习提醒与服务器通知</h2>
      <p>
        本地提醒使用设备系统通知，不上传提醒时间。主动开启官方站服务器通知后，客户端会向本站登记平台、随机安装标识、推送令牌、应用版本和最后活跃时间；Apple
        APNs 或 Google Firebase Cloud Messaging
        处理设备标识与通知内容，用于导入完成、举报处理和站点公告。关闭服务器通知或退出登录会解除对应绑定。自建站不使用官方推送。
      </p>
      <p>
        桌面小组件与角标仅在本机使用目标、完成数、错题数和最近考试日期。摘要通过
        iOS App Group 或 Android
        私有偏好与组件共享，不包含题目、用户名或登录令牌。设备桌面可能向他人显示这些数字。
      </p>
      <p>
        生物识别解锁由设备系统验证，DPFE
        只接收认证结果，不读取、保存或上传面容与指纹。改用账号密码解锁时，凭据会发送至当前站点核验。
      </p>
      <h2>运行记录与保留期限</h2>
      <p>
        站点为限流、安全和故障排查处理请求来源地址、用量及操作日志（时间、操作人、操作类别、接口和状态摘要）。管理员可清理超过
        30
        天的审计日志，并非到期自动清除。网络、反向代理和托管服务也可能按各自配置记录请求。客户端不集成广告或跨应用追踪服务。
      </p>
      <p>
        账号与学习数据通常保留到你删除对应内容或账号。站点加密备份按数量轮换，保留最近
        5 份手动备份、3
        份恢复前快照；独立离线备份由运营者管理。删除不会立即改写历史备份，恢复旧备份后可能需再次清理。
      </p>
      <h2>访问、更正和删除</h2>
      <p>
        可在题库、笔记、学习统计和设置查看或修改相应数据，关闭可选权限或联系站点运营者处理其他请求。正式账号在「设置
        → 账号与数据 →
        删除账号」验证当前密码后可永久删除，最后一位可用管理员需先指定继任者。
      </p>
      <p>
        删除会撤销会话，清除账号、邮箱、个人配置、学习记录、对话、加入关系、排行、用量、导入任务、相关拉黑、禁言与当事人举报记录，移除审计署名和处理人关联。自建题库解除作者关联，保留原共享规则与他人加入关系，请先单独删除不想保留的题库。其他设备的本地副本、已分享内容及第三方留存需另行处理。
      </p>
      <h2>联系我们</h2>
      <p>
        支持与隐私请求：
        <a href="mailto:support@f1shyu.com">support@f1shyu.com</a>
        <br />
        滥用投诉：<a href="mailto:abuse@f1shyu.com">abuse@f1shyu.com</a>
        <br />
        站点专用联系：Connect_DPFE
      </p>
    </>
  );
}

export function PrivacyPolicy() {
  return (
    <article className="login privacy">
      <h1>隐私政策</h1>
      <PrivacyText />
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
