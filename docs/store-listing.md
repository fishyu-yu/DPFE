# DPFE v0.1.21 · 商店资料草案

本版通过 GitHub Releases 提供正式签名的 Android APK。商店资料仅供提交前复核，未向商店提交。版本 0.1.21（23），主应用 `com.f1shyu.dpfe`。支持与隐私请求：support@f1shyu.com；滥用投诉：abuse@f1shyu.com；站点专用联系：`Connect_DPFE`。[隐私政策](https://dpfe-agreement.f1shyu.com/#privacy) · [服务条款](https://dpfe-agreement.f1shyu.com/#terms) · [账号删除说明](https://dpfe-agreement.f1shyu.com/#delete)。送审前核实 HTTPS 证书、无需登录访问、[应用内政策](../src/AccountPrivacy.tsx) 与在线内容的一致性，并验证账号删除申请邮箱可用。

## 简体中文

- 名称：DPFE 期末刷题
- 副标题：自建题库，离线练习与错题复习
- 短简介：把讲义、试卷和考证资料整理成题库，按章节练习、重刷错题或限时模考。可连接自己的服务器。
- 关键词：期末,考证,刷题,题库,错题本,模考,自托管,笔记,复习,考试倒计时

把老师发的讲义、往年试卷或自己的考证笔记变成练习。粘贴题目，或导入 Word、表格和文字 PDF，核对预览后再保存。按章节顺序做、随机抽题，或者只练上次做错的题。

下载自建题库后可离线练习。模考取题和交卷需联网。登录同一站点后，恢复联网会尝试同步进度；两台设备的记录有冲突时，可以比较后决定保留哪一份。设定目标和考试日期，用本机提醒或桌面组件查看复习计划。

可以使用官方站，也能连接兼容的 HTTPS 自建站。公开练习是否开放由站点决定。常规练习不需要 AI。拍题识别、解析和答疑需要联网及可用的模型服务，可能产生服务费用；AI 生成内容仅供参考。服务器通知仅限已配置的官方站及兼容安装包，需主动开启。系统权限和桌面角标因设备而异。

## English

- Name: DPFE Exam Practice
- Subtitle: Self-hosted study & review
- Short description: Build study sets, practice offline and revisit mistakes before exams.
- Keywords: finals,certification,quiz,revision,practice,offline,notes,mistakes,self-hosted,study

Turn course handouts, past papers and certification notes into practice sets. Paste questions or import Word files, spreadsheets and text-based PDFs. Review the results before saving, practice by chapter, shuffle questions or focus on mistakes.

Download a user-created set to practice offline. Loading and submitting a timed mock exam requires a connection. Progress syncs to your chosen site when you reconnect. Compare conflicting attempts before deciding which to keep. Set local reminders and see your goal, review count and next exam on a home screen widget.

Use the official site or a compatible self-hosted HTTPS server. Guest access depends on site policy. Standard practice does not require AI. Photo recognition and AI assistance require an internet connection and a configured provider. Fees may apply. Check AI-generated answers before relying on them. Server notifications require a supported official build and opt-in. Badge support varies by device.

## 截图和商店图形计划

以下是建议制作尺寸与数量，不是对所有设备的强制要求。以提交当日 [App Store Connect 截图规格](https://developer.apple.com/help/app-store-connect/reference/screenshot-specifications/) 和 [Google Play 预览资源规范](https://support.google.com/googleplay/android-developer/answer/9866151) 为准。

| 目标 | 计划数量与尺寸（像素） | 格式与内容 |
| --- | --- | --- |
| iPhone 6.9 英寸 | 6 张，1320 × 2868 | 竖屏，PNG 或 JPEG，无透明通道 |
| iPad 13 英寸 | 6 张，2064 × 2752 | 本工程支持 iPad，使用实际平板布局，不能拉伸手机图 |
| Android 手机 | 6 张，1080 × 1920 | 竖屏 9:16，无透明通道；另备 512 × 512 图标和 1024 × 500 特色图 |
| Android 平板 | 7 英寸、10 英寸各 4 张；建议 1200 × 1920、1600 × 2560 | 按实际分发设备选择，展示平板界面 |

手机与 iPad 每套 6 张：①首页目标和倒计时；②题库列表与下载大小；③章节练习或模考答题；④错题回看与笔记；⑤分享导入预览；⑥设置中的本机提醒、自建站或组件效果。平板四图选前四项。截图使用有授权的演示素材，开飞行模式前先下载，关闭真实姓名、分享码、聊天消息、邮件、密钥和系统通知。不同语言分别截取，不虚构英文版界面。

[home.png](home.png) 和 [practice.png](practice.png) 是 1340 × 960 桌面 Web 参考；[mobile.png](mobile.png) 是 375 × 982 的浏览器长图；[study-online.png](study-online.png) 为 390 × 844，[study-chat.png](study-chat.png) 为 780 × 1688。这五张仅用于选景或帮助页，不能当作本版原生商店截图。以上计划图全部重截；组件、权限、角标、分享接收和断网界面尤其需要真机核对。

## 隐私问卷草案

按官方发布包的全部可选功能保守填写。选择自建站的数据由所选运营者处理；官方站不复制自建站题库。商店表单关注数据是否离开设备、开发者或服务商是否留存，不能仅凭是否写入本地数据库判断。正式提交以实际托管、代理、SMTP、模型与 SDK 合同和日志策略为准。

### Apple App Privacy

收集数据：是。用于跟踪：否；未接入广告归因、数据经纪或跨 App 画像。声明的各项均用于 App 功能（含认证、安全和审核），与账号关联按“是”处理，不承诺匿名化；若实际将汇总数据用于产品分析，另复核 Analytics 用途。对照 [主应用清单](../ios/App/App/PrivacyInfo.xcprivacy)。

| 表单项目 | 答案与依据 |
| --- | --- |
| 联系信息 | 邮箱：是，注册、验证码。真实姓名、电话、住址：无专门字段；用户名按用户 ID，支持邮箱收到的额外个人资料在上线前复核。 |
| 标识符 | 用户 ID：是；设备 ID：是，启用官方推送的随机安装 ID、令牌。不是广告 ID。 |
| 用户内容 | 照片或视频：是，仅选图/拍题图片；电子邮件或短信类消息：是，聊天、举报快照；其他用户内容：是，导入文档、题目、答题、笔记、草稿和 AI 对话。无录音和游戏内容。支持工单如另建系统，重新核对客户支持数据。 |
| 使用数据 | 产品交互：是，练习进度、时长、排行、功能用量。无广告数据。 |
| 诊断 | 其他诊断：是，站点记录操作与异常摘要；无独立崩溃或性能报告 SDK。 |
| 其他类别 | 不主动采集健康、金融、精确或粗略定位、联系人、浏览及搜索历史、购买、敏感生物特征或环境扫描数据；应用不接收面容和指纹原始数据。未将 IP 用于定位。若运营者启用其他处理须重评。 |

Required Reason API：主程序 UserDefaults `CA92.1`、同组共享 `1C8F.1`，文件时间戳 `C617.1`；Widget 的共享偏好用 `1C8F.1`。分享扩展仅暂存，不在扩展内联网。发布归档后用 Xcode 隐私报告检查所有 SPM 依赖与扩展声明。

### Google Play Data Safety

收集或共享：是。原生客户端只接受 HTTPS 站点；发布前还要核实官方模型、邮件与托管传输链路，再确认“传输中加密”。账号可在应用内删除；站外删除申请说明和邮件受理流程核实前，不能勾选“已提供有效网址”。账号创建方式为用户名和密码，注册可使用邮箱验证码；无社交登录。没有独立安全审查认证的依据，不勾选。

| 数据类型 | 是否收集、可选性和目的 | 第三方处理 |
| --- | --- | --- |
| 个人信息：用户 ID、电子邮箱 | 是。账号模式需 ID，自助注册需邮箱；公开游客可不注册。用于账号管理、身份验证与防滥用。 | 邮件服务商处理验证码邮件；核实处理协议。 |
| 消息：其他应用内消息 | 是，可选；弹幕及举报证据，用于交流和安全审核。 | 发给其他用户的内容由用户主动发起；举报由所选站点管理员查看。 |
| 照片和视频：照片；文件与文档 | 是，可选；导入、解析、拍题。无视频和音频采集。 | 站点解析，开启 AI 时可能发给模型商。 |
| 应用活动：应用互动、其他用户生成内容 | 是，练习、作答、使用时长、笔记、错题、导入与对话；账号同步用于核心功能，AI 和公开分享可选。 | AI 请求按实际模型商核实共享；公开题库和系统分享由用户发起。 |
| 应用信息和性能：诊断 | 是，操作、接口状态和异常摘要，用于功能、反滥用和故障处理。无专门崩溃采集。 | 检查托管和日志服务的实际保留。 |
| 设备或其他 ID | 是，官方推送使用安装标识与令牌。Firebase SDK 初始化及连接元数据以最终构建为准。 | Apple APNs / Android FCM；仅 Android 表单填 Android 实际 SDK。 |
| 其他 | 无广告标识、定位权限、通讯录、交易付款、健康、日历、短信读取、网页历史和设备指纹采集功能。生物验证结果仅本地使用。 | 不用于广告或营销。 |

持久保存的账号、学习数据、举报、审计和设备绑定不能标为“仅瞬时处理”。照片和原始文件在导入记录中暂存，保存后随题库长期保留，获准练习者可以下载，不能整体勾选瞬时。对模型商可见的消息、用户内容、文件或照片如不能确认符合服务提供商或用户发起例外，按“共享：是”申报。不要在无依据时将所有 SDK 统一填为“不共享”。

## 审核备注草案 / Review notes

- 测试账号由运营者单独提供。请在 App Store Connect → App Review Information → Sign-in Information、Play Console → App access 的受限字段填写，不放进代码、PR 或此文档。准备可长期访问的非管理员账号、样例题库和专用可删除账号，关闭会阻断审核的二次验证。不要使用真实成员资料。
- 官方入口 `https://exam.f1shyu.com`。先核实服务器已提供 `api_version >= 1` 和令牌能力，再送审。登录下方可选择游客（若站点开放）；自建站入口只在主动展开后显示，填写信任的 HTTPS 根地址。自建站不依赖官方推送。
- 题库 → 下载到本机 → 飞行模式练习 → 恢复网络；设置 → 学习提醒；设置 → 聊天弹幕 → 普通练习 → 最近弹幕 → 举报或拉黑；设置 → 聊天黑名单 → 解除。审核处置由运营人员在管理后台完成。站点需安排实际值守、违规内容过滤与申诉处理，不能把举报按钮本身当成审核保证。
- 删除入口：设置 → 账号与数据 → 删除账号，输入当前密码确认。删除用户资料与进度，保留已解绑的题库、原件及原共享范围，历史备份按规则轮换。共享前请先移除不希望保留的题库。

**English**: Sign-in credentials will be provided privately in the review console. Use the official server for review. Custom HTTPS servers are optional and operated independently. Open a question set and download it for offline practice. Reports and blocking are available in recent chat history. To delete the supplied disposable account, go to Settings → Account and Data → Delete Account and confirm with its password. Existing shared sets remain detached from the account. No purchase is required.
