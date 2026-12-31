# EdgeOne 双通道部署

一体化是默认值。**不迁移就不需要任何新变量、DNS 记录或覆盖文件。** 源码 `full`、精简包 `prebuilt` 仍用原 `docker compose up -d --build --wait`、`dist` 和原更新器。`npm run build:edgeone` 在另一个目录构建，不替换 `dist`。两种方式可分别构建，但一个生产数据卷只运行一个后端。

## 域名怎么选

以已有站点迁移为例，按自己的域名替换：

|地址|去向|
|---|---|
|`https://web.example.org`|新建 Web 子域，CNAME 绑定 EdgeOne Pages / Makers，提供静态页面、Worker 和资源|
|`https://exam.example.org/api/...`|原有站名和证书不变，继续访问 VPS；旧 App 的 Token、Web 的 Cookie、上传和流都直达原 API|
|旧站 `/`、`/index.html`、`/admin[/]`、`/agreement[/]`|显式切换后才 302 到新 Web；地址栏会变，API 不重定向。其他静态路径 404|

官方 App 的默认 API 主机是 `exam.f1shyu.com`。保留它指向原 VPS；若选 `web.f1shyu.com` 做前端，只给 `web` 新增记录。不要把 `exam` 整个改到静态托管。**想让地址栏仍为原网址**，请继续用一体化，或使用末尾的同源分流方案。

## 从安装脚本接入

后端模式可由统一命令全自动准备：

```sh
sh scripts/install.sh --mode backend --frontend-origin https://web.example.org
```

脚本会生成 `BUILD_TARGET=service`、本机端口、独立数据卷、Secure Cookie、精确来源白名单和 `WEB_FRONTEND_ORIGIN`，启动容器并检查健康接口。它不会替你修改 DNS、申请证书或登录 EdgeOne；完成 HTTPS API 后，把脚本最后打印的 `VITE_API_BASE_URL` 和 `WEB_FRONTEND_ORIGIN` 填入下面的 EdgeOne 项目。若使用同一域名的旧 App，继续保留该 API 域名指向 JP2。

## 1. 构建和绑定前端

在控制台导入 Git 仓库根，生产分支 `main`，确认 [edgeone.json](../edgeone.json) 的 Node `24.11.0`、安装 `npm ci`、构建 `npm run build:edgeone`、输出 `.build/edgeone-split/site`。请移除控制台遗留的旧构建/输出覆盖值。不要设置全站 `index.html` 回退。生产环境仅填以下公开地址：

```dotenv
WEB_FRONTEND_ORIGIN=https://web.example.org
VITE_API_BASE_URL=https://exam.example.org
```

两个地址必须为同一可注册域下的不同 HTTPS 主机，小写，不含 `/api`、尾斜线、默认端口或凭据。先在自有测试子域和隔离 API 演练；预览不继承生产变量。未设变量将构建失败；平台临时域名与指定前端不符时网页不会启动应用或注册 Worker。此限制不替代后端鉴权。不要在平台填入后端 `.env`、AI Key、管理员密码或回源密钥。

绑定自定义域名、按控制台值添加 DNS、启用 HTTPS。核对 `https://web.example.org/dpfe-deployment.json` 中的 `web`、`api` 和 `version`。未切后端前，前端可能还没有跨域权限，先不要引导用户过去。

**本地直传时将两个变量只设置在当前 shell（PowerShell 使用 `$env:...`），不要写入普通 Vite `.env` 或永久导出到 shell，以免影响普通构建。执行：

```sh
export WEB_FRONTEND_ORIGIN=https://web.example.org
export VITE_API_BASE_URL=https://exam.example.org
npm ci
npm run build:edgeone
npm run check:edgeone
unset WEB_FRONTEND_ORIGIN VITE_API_BASE_URL
```

