# DPPFFE · 期末刷题

**Whale Network Inc.** · Doing Practice Problems For Final Exams

一套给三四个同学自托管的复习工具。打开手机，点底部「刷题」就从上次那道题继续。无需每次重选课程，也不必先买 AI 服务。题库可共享，作答、笔记、收藏和对话各自独立。

![DPPFFE 首页，含示例练习数据](docs/home.png)

[手机刷题预览（浏览器模拟）](docs/mobile.png) · [桌面答题卡](docs/practice.png) · [CI 运行记录](https://github.com/fishyu-yu/DPPFFE/actions/workflows/ci.yml) · [第三方授权](NOTICE.md)

## 快速部署

依赖 Docker Engine 与 Docker Compose v2（使用 BuildKit）。**小服务器优先用预构建包**：从成功的 GitHub Actions 运行中下载 `dppffe-lite`，解压外层 ZIP 再解开 `dppffe-lite.tar.gz`。其中的 `.env` 只含空白或示例配置，`BUILD_TARGET=prebuilt`，服务器不需要编译 React。若更新应用，请先保留原来的 `.env`，不要被新包覆盖。

在包目录中运行以下命令。本机试用无需密钥；正式使用前先按下方「管理后台」设置管理员和邀请码。

```sh
docker compose up -d --build --wait
```

或者直接使用源码（构建阶段需要额外内存）：

```sh
git clone https://github.com/fishyu-yu/DPPFFE.git
cd DPPFFE
cp .env.example .env
docker compose up -d --build --wait
```

打开 <http://127.0.0.1:8010>。默认只监听本机。启动后只有一个 Python 服务，静态页面由 FastAPI 提供，SQLite 使用 WAL；无需其他数据库、Redis、GPU 或常驻 Node.js。1 核 1 GB 是轻量运行目标，不是压测保证。复杂 PDF 可能瞬间占用较大内存，尽量按章拆分。

### 手机上怎么用

- **同一可信 Wi-Fi 临时体验**：在 `.env` 里将 `BIND_IP` 改为主机的局域网地址，重新执行 `docker compose up -d`。手机访问 `http://主机局域网地址:8010`。不要通过明文 HTTP 输入真实密钥或重要密码。
- **校外、宿舍长期使用**：保持 `BIND_IP=127.0.0.1`，用已有反向代理将独立域名的根路径指向 `127.0.0.1:8010`，开启 HTTPS。设置随机的 `INVITE_CODE` 和 `COOKIE_SECURE=1` 后再对外提供访问。不要把默认体验配置直接暴露在公网。手机浏览器可将页面添加到主屏幕，使用时仍需要网络。
- Nginx 示例（放在已配置证书的 server 内；路径要包含站点根目录）：

```nginx
location / {
    proxy_pass http://127.0.0.1:8010;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_buffering off;
    proxy_read_timeout 120s;
    client_max_body_size 52m;  # 管理员恢复加密备份；普通题库仍限制 8 MB
}
```

## 管理后台

先设置管理员，再开放给同学。**没有通用默认密码，首个注册者也不会自动成为管理员**。

1. 在服务器部署目录的 `.env` 中设置 `ADMIN_USER`（默认 `admin`）和 `ADMIN_PASSWORD`（12–128 位，建议密码管理器随机生成）。同时设置 `INVITE_CODE`，阻止未邀请的访客使用。
2. 执行 `docker compose up -d --build --wait`。应用启动时仅在没有管理员的数据库里创建账号；同名账号已存在会停止启动，请改用新名字，不会自动提升普通用户权限。
3. 访问 `/#/login`，登录后点「设置 → 管理后台」，或直接访问 `/admin`（自动转至 `/#/admin`）。确认可登录后可从环境文件移除初始化密码并重新创建容器。重新部署不会覆盖已有管理员密码。
4. 登录后从下表选择管理功能。管理接口逐项校验服务端会话和角色，普通用户即使知道网址也不能访问。

| 页面 | 用法 |
| --- | --- |
| 概览 | 正式用户、近 7 天活跃人数、题目数、练习和 AI 次数。答题数按客户端同步的记录估算，不用作正式考试成绩。 |
| 成员 | 新增、重置密码、调整角色、停用或恢复普通用户。重置或角色变更撤销旧会话。管理员不能操作自身角色；临时密码登录后须设置新密码并重新登录。 |
| 题库 | 管理全站课程（包括非公开课程和内置样例）。支持编辑、导入、按课导出 JSON、暂停和恢复共享。自建课程可撤销全部加入记录、下架并轮换分享码；暂停共享不影响原作者。管理员有权查看题库，不会在后台看到个人练习内容、笔记或对话。 |
| 站点设置 | 开关注册与站点 AI、调整每日额度，设置站点名称、描述、公告和小型 PNG/JPEG Logo（编码后不超过 96 KB）。可保存并测试全局 AI，密钥不回显。 |
| 备份恢复 | 下载加密快照，按下文步骤恢复。仅在受信的 HTTPS 连接上执行。 |
| 日志 | 查看登录、管理操作、AI 调用和异常状态，不记录密码、接口密钥、提问或答题正文；可清理 30 天以前的条目。 |

**3–4 人的推荐设置**：在「成员」生成邀请码（仅显示一次；后台生成码优先于环境变量，重新生成后旧码失效），设置注册上限 4（含管理员、停用账号，0 表示不限，管理员可手动新增）。同学加入后可在「站点设置」关闭注册。关闭注册或生成新邀请码会结束访客会话，不影响正式成员。站点设置保存在数据卷中。

## 如何使用

1. **试刷**：无邀请码时，首访直接生成体验账号，有三门示例课和模拟学习记录。点击「继续刷题」，单选、判断点一下即判分。多选需要全部选对；填空支持用 `|` 提供多个可接受答案。主观题先写思路，再对照参考答案自评。桌面可按数字 1–8 选项、左右键翻题，Ctrl/⌘ + K 搜索。
2. **建立正式账号**：「我的 / 设置 → 登录 / 注册」。体验账号注册后保留自建题库，重置示例进度、笔记和聊天；直接登录其他账号不会把历史合并过去。启用邀请码后不再自动开放体验。没有找回密码邮件，请妥善保管密码。
3. **练习**：课程行右侧按钮直接开始或续刷；点击课程名称选择章节、题型、顺序、随机、背题、错题、收藏或考试。每门课保留一轮进度。模拟考试可设时长、数量、分值；到时在打开的练习页交卷，关闭后再打开按原截止时间结算。不适用于正式考试或防作弊场景：客户端持有答案，主观题不自动计分。
4. **复习**：答错或标记没掌握会进入错题本，重练答对后移出。首次正确率不随重练改变；掌握率按已答题的最近结果统计。每日计数与 API 用量按 UTC+8 切日。进度自动保存，切换设备前等保存完成，同一账号不要同时在两台设备修改；若版本冲突，刷新以服务器为准。
5. **一起用**：导入后点分享图标复制分享码，其他人从「课程 → 加入课程」进入；分享码等同于阅读权限，不要公开。创建者可编辑、删除或将课程发布到本站广场。编辑会让已开始的练习轮次需要重开。站内广场不是互联网搜索服务。

## 题库导入

在「课程 → 导入题库」直接粘贴，或选择 UTF-8 TXT / MD、文字 PDF、DOCX、XLSX、JSON。导入前可检查预览、修正答案、删除或手动加题；最后点「保存题库」。暂存预览未保存时不要离开页面。服务端只存题库数据，不长期保存原始文件。

```text
第一章 线性结构
1. 栈遵循哪种规则？
A. 先进先出
B. 后进先出
解析：最后入栈的元素先出栈。

2. 【判断题】队列通常先进先出。

参考答案：
1.B 2.正确
```

- 题号用 `1.`、`1、` 或 `第1题`，选项从 `A.` 起按顺序排。答案可紧跟题目写 `答案：B`，也可按题号放末尾。多选写 `AC`，判断写 `正确/错误`。复杂排版、章节重新编号、公式和多栏材料务必校对。行内公式写 `$x^2$`，独立公式写 `$$...$$`，代码用 Markdown 围栏。
- XLSX 取活动表，首行用 `题目 | 题型 | A | B | C | D | 答案 | 解析 | 章节`。JSON 接受对象数组，单项示例：`{"stem":"1+1=?","kind":"单选题","options":["1","2"],"answer":"B"}`。
- 8 MB/文件、常规导入 500 题/批、JSON 最多 1500 题、1500 题/课；PDF 最多 100 页。纯扫描件没有本地 OCR；可将单页裁成 JPG / PNG（3 MB 内），勾选「AI 识别」并使用支持视觉输入的模型。AI 识别文档每批不超过 38,000 字符。只上传信任且有权处理的资料。

## AI 可选

使用兼容 `POST /chat/completions`、`Authorization: Bearer`、SSE `data: ...` 和 `[DONE]` 的接口。Base URL 填至版本路径，不要重复填 `/chat/completions`。只允许管理员明确列出的 HTTPS 域名，不跟随重定向。没有密钥时仍可使用原题库、练习、考试和错题本。

- **个人接口**：进入「设置」，填地址、模型 ID 和密钥，保存后点「测试已存连接」。个人配置优先于站点配置，API Key 用 Fernet 加密存储；文件 `/data/key` 必须与数据库一起保护，不能公开。配置测试会实际请求一次模型。
- **共用接口**：在「管理后台 → 站点设置 → 全局 AI」保存地址、模型、密钥，开启「允许成员使用站点 AI」。后台配置优先；清除后回退到环境配置。也可在 `.env` 设 `AI_BASE`、`AI_KEY` 和 `AI_MODEL`，仅注册账号可用。配置共享密钥前必须限制注册，勿将密钥提交到 Git。
- **调用范围**：默认导入在本站处理。勾选 AI 识别后发送相应的文档文本或图片；点「AI 补充缺项」逐题请求，可中止后续题。保留原答案，标明 AI 生成的答案。个人自动补全默认关闭，可在设置启用。自动补全和批量任务依赖浏览器页面，关闭页面可能中断。
- **答疑**：单题面板与独立问答使用同一组件。题目、草稿和最近对话会传给选定的服务商。未提交时不传参考答案和解析，要求模型只提示，不能保证模型绝不剧透或答错。AI 内容仅供复核。

| 环境变量 | 默认值与说明 |
| --- | --- |
| `BIND_IP` / `PORT` | `127.0.0.1` / `8010`，宿主机监听地址 |
| `BUILD_TARGET` | `full` 编译源码；`prebuilt` 使用已有 `dist`，需 BuildKit |
| `VOLUME_NAME` | `dppffe-study`，同一实例更新时不要改；不同实例应不同 |
| `ADMIN_USER` / `ADMIN_PASSWORD` | 首次初始化管理员，密码留空不创建 |
| `INVITE_CODE` | 空表示开放注册和体验，非空时注册须填写邀请码 |
| `COOKIE_SECURE` | `0`；只通过 HTTPS 访问时使用 `1` |
| `AI_HOSTS` | 允许的 API 域名，英文逗号分隔，无协议或路径，见 `.env.example` |
| `AI_BASE` / `AI_MODEL` / `AI_KEY` | 站点共用接口，可全部留空 |
| `DAILY_LIMIT` | 每账号每天 60 次，含测试与失败请求；不是金额限制 |

## 更新与备份

源码部署先 `git pull --ff-only`，预构建部署替换程序文件并保留原 `.env`。再次执行 `docker compose up -d --build --wait`。检查 `docker compose ps` 和 `docker compose logs --tail=60`，健康端点为 `/api/health`。不要同时运行两个实例写同一 SQLite 卷。

**在线快照**：在「管理后台 → 备份恢复」点击「创建加密备份」，下载 `.dppffe` 文件。服务器在 `/data/backups` 保留最近 5 份手动备份和 3 份恢复前快照。快照不带站点密钥、环境变量或登录会话。请另行安全保管 `/data/key` 和 `.env`，不要只下载快照。数据库或加密包超过 48 MiB 请使用下方的离线卷备份。临时空间按需使用，反向代理须允许 52 MiB 请求。

**恢复**：确认有备份时的管理员登录凭据，安排无人写入的时段。选择同站点、同数据库结构的快照，输入当前管理员密码和「恢复数据库」。系统先验证密钥、文件完整性、表结构与管理员，再备份当前库并事务替换数据。账号、权限、密码、题库、站点配置及学习记录都会回到备份时的状态，所有会话失效。跨版本迁移不要混用新旧结构快照，优先使用原版本和原卷备份。

**离线卷备份**（在部署目录执行，PowerShell 或 POSIX shell）：

```sh
docker compose stop dppffe
mkdir backup
docker compose cp dppffe:/data/. ./backup
docker compose start dppffe
```

备份目录包含数据库、可能的 WAL 文件及密钥，请加密保管。恢复时先停止服务并保留原卷，改用新 `VOLUME_NAME`，运行 `docker compose create --force-recreate`，再运行 `docker compose run --rm --no-deps --user 0 -v "${PWD}/backup:/restore:ro" dppffe sh -c 'cp -a /restore/. /data/ && chown -R 10001:10001 /data'`，最后 `docker compose up -d --wait`。不要用 `down -v` 更新，避免删除学习数据。

## 本地开发和 CI

Python 3.12，Node.js 24，推荐独立虚拟环境。先安装后端依赖 `python -m pip install -r requirements.lock`，再 `npm ci` 和 `npm run build`。运行 `python -m uvicorn backend.main:app --port 8010`，同一地址可访问网页与 API。开发前端时可另开 `npm run dev`，Vite 自动代理 `/api`。本地数据写到 `data/`，也可用 `DATA_DIR` 覆盖。

- `python -m unittest discover -s tests -v`：账号、隔离、分享、文档解析、版本冲突与模拟 AI 流，不使用真密钥。
- `npm run build`：严格 TypeScript 检查和 Vite 生产构建。
- `npm test`：如需运行后台端到端测试，在隔离测试库首次启动时设置临时 `ADMIN_PASSWORD`，测试进程设置相同的 `TEST_ADMIN_PASSWORD`（用户名 `admin`）。测试会写入测试成员、备份和额度设置；未提供时仅跳过这条管理员浏览器用例。服务开启、默认体验配置下运行 Playwright。Windows 使用已安装的 Chrome；Linux 先执行 `npx playwright install --with-deps chromium`。用 `TEST_URL` 指向独立测试实例。不要在正式站点执行测试。
- [GitHub Actions](.github/workflows/ci.yml) 对推送和 PR 执行格式、类型、API、真实容器和移动浏览器检查，再验证精简部署包。不会自动发布到生产服务器。

## 许可

[GPL-3.0](LICENSE) · [第三方声明](NOTICE.md) · Whale Network Inc.
