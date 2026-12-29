使用仓库根 edgeone.json。运行 npm run build 和 node scripts/pages.mjs edgeone 后，将 .build/edgeone 作为独立项目，站点目录是 site。仅托管静态文件时，构建前必须指定同站 HTTPS 的 VITE_API_BASE_URL。默认包需要另配路径分源。详见 docs/edgeone.md。
