仓库根 `edgeone.json` 使用 `npm run build:edgeone`。在目标环境设置同站 HTTPS 的 `WEB_FRONTEND_ORIGIN` 和 `VITE_API_BASE_URL`，仅发布 `.build/edgeone-split/site`。原一体化部署和同源包不需要这两个变量。详见[双通道部署与回退](../../docs/edgeone.md)。
