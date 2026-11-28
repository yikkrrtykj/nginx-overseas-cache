# Hallmark Console / Graphite

这是用于控制赛事渲染代理的运维控制台。首页优先显示连接实际数量、握手和共享组细节。缓存数字来自 Nginx 访问日志。配置与诊断沿页面锚点访问，避免在值班过程中丢失上下文。

界面资源随 Go Admin 打包。设计令牌集中在 `web/static/app.css` 的 `:root`，复用节点和交互构件在 `web/src/components.ts`。

| 令牌 | 应用 |
|---|---|
| `--bg`, `--rail`, `--panel`, `--raised` | 石墨色页面、侧栏、表单和表头的层级 |
| `--border`, `--radius`, `--shadow` | 细边框、6px 圆角及弹窗浮层 |
| `--text`, `--muted`, `--dim` | 文本、次级说明、时间与辅助信息 |
| `--primary`, `--readout` | 琥珀色主操作、冷蓝色数字和可打开的连接 |
| `--good`, `--warn`, `--bad` | 带文字及图形的运行和错误状态 |
| `--font`, `--mono` | 系统字体，标识、时间和数据读数使用等宽数字 |
| `--gap`, `--row-height`, `--action-height`, `--icon` | 16px 主间距、48px 行、38px 控件、17px 图标 |
| `--focus` | 2px 可见焦点，键盘操作与鼠标操作均有可感知状态 |

- 表格列头、单位和时间戳保持可读。窄屏滚动共享组表格，页面列在 820px 和 590px 断点逐步收为单列。
- 原生表单用于登录、配置、识别和改密。统一使用显式标签、可见焦点、原生模态对话框与操作反馈。
- 共用状态词为正常、降级、未知、未配置、过期、不可用、异常、读取中和暂无数据。缺失数字使用破折号，正常且无活跃连接可显示 0。
- 共享组明细使用 Inspector。趋势使用原生数值条，保留时间与实际数量。配置确认只说明 Token 操作类型。
- 动画限于浏览器的锚点滚动，系统启用 reduced motion 时取消滚动动画。

参考 Linear 的导航与层级、Cloudflare 的缓存结果语义、UniFi 的对象下钻、Grafana 的时间与数据来源和 Vercel 的可追溯配置状态。站内布局、图标及配色由本仓库维护。

任何 UI 交付都要在真实浏览器检查表格、布局、对比度、焦点、弹窗与离线加载。使用 [界面基准脚本](tests/browser.cjs) 同时生成 V1/V2 四种尺寸及加载、空、错误、过期场景。截图数据来自隔离测试夹具。

The diagnostics section reuses Graphite's existing description lists and numeric
labels. Live status, observed traffic and system inspection timestamps are kept
independent. Protected diagnostics that are absent or expired display
`UNAVAILABLE` or `STALE`.
