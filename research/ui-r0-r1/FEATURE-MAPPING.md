# rc.4 功能与 API 映射

产品依据为 [main 的 API 文档](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/fef0eac8a94451ca286924b15bf299f03f4d38b9/docs/API.md)、[生产 TypeScript 契约](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/fef0eac8a94451ca286924b15bf299f03f4d38b9/web/src/api.ts)、[诊断采集实现](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/fef0eac8a94451ca286924b15bf299f03f4d38b9/internal/ops/health.go) 与 [RC4-B 证据规则](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/fef0eac8a94451ca286924b15bf299f03f4d38b9/docs/RC4-B-QUALIFICATION.md)。表中的路径均从现有 `/api/v2/` 起算。

## 连接、流量和首页

| 功能 | 现有字段 | 目标位置及证据规则 |
| --- | --- | --- |
| 快照 | `status.version/available/state/message/generatedAt` | 总览、共享连接。无有效快照时不给出当前数字。V1 读取缺少 V2 细分字段时显示未知 |
| 内网客户端和实际海外连接 | `status.localClients/upstreamConnections` | 总览四指标。海外数为已建立的上游套接字 |
| 共享组与应用握手 | `status.activeHubs/acknowledgedClients` | 总览四指标。应用握手与 WebSocket 建连独立 |
| 减少的连接 | `status.savedUpstreamConnections` | 连接质量区，当前有效快照估计 |
| 当前业务异常 | `status.quality.alertCode/link/recentGrowth` | 总览和连接质量。增长状态有近时证据时单独显示 |
| 累计连接异常 | `status.reconnects/slowDisconnects/queueOverflows` | 连接质量，明确为启动以来累计。缺失或旧快照不作当前判据 |
| FANOUT 与系统运行时间 | `status.uptimeSeconds`、`diagnostics.uptimeSeconds` | 本机健康底部独立显示 |
| 共享组详情 | `status.groups[].origin/channel/mode/tokenId/localClients/acknowledgedClients/upstreamConnected/upstreamReady/queuedMessages/reconnects/generation/connectedSeconds` | 表格和抽屉。UI-R2 用已脱敏组标识区分不同身份，原型样本的频道唯一。Token ID 不展示 |
| 请求采集和时间窗 | `traffic.state/nginxState/observedAt/windowFrom/windowThrough/sampleBounded` | 流量页标注采样窗口、截取与不可用；细分状态用对应读模型 |
| 请求和桶 | `traffic.entries/errors/responseBytes/hitResponseBytes/upstreamRequests/counts/points[].time/points[].entries/points[].upstreamRequests` | 请求、命中率、错误、响应量、回源和六桶趋势。命中率保留生产分母语义，额外字节字段保留契约 |
| 未配置 | `diagnostics.rendererConfigured` | 独立空态，不把无配置视作无流量故障 |

## 系统诊断