`.build/dpfe-edgeone-split.zip` 是已构建项目，解压到空目录后检查根 `edgeone.json` 指向 `site`。只公开 `site/`，不要把 ZIP 根当作静态网站。直传项目可在解压目录按 [Makers CLI](https://pages.edgeone.ai/document/makers-cli-deploy) 运行 `makers build`、`makers login`，核对工作区、项目和环境后用 `makers deploy -n <项目名> -e production`；不要上传源码根目录。已编译地址无法用平台环境变量改写。

可选：在 GitHub 仓库 **Variables** 同时设置 `DPFE_WEB_FRONTEND_ORIGIN`、`DPFE_API_ORIGIN` 后，正式 Release 会额外附上域名绑定的 `dpfe-edgeone-split.zip`。未配置时仍是原来的五个部署包。`dpfe-edgeone.zip` 一直是同源包，不能与分离包混用。

## 2. 在原 VPS 切换后端

先在测试卷完成[验收](deployment.md#验收矩阵)。生产切换前让用户在旧网页完成同步：**Web 子域改变后，浏览器不会搬迁本地草稿、离线队列和缓存**。不要清除旧站数据。旧站提供退出旧 Service Worker 的脚本，必要时关闭旧标签再联网打开。保留原 API 域名和卷无需迁移数据库，已有有效 Cookie 可继续使用。

1. 按[迁移和回滚](deployment.md#迁移和回滚)做加密备份、完整卷快照，记录项目、端口、卷名、镜像 ID、覆盖文件及更新器原状态；暂停定时和一键更新。有 `dppffe-update.service` 的宿主机在没有更新任务时停用它，回退后再恢复。**不要在旧目录运行新装脚本，不要覆盖旧 `.env`，不要 `down -v`。**
2. 把同版 `dpfe-backend.tar.gz` 核对 SHA256 后解压到新的空目录，例如 `/opt/dpfe-api-v0.1.20`。保留旧部署目录不动。原站的 HTTPS 入口继续将请求传给本机原端口，保留原 Host、Origin、Authorization、Cookie 和 OPTIONS；不要在代理上再加 CORS。Caddy 已整站反代时可以不改配置。如果原代理只允许 `/api`，还要把上表的旧入口与 `/offline-worker.js` 原样交给后端才能迁移旧网页。禁用 API 缓存和流缓冲，保留[上传限制](deployment.md#https-入口)。
3. 以下在**原一体化目录**、用原 Docker 权限执行，示例使用 Bash。`-f` 会关闭自动发现，务必按原顺序列出已有覆盖文件；没有 `compose.override.yaml` 就去掉对应参数。确认项目、映射端口和 `/data` 卷与旧站相同。覆盖文件使用独立镜像标签，`service` 不复制 `dist`，即使旧 Compose 没传 CORS 变量也能生效。

```bash
export WEB_FRONTEND_ORIGIN=https://web.example.org
export DPFE_BACKEND_DIR=/opt/dpfe-api-v0.1.20
base=(docker compose -f compose.yaml -f compose.override.yaml)
split=("${base[@]}" -f "$DPFE_BACKEND_DIR/deploy/compose.edgeone.yaml")
"${base[@]}" ps
"${split[@]}" config --quiet
"${split[@]}" build dppffe
```

在维护窗口切换。下列命令会重建同一个服务，不会启动第二个项目。每条成功后再执行下一条；`8010` 替换为原站实际端口。

```bash
"${split[@]}" up -d --no-build --pull never --force-recreate --wait dppffe
"${split[@]}" exec -T dppffe test ! -d /app/dist
curl -fsS http://127.0.0.1:8010/api/health
curl -sS -D - -o /dev/null http://127.0.0.1:8010/
```

记录这组参数供后续维护。分离模式每次管理服务都要带同一组 `-f` 和环境变量，直接运行原 `docker compose up` 会切回一体化。可将上述 `export` 和数组定义保存在宿主机私有运维脚本中。分离时后台的一体化更新入口停用；更新前端走 EdgeOne，更新后端换新目录并重复构建、切换和验证。

**新站不需要兼容入口**：也可按照[新装分离后端](deployment.md#小项目一条命令新装分离后端)只设置 `WEB_ALLOWED_ORIGINS`，此时 API 主机不跳转首页；下节线上脚本针对有旧入口的迁移模式。

## 3. 验证和回退

在本地用同一组公开地址运行 `npm run check:edgeone:live`，仅发送无凭据 GET/OPTIONS，检查实际域名、跳转、静态 404、API 健康和 Web/App 预检。`npm run check:edgeone` 只验证本地 ZIP，不触网。平台证书、登录、刷新、上传、SSE 和离线恢复仍须用隔离测试环境按[验收矩阵](deployment.md#验收矩阵)核实。

如需回退，在上面同一 Bash 会话和原部署目录，使用预先保留的 `rollback.yaml`（指向切换前已打标签的镜像），不带分离覆盖文件：

```bash
"${base[@]}" -f rollback.yaml up -d --no-build --pull never --force-recreate --wait dppffe
curl -fsS http://127.0.0.1:8010/api/health
curl -fsS -o /dev/null http://127.0.0.1:8010/
```

确认原站首页、旧 App、账号和进度正常再撤下新前端，按原状态恢复更新器。不要用旧备份覆盖当前进度。仅前端有问题时可先在 EdgeOne 回退到上一个同域名配置的成功部署。

## 同源分流（高级）

如另有可信分源入口，保留默认 `npm run build` 后运行 `node scripts/pages.mjs edgeone`，使用 `.build/edgeone/site` 或 Release 的 `dpfe-edgeone.zip`，不设双域跳转。入口优先把 `/api` 和 `/api/*` 送往固定 VPS，其他路径送至静态站，使用不同的回源域名及匹配的 TLS SNI，避免循环。保留原始路径、重复查询、所有方法和 Cookie，覆盖回源密钥并在 VPS 校验，固定公开 Host，禁止 API 缓存、跟随重定向和响应缓冲。不要假设 [Pages rewrites](https://pages.edgeone.ai/document/edgeone-json) 能代理全部上传和 SSE；[函数额度](https://pages.edgeone.ai/document/limits-and-quotas)也不等同于原生回源能力。
