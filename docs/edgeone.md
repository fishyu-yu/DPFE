# 腾讯云 EdgeOne Pages 部署

当前国际站文档使用 EdgeOne Makers 名称。推荐 **EO 静态托管 + 同站独立 HTTPS API**。若要保留同源 Cookie 或默认 App 的 /api，使用支持路径分源的入口。两种接入共用 [VPS](deployment.md) 和 React 源码。

## Git 自动部署（推荐）

[![Deploy with EdgeOne](https://cdnstatic.tencentcs.com/edgeone/pages/deploy.svg)](https://edgeone.ai/makers/new?repository-url=https%3A%2F%2Fgithub.com%2Ffishyu-yu%2FDPFE&project-name=dpfe&install-command=npm%20ci&build-command=npm%20run%20build%20%26%26%20node%20scripts%2Fpages.mjs%20edgeone&output-directory=.build%2Fedgeone%2Fsite&env=VITE_API_BASE_URL)

1. **新装后端**：在 VPS 的仓库根或后端包解包目录运行 `WEB_ALLOWED_ORIGINS=https://exam.example.org sh scripts/install-backend.sh`。按[HTTPS 入口](deployment.md#https-入口)把 `api.example.org` 反代到本机 8010。示例域名请替换；已有一体化站点不要运行安装脚本。
2. 点击按钮或在控制台连接自己的 Git 仓库，选择仓库根和生产分支。确认根 `edgeone.json` 自动识别为 Node `24.11.0`、安装 `npm ci`、构建 `npm run build && node scripts/pages.mjs edgeone`、输出 `.build/edgeone/site`。不要设置全站 index.html 重写。
3. 生产环境只填公开的 `VITE_API_BASE_URL=https://api.example.org`，点部署。**预览不得继承生产变量、连接生产库或使用通配白名单**。只接隔离后端并允许精确的同站测试来源；没有测试后端则留空且确认 `/api` 不会命中生产库。
4. 绑定 `exam.example.org`，验证 DNS、加速区域、证书及强制 HTTPS，按下方清单验收。之后推送生产分支自动部署前端，无需手动上传；后端单独更新。

## 接入限制

- 独立 API 示例为 exam.example.org 与 api.example.org。将 WEB_ALLOWED_ORIGINS=https://exam.example.org 写到后端 .env。用独立 API 的 Nginx 虚拟主机，构建时设置 VITE_API_BASE_URL=https://api.example.org。文件、流和备份直接访问 VPS。不要用跨站的默认托管域登录，第三方 Cookie 可能被拒绝。
- 同源入口使用默认构建，将 /api 和 /api/* 优先送固定 VPS，其他路径送 EO 静态站。选择能透传全部方法、原始路径和重复参数的可信 HTTPS 入口，关闭 API 缓存、重定向跟随和响应缓冲，在入口覆盖回源密钥，VPS 校验后固定公开 Host。静态回源使用不同主机和匹配的 TLS SNI，避免循环。没有分源能力时不可直接把默认包当作完整站点。
- [当前配置说明](https://pages.edgeone.ai/document/edgeone-json)列出的 rewrites 示例为站内路径，没有确认外域 POST、Cookie、上传和流的完整契约。旧反代教程不足以证明当前可用。[免费额度](https://pages.edgeone.ai/document/limits-and-quotas)列出 Edge Functions 请求体 1 MB、Cloud Functions 6 MB，低于 DPFE 的合法上传范围。这些是函数限制，不能推断原生回源额度。模板不把 API 送入函数。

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
