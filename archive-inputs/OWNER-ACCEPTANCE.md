## rc.5 Owner VMware 验收清单

**SITE ACCEPTANCE PENDING · PRODUCTION HOLD**

产品合并提交为 `2d04265bae20d3e63e4034e605d77753775caddf`，Tree 为 `8404c701300183bbd726510e03d2d91fee2dd9a9`。在本归档校验完成并取得现场窗口授权后执行。隔离工程结果见 [CI.json](CI.json)。VMware 升级路径使用本目录的正式候选包与 [安装手册](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/2d04265bae20d3e63e4034e605d77753775caddf/docs/DEPLOYMENT.md)。

- [ ] Ubuntu 22.04 VMware 从已确认的 rc.4 直接升级到已校验的 rc.5。先建立升级前快照，并检查 APT、dpkg 活动及现有 Nginx 版本。
- [ ] 验证新版运行总览、上游配置、共享连接、系统诊断和日常操作。
- [ ] 使用原有密码登录，并核对 Renderer 配置、Origin/CDN、Token 保留、TLS、ACL 和管理入口。
- [ ] 实际重启，检查四个常驻服务、配置事务和 Recovery Gate。
- [ ] 抽检 DNS 故障恢复，记录实际业务恢复。
- [ ] 核对 DHCP 管理地址变化、入口迁移及管理回退。
- [ ] 用真实 OBS Browser Source 打开真实 H5 积分榜，检查画面、WSS、重连及数据更新。
- [ ] 验证缓存命中及真实回源。
- [ ] 在授权窗口验证实机回滚及配置事务恢复。
- [ ] 在授权窗口验证真实 APT 和 needrestart 的完整触发链，记录服务状态和业务恢复。


归档内的安装、浏览器和 WSS 结果来自隔离环境。将现场验收和脱敏证据记录在 [Issue #13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13)。
