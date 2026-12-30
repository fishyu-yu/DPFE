# DPFE · Whale Network Inc.

本项目沿用仓库的 GPL-3.0 许可。保留以下独立上游授权和署名，修改的组件不表示上游为本项目背书。

- [shadcn/ui](https://github.com/shadcn-ui/ui) [MIT](public/licenses/shadcn.txt)：`src/components/ui` 中的 button、dialog、label、input、scroll-area、dropdown-menu、form、table，以及 sidebar 与 chart 中使用的子集。来源 `https://ui.shadcn.com/r/styles/new-york-v4/{name}.json`。调整本地别名、样式和文案。
- [Kibo UI](https://github.com/shadcnblocks/kibo) [MIT](public/licenses/kibo.txt)：`dropzone.tsx`、`data-table.tsx`、`src/notes.tsx`。来源 `https://www.kibo-ui.com/r/{dropzone,table,editor}.json`。笔记仅保留基于 Tiptap 的正文输入，存为纯文本。
- [Vercel AI Elements](https://github.com/vercel/ai-elements) [Apache 2.0](public/licenses/Apache-2.0.txt) · [版权说明](public/licenses/ai-elements.txt)：`message.tsx` 与 `suggestion.tsx` 取自 `https://registry.ai-sdk.dev/{message,suggestion}.json`。保留 Message / MessageContent / Suggestion，精简角色类型，替换消息渲染与传输层，移除附件和分支控件。
- CodeMirror 6（MIT）与 `@live-codes/java-wasm` 0.1.0（Apache-2.0，含 TeaVM 和 OpenJDK javac，GPLv2 + Classpath Exception）。构建时保留 javac 诊断位置、限制 Worker 输出并禁用文件网络回退。发行包 `java-lab/` 下附 `codemirror.txt`、`LICENSE` 和 `THIRD-PARTY-NOTICES.md`（含源码索引）。
- Capacitor 核心、Android / iOS 平台、官方插件和 @aparajita/capacitor-secure-storage 的 MIT 许可见 [mobile.txt](public/licenses/mobile.txt)。
- IndexedDB 存储使用 [idb](public/licenses/idb.txt)（ISC）。
- iOS App 底栏使用 [@zakisheriff/liquid-glass](https://github.com/zakisheriff/Liquid-Glass)，[MIT 许可及第三方声明](public/licenses/liquid-glass.txt)。
- React、Tailwind、Lucide、KaTeX、Motion 等直接依赖的版权文件见 [dependencies.txt](public/licenses/dependencies.txt) 及对应发行包。完整依赖版本见 package-lock.json 和 requirements.lock。

- AI 补充版 PDF 的字体 `backend/fonts/DPFESans.woff` 与 `DPFECode.woff` 由 Noto Sans CJK SC / Noto Sans Mono CJK SC 子集化并改名而来，版权归 Adobe 与 Noto 字体作者，依 SIL Open Font License 1.1 分发，许可全文见 [backend/fonts/OFL.txt](backend/fonts/OFL.txt)。PDF 生成库 fpdf2 为 LGPL-3.0，版本见 requirements.lock。
- 示例题、插画和示例练习历史仅用于体验，不含参考站点的账号或题库数据。
