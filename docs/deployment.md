# DPFE 部署、迁移与回滚

## 选择入口

|入口|Web 构建|VPS|认证|
|---|---|---|---|
|传统一体化|源码 full 或 lite 的 prebuilt|单个 FastAPI 同时提供 dist 和 API|同源 sid|
|[Cloudflare Pages](cloudflare.md) 或 [EdgeOne Pages](edgeone.md) 加分源入口|默认静态包，保留 /api|入口将 /api 和 /api/* 送到同一服务|同源 sid|
|[EdgeOne 双域分离](edgeone.md)|`npm run build:edgeone` 单独构建前端和 ZIP|显式叠加 `deploy/compose.edgeone.yaml`，原 `/api` 不变，旧网页入口 302 指向静态站|保留 API 域名的 sid 与原生 Token|
|独立 API（通用）|构建时指定 HTTPS API 根地址|只开放 API 域名，精确允许 Web 来源|同站不同源 sid|

示例域名仅作演示。一个站点选择一种 Web 接入。官方老 App 默认访问 https://exam.f1shyu.com/api/health 和同域 API，未保留这些路径前不能切成纯静态站。App 继续用自建 HTTPS 服务器、能力检查和无 Cookie Token。分离无需改数据库、原生包或另购数据库服务。

## 启动

**现有站点和大项目继续一体化**：保留 `.env`、原项目名和实际卷名，在仓库根或 lite 解包目录执行 `docker compose up -d --build --wait`。不需要运行安装脚本或填写分离变量。

### 一条命令安装两种模式

统一入口是 `sh scripts/install.sh`：默认 `--mode integrated`，自动创建一体化 `full` 服务；使用 `sh scripts/install.sh --mode backend --frontend-origin https://web.example.org` 则创建不带 `dist` 的 `service` 后端。两种模式都会生成安全的管理员初始密码、创建 Compose 配置、启动并检查 `/api/health`。旧的 `scripts/install-backend.sh` 仍保留并默认执行后端模式。

- 一体化模式完成后直接访问反代后的站点，不需要 EdgeOne。
- 后端模式完成后，脚本会打印 API 反代地址、`WEB_FRONTEND_ORIGIN`、`VITE_API_BASE_URL` 和 [EdgeOne 双通道文档](edgeone.md)；先完成 HTTPS API，再部署静态前端。
- 不要在已有生产目录无备份地切换模式；已有 `.env` 的目标与请求模式不一致时脚本会拒绝启动。

```sh
sh scripts/install.sh --mode integrated
sh scripts/install.sh --mode backend --frontend-origin https://web.example.org
```

### 小项目：一条命令新装分离后端

在新 VPS 上准备 Docker Engine、支持 BuildKit 和 `--wait` 的 Compose v2、curl。进入仓库根或将 `dpfe-backend.tar.gz` 解到空目录后进入该目录。无需 Node 或预先复制 `.env`。将示例前端域名换成自己的：

```sh
sh scripts/install.sh --mode backend --frontend-origin https://web.example.org
```

- 可用 `--port 18010` 或 `--web-allowed-origins https://exam.example.org`；使用 EdgeOne 时优先用 `--frontend-origin https://web.example.org`，它会同时设置唯一来源白名单和 `WEB_FRONTEND_ORIGIN`。加 `--dry-run` 只预览，不执行 Docker、不写文件。
- 新建 `.env` 权限 600，后端模式使用 `service`、本机 8010、独立卷 `dpfe-backend-study`、Secure Cookie；脚本启动并检查 `/api/health`。请在私密终端保存仅首次成功时显示的管理员密码；若首次启动中断，密码仍在 `.env`，排查用 `docker compose logs --tail=100 dppffe`。
- 重跑保留 `.env`，不重置密码，忽略传入的端口与来源。已有其他构建目标时拒绝切换；**缺少 `BUILD_TARGET` 时只追加 `BUILD_TARGET=service`**。新建或补配置前若发现同项目已有容器，或新建时发现同名卷，会中止。不要在旧站目录试装；迁移按[回滚手册](#迁移和回滚)操作。改配置时直接编辑 `.env` 再运行 Compose。
- 按[HTTPS 入口](#https-入口)将 `api.example.org` 反代到本机端口，确认 `https://api.example.org/api/health` 返回 `ok: true`。按 [EdgeOne](edgeone.md) 连接 Git 仓库，生产设置 `WEB_FRONTEND_ORIGIN=https://web.example.org` 和 `VITE_API_BASE_URL=https://api.example.org`；或按 [Cloudflare](cloudflare.md) 配置同源分流。首次从前端登录后移除 `.env` 中的 `ADMIN_PASSWORD` 并执行 `docker compose up -d --wait`，这不会修改数据库中已有的密码。

### 备选：手动启动与隔离排障

手动新装分离后端时才复制 `.env.example` 为 `.env`，设置 `BUILD_TARGET=service`、独立的 `VOLUME_NAME`、`COOKIE_SECURE=1`、`ALLOW_GUEST=0`、12–128 位独立 `ADMIN_PASSWORD`，跨源时再填 `WEB_ALLOWED_ORIGINS`。登录后移除初始化密码。不要提交 `.env`。

```sh
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:8010/api/health
docker compose exec -T dppffe sh -c 'test ! -d /app/dist'
```

Linux 隔离验证，确认项目和卷名未被占用。Compose 顶层卷有显式名称，仅修改 -p 不会隔离卷。

```sh
export BUILD_TARGET=service VOLUME_NAME=dpfe-test-api PORT=18010
docker compose -p dpfe-test up -d --build --wait
curl -fsS http://127.0.0.1:18010/api/health
docker compose -p dpfe-test exec -T dppffe sh -c 'test ! -d /app/dist'
docker compose -p dpfe-test down
unset BUILD_TARGET VOLUME_NAME PORT
```

PowerShell 使用以下等价命令。

```powershell
$env:BUILD_TARGET='service'
$env:VOLUME_NAME='dpfe-test-api'
$env:PORT='18010'
docker compose -p dpfe-test up -d --build --wait
Invoke-RestMethod http://127.0.0.1:18010/api/health
docker compose -p dpfe-test exec -T dppffe sh -c 'test ! -d /app/dist'
docker compose -p dpfe-test down
Remove-Item Env:BUILD_TARGET,Env:VOLUME_NAME,Env:PORT
```

用 BuildKit 查看 service 日志，应无 npm ci 和 Vite 步骤。默认 dppffe、127.0.0.1:8010、dppffe-study、单 worker、非 root、只读根、/tmp、/data 和 SQLite WAL 均保留。只运行一个写实例。分离站请单独管理静态版本和后端，原后台更新器发布的是带 dist 的镜像，不会替换 Pages，迁移时先暂停定时更新。

|设置|位置与说明|
|---|---|
|BUILD_TARGET|Compose 默认 full，精简包默认 prebuilt，后端包默认 service|
|DEPLOY_MODE|业务开关，沿用 selfhosted 或 official，独立于构建|
|BIND_IP、PORT、VOLUME_NAME|原值优先，应用端口只在本机开放|
|COOKIE_SECURE、ALLOW_GUEST、ALLOW_PUBLIC_PRACTICE|生产设置 1、0、按需 0 或 1。开发默认值不变|
|VITE_API_BASE_URL|仅 Web 构建可见。留空同源，独立时如 https://api.example.org，禁止账号、密码、路径、查询和片段。仅 loopback 可用 HTTP|
|WEB_ALLOWED_ORIGINS|后端默认空。独立模式如 https://exam.example.org，多个用逗号分隔，精确小写协议、主机和非默认端口，无尾斜线和通配符|
|PUBLIC_HOST、API_ORIGIN、ORIGIN_SECRET|仅 CF Worker 运行时，分别为公开主机、固定 HTTPS 根、可选回源密钥。推荐启用密钥|
|ADMIN_PASSWORD、AI_KEY、SMTP、/data/key|只在后端保管，不传给静态构建或日志|

## HTTPS 入口

安装 Nginx 并准备域名证书，只公开 443。将 deploy/api.inc 和 deploy/forward.inc 分别复制到 /etc/nginx/dpfe-api.inc、/etc/nginx/dpfe-forward.inc。按 deploy/nginx.conf.example 选择一个 server 块，改证书、监听、固定 Host 和本机端口。如使用回源密钥，用随机 32 字节的十六进制值创建仅 root 可读的 dpfe-secret.inc，内容格式见示例。校验并删除该请求头后才允许转发。用 nginx -t 检查后再重载。不要把 nginx -T 的完整配置贴到日志。拒绝其他未知虚拟主机。

同源模式由源站固定 Host 为公开站名，保留 Origin。独立模式固定为 API 站名，在后端设置 WEB_ALLOWED_ORIGINS，反代层不要再加 CORS。Web 的 sid 为 API 主机独占、HttpOnly、生产 Secure、SameSite=Lax。独立模式必须使用同站 HTTPS 子域，例如 exam.example.org 和 api.example.org。默认 Pages 域名跨站可能被浏览器阻止 Cookie。切换 API 主机需重新登录，先在旧站完成待同步进度。切回旧 API 才能继续旧队列。禁止把 Token 或 sid 放入 Web 本地存储。

Nginx 对上传开启缓冲，HTTP/1.0 回源传真实长度。给临时文件留足并发空间。备份恢复请求上限 52 MiB，备份文件本身 48 MiB。course/、admin/bank/、paper/ 为 64,000,000 字节，其余 9,000,000，均含 multipart 开销。应用内还会校验文件格式和更小限制。直接向 Uvicorn 分块写入仍可能返回 411。AI 路径关闭响应缓冲、压缩和缓存，读超时 120 秒。API 全部绕开共享缓存与静态回退。原有登录限流按客户端 IP 生效，代理后可能共用出口 IP。仅在验证了代理身份并限定可信代理网络时恢复真实 IP，不能直接信任客户端提交的转发头。日志仅记录路由模板、状态、时间、大小和请求 ID，不记录 Cookie、Authorization、密钥、题目、备份、原始查询和正文。

## 静态构建与产物

使用 Node 24，打包全部归档另需 Python 3.12。Vite 构建需要 backend/java.json、agreement/index.html 与 public。UI 读取本地协议快照；仅 Pages 组装额外生成独立协议页与相对 page.js，兼容 CSP。题库、登录、流、表单、导出和备份都用 /api 前缀。非 API 后端入口只有 /admin、/admin/ 的 302。外部图片与 GitHub 更新检查不发送凭据。Hash 路由无需全站 SPA 回退。

```sh
npm ci
npm run build
python scripts/package.py
(cd .build/releases && sha256sum -c SHA256SUMS)
```

独立 API 改用 `VITE_API_BASE_URL=https://api.example.org npm run build`，PowerShell 先执行 `$env:VITE_API_BASE_URL='https://api.example.org'`。再运行 `node scripts/pages.mjs frontend` 或平台组装命令。仓库 CI 默认产物为同源，添加运行时变量不会改变已构建的 JS。不要给生产构建注入预览地址，预览也不要连接生产库。

GitHub Actions 的 dpfe-pages 与本地 .build/releases 包含 SHA256SUMS 和下列文件，CI 另保留 dpfe-lite。每个包根有 build.json、许可证、NOTICE 和部署说明。只上传 site 内的静态内容和指定平台配置。禁止把整个源码树当成静态目录。

|包|用法|
|---|---|
|dpfe-frontend.zip|纯静态 site，在入口配置管理跳转、404、安全头和 API 路由。可参考 edgeone.json 中的安全头|
|dpfe-cloudflare.zip|site 包含高级模式 Worker，见 [CF](cloudflare.md)|
|dpfe-edgeone.zip|原同源包，需要外部 `/api` 分流。双域分离使用 `npm run build:edgeone` 的 `.build/edgeone-split/site` 或 `.build/dpfe-edgeone-split.zip`，见 [EO](edgeone.md)|
|dpfe-backend.tar.gz|后端、Dockerfile、Compose、.env.example、两种模式安装脚本、反代模板与更新说明。解到空目录后按上方命令启动，无需 Node|
|dpfe-lite.tar.gz|空目录解开，按原命令启动 prebuilt|

固定文件包括 HTML、theme.js、offline-worker.js、Java Worker、WASM、bin、图标与清单，浏览器和边缘都应重新验证。只有带内容哈希的 assets 才适合一年 immutable。平台模板保守采用 no-cache。旧标签页可能首次加载旧懒加载块，发布前可用 `cp -rn 上一版/site/assets/. dist/assets/` 合并上一版可信的哈希文件后再组装。只保留前一版增量，勿覆盖新入口和固定文件。Service Worker 完整预缓存后接管，保留上一份 shell，API 不进缓存。切换后先联网刷新并确认新 Worker 激活。离线 Java 首次编译仍需下载资源。

## 迁移和回滚

1. 记录 Git SHA、静态部署 ID、项目名、实际卷、镜像 ID、入口和 TLS 规则。用管理后台加密备份并按 README「更新与备份」停机复制完整卷，单独加密保管 /data/key 和 .env。在线不要只复制 SQLite 主文件。用新测试卷恢复验证。只在旧站目录执行以下留档操作。

```sh
docker compose ls
docker inspect --format '{{range .Mounts}}{{.Name}} {{.Destination}}{{println}}{{end}}' "$(docker compose ps -q dppffe)"
docker tag "$(docker compose images -q dppffe)" dpfe-local:before-pages
printf 'services:\n  dppffe:\n    image: dpfe-local:before-pages\n' > rollback.yaml
```

2. 在测试子域、临时卷通过下列验收。先让兼容的原一体化服务继续提供 API，再切静态入口，检查已有 sid、App 登录和上传。最后按需把同一个服务改为 service。无需前后端补丁版本相同，检查 health 的 ok、version、api_version、token_auth 及最低客户端要求。
3. 发生登录、同步、上传回归先恢复旧静态部署、入口和缓存规则。若还需后端回退，在原目录使用原项目、原卷与旧配置。若原来有其他覆盖文件，在 rollback.yaml 之前按原顺序加上。恢复原 BUILD_TARGET。

```sh
docker compose stop dppffe
docker compose -f compose.yaml -f rollback.yaml up -d --no-build --force-recreate --wait
curl -fsS http://127.0.0.1:8010/api/health
```

不要执行 down -v，不用旧备份覆盖健康的新进度。回退后复核账号、题库、最近答题和离线队列。

## 故障索引

|症状|检查|
|---|---|
|403、跨域或登录后掉线|检查 Origin 与固定 Host、X-Study: 1、OPTIONS 唯一精确允许头、Secure、同站域、密钥和限流。不要回显任意 Origin|
|411、413|核实真实 Content-Length、缓冲、临时空间、三组限制及平台套餐，区分业务文件限制|
|AI 堆积、超时、502|逐层用合成流验证首段到达和断开。检查域名循环、TLS、运行时变量、上游超时、缓存和 gzip|
|首页白屏、资源 404|检查输出根、MIME、CSP、旧哈希块和 Worker 激活状态，恢复上一版资源，联网刷新，不清空站点数据|
|App 探测失败|在 App 选定的 HTTPS 根检查 /api/health 的 JSON 和证书链，确认 Authorization、X-Study-Client 及无 Cookie 预检可用|

## 验收矩阵

仅使用隔离卷、临时管理员、两个测试账号、合成数据和模拟 AI。不要将写入测试指向线上。下表是复现步骤，平台结果需在 EO、CF 分别记录。未完成控制台实测前不要切正式域名。

|编号|本地覆盖和平台检查|
|---|---|
|T01|依次启动 full、prebuilt、service，检查 health 与 dist，仅最后一种没有首页|
|T02|curl -i 检查 /admin 和 /admin/ 为 302，浏览器落在 /#/admin；/agreement/ 切换主题；未知 API、缺失 JS 返回 404|
|T03|登录、硬刷新、切换账号、重复打开进度、退出，检查主机专属 sid、安全属性和旧会话失效|
|T04|用伪造 X-Forwarded-Host、错误端口、不可信 Origin 或缺 X-Study 写入应 403。检查合法 Web 预检只有一组凭据头|
|T05|App 检查 health、使用 Token 登录、答题、刷新、切换测试站，确认不携带 sid|
|T06|导入合成 Word、PDF、Excel 和图片。创建加密备份，比较文件名、长度、SHA-256，在临时卷恢复并核对进度|
|T07|三组上限分别按前一字节、等于、后一字节发送 chunked，前两者进入业务校验，最后 413。勿将格式错误与体积错误混淆|
|T08|使用延时模拟上游，确认首段先到、取消后上游断开、400/500 产生可识别错误、网关超时无泄密|
|T09|双账号核对题库、错题、笔记、模考、排行与在线状态。API 及错误响应 no-store，同一 URL 切换账号不复用结果|
|T10|题库联网打开后断网、答题、刷新、恢复联网，检查进度仅一次。保留旧标签发布下一版，再测懒加载、切 API 与旧队列隔离|
|T11|检查 Java 编译执行、worker-java.js 的专用 CSP、WASM 的 application/wasm、字体、图标、离线脚本作用域和入口重新验证。检查 CDN Age 与浏览器缓存|
|T12|CI 空目录解包，保留项目与卷执行 service、lite 和旧镜像回滚，核对 /data/key 与站点设置。上线前还要用独立副本核对账号与题库|

本地已安装锁定依赖、Chromium、Nginx、OpenSSL 时，可按 CI 在 Linux 复现。tests/pages.py 绑定回环端口 18443–18445，创建临时证书、独立数据库与模拟 AI。若系统代理自动代理测试域名，将 web.dpfe.test 和 api.dpfe.test 加入本地代理排除列表。完整一体化套件需按 README 设置 TEST_URL 与 TEST_ADMIN_PASSWORD 并运行 npm test。

```sh
python -m unittest discover -s tests -v
node --test tests/worker.mjs
npm run build
WEB_FRONTEND_ORIGIN=https://web.dpfe.test:18443 VITE_API_BASE_URL=https://api.dpfe.test:18444 npm run build:edgeone
python tests/pages.py
```

### 测试子域只读检查

将以下变量替换为隔离部署的公开 HTTPS 地址，不要把回源密钥放进命令。同源站 API 与 WEB 相同。独立 API 要分别填写。

```sh
WEB=https://exam-test.example.org
API=https://api-test.example.org
for path in / /admin /admin/ /agreement/ /offline-worker.js /java-lab/worker-java.js /java-lab/compiler.wasm /assets/not-found.js; do
  curl -sS -D - -o /dev/null "$WEB$path" | grep -iE '^(HTTP/|Location:|Content-Type:|Content-Security-Policy:|Cache-Control:|Age:)'
done
curl -fsS "$API/api/health"
curl -sS -o /dev/null -w '%{http_code}\n' "$API/api/does-not-exist"
curl -sS -i -X OPTIONS "$API/api/auth/login" -H "Origin: $WEB" \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type,x-study'
curl -sS -i -X OPTIONS "$API/api/auth/token/login" -H 'Origin: capacitor://localhost' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type,x-study,x-study-client,authorization'
```

独立 Web 预检应精确返回 Web 来源、Allow-Credentials 和 Vary。默认同源 Web 不需要跨域预检，手工发起没有 X-Study 值的 OPTIONS 可能返回 403。App 预检应允许无凭据请求。用浏览器 Network 面板查看登录、退出和流，切勿对外分享含 Cookie 或请求体的 HAR。

### 本次验证范围

下表记录分离部署开发期间的本地验证范围，不代表当前提交已在真实平台或生产服务器运行。安装脚本另有临时目录和 Docker、curl 替身测试；部署前仍须在隔离卷验证实际容器。

|能力|本地|CF 线上|EO 线上|
|---|---|---|---|
|三种容器、解包、回滚|隔离卷通过，使用临时 BuildKit CA 挂载解决本机代理证书信任|VPS 实际环境待验证|VPS 实际环境待验证|
|静态目录和路由|Wrangler 本机路由、Nginx 管理跳转、协议、404、Java MIME 通过|待验证|待验证|
|同源与独立 API|本机 HTTPS Nginx、Chromium 同站双子域通过|待验证|原生外域回源未确认，需独立 API 或另配分源|
|转发契约|Miniflare 模拟上游通过 10 MB 二进制、重复参数、OPTIONS、DELETE、多个 Cookie|待验证|免费函数受限|
|上传、AI、备份|本机 Nginx 实际转发，合成文件、体积边界、流、取消、65 秒超时和恢复通过|待验证|独立 API 直连 VPS 待验证|
|离线、切换与账号|两次构建同域更换，检查旧标签、缓存键、离线重载与重新同步|待验证|待验证|
|移动端|Playwright 桥模拟与后端 Token 回归，未在实体设备上测试|待验证|待验证|
|托管配置、访问控制、DNS/TLS、真实套餐与缓存|未发布，控制台验收由站长执行|待验证|待验证|

本机构建未使用生产凭据。CI 只新增验证与打包，原有 main 推送后的更新镜像流程保持不变。本文未将本地模拟计作任何平台的线上验收。
