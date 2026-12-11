# UI-R0 · 运维控制台研究与设计

审计对象是 [rc.4 产品提交 dca34e4](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/dca34e4aeb1c4467f46552363dc693fddfba2768)。GitHub 已核对 main、产品 Commit/Tree 和 [归档 Commit d90309d](https://github.com/yikkrrtykj/nginx-overseas-cache/commit/d90309de3142b41c00276691f5d2d18d2cee0cc0)。设计在 [Issue #21](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/21) 评审。

## 审计与信息架构

| 现有入口和证据 | 使用场景 | 研究原型的呈现 |
| --- | --- | --- |
| [单页控制台](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/dca34e4aeb1c4467f46552363dc693fddfba2768/web/static/index.html) 同时展示连接、流量、健康和配置 | 值班人员进入后判断转发是否异常 | 总览保留业务告警、当前指标、共享组、本机组件和请求样本。告警链接进入对应的排查页 |
| [Fanout 状态](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/dca34e4aeb1c4467f46552363dc693fddfba2768/web/src/api.ts) 包含快照、上游连接及握手、组内客户端、队列和重连 | 定位仅发生在个别频道的异常 | 独立共享连接页按频道、来源、模式和上游状态筛选。组内连接时长、重连代数放入侧栏 |
| [Nginx 流量读接口](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/dca34e4aeb1c4467f46552363dc693fddfba2768/docs/API.md) 取日志尾部，六个 5 分钟桶 | 核对时间窗内的上游请求和缓存命中 | 单独展示采样窗口、总请求、命中率、响应量和上游请求。详细页提供 HIT/MISS/BYPASS 数量 |
| [RC4-B 健康契约](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/dca34e4aeb1c4467f46552363dc693fddfba2768/docs/RC4-B-QUALIFICATION.md) 用独立的健康、采样和恢复状态 | 查明本机服务失败、暂时缺样本和恢复阶段 | 总览显示本机服务、空间压力和可行动告警。诊断页提供状态证据、样本时间和恢复门禁 |
| [配置和恢复流程](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/dca34e4aeb1c4467f46552363dc693fddfba2768/web/src/configuration.ts) 包含候选、参数、差异核对与退回 | 通常只有维护窗口会写配置 | 配置独立在导航底部。原型演练识别、差异核对、取消、模拟应用、模拟回滚 |
| 会话、密码、退出与同源鉴权 | 进入或结束运维会话 | R0 保留为产品入口契约。R1 从已进入控制台的操作体验开始 |

同页主信息按「发现异常 → 找到受影响连接或服务 → 查看证据」排序。构建版本和样本时间的语义各自独立。配置页保留填写状态，跨到诊断页再返回后可继续。上线设计仍需 Owner 确认默认总览、移动端列优先级，以及连接明细下钻。

## 状态语义

| 数据状态 | 页面行为 | 产品接入需要保留的证据 |
| --- | --- | --- |
| 正常 / 活跃 | 展示真实数字和带文字的就绪状态 | 快照时间与每组上游握手 |
| 业务异常 | 总览显示业务告警，现存连接数仍可查看 | `status.quality`、组状态及队列增量 |
| 正在采集 / 缺数据 | 指标用「—」，状态显示等待采样 | 首次采集与未知值 |
| 样本过期 / 读取失败 | 连接数字不沿用旧值，保留最近样本时间或失败状态 | 时间阈值与 API 失败分别处理 |
| 恢复中 | 诊断显示恢复阶段，业务可达性等待验证 | 当前启动记录、恢复门禁与健康 |
| 服务故障 | 明确指出故障组件和当次证据 | 本机服务状态与可验证的时间戳 |
| 空连接 | 有效空快照显示 0，并说明当前没有活跃连接 | 可用快照及空数组 |
| 未配置 | 跳到配置页，暂无连接指标 | Renderer 配置与采样状态分开 |

生产契约还包含 per-service retained/aging/expired、管理监听、缓存边界、软件维护状态、ACL、备份与事务细节。UI-R2 需要按现有 API 语义逐项接入。缓存卷压力按 RC4-B 的 `(total - available) / total` 计算，并区别于缓存目录实际占用。

## 设计系统

| shadcn/ui 参考 | 原型决策 |
| --- | --- |
| [Sidebar](https://ui.shadcn.com/docs/components/base/sidebar) | 桌面固定导航，移动保留五个直接可达的导航项。当前页用文字、高亮和 `aria-current` 标记 |
| [Theming](https://ui.shadcn.com/docs/theming) | 用 CSS 变量表示背景、前景、主色、边框、焦点与状态色。白色表面和 12px 圆角，标题聚焦当前工作，表格使用等宽数字 |
| [Badge](https://ui.shadcn.com/docs/components/radix/badge) / [Table](https://ui.shadcn.com/docs/components/radix/table) | 状态有文本和色彩双编码。总览移动版优先显示频道、握手状态与客户端。完整表格区域可键盘聚焦并横向滚动 |
| [Sheet](https://ui.shadcn.com/docs/components/radix/sheet) / [Dialog](https://ui.shadcn.com/docs/components/radix/dialog) | 抽屉适合连接证据。差异确认居中，默认焦点给取消。Escape 关闭后回到发起控件 |
| [Open Code](https://ui.shadcn.com/docs) | React 原型按 MIT 源码改编 Button、Badge、Card、Dialog、Sheet。Native 原型使用原生语义元素和同一组 Token |

图表六柱均提供可读时间和计数，移动端保持同样六个桶。默认紧凑版使用 14px 基础字号和 12–14px 数据密度，保留可见焦点和系统减少动态效果设置。样本仅使用保留域名和模拟数据。

