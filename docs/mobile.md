# DPFE v0.1.2 移动端

Android `applicationId`、iOS `Bundle Identifier` 与 Capacitor `appId` 均为 **`com.f1shyu.dpfe`**，显示名为 DPFE。这个标识不是服务器地址。Android 的文件共享授权标识由 `${applicationId}.fileprovider` 生成，即 `com.f1shyu.dpfe.fileprovider`。旧测试版和本版不能互相覆盖，请先同步原账号进度，再在新版登录。上架前在两个开发者平台确认标识可注册；换标识会被系统视为另一个应用，不会覆盖旧包或继承其登录状态。

App 使用 Capacitor 8 加载本地 `dist/`，不把远端网页放入带原生权限的 WebView。沿用同一套 React UI、题型、导入和判分逻辑。后端仍是独立的 FastAPI 服务，构建和同步命令不部署服务，也不提供离线题包。

## 连接服务器

- App 默认连接 `https://exam.f1shyu.com`；浏览器默认同源，继续使用 `sid` Cookie。**站点必须先具备本版本的 Token 路由和跨域支持**。只运行旧版后端时，App 可能无法加载首页或登录，重装客户端不能解决。
- 首次进入默认显示登录、注册，允许公开练习时可以选择「以游客身份使用」。如需连接私有站，展开登录页或连接失败页的「使用自建服务器」，也可在「我的 → 服务器地址」中输入可信的 HTTPS 根地址，例如 `https://study.example.org`，点「检查并保存」。不填 `/api` 或子路径。可先点「恢复默认地址」，再检查保存。探测 `GET /api/health` 不带授权信息，要求成功响应且 JSON 中 `ok` 为 `true`，不会跟随重定向。原生与跨站连接要求返回 `version`、`api_version >= 1` 和 `token_auth: true`。不兼容时停留在服务器选择页，不发送密码。可设 `DPFE_MIN_CLIENT_VERSION` 提示升级，允许关闭；无网络时仍可使用已缓存的练习。
- App 不接受 HTTP，不放开 Android 明文流量或 iOS ATS。证书必须被设备信任，手机的 `localhost` 不指向开发电脑。站点反向代理需原样转发 `Host`、`Origin`、`Authorization`、`X-Study`、`X-Study-Client` 和 `OPTIONS`，支持 `GET/POST/DELETE` 与流式响应，不要额外开启带凭据的通配 CORS。后端只对不携带 Cookie 的令牌请求及健康探测提供跨站访问。
- 站点地址保存在 Preferences（Web 为 localStorage）。原生使用 `@aparajita/capacitor-secure-storage`：支持 Capacitor 8 和 Swift Package Manager，iOS 存在仅限本设备、解锁可用的 Keychain，不同步 iCloud；Android 使用 Keystore 密钥加密。浏览器手动切到异源时仅用该标签页的 sessionStorage，不调用插件的明文 Web 存储。切换站点不迁移凭据或进度；如需撤销原站会话，切换前先退出登录。
- `POST /api/auth/token/{login,register,demo,refresh,logout}`：登录、注册沿用原字段；刷新和退出提交 `refresh_token`。Access 有效 15 分钟，Refresh 单次轮换，最长自登录起 60 天。并发请求共享一次刷新，401 只重试一次；网络失败、超时或临时服务器异常不会清除令牌，服务器明确拒绝刷新或重试仍返回 401 时才需重新登录。修改密码、停用、变更角色或恢复备份也会撤销相关会话。

## 离线练习

在本版本联网打开过的题库会自动保存在 IndexedDB，不自动下载全部题库，不设时间过期。原生 App 离线重启时按服务器和安全存储中的账号恢复题库、已同步进度与本机待同步记录。点击「离线」可重试连接；联网后自动尝试同步，遇到进度冲突仍由你选择保留的版本。游客进度只保存在本机，登录后按原规则合并。

Web 生产版在 HTTPS 或 localhost 通过 Service Worker 缓存静态界面，不代理 API。首次联网加载并完成静态缓存后可断网刷新原标签页；Cookie 账号只在已验证过该账号的标签页内恢复，关闭标签后需重新联网确认身份。清除应用数据、卸载、系统回收存储、主动退出账号或切换站点可能移除缓存。联网确认收回权限或题库已改版后，不再使用旧版题目。AI、导入、管理、在线时长和排行榜等仍需网络，Web 不预下载 Java 编译器。

## 通用构建

用 Node.js 24 和 npm，在仓库根目录执行。已入库 `android/` 和 `ios/`，不要重复 `cap init` 或 `cap add`。

```sh
npm ci
npm run build
npx cap sync
```

后两步可用 `npm run mobile:sync` 代替。每次更改前端、插件或 Capacitor 配置后都要同步；只改某一平台时也可构建后运行 `npx cap sync android` 或 `npx cap sync ios`。不要直接编辑自动复制的 `public` 或 `capacitor.config.json`。

仅当品牌图标更改时运行 `npm run mobile:assets`。脚本从 `public/icon.svg` 读取标记和底色 `#171717`，用 `@capacitor/assets` 生成双端图标、Android adaptive icon 和深浅启动图。检查原生资源差异并重新同步。启动图在 React 首帧后隐藏，不等待远端接口长期响应。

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

