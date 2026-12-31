# DPFE v0.1.21 移动端

**本版提供正式签名的 Android APK 和未签名的 iOS IPA。** Android 手动检查发现当前或更新的正式版没有对应 APK 时提示「本版暂无安卓安装包」，不显示安装按钮。自动检查不打扰用户。iOS 仍前往发布页，未签名 IPA 需自行签名。

App 默认实时跟随系统。在「设置 → 外观」选择跟随系统、浅色或深色。顶栏切换会同步更改设置并提示如何恢复。系统启动屏使用原生深浅色资源；网页接管后应用保存的偏好，状态栏、主题色、iOS Dock 和开关同步变化。

「练习设置」和「管理题库」的下载按钮通过系统分享保存文件，不同于离线题包。所有可练习者都可下载已有原件和 AI 补充版，失去权限后不能再下载。保存后原件随题库进入备份，删除账号不改变题库和原件的共享范围，删除题库才清理关联文件。旧题库无原件时仅提供 PDF 补充版。详见[下载题库](../README.md#下载题库)。

## 分离部署入口

App 不读取 Web 构建的 VITE_API_BASE_URL。默认站 https://exam.f1shyu.com 必须继续提供 /api 和 /api/*。仅把默认域名切换到静态站会使旧版 App 失去服务。自建站请填写实际提供 API 的 HTTPS 根地址，无路径、账号或参数。保留 Authorization、X-Study、X-Study-Client、无 Cookie 预检和 /api/health。API 版本与 token_auth 决定能力兼容，补丁版本可不同。切换前同步待提交进度，Token 仍由原生安全存储管理。浏览器改用独立 API 时只配置精确 Web 来源，勿把 App 的通配无凭据策略用于 sid。详见[部署指南](deployment.md)。


Android `applicationId`、iOS `Bundle Identifier` 与 Capacitor `appId` 均为 **`com.f1shyu.dpfe`**，显示名为 DPFE。这个标识不是服务器地址。Android 的文件共享授权标识由 `${applicationId}.fileprovider` 生成，即 `com.f1shyu.dpfe.fileprovider`。使用旧应用标识的测试版和本版不能互相覆盖，请先同步原账号进度，再在新版登录。上架前在两个开发者平台确认标识可注册；换标识会被系统视为另一个应用，不会覆盖旧包或继承其登录状态。

App 使用 Capacitor 8 加载本地 `dist/`，不把远端网页放入带原生权限的 WebView。沿用同一套 React UI、题型、导入和判分逻辑。后端仍是独立的 FastAPI 服务，构建和同步命令不会部署服务。App 可主动下载题包，Web 保留浏览过的题库缓存。

## 连接服务器

- App 默认连接 `https://exam.f1shyu.com`；浏览器固定同源，继续使用 `sid` Cookie。**站点必须先具备本版本的 Token 路由和跨域支持**。只运行旧版后端时，App 可能无法加载首页或登录，重装客户端不能解决。
- 首次进入默认显示登录、注册，允许公开练习时可以选择「以游客身份使用」。如需连接私有站，展开登录页或连接失败页的「使用自建服务器」，也可在「我的 → 服务器地址」中输入可信的 HTTPS 根地址，例如 `https://study.example.org`，点「检查并保存」。不填 `/api` 或子路径。可先点「恢复默认地址」，再检查保存。探测 `GET /api/health` 不带授权信息，要求成功响应且 JSON 中 `ok` 为 `true`，不会跟随重定向。App 连接要求返回 `version`、`api_version >= 1` 和 `token_auth: true`。不兼容时停留在服务器选择页，不发送密码。可设 `DPFE_MIN_CLIENT_VERSION` 提示升级，允许关闭；无网络时仍可使用已缓存的练习。
- App 不接受 HTTP，不放开 Android 明文流量或 iOS ATS。证书必须被设备信任，手机的 `localhost` 不指向开发电脑。站点反向代理需原样转发 `Host`、`Origin`、`Authorization`、`X-Study`、`X-Study-Client` 和 `OPTIONS`，支持 `GET/POST/DELETE` 与流式响应，不要额外开启带凭据的通配 CORS。后端只对不携带 Cookie 的令牌请求及健康探测提供跨站访问。
- 仅 App 将站点地址保存在 Preferences。原生使用 `@aparajita/capacitor-secure-storage`：支持 Capacitor 8 和 Swift Package Manager，iOS 存在仅限本设备、解锁可用的 Keychain，不同步 iCloud；Android 使用 Keystore 密钥加密。浏览器忽略旧版本保存的自建地址，不读取异源令牌。切换站点不迁移凭据或进度；如需撤销原站会话，切换前先退出登录。
- `POST /api/auth/token/{login,register,demo,refresh,logout}`：登录、注册沿用原字段；刷新和退出提交 `refresh_token`。Access 有效 15 分钟，Refresh 单次轮换，最长自登录起 60 天。并发请求共享一次刷新，401 只重试一次；网络失败、超时或临时服务器异常不会清除令牌，服务器明确拒绝刷新或重试仍返回 401 时才需重新登录。修改密码、停用、变更角色或恢复备份也会撤销相关会话。

## 离线练习

在「题库」页点「下载到本机」。下载前显示题目数和服务器题库 JSON 的 UTF-8 大小估算，下载后显示本机文件大小。已下载的题库可删除；版本变动时点「更新题包」。新版目录与旧题目版本不匹配时不会混用，需重新联网下载。删除题包会一并移除本机的题目缓存，不删除进度和云端原件。

每套最多 20,000 题，题库正文少于 4,800 万字符。仅自建题库支持离线练习，官方题库仅可在线练习。模考取题和交卷需联网，服务端负责判分。练习按整套读取，目录已有题型及章节索引，本版用 Capacitor Filesystem 按账号、站点分目录保存 UTF-8 JSON，先写临时文件再重命名。Android 用应用私有 Data，iOS 用 LibraryNoCloud。不把题包写入 localStorage，也不引入第二套 SQL 迁移。作答同时保存进度快照与作答事件，服务端按事件 ID 去重。恢复网络会校验版本、补传，冲突时保留两个版本供用户比较。主动退出询问是否清除下载文件，切站不跨站读取，销号清理当前账号本机题包。

在本版本联网完整打开过的自建题库会自动保存在 IndexedDB，不自动下载全部题库，不设时间过期。原生 App 离线重启时按服务器和安全存储中的账号恢复题库、已同步进度与本机待同步记录。点击「离线」可重试连接；联网后自动尝试同步，遇到进度冲突仍由你选择保留的版本。游客进度只保存在本机，登录后按原规则合并。

Web 生产版在 HTTPS 或 localhost 通过 Service Worker 缓存静态界面，不代理 API。首次联网加载并完成静态缓存后可断网刷新原标签页；Cookie 账号只在已验证过该账号的标签页内恢复，关闭标签后需重新联网确认身份。清除应用数据、卸载、系统回收存储、主动退出账号或切换站点可能移除缓存。联网确认收回权限或题库已改版后，不再使用旧版题目。AI、导入、管理、在线时长和排行榜等仍需网络，Web 不预下载 Java 编译器、编辑器、趋势图和富文本笔记模块。首次断网打开未下载的重型模块会提示联网后重试；App 自带静态资源。

## 学习提醒、推送和组件

- 「我的 → 学习提醒」默认关闭，首次主动开启才请求权限。最多 4 个本地时段。按本机时钟安排，题数沿用站点北京时间计日规则。复用「题库 → 练习设置 → 考试日期」。达标且无到期题时暂停当天剩余学习提醒，独立的考试提醒不取消。预排最多 60 条，最多 48 条用于最近的考试提醒；按当前复习安排估算未来到期数，打开 App、日期或进度变化时补排。不能保证系统准点唤醒或长期不打开应用仍持续排程。
- 「服务器通知」仅官方站已配置平台、原生包支持且正式账号授权后可用。详见[推送配置](push-server.md)。无 FCM 客户端文件的 Android 构建不调用 Firebase 注册。站点凭据只经后台部署环境提供。
- [WidgetKit 和 AppWidget 注册、签名与限制](widgets.md)。错题角标可以关闭，Android 数字取决于启动器支持。门禁使用设备生物识别，不存生物模板或明文密码；超过 5 分钟返回需要重新验证，原账号密码回退需要网络。
- Android 接收系统分享的纯文本。iOS 为 Share Extension 注册显式标识 `com.f1shyu.dpfe.share`，App、Widget、分享扩展均勾选 `group.com.f1shyu.dpfe`，使用同一 Team、各自的描述文件。扩展只暂存最后一份文字、网址文本或不超过 3 MB 的 JPG/PNG，不解析、不拉取网址、不自动上传。完成后手动打开主 App 并在导入页确认；超过 24 小时的暂存在下次读取时清理。文本最多 20 万 UTF-16 单元。不要把含隐私的文件留在共享设备上。

## 通用构建

用 Node.js 24 和 npm，在仓库根目录执行。已入库 `android/` 和 `ios/`，不要重复 `cap init` 或 `cap add`。

```sh
npm ci
npm run build
npx cap sync
```

后两步可用 `npm run mobile:sync` 代替。每次更改前端、插件或 Capacitor 配置后都要同步；只改某一平台时也可构建后运行 `npx cap sync android` 或 `npx cap sync ios`。不要直接编辑自动复制的 `public` 或 `capacitor.config.json`。

仅当品牌图标更改时运行 `npm run mobile:assets`。脚本从 `public/icon.svg` 生成双端图标。启动屏单独使用 Android `launch_mark` 和 iOS `LaunchMark`，如改图形需同步 `LoadingMark`。首屏就绪后标记缩至页头；慢网显示连接提示，最多等待 8 秒。自定义图标、解锁和错误页使用淡出。开启「减少动态效果」时不播放标记动画。

iOS App 使用 `@zakisheriff/liquid-glass` 的 `GlassNav`。按住后拖动镜片，经过标签只预览，松手才导航。减少动态效果、降低透明度或增加对比度时使用静态实色栏。iOS 设置使用同一库的 GlassSwitch，可点击或拖动，颜色跟随主题。减少动态效果、降低透明度或增加对比度时回退到 WebKit 系统开关。Android 保持原栏材质和设置按钮；手机浏览器不启用 App 开屏、玻璃栏或图标动效。真机检查浅深色、横竖屏、键盘和弹窗遮挡、拖过「刷题」不误触，以及通知权限拒绝后开关复位。

## Android：Windows 本地

安装 Android Studio、JDK 21、Android SDK Platform 36、Build-Tools 36.0.0 和 Platform-Tools，接受 SDK 许可。工程使用 Gradle Wrapper 8.14.3，最低 API 24、目标 API 36。PowerShell 示例（路径换成本机实际值）：

```powershell
$env:JAVA_HOME = 'C:\Tools\jdk-21'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
.\android\gradlew.bat -p android assembleDebug
```

也可在 `android/local.properties` 本地指定 `sdk.dir`，或用 `npx cap open android` 打开 Android Studio，选择 JDK 21。第一次构建需要下载 Gradle、Google Maven 和 Maven Central 依赖。

输出：`android/app/build/outputs/apk/debug/app-debug.apk`。开启手机的开发者选项和 USB 调试并确认授权后：

```powershell
& "$env:ANDROID_HOME\platform-tools\adb.exe" devices
& "$env:ANDROID_HOME\platform-tools\adb.exe" install -r .\android\app\build\outputs\apk\debug\app-debug.apk
& "$env:ANDROID_HOME\build-tools\36.0.0\apksigner.bat" verify --verbose .\android\app\build\outputs\apk\debug\app-debug.apk
```

Debug 构建仅供开发测试，不能用于正式安装或发布。正式包必须使用 DPFE 固定发布密钥；本项目的正式密钥保存在仓库外的 `$HOME/.android/dpfe/dpfe-release.p12`，别名为 `dpfe-release`，证书 SHA-256 为 `e7b6a0bb72db40b05d5353290bf09906e978130402c38502bef98b64a47df6f6`。请将密钥文件离线加密备份，并通过密码管理器另存密钥口令。`password.dpapi` 只能在原 Windows 账户环境解密，单独复制它和密钥文件不足以在新电脑恢复。不要向他人发送这两个文件或口令。

## 覆盖更新

- 发布 Bug 修复时，运行一次 `npm run version:bugfix`（等同于 `npm run version:patch`）。版本从 `v0.yy.x` 升至 `v0.yy.(x+1)`，前两段保持不变，末段按整数加一。命令同时递增双端构建号，并同步 npm、后端、Docker、iOS 扩展和文档。日常编译无需递增版本号。
- 仅 Android 在启动、返回前台、恢复联网或前台运行满 6 小时时自动检查版本，成功后 6 小时内不重复自动检查。App 在登录/注册页右上角、「我的」和站点连接失败页均可手动检查，无需登录，更新源固定为 [GitHub Releases](https://github.com/fishyu-yu/DPFE/releases/latest)。iOS 仅手动检查并引导至发布页，未签名 IPA 需自行签名安装。答题页不弹更新提示。桌面和手机网页在登录页和设置页显示「下载 App」，在新窗口打开正式发布页，不检查客户端版本或弹出升级提示；App 内不显示此链接；Web 随后端同步部署，管理员的站点更新功能独立。
- Android 直接分发版只查询 GitHub 仓库的最新正式 Release，要求标签为 `vX.Y.Z`，附件为 `DPFE-vX.Y.Z.apk`。用户点「下载更新」后，从固定仓库下载，包名、签名证书、版本名和递增构建号全部通过检查才打开系统安装器。首次需允许此来源安装应用。发布到 Google Play 前应移除侧载更新功能和 `REQUEST_INSTALL_PACKAGES`，改用商店渠道。iOS 更新交由原分发渠道。
- GitHub 上的 v0.1.3 是调试测试包，证书与本正式密钥不同，不能覆盖安装。0.1.4 是首个正式签名 Android 包，之后所有 Android 发布都必须继续使用同一把 DPFE 密钥。签名不一致时不能覆盖安装，卸载会清除本机记录，请先确认同步状态。

将 Android SDK Build-Tools 加入 PATH。下面在签名机上用 Windows PowerShell 构建 Release，调用固定密钥签名并核对证书、调试标志和版本。请仅对已审核的代码使用正式密钥。可将上一版正式 APK 路径作为第二个位置参数，检查构建号是否递增。

```powershell
npm run build
if ($LASTEXITCODE) { throw "网页编译失败" }
npx cap sync android
if ($LASTEXITCODE) { throw "同步失败" }
.\android\gradlew.bat -p android :app:assembleRelease
if ($LASTEXITCODE) { throw "Release 编译失败" }
$keyDir = "$HOME\.android\dpfe"
$secret = Get-Content "$keyDir\password.dpapi" -ErrorAction Stop | ConvertTo-SecureString -ErrorAction Stop
try {
    $env:DPFE_STORE_PASS = [Net.NetworkCredential]::new('', $secret).Password
    python -I scripts/verify-apk.py android/app/build/outputs/apk/release/app-release-unsigned.apk --keystore "$keyDir\dpfe-release.p12"
    if ($LASTEXITCODE) { throw "不允许发布" }
} finally {
    Remove-Item Env:\DPFE_STORE_PASS -ErrorAction SilentlyContinue
    $secret.Dispose()
}
```

## iOS：GitHub Actions 云编译

[DPFE iOS 工作流](https://github.com/fishyu-yu/DPFE/actions/workflows/ios.yml) 使用 [GitHub `xcode-27` 镜像](https://github.com/actions/runner-images/blob/main/images/macos/xcode-27-arm64-Readme.md)编译真机 Release，打包前核验主程序、Widget 和分享扩展的实际 SDK。推送移动端分支或主分支的相关代码可触发；工作流合入默认分支后也可在 Actions 中选 Run workflow。成功时从该次运行的 Artifacts 下载 `DPFE-v0.1.21-unsigned.ipa`（保留 3 天）。下载后可对照运行摘要中的 SHA-256。

工作流不读取 Apple 签名密钥，不上传 TestFlight。未签名 IPA 需要自行签名后才能安装到 iPhone。需要正式分发时使用下面的 Xcode 归档流程。用户可见版本为 v0.1.21，Web、iOS 与 npm 均为 0.1.21，iOS 构建号为 23。Android 版本为 0.1.21（23）。

推送到 `main` 且根目录的 `package.json` 有变更时，`.github/workflows/release.yml` 会自动触发。也可在 Actions 中选择 `main` 手动触发。工作流以 `package.json` 为版本源并校验其他版本文件。若同版本 Release 已存在，则跳过构建和发布，不覆盖已有版本。否则，工作流复用 `ios.yml` 的未签名 iOS 构建和 `scripts/package.py` 的部署包，发布 IPA、五个部署包与 `SHA256SUMS`。Android APK 在独立签名机上核验后追加到同一 Release，并同步更新 `SHA256SUMS` 和发布说明。

## iOS：借用 Mac 与 TestFlight

1. 在可信 Mac 上安装 Node.js 24 和 Xcode 27 或更高版本，打开一次 Xcode 完成组件安装。确认 Xcode 中选择的是真机 iOS 27 或更高 SDK；命令行可用 `xcrun --sdk iphoneos --show-sdk-version` 核对。自 2027 年 4 月起，App Store Connect 要求使用该 SDK 或更新版本（ITMS-90725）。真机 Release 会拦截旧 SDK，旧包仅重新签名无效，需重新归档。检出同一版本，运行通用构建命令。工程最低 iOS 15，插件由 Swift Package Manager 管理，不需要 CocoaPods。
2. `npx cap open ios` 或在 Xcode 打开 `ios/App/App.xcodeproj`。等待依赖解析完成，选 App target，核对 Signing & Capabilities 中的 Team、自动签名和 `com.f1shyu.dpfe`。同时检查 DPFEWidget 和 DPFEShare 的 Team、版本与签名，归档后确认 PlugIns 中含两个扩展。先在模拟器编译，再连接信任此 Mac 的真机运行，验证权限和系统交互。
3. TestFlight 需要加入 Apple Developer Program 和拥有 App Store Connect 权限。在开发者后台登记显式 Bundle ID，创建对应 App 记录，填写版本、隐私政策和数据收集说明。递增 Build，选通用 iOS 设备，Product → Archive；在 Organizer 中 Validate App，再 Distribute App → App Store Connect → Upload。
4. 等构建处理完成，按实际情况回答出口合规问题，配置内部测试组。邀请外部测试者前填写 Beta 审核资料并等待审核。借用设备优先使用受限团队权限，完成后按组织流程移除临时凭据和本地副本。

不要提交 `.env`、keystore、签名密码、`local.properties`、证书、私钥、描述文件或 App Store Connect API Key。签名文件保存在仓库外，CI 使用受保护的密钥存储。提交原生工程前复查 Git 暂存清单。

## 权限、数据与真机验收

- Android 按需申请相机权限。相册使用系统 Photo Picker，旧设备可回退到系统文件选择器，仅授予所选内容的访问权，不申请全库读取或写入权限。iOS 在 `Info.plist` 声明中文用途，允许选择部分照片。普通导入沿用文件选择，不需要管理全部文件权限。
- 题库导入页先勾选「AI 识别」。App 可选择拍照或相册，网页通过文件选择或拖放上传图片。系统分享题库和成绩的按钮仅在 App 显示，网页可复制题库分享码。确认后图片交给当前站点及配置的视觉模型，沿用 3 MB 限制；在「导入记录」中选择「加入预览」后再核对、保存，不自动写入相册。系统回收后台 App 后返回相机可能需要重选。题库分享包含站点与分享码，不含笔记；成绩分享不含答案或分享码。
- 「设置 → 删除账号」要求当前密码，调用 `DELETE /api/account`。删除账号及个人配置、学习记录、加入关系、用量、排名、相关邮箱记录、导入任务与预览和全部登录会话；移除本机对应的待同步数据，匿名化审计署名。最后一名可用管理员须先指定继任者。自建题库及原件保留，解除作者关联，不增加可见性，不更改分享码或他人加入关系；如不想保留，请先单独删除题库。已有加密备份按原规则轮换，恢复旧快照可能恢复已删数据，运营者需再处理删除请求。其他设备本地副本和已发给第三方的数据不能远程保证清除。
- 本地协议正文与 [DPFE 协议中心](https://dpfe-agreement.f1shyu.com/) 共用 `agreement/index.html`（1.0，2026 年 12 月 27 日）。同步站点正文后需重新构建。App 和注册流程在页内阅读，可切换隐私政策、服务条款和账号删除说明。Web 也可直接访问 `#/privacy`、`#/terms`、`#/delete`。仅主动访问在线原文、第三方资料或邮件时调用外部应用。发送验证码和注册前仍需主动勾选已阅读隐私政策。
- `ios/App/App/PrivacyInfo.xcprivacy` 声明无追踪、功能性账号与学习内容等数据，以及 Preferences 的 `CA92.1`、共享偏好的 `1C8F.1` 和 Filesystem 的 `C617.1`。发布前需对照实际站点、视觉模型、第三方 SDK 和 Xcode 隐私报告复核，同时填写商店隐私表单。
- Windows 可构建 APK、检查静态配置和同步 iOS，不能验证 Xcode 编译、签名或 TestFlight。**Java Wasm 在 iOS WKWebView 和 Android WebView 均未真机实测**；Chrome 中的 Java 测试不等同于移动 WebView。旧版 WebView 对 Worker、流式解码、动态视口和 CSS 的支持需实测。

真机逐项检查：冷启动无白闪、横竖屏安全区、切换深色模式、首次登录和重启、断网换站、拍题和拒绝权限、导入文档、分享与外链、正确/错误震动、AI 与填空键盘、模考倒计时、Android 返回确认与首页两次返回退出。使用一次性测试账号验证删除后所有设备失效，不要对正式账号或生产站运行自动化测试。


### 发布前逐项验收（未勾选即未真机确认）

- [ ] 在隔离 HTTPS 测试站用两个普通账号互发消息，验证举报理由、快照、拉黑双向不可见、解除拉黑、管理员移除和禁言；核对 AI 回答及自动补解析的标注。
- [ ] App 与 Web 从登录、设置进入隐私页。验证联系人、隐私网址与实际 SDK，测试销号及历史备份说明；确认公开政策页、站外删除申请入口和[商店资料](store-listing.md)已由运营者审核。
- [ ] 分别接入只返回 ok 的旧站、缺少 Token 能力的站、当前站及声明更高最低版本的站。旧站不发密码，停留在选站；客户端升级提示可关闭。先升级官方后端，再分发客户端。
- [ ] iOS WKWebView、Android WebView 实测 Java 编译成功、超时、缺失 WasmGC 的提示；普通刷题不提前加载 Java、图表或富文本模块。记录设备型号、系统与 WebView 版本。
- [ ] 首次打开无通知弹窗；拒绝权限有指引。测试多时段、修改系统时间、跨日、考前 30/7/3/1 天、达标取消、关闭与通知点击。分别在自建站与官方站验证本地提醒。
- [ ] 用正式签名和授权设备验证 APNs / FCM 的三种事件、前台提示、后台打开、换账号、刷新令牌及退出解绑。未配置环境或自建站不注册。
- [ ] 下载、删除、更新题包。飞行模式冷启动，按章、顺序、随机、错题和模考各完成一轮；联网核对进度，另一台设备同时修改时必须手动选择冲突版本。换账号和站点确认数据隔离。
- [ ] 双端添加小组件，检查作答、同步、跨日、后台、登出与点击；开关角标并记录启动器是否支持数字。测试面容或指纹、取消、密码回退、短时切后台和超过五分钟回锁。
- [ ] 在题干滑动切题，首尾不越界、不自动交卷；输入框、代码、横向公式、选项点击和系统边缘手势不被劫持。检查首页和列表下拉刷新、震动开关及减少动态效果。
- [ ] 从浏览器或备忘录分享文本，iOS 另测小图片、超限图片；检查预览、丢弃、确认前不上传、加入预览并保存。检查已锁定时不显示内容。
