# DPFE 桌面小组件和角标

小组件只读本机最后一次同步的摘要，不联网、不拉取题库，也不依赖推送。登录后显示今日刷题数和目标、到期题数、连续学习天数、最近考试倒计时。未登录时只提示打开 DPFE 登录。桌面上的数字对拿到设备的人可见，不要传入账号、站点、题目、课程名、访问令牌或通知正文。

## Capacitor 8 接口

两个平台都在主应用本地注册 `DPFEWidget`，无需在扩展中加载 Capacitor。JS 用 `registerPlugin('DPFEWidget')` 调用，Web 端跳过。两个方法均返回 `Promise<void>`。

- `update({ loggedIn, day, done, goal, wrong, due, streak, exam })`：`day` 为北京时间学习日 `YYYY-MM-DD`；`done`、`goal`、`wrong` 分别为当天完成数、每日目标、队列总数。`due` 是从今天起至第 15 天每天的累计到期数，`streak` 为连续天数。小组件跨日按摘要推算，角标随 App 更新今日到期数。`exam` 为最近考试日期，未设置传空串。旧摘要无 `due` 时回退到 `wrong`。
- `setBadge({ count })`：传非负整数，0 清除本功能的角标。角标与摘要相互独立。登录、恢复前台、数据变化时按需同步；退出、切换账号或站点时，先用 `loggedIn: false` 清除旧摘要，并单独清零角标。不要让角标失败阻塞登录、练习或摘要更新。
- 链接只使用 `dpfe://open/home`、`dpfe://open/review`。主应用通过 Capacitor App 的 `getLaunchUrl()` 和 `appUrlOpen` 处理冷启动、热启动，按完整路由校验、去重，并遵守现有登录检查。自定义 scheme 不是身份凭证，URL 不携带用户数据。

## iOS 15+：注册和签名

1. 在 Apple Developer 同一团队注册显式 App ID `com.f1shyu.dpfe` 和 `com.f1shyu.dpfe.widget`，创建 App Group `group.com.f1shyu.dpfe`，在两个 ID 下都勾选该组。只有主 App 启用 Push Notifications。重新生成两个 ID 各自对应的开发和分发描述文件，或用 Xcode 自动签名。
2. 打开 `ios/App/App.xcodeproj`，在 **App** 和 **DPFEWidget** 的 Signing & Capabilities 选择相同 Team。主程序 `App/App.entitlements` 的 `aps-environment` 来自 `$(APS_ENVIRONMENT)`，Debug 为 `development`，Release 为 `production`；扩展 `DPFEWidget/DPFEWidget.entitlements` 只有共享组。不要给两个 target 强制指定同一个 provisioning profile。
3. 确认 App 依赖并嵌入 `DPFEWidget.appex`，扩展 `SKIP_INSTALL = YES`，发布时两个 target 的版本与构建号保持一致。主程序 `Info.plist` 注册 `dpfe` URL scheme。`SceneDelegate` 实际创建 `DPFEBridgeViewController`，`Main.storyboard` 也指向同一类；插件在 `capacitorDidLoad()` 注册，场景 URL 仍交由 Capacitor 转发。
4. `StudySummary.swift` 同时编入两个 target。主程序将一个摘要写入 App Group 的 `UserDefaults`，退出仅移除 `widget.summary.v1`，不清空整个共享组。主程序及扩展各自的隐私清单中，组内读写对应 `NSPrivacyAccessedAPICategoryUserDefaults` 的 `1C8F.1`；主程序自身偏好用途保留 `CA92.1`。扩展不追踪、不上传数据。
5. 用 App scheme Archive，检查归档中的 `App.app/PlugIns/DPFEWidget.appex`、两份 `PrivacyInfo.xcprivacy` 及各自的签名。可对 `.app` 与 `.appex` 分别执行 `codesign -d --entitlements :- <路径>` 验证实际签入的组及 APS 环境。未签名构建不能验证共享容器；如需重签，先签扩展再签主程序，保留各自的权限和描述文件。

WidgetKit 只提供 `.systemSmall`，整块一个点击区：有到期错题时进入复习，否则进入首页。初始时间线预排接下来七个北京时间零点，摘要变化主动请求刷新；系统可能合并或延后刷新。iOS 16+ 使用 `setBadgeCount`，iOS 15 使用系统应用角标属性；插件不请求权限，显示取决于用户的通知和标记设置。

## Android：注册和签名

- 包名 `com.f1shyu.dpfe`。`MainActivity` 在 `super.onCreate` 前注册 `DPFEWidgetPlugin`。`AndroidManifest.xml` 给 `singleTask` 主界面声明两条 VIEW 路径，并注册不导出的 `DPFEWidgetProvider` 和 `@xml/dpfe_widget_info`。桌面添加“DPFE 今日刷题”，默认 2×2。点击主体进入首页，到期数大于 0 时点击该行进入复习。小组件和通知使用指向主界面的显式、不可变 `PendingIntent`。
- 只使用应用私有 `SharedPreferences` 文件 `dpfe_widget`，退出清空该文件。日期或时区变化时重算；北京时间零点使用非唤醒、非精确闹钟，另有每 6 小时的系统小组件更新兜底。休眠、厂商省电和强行停止会延迟刷新，不申请精确闹钟权限。
- `POST_NOTIFICATIONS` 仅作声明，插件不会申请权限。Android 8+ 仅在已有通知权限且系统允许通知时，使用 `dpfe_badge` 低重要度静默渠道的一条通知设置数量。渠道被禁用、关闭角标、改为有声或振动时不发。不会播放声音、发起振动或展示学习明细。Android 7.x 不模拟角标；启动器可能仅显示点、忽略数字或完全不支持。关闭或点开通知也可能清除点。0 只撤销这条通知，不移除其他推送，因此其他通知仍可能显示点。
- Provider 与主程序在同一个 APK/AAB 内，沿用主程序签名，更新安装需保持相同签名，不另注册包名或申请独立密钥。Firebase Messaging 自动初始化与 Analytics 收集默认关闭；小组件不需要 Firebase 配置。

## 真机验收清单

- [ ] iOS 开发签名和分发签名各验证一次共享组；Android 用签名构建安装，至少覆盖 Android 13+ 拒绝通知及允许通知两种状态。首启添加小组件，未登录只见引导，不触发权限弹窗。
- [ ] 登录、完成题目、修改目标、复习错题、设置或删除考试日期，多实例均更新；检查超额完成、零错题、大数字、大字体和小尺寸下的可读性。断网时仍能显示上次摘要。
- [ ] 验证跨北京时间零点、夏令时或时区变化、考试前一天/当天/过期；今日数归零，目标不变，到期数按日更新。记录系统延迟，恢复前台后复核新值。
- [ ] 分别在进程未启动、后台、前台点击首页和错题入口，确认只导航一次；未登录不能绕过登录。退出和换账号后检查旧摘要、无障碍朗读及角标已清除。
- [ ] 检查角标从正数变为 0、用户关闭标记或通知、Android 手动改变渠道声音及划掉通知；不得有声音、振动、重复通知或误删其他通知。无需启用推送也应能使用小组件。