Debug 签名仅供测试。发布前在 Android Studio 中用 Generate Signed Bundle / APK 创建签名 AAB，安全保管上传密钥、别名和密码，递增 `versionCode`。签名不一致时不能覆盖安装，卸载会清除本机记录，请先确认同步状态。

## iOS：GitHub Actions 云编译

[DPFE iOS 工作流](https://github.com/fishyu-yu/DPFE/actions/workflows/ios.yml) 在 macOS 26 上编译真机 Release。推送移动端分支或主分支的相关代码可触发；工作流合入默认分支后也可在 Actions 中选 Run workflow。成功时从该次运行的 Artifacts 下载 `DPFE-v0.1.2-unsigned.ipa`（保留 3 天）。下载后可对照运行摘要中的 SHA-256。

工作流不读取 Apple 签名密钥，不上传 TestFlight。未签名 IPA 需要自行签名后才能安装到 iPhone。需要正式分发时使用下面的 Xcode 归档流程。用户可见版本为 v0.1.2，Android、iOS 与 npm 均为 0.1.2，构建号为 4。默认每次更新只递增补丁号。

## iOS：借用 Mac 与 TestFlight

1. 在可信 Mac 上安装 Node.js 24 和 Xcode 26 或兼容的新版本，打开一次 Xcode 完成组件安装。检出同一版本，运行通用构建命令。工程最低 iOS 15，插件由 Swift Package Manager 管理，不需要 CocoaPods。
2. `npx cap open ios` 或在 Xcode 打开 `ios/App/App.xcodeproj`。等待依赖解析完成，选 App target，核对 Signing & Capabilities 中的 Team、自动签名和 `com.f1shyu.dpfe`。先在模拟器编译，再连接信任此 Mac 的真机运行，验证权限和系统交互。
3. TestFlight 需要加入 Apple Developer Program 和拥有 App Store Connect 权限。在开发者后台登记显式 Bundle ID，创建对应 App 记录，填写版本、隐私政策和数据收集说明。递增 Build，选通用 iOS 设备，Product → Archive；在 Organizer 中 Validate App，再 Distribute App → App Store Connect → Upload。
4. 等构建处理完成，按实际情况回答出口合规问题，配置内部测试组。邀请外部测试者前填写 Beta 审核资料并等待审核。借用设备优先使用受限团队权限，完成后按组织流程移除临时凭据和本地副本。

不要提交 `.env`、keystore、签名密码、`local.properties`、证书、私钥、描述文件或 App Store Connect API Key。签名文件保存在仓库外，CI 使用受保护的密钥存储。提交原生工程前复查 Git 暂存清单。

## 权限、数据与真机验收

- Android 按需申请相机权限。相册使用系统 Photo Picker，旧设备可回退到系统文件选择器，仅授予所选内容的访问权，不申请全库读取或写入权限。iOS 在 `Info.plist` 声明中文用途，允许选择部分照片。普通导入沿用文件选择，不需要管理全部文件权限。
- 题库导入页先勾选「AI 识别」，选择拍照或相册。确认后图片交给当前站点及配置的视觉模型，沿用 3 MB 限制；在「导入记录」中选择「加入预览」后再核对、保存，不自动写入相册。系统回收后台 App 后返回相机可能需要重选。题库分享包含站点与分享码，不含笔记；成绩分享不含答案或分享码。
- 「设置 → 删除账号」要求当前密码，调用 `DELETE /api/account`。删除账号及个人配置、学习记录、加入关系、用量、排名、相关邮箱记录、导入任务与预览和全部登录会话；移除本机对应的待同步数据，匿名化审计署名。最后一名可用管理员须先指定继任者。自建题库保留，解除作者关联，不增加可见性，不更改分享码或他人加入关系；如不想保留，请先单独删除题库。已有加密备份按原规则轮换，恢复旧快照可能恢复已删数据，运营者需再处理删除请求。其他设备本地副本和已发给第三方的数据不能远程保证清除。
- `#/privacy` 包含完整的本地隐私说明。公开链接 https://agreement.f1shyu.com/ 目前仅为占位，提交前必须先上线对应正文，并由运营者复核。`ios/App/App/PrivacyInfo.xcprivacy` 声明无追踪、功能性账号与学习内容等数据，以及 Preferences 的 `CA92.1` 和 Filesystem 的 `C617.1`。发布前需对照实际站点、视觉模型、第三方 SDK 和 Xcode 隐私报告复核，同时填写商店隐私表单。
- Windows 可构建 APK、检查静态配置和同步 iOS，不能验证 Xcode 编译、签名或 TestFlight。**Java Wasm 在 iOS WKWebView 和 Android WebView 均未真机实测**；Chrome 中的 Java 测试不等同于移动 WebView。旧版 WebView 对 Worker、流式解码、动态视口和 CSS 的支持需实测。

真机逐项检查：冷启动无白闪、横竖屏安全区、切换深色模式、首次登录和重启、断网换站、拍题和拒绝权限、导入文档、分享与外链、正确/错误震动、AI 与填空键盘、模考倒计时、Android 返回确认与首页两次返回退出。使用一次性测试账号验证删除后所有设备失效，不要对正式账号或生产站运行自动化测试。
