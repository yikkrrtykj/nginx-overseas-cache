# Overseas Cache · UI-R0 / UI-R1

研究基线为 `fef0eac8a94451ca286924b15bf299f03f4d38b9`，Tree `2d9f988bdee05a88ff3b2f06fd8e20cb8f2dbc54`。见 [Issue #21](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/21)。

使用 Node.js 24 和 npm。在本目录启动开发预览：

```sh
npm ci
npm run dev
```

| 原型 | 路径 |
| --- | --- |
| Native TypeScript | `http://127.0.0.1:5173/native/` |
| React + shadcn/ui | `http://127.0.0.1:5173/react/` |

两套原型共享领域数据、图标和视觉 Token。各自实现渲染、表单和焦点管理。演示场景从页面顶部切换，包括业务重连、本机故障、无连接、无配置、恢复中、采集中、样本过期和采集不可用。配置页可使用 `https://demo.example/preview` 演练识别、预览、应用和回滚。状态存于当前标签页内存，刷新页面恢复初始状态。

```sh
npm run build
npx playwright install chromium
npm run test:browser
```

脚本以 Chromium 验证两套正式构建，生成截图和 `dist/evidence/browser-report.json`。可用 `UI_CHROME` 指定本机 Chromium 路径。

PR 的 `ui-r0-r1-preview` 构建产物可解压后通过 `python -m http.server 5173 --bind 127.0.0.1` 在本机查看。浏览器路径与上表相同。

- [UI-R0 研究与设计](UI-R0.md)
- [UI-R1 技术选型与浏览器证据](UI-R1.md)

Owner 确认设计后再启动 UI-R2。**PRODUCTION HOLD**。

