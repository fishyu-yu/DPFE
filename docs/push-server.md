# 官方站原生推送（服务端）

仅用于 DPFE 官方站 `https://exam.f1shyu.com` 的正式原生包 `com.f1shyu.dpfe`。自建站无需配置，也不应持有官方凭据。浏览器、未登录用户和体验账号不参与。服务端以部署环境中的显式开关和官方密钥为信任边界，不以客户端传入的站点、Host 或 Origin 判断能否发信。客户端还应校验官方站点、平台能力及系统通知授权，绝不向自建站上报设备令牌。

## 官方部署

使用 `requirements.lock` 安装依赖（APNs 需要 HTTP/2）。通过部署平台的密钥管理功能向**后端进程**注入下列环境变量；Compose 部署时需确保变量传入 `dppffe` 服务，仅写入宿主机环境或 `.env` 不等于容器可见。不要把实际值放进仓库、构建参数、前端包、日志或管理后台。

| 环境变量 | 用途 |
| --- | --- |
| `DPFE_OFFICIAL_PUSH` | 仅值 `1` 启用；缺省、空值或其他值均关闭两个通道。 |
| `DPFE_APNS_TEAM_ID` | Apple 开发者团队 ID。 |
| `DPFE_APNS_KEY_ID` | 具有该应用生产 APNs 权限的签名密钥 ID。 |
| `DPFE_APNS_P8` | 对应 `.p8` 的完整 PEM **内容**，不是路径；支持真实换行或字面 `\n`。 |
| `DPFE_FCM_SERVICE_ACCOUNT_JSON` | Firebase 项目服务账号的完整 JSON **内容**，不是路径；启用 Firebase Cloud Messaging API，限授发送消息所需权限。不要用客户端 `google-services.json` 或旧版 Server Key。 |

两个平台可单独启用。Apple 使用 ES256 签发提供方令牌，仅通过 HTTP/2 访问 `https://api.push.apple.com/3/device/…`，不支持沙盒设备令牌。Android 使用 RS256 服务账号断言，固定向 `https://oauth2.googleapis.com/token` 换取 `firebase.messaging` 授权，再向 `https://fcm.googleapis.com/v1/projects/{project_id}/messages:send` 发送 HTTP v1 请求。不会采用凭据内自定义的 `token_uri`，也不会跟随重定向。确保服务器时钟准确，允许上述 HTTPS 出站。

更新密钥或开关后重建容器或重启进程。`GET /api/health` 的 `push_platforms` 仅列出通过本地配置检查的平台（`ios`、`android`），默认 `[]`。检查不访问提供方，不代表证书权限、包签名、项目配置和真机收件已验证。缺少配置时不会排队、请求外网或输出推送告警。

## 设备生命周期

两个接口均为 JSON POST，沿用 `X-Study: 1`、`X-Study-Client: token` 和 `Authorization: Bearer <access_token>`。只接受正式账号的有效移动会话，不接受 Cookie 或请求体指定的账号。

- `/api/push/register`：`platform`（`ios` 或 `android`）、`token`（APNs 十六进制或 FCM 注册令牌）、`installation_id`（每次安装随机生成，建议 UUID，跨账号保持不变，不用硬件标识）、`app_version`（应用版本）。成功返回 `{"ok":true,"enabled":true}`，平台关闭则返回 `{"ok":true,"enabled":false}` 且不新增绑定。登录、版本更新或系统令牌变更后用新值重新注册。
- `/api/push/unregister`：仅传 `platform` 与 `installation_id`，幂等解除当前会话的绑定，返回 `{"ok":true,"enabled":false}`。用户关闭推送、切换站点或退出时，尽量在清除旧会话前调用；即使平台停用仍可注销。

`study.db` 的 `push_devices` 保存设备令牌、安装标识、平台、账号、版本、最后活跃时间和会话摘要。每个移动会话只绑定一个设备；同平台同令牌或同安装标识的新注册会原子替换旧绑定。刷新会话在同一事务内迁移绑定；退出、会话撤销或删除账号会级联清理。发送前检查绑定、账号状态和刷新期限；提供方明确判定令牌失效时只清理原绑定。站内数据库备份不含设备记录，恢复后需重新登录注册；自行复制数据库或数据卷仍会包含敏感数据。

## 通知范围和限制

- `import_completed`：后台导入任务成功保存为 `completed` 后，仅通知任务所属账号。部分完成、失败、取消或已删除的任务不通知。
- `report_resolved`：管理员最终处理举报（`resolve`）后，仅通知举报人。删除消息、禁言等中间操作不触发。
- `announcement`：管理员发布或修改非空公告后通知已绑定设备。重复保存、只改其他设置、首尾空白变化及清空公告均不触发。

内容限固定标题、通用提示和 `type`；不含文件名、题目、举报详情、公告正文、账号或业务记录 ID。系统服务仍需接收目标设备令牌和通知类别。打开应用后以当前账号重新读取业务数据。

发送在业务提交后的有界后台队列中执行，不持久化、不补发；队列满、进程重启、网络异常或设备离线均可能漏收。APNs `apns-expiration: 0`、FCM `ttl: 0s` 尽量避免离线积压。已交给系统的通知无法撤回；离线退出未同步至服务端时，旧绑定也可能持续到注销、重新绑定或会话到期。请勿将推送作为唯一的处理凭据。

本地验证：`python -m unittest discover -s tests -p test_push.py -v`。测试动态生成临时密钥并使用 MockTransport，不连接 Apple 或 Google。上线前另行验证生产签名、Firebase 项目与真机授权、收件和退出行为。

## 客户端与自建站

- iOS：为 `com.f1shyu.dpfe` 开启 Push Notifications，重新生成描述文件，签名后的 Release 真机使用 production；当前发送端不发往沙盒。
- Android：为相同包名注册 Firebase Android 应用，通过安全渠道将客户端配置放在 `android/app/google-services.json`，再执行网页构建、同步和 Gradle。没有文件的构建会隐藏远程推送开关；服务账号 JSON 只能在后端使用。
- 设置页分别控制本地提醒与服务器通知，默认不申请权限。仅在用户同意且站点声明该平台可用时注册；连接自建站不向官方发送令牌。本地学习提醒可离线使用，不需要 APNs、FCM 或站点凭据。
- 仓库的 Compose 不会自动传递这些变量。官方运维人员需在不入库的部署配置中给服务注入环境变量，不要将真实值加入前端或版本库。
