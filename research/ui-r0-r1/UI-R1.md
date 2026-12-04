# UI-R1 · 技术选型与浏览器验证

**建议 UI-R2 采用 Native TypeScript，沿用本轮信息架构和 shadcn/ui 组件规则。** 现有产品已经使用 TypeScript、原生 DOM 和 Go 内嵌静态资源。两版在相同的设计、数据和测试条件下均通过验收，Native 可以沿用现有的组件扩展与发布路径。React 对未来复杂跨页状态和嵌套交互有优势。

## 技术对照

| 维度 | Native TypeScript | React + shadcn/ui |
| --- | --- | --- |
| 首屏实际加载的 JS + CSS | 35.9 KiB，gzip **13.1 KiB** | 291.6 KiB，gzip **92.1 KiB** |
| JS 单项 gzip | 9.2 KiB | 88.3 KiB |
| 视图组织 | 原生表单和事件委托，浏览器侧无框架 | React 声明式状态和组件组合 |
| 对话框与抽屉 | HTML `dialog.showModal()`，显式处理初始焦点和归还 | shadcn/ui Dialog / Sheet 改编，Radix 承担焦点约束和 Escape |
| 组件与构建维护 | 沿用现有 TypeScript、DOM 与 Go Embed 工程习惯 | 需要管理 React 与 Radix 版本、改编组件和运行资产集成 |
| 与产品集成 | 可分步映射到现有页面、同源 API 和静态嵌入 | 需要新增生产构建接线及适配测试，复杂组件可获得一致的状态模型 |

体积取同一份 Vite 正式构建，并将 Chromium 首屏取得的脚本和样式分别 gzip 后相加。CSS、图标和演示数据的共享块均计入两个入口的首次加载。两套页面在验收中均无业务 API 或外部资源请求。

React 版按 [固定的 shadcn/ui registry 提交](https://github.com/shadcn-ui/ui/tree/a3ba5d44947e53034ac124f728e20b3b5b20e53f/apps/v4/registry/new-york-v4/ui) 改编 Button、Badge、Card、Dialog 和 Sheet，并附 MIT 授权文本。两个原型使用同一组语义化颜色、间距和控件状态。

## 浏览器证据

[构建与浏览器运行](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47341571719) 在 Ubuntu 24.04 上使用 Chromium 145.0.7632.6 与 Noto CJK。截图与体积来自同一个构建提交 `6bcbb043b5f660644f87f986c37ab24ca65d5662`。两套原型各通过 9 组检查。

| 检查 | Native | React |
| --- | --- | --- |
| 1920×1080、1440×900、1280×720 和 390×844 总览（4 组） | 通过 | 通过 |
| 从告警进入连接，搜索、过滤及无匹配，键盘打开、Tab 环绕、Escape 关闭和归还焦点 | 通过 | 通过 |
| 六个请求采样桶与缓存分布 | 通过 | 通过 |
| 状态切换、缺失值与有效零值、刷新和诊断锚点 | 通过 | 通过 |
| 表单校验、候选填入、差异核对、取消、模拟应用与回滚 | 通过 | 通过 |
| 页面无浏览器错误，客户端零外部或业务 API 请求 | 通过 | 通过 |

Native 在本机 Chrome 158 另通过同一套操作检查。近期浏览器环境与合成数据构成本轮证据范围。产品登录、真实 Renderer 和现场回归由后续产品阶段覆盖。

| 截图 | Native TypeScript | React + shadcn/ui |
| --- | --- | --- |
| 1440×900 | [浏览器截图](evidence/native-overview-1440.jpg) | [浏览器截图](evidence/react-overview-1440.jpg) |
| 390×844 | [浏览器截图](evidence/native-overview-390.jpg) | [浏览器截图](evidence/react-overview-390.jpg) |

[完整 PNG 截图，包括连接抽屉、样本过期和配置差异](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47341571719/artifacts/15845850390) · [机器可读的浏览器报告](evidence/browser-report.json)

## Owner 评审

确认告警优先级、移动端保留的字段、诊断覆盖范围、配置核对方式及技术选型后，再启动 UI-R2。研究目录位于产品的 Go 静态资源嵌入根和发布打包清单之外。**PRODUCTION HOLD**。
