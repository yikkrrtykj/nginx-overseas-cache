# UI-R1 最终设计与 Owner 资格报告

[Issue #21](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/21) · [Draft PR #22](https://github.com/yikkrrtykj/nginx-overseas-cache/pull/22) · [预览打开方式](README.md)

基线 main 为 `fef0eac8a94451ca286924b15bf299f03f4d38b9`，Tree `2d9f988bdee05a88ff3b2f06fd8e20cb8f2dbc54`。复核前的设计 HEAD 为 `8607679299cb964fbb91c9a6c482fad67483071c`，Tree `d9cbc8004820a90bd2d84bf36c1617d3ad7cb1a8`。基线通用 7/7、发布及原生 3/3、UI 专项已通过。

## Owner 评审结论

选定 **Native TypeScript**，建议默认 **Neutral Dark + B 顶部五页面**。相同业务数据和操作用例均走了 A、B 和三页 C。测量记录来自真实 Chromium 上的 1440×900 页面，宽度为主内容区的布局宽度，含内边距。

| 任务 | A 侧栏五页 | B 顶部五页 | C 顶部三页 |
| --- | --- | --- | --- |
| 运行总览及业务告警 | 1252px，显示当前业务异常 | 1440px，同一告警与指标 | 1440px，额外包含段落直达导航 |
| 从告警查共享连接 | 1 次进入独立连接页并聚焦组 | 1 次进入独立连接页并聚焦组 | 1 次滚到总览的表格并聚焦组 |
| 从总览打开流量 | 1 次进入独立流量页 | 1 次进入独立流量页 | 1 次跳到总览的流量段 |
| 管理入口与回退 | 进入独立诊断页 | 进入独立诊断页 | 进入独立诊断页 |
| 网页识别与变更核对 | 进入独立配置页 | 进入独立配置页 | 进入独立配置页 |
| 同屏真实截图 | [A](evidence/final-native/native-navigation-side.png) | [B](evidence/final-native/native-navigation-top.png) | [C](evidence/final-native/native-navigation-compact.png) |

三页方案使查看短摘要方便，但连接筛选和完整缓存明细扩大了总览的垂直范围。顶部五页取回侧栏空间，同时保留连接和流量的独立工作区。侧栏仍作为布局候选。

## 视觉与行为证据

| 内容 | 浏览器截图 |
| --- | --- |
| 深色 / 浅色总览 | [Neutral Dark · 1920×1080](evidence/final-native/native-overview-dark-1920.png) · [Neutral Light · 1440×900](evidence/final-native/native-overview-light-1440.png) |
| 完整系统诊断 | [所有分组](evidence/final-native/native-diagnostics-dark-1440.png) |
| Renderer 配置 | [配置页](evidence/final-native/native-configuration-dark.png) |
| 正常与异常 | [正常业务](evidence/final-native/native-state-live.png) · [多故障组合](evidence/final-native/native-state-multi.png) |
| 移动总览 | [390×844](evidence/final-native/native-overview-dark-390.png) |

仓库中的精选截图来自 Windows Chrome 158.0.8127.108 的最终 Native 原型。视觉审查覆盖桌面深浅布局、三种导航、诊断分组以及移动表格。桌面复审后并排区域以实际内容确定高度，标题与场景控制共用一行，流量摘要保持四列，诊断服务拆成常驻和配置恢复两组。组合状态截图可见当前 Nginx 故障、分项证据过期、容量告警、回环回退及历史映像错误。

| 验证 | 结果 |
| --- | --- |
| Native 本机真实浏览器 | 40/40 组通过，涵盖八档深浅视口 |
| 对比度最低值 | 深色文字 7.54:1、控件边界 3.50:1。浅色文字 6.86:1、控件边界 3.31:1 |
| 更新与可操作性 | 周期变化、故障到恢复、焦点、抽屉、配置输入、滚动位置和深链接检查 |
| 账号和配置 | 本地演示账号、密码轮转、退出、F12、Token、草稿、校验、确认、失败及回滚 |
| 生产与访问边界 | 观察窗内零外部资源和业务 API 请求。使用独立合成样本 |

当前 PR 的 UI 专项在 [Checks](https://github.com/yikkrrtykj/nginx-overseas-cache/pull/22/checks) 留存八档图像、其他诊断场景及打包后的 Native 复验。原始 React 版与既有截图在 [初版记录](UI-R1.md) 中保留。测试以 Chromium 和合成数据为范围，Owner 的设计批准仍待确认。

[DESIGN.md](DESIGN.md) · [功能与 API 映射](FEATURE-MAPPING.md) · [UI-R2 实施计划](UI-R2-PLAN.md)

**保持 Draft。Owner 确认后才启动 UI-R2。PRODUCTION HOLD。**

