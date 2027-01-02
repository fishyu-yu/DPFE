Git 导入仓库根，确认 edgeone.json 的构建设置，生产分支自动部署 .build/edgeone/site。单域名使用根 middleware.js 和生产专属回源变量，VITE_API_BASE_URL 留空。独立 API 才设置 VITE_API_BASE_URL。预览不得连接生产库；静态直传包无中间件。详见[部署与验收](../../docs/edgeone.md)。
