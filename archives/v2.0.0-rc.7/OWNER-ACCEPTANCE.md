## rc.7 Owner VMware 验收清单

**SITE ACCEPTANCE PENDING · PRODUCTION HOLD**

产品提交为 `7e48c29f6dd6b5845ca0f4a8e8e7f1bd7e7ad898`，Tree 为 `6837f09fa9dcd7b06a70a979ce0b3d310e6bde5e`。在本归档校验完成并取得现场窗口授权后执行。隔离工程结果见 [CI.json](CI.json)（29/29 PASS）。VMware 升级路径使用本目录的正式候选包与 [安装手册](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/7e48c29f6dd6b5845ca0f4a8e8e7f1bd7e7ad898/docs/DEPLOYMENT.md)。

- [ ] Ubuntu 22.04 VMware 从已确认的 rc.4、rc.5 或 rc.6 直接升级到已校验的 rc.7。先建立升级前快照，并检查 APT、dpkg 活动及现有 Nginx 版本。
- [ ] 验证新版运行总览、上游配置、共享连接、系统诊断和日常操作（确认非总览页跳过周期性流量轮询、切回总览立即刷新、首次识别失败不锁死手动保存，以及管理策略/就绪原因中文文案正常显示）。
- [ ] 使用原有密码登录，并核对 Renderer 配置、Origin/CDN、Token 保留、TLS、ACL 和管理入口。
- [ ] 实际重启，检查四个常驻服务、配置事务和 Recovery Gate。
- [ ] 抽检 DNS 故障恢复，记录实际业务恢复。
- [ ] 核对 DHCP 管理地址变化、入口迁移及管理回退。
- [ ] 用真实 OBS Browser Source 打开真实 H5 积分榜，检查画面、WSS、重连及数据更新。
- [ ] 验证缓存命中及真实回源（覆盖去重后的 `location /` 动态回源与 `/templates-auth/` 静态 JS 缓存路径）。
- [ ] 在授权窗口验证实机回滚、配置事务恢复及 logrotate 按日轮转配置（`maxsize 20M`）。
- [ ] 在授权窗口验证真实 APT 和 needrestart 的完整触发链，记录服务状态和业务恢复。

归档内的安装、浏览器和 WSS 结果来自隔离环境。将现场验收和脱敏证据记录在 [Issue #13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13)。