| 功能 | 现有字段 | 目标位置与解释 |
| --- | --- | --- |
| 健康与恢复阶段 | `diagnostics.health.state/phase/sample` | 顶部健康、采样与告警。旧接口提供 `freshness/ageMs`，V2 适配时单独处理 |
| 证据时效 | `health.sample` 与各证据的 `state/ageMs/observedAt/sampleFailed`，另有 `diagnostics.generatedAt/serverTime` | 版本与采样、每个服务和资源。保留上次证据时显示其来源与观测时间 |
| 核心与辅助进程 | `health.services[].id/lifecycle/evidence`，`services[].id/active/state/result/observedAt/sampleFailed` | 常驻 Nginx、Admin、Fanout、Diagnostics。配置与恢复组含 Config Helper、Config Socket、Recovery Service |
| 运行映像 | `health.services[].version/versionRetained`、`services[].executableIdentity/runningMatchesDisk` | 服务卡显示已验证、不一致、未验证、不适用。保留映像不一致不冒充本次进程失败 |
| 自动重启次数 | `services[].automaticRestarts` | 服务级累计，保留证据时明确为上次观测 |
| 安装版本、Commit、架构和协程 | `diagnostics.installedVersion/installedCommit/architecture`、`status.goroutines` | 版本与采样，安装元数据不被误判为进程映像比对 |
| 安装事务 | `health.checks[id=pending-install].result/evidence` 及 `checks[]` 兼容字段 | 变更与恢复 |
| 配置事务 | `health.checks[id=pending-config].result/evidence` | 变更与恢复 |
| Recovery Gate | `health.checks[id=recovery-gate].result/evidence` | 变更与恢复，按后端分项阈值显示时效 |
| 原始快照 | `health.checks[id=original-snapshot].result/evidence` | 变更与恢复，区分通过、未深度验证、不可用 |
| Nginx 恢复 | `diagnostics.recovery.phase/current/observedAt` | 变更与恢复，区分本轮与历史记录 |
| 告警 | `health.alerts[].id/severity/component/reasonCode/targetId/evidence` | 当前告警及回链，严重度和时效分开。浏览器请求失败是客户端状态 |
| 管理入口 | `management.policy/requiresAuthorization/policyPreserved`、`management.listeners[].scope/state/reason/observedAt/currentBoot` | 管理入口与安全回退。LAN、回环与显式入口由 scope 标识。回环回退时显示策略保留和授权恢复 |
| 缓存卷 | `health.disk.totalBytes/availableBytes/pressureBytes/pressurePercent/usedBytes/reservedBytes/evidence`、`cacheVolume.filesystemBytes/filesystemAvailableBytes` 与 `cacheAt/cacheFailed` 兼容读数 | 缓存卷小卡与容量详情。后者的旧路径为 `cacheVolume.filesystemBytes` 和 `cacheVolume.filesystemAvailableBytes`。压力包括保留块 |
| 安全更新、服务重启和系统重启 | `maintenance.securityUpdates/serviceRestarts/automaticReboot/customRestartPolicy` | 系统维护政策 |
| 定时器、APT、待重启 | `maintenance.aptDailyTimer/aptUpgradeTimer/periodicUnattendedUpgrade/activity/rebootRequired/observedAt` | 系统维护政策，标注样本时效 |

## 会话、配置和变更

| 功能 | 现有 API 或客户端事实 | 目标位置 |
| --- | --- | --- |
| 登录、会话、退出 | `GET session`、`POST login/logout`，`username/password`，HttpOnly Strict 会话 | 独立登录与账户菜单 |
| 改密 | `POST password`，`currentPassword/newPassword`，全会话撤销 | 账户菜单并回到登录 |
| Renderer 配置 | `GET config`，`originHost/cdnHost/channelId/accountId/tokenPresent`。写入用 `POST config`、可选 `token` | Renderer 表单，确认显示 Token 保留或替换 |
| 网页识别 | `POST discover`，`sourceUrl/evidenceUrl`，返回 `sourceHost/recommendedHost/channelId/accountId/token/candidates/warnings`。候选有 `host/types/samples/compatible/verified/valid` | 网页及可选 F12，合成候选填入。真实候选类型、验证与警告在生产适配时按契约展示 |
| 未保存、验证、确认、失败 | 客户端草稿与差异、业务成功标志及错误信息 | 配置工作区及确认对话框。仅确认后的应用写入 |
| 配置历史及回滚 | 成功写入返回 `backup`，`POST rollback` 接收已知备份标识并返回新备份 | 本会话生成的备份及手工输入。原型历史来自内存中的模拟响应 |
| CSRF 与安全 | 会话 nonce 及过期、单次使用、403 获取新配置、401 会话失效、同源验证 | UI-R2 复用既有生产客户端与认证。原型操作留在本页内存，仅保存主题和导航偏好 |

## 单独记录的后续建议

跨会话配置历史需要独立的脱敏备份列表接口、权限和保留策略评审。UI-R2 初次实施支持本会话返回的备份 ID 和已有手工回滚入口。连接历史时间序列、独立的映像观测时间字段和目录级容量可作为后续提案，当前数据映射仅使用 rc.4 可用字段。

