# Cloudflare Pages 部署

推荐同源模式。浏览器和 App 访问同一公开站点。静态文件直出，只有 /api 与 /api/* 进入高级模式 _worker.js。在新 VPS 的仓库根或后端包目录运行 `sh scripts/install.sh --mode backend`，按 [HTTPS 入口](deployment.md#https-入口)配置带回源密钥的同源虚拟主机。请勿把 _redirects 当外域代理，也不要依赖控制台拖 ZIP 编译 Functions。

## Git 导入

1. 在 Workers & Pages 新建 Pages 项目，连接仓库。项目根为仓库根，框架选 None，使用 Node 24。安装 npm ci，构建命令 `npm run build && node scripts/pages.mjs cloudflare`，输出 `.build/cloudflare/site`。若未自动安装则在命令前加 `npm ci &&`。
2. 同源构建留空 VITE_API_BASE_URL。运行时按下表手动设置，确保 Preview 隔离。修改后重新部署。不能提供独立测试后端时预览不设绑定，API 应返回 502。
3. 添加自定义域名、按站点提示配置 DNS，等 TLS 生效。先用测试域名验收。源站证书必须匹配 API_ORIGIN，不能指回公开入口。确认路由表已生效，平台缓存规则对所有 API bypass，禁用可能改写 JS、缓存 HTML 或缓冲 SSE 的优化。

|绑定|示例与约束|
|---|---|
|PUBLIC_HOST|exam.f1shyu.com，不带协议或路径，其他入口包括默认预览域名会被拒绝|
|API_ORIGIN|https://origin-exam.f1shyu.com，固定 HTTPS 根，不能带账号、参数或路径|
|ORIGIN_SECRET|使用平台加密 Secret，必须与 Nginx 私密文件一致。Worker 不转发访客同名头|

无密钥注入能力时不能直接移除源站保护。可在可信网关验证客户端证书，再将 Host 固定为公开站名。仅限制厂商 IP 无法区分其他租户，源站仍有被绕过和共用限流的风险。证书、访问控制和平台流式限制须实测。

## 备选：CLI 直传和目录

CI 的 dpfe-cloudflare.zip 解包后进入含 site 和 wrangler.toml.example 的目录。源码则运行以下前三条。site 内含 _routes.json、_worker.js、_headers、_redirects、404.html 和同一份 dist 内容。不要上传同级文档或 .env。

```sh
npm ci && npm run build
node scripts/pages.mjs cloudflare
cd .build/cloudflare
npx wrangler@4 login
# 仅新建直传项目时执行
npx wrangler@4 pages project create dpfe --production-branch main
# 在控制台分别配置生产、预览运行时绑定
npx wrangler@4 pages deploy site --project-name dpfe --branch staging
# 完成验收并获上线授权后
npx wrangler@4 pages deploy site --project-name dpfe --branch main
```

可选复制 wrangler.toml.example 为 wrangler.toml 并改项目名。使用配置文件管理绑定时核对控制台配置是否被覆盖，密钥始终单独配置。

纯静态独立 API 不能直接使用同源 CI 包。按[部署手册](deployment.md)设置后端精确来源和同站 HTTPS 子域，在生产构建环境填写 `VITE_API_BASE_URL`，构建命令改为 `npm run build && node scripts/pages.mjs cloudflare && rm .build/cloudflare/site/_worker.js .build/cloudflare/site/_routes.json`。保留静态跳转与安全头；此时前端站点不再支持旧 App 的 `/api`。预览使用隔离 API 或留空，不得继承生产配置。

## 验收与状态

本地通过 Wrangler Pages dev 编译、/api 与 /api/health 缺配置 502、管理跳转、协议页、CSP 和缺失脚本 404。Node 单元测试覆盖头部、重复查询、二进制、重定向和失败路径。Nginx 的真实 HTTPS 测试独立进行，未穿过线上 CF。CI 限制 dist 单文件不超过 25 MiB，保留全部 Java 资源。

平台实测待验证。登录控制台查看部署记录，确认生产与预览分离、证书有效、未绑定的预览失败。使用 [验收表](deployment.md#验收矩阵) 在测试域名检查多 Set-Cookie、流、上传、App 及缓存。实际套餐、WAF、超时、回源 TLS 和自定义域名均需线上核实。回退时在 Deployments 选择上一版已验证部署并恢复对应绑定和域名规则。

[高级模式](https://developers.cloudflare.com/pages/functions/advanced-mode/) · [路由](https://developers.cloudflare.com/pages/functions/routing/) · [重定向](https://developers.cloudflare.com/pages/configuration/redirects/) · [限制](https://developers.cloudflare.com/pages/platform/limits/)

本地复现 Worker 路由可在组装目录执行 `npx wrangler@4 pages dev site --compatibility-date 2025-10-01`。不要放入生产绑定。仓库根可用以下命令复现模拟回源，测试不连接真实源站。

```sh
node --test tests/worker.mjs
npm install --prefix .build/cf-check --no-save --no-fund --no-audit miniflare@5.20261217.1
cp tests/pages-runtime.mjs .build/cf-check/
node .build/cf-check/pages-runtime.mjs
```
