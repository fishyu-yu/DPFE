# 腾讯云 EdgeOne Pages 部署

腾讯云中国站的 EdgeOne Pages 已升级为 Makers。**原站与默认 App 保留同一域名时，使用下方[单域名回源](#单域名-api-回源makers)，不要设置 `VITE_API_BASE_URL`。** 另有仅用于自建站的独立 API 方案，两种模式不混用。

## 单域名 API 回源（Makers）

在[腾讯云中国站](https://console.cloud.tencent.com/edgeone/makers)从 GitHub 导入仓库根，生产分支为 `main`。按 `edgeone.json` 构建并发布 `.build/edgeone/site`，不要把整仓作为静态目录，也不要设置全站 SPA 回退。此方式需要 Git 构建；直接上传的静态压缩包不包含根中间件。

生产 Web 只绑定 `exam.f1shyu.com`，浏览器仍只请求同源 `/api`。仓库根的 `middleware.js` 只匹配 `/api` 和 `/api/*`，由 Makers 在边缘将请求代理到后端的 HTTPS 公网 IP；它不会进入 Vite 或 Capacitor 包。为避免预览连接生产后端，给 **生产环境**设置以下变量，预览环境不要设置：

- `DPFE_PUBLIC_HOST=exam.f1shyu.com`（精确主机名，不含协议）
- `DPFE_API_ORIGIN=https://<源站公网IPv4>`（只填 HTTPS origin，不带端口、路径或尾斜线）
- `DPFE_ORIGIN_SECRET=<64位小写十六进制随机值>`（只在源站和对应的部署环境保存，勿加 `VITE_` 前缀）

变量修改后须重新部署。缺少配置返回 503，其他主机不能使用生产代理。源站要提供受信任、自动续期的 IP 证书，只放行携带正确 `X-Origin-Secret` 的 `/api` 和 `/api/*`，转发前移除密钥、固定回源 `Host` 为公开主机名，拒绝其他路径。后端仅监听回环端口，使用安全 Cookie；不要增加跨域白名单。API 保留查询串、Cookie、Token 与预检头，不缓存、不跟随重定向。源站需按请求体上限给分块上传补齐真实 Content-Length，并禁用 SSE 压缩和响应缓冲。

客户端地址只取自 Makers `clientIp`。网关在鉴权成功后才能用 `X-DPFE-Client-IP` **覆盖** `X-Forwarded-For`，再移除专用头。后端仅信任实际网关地址（例如使用 `FORWARDED_ALLOW_IPS` 指定 Docker 网关，不能使用 `*`）；未配置时可能共用登录限额。切换前需用不同出口核实。

Makers CLI 将中间件编入边缘运行时。使用流而非整包读取器，**不代表能绕开平台[边缘函数](https://cloud.tencent.com/document/product/1552/127416)的 1 MB 限制**。在独立测试环境用测试密钥验证上传上限（9,000,000 字节、52 MiB、64,000,000 字节）、流式首段和取消、多个 Set-Cookie、App 的 OPTIONS 与 Token 刷新。任一失败都不要切 DNS。不要将当前加速站点与 Makers 重复绑定，也不要用临时预览 URL 作长期源站。

## 自建站：独立 API 的 Git 自动部署

[![Deploy with EdgeOne](https://cdnstatic.tencentcs.com/edgeone/pages/deploy.svg)](https://edgeone.ai/makers/new?repository-url=https%3A%2F%2Fgithub.com%2Ffishyu-yu%2FDPFE&project-name=dpfe&install-command=npm%20ci&build-command=npm%20run%20build%20%26%26%20node%20scripts%2Fpages.mjs%20edgeone&output-directory=.build%2Fedgeone%2Fsite&env=VITE_API_BASE_URL)

1. **新装后端**：在 VPS 的仓库根或后端包解包目录运行 `WEB_ALLOWED_ORIGINS=https://exam.example.org sh scripts/install-backend.sh`。按[HTTPS 入口](deployment.md#https-入口)把 `api.example.org` 反代到本机 8010。示例域名请替换；已有一体化站点不要运行安装脚本。
2. 点击按钮或在控制台连接自己的 Git 仓库，选择仓库根和生产分支。确认根 `edgeone.json` 自动识别为 Node `24.11.0`、安装 `npm ci`、构建 `npm run build && node scripts/pages.mjs edgeone`、输出 `.build/edgeone/site`。不要设置全站 index.html 重写。
3. 生产环境只填公开的 `VITE_API_BASE_URL=https://api.example.org`，点部署。**预览不得继承生产变量、连接生产库或使用通配白名单**。只接隔离后端并允许精确的同站测试来源；没有测试后端则留空且确认 `/api` 不会命中生产库。
4. 绑定 `exam.example.org`，验证 DNS、加速区域、证书及强制 HTTPS，按下方清单验收。之后推送生产分支自动部署前端，无需手动上传；后端单独更新。

## 接入限制

- 独立 API 示例为 exam.example.org 与 api.example.org。将 WEB_ALLOWED_ORIGINS=https://exam.example.org 写到后端 .env。用独立 API 的 Nginx 虚拟主机，构建时设置 VITE_API_BASE_URL=https://api.example.org。文件、流和备份直接访问 VPS。不要用跨站的默认托管域登录，第三方 Cookie 可能被拒绝。
- 同源入口使用默认构建，将 /api 和 /api/* 优先送固定 VPS，其他路径送 EO 静态站。选择能透传全部方法、原始路径和重复参数的可信 HTTPS 入口，关闭 API 缓存、重定向跟随和响应缓冲，在入口覆盖回源密钥，VPS 校验后固定公开 Host。静态回源使用不同主机和匹配的 TLS SNI，避免循环。没有分源能力时不可直接把默认包当作完整站点。
- [当前配置说明](https://pages.edgeone.ai/document/edgeone-json)列出的 rewrites 示例为站内路径，没有确认外域 POST、Cookie、上传和流的完整契约。旧反代教程不足以证明当前可用。[免费额度](https://pages.edgeone.ai/document/limits-and-quotas)列出 Edge Functions 请求体 1 MB、Cloud Functions 6 MB，低于 DPFE 的合法上传范围。这些是函数限制，不能推断原生回源额度。仅独立 API 方案不经过边缘函数。

## 备选：CLI 直传

国际站 [Makers CLI 部署说明](https://pages.edgeone.ai/document/makers-cli-deploy)支持指定目录，已有项目需是直传类型。不同区域请核对控制台实际 CLI。组装目录根的 edgeone.json 指定 outputDirectory 为 site。使用无目录参数的 deploy 在此项目根构建并上传 .edgeone。若控制台不识别配置，改用 Git 导入或在入口补齐等价规则后重新验收。

```sh
npm ci
VITE_API_BASE_URL=https://api-test.example.org npm run build
node scripts/pages.mjs edgeone
cd .build/edgeone
npm install -g @edgeone/makers@1.0.6
makers build
diff -qr -x .edgeone-assets-config.json site .edgeone/assets
makers login
makers deploy -n dpfe-test -e preview
```

仅为预览示例。生产部署前须用生产 API 重新构建和组装，核对目标项目、域名、绑定、上传与回滚点，获授权后使用 `-e production`。同源路径分源可直接解压 CI 的 dpfe-edgeone.zip，从安装 CLI 步骤开始。包内 `edgeone.json` 只含跳转、响应头和 `outputDirectory: site`，不重复构建。CLI 上传已构建目录时控制台变量不会改写脚本。

## 状态与验收

使用 Makers CLI 1.0.6 本地构建成功，站点文件与 site 逐文件一致，额外生成的 .edgeone-assets-config.json 中 needsFallback 为 false。同站跨源 Cookie 与本机 HTTPS 分源模拟通过。平台实测待验证，包括 Git/CLI 配置识别、# 片段跳转、默认 SPA 行为、域名证书、套餐、缓存、上传和 SSE。若 /admin、/admin/ 未保留 302 与 /#/admin，或缺失 JS 返回首页，必须在可信入口配置精确跳转和静态 404 再验收。按 [矩阵](deployment.md#验收矩阵) 逐项测试。回退选历史成功部署并恢复域名与入口分流，独立 API 需核对旧包编译的主机。
