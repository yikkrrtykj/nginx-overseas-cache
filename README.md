# Nginx Overseas Web Cache

为可信赛事内网提供 Renderer 入口。Nginx 做 HTTPS 源站转发、静态缓存和域名改写。Go Fanout 按来源、Token、频道和渲染模式共享 WebSocket。Go Admin 提供连接、流量、系统诊断、上游配置和配置回滚。

**当前工程候选** [v2.0.0-rc.4](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4) 已完成隔离工程验收，等待 Owner VM 与现场验收。**PRODUCTION HOLD**。

产品构建 Commit 为 `dca34e4aeb1c4467f46552363dc693fddfba2768`，Tree 为 `05eee4ca6f1b0ab54f405ce82a868136fb069039`。归档 Commit 为 `d90309de3142b41c00276691f5d2d18d2cee0cc0`。本页来自独立文档提交。

[永久下载 release.zip](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4/release.zip) · [归档记录](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4/ARCHIVE.md) · [标准 CI](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47173830807) · [恢复专项](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47187977998) · [原生发布验证](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47188038098) · [A05 启动矩阵 12/12](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/47289980142)

[历史 rc.3 下载与回退参考](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/d1ce5efda2e064494cfe6e22c6128c4ed28a3689/archives/v2.0.0-rc.3) · [现场验收 #13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13)

| Ubuntu | 架构 | Nginx | 支持状态 |
|---|---|---|---|
| 22.04 LTS | amd64 / arm64 包 | 原装 1.18 需适配 nginx.org 签名包 | 官方 amd64 来宾机完成全生命周期验收。原生 arm64 验证在 Ubuntu 24.04 |
| 24.04 LTS | amd64 / arm64 | Ubuntu Nginx ≥1.19.3 | 已支持 |
| 26.04 LTS | amd64 / arm64 | Ubuntu Nginx ≥1.19.3 | 已支持 |

| 入口 | 端口 | 可达范围 |
|---|---:|---|
| Renderer | 23333 | Nginx 允许的渲染网段 |
| Admin | 23000 | 回环及新安装检测到的可信 IPv4 管理子网 |
| Fanout | 3001 | 回环 |
| Nginx health | 23334 | 回环 |

## 安装与升级

以下命令用于经授权的 Owner 测试机。先执行下载校验，再在同一个 Bash 会话选择升级或全新安装。保留解包目录供复验和恢复使用。

### 下载和校验

```bash
set -euo pipefail
if ! command -v curl >/dev/null || ! command -v unzip >/dev/null; then
  sudo apt-get update
  sudo apt-get install -y --no-install-recommends ca-certificates curl unzip
fi
version=v2.0.0-rc.4
case "$(dpkg --print-architecture)" in
  amd64) arch=amd64 ;;
  arm64) arch=arm64 ;;
  *) echo "Unsupported architecture" >&2; exit 1 ;;
esac
work_dir=$(mktemp -d "$PWD/overseas-cache-rc4.XXXXXX")
cd "$work_dir"
curl --fail --silent --show-error --location --retry 3 \
  --output release.zip 'https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4/release.zip'
printf '%s  %s\n' '9dba021f63746f0c80b2ea0263993587adefb1cf849221eedd10770346983d36' release.zip | sha256sum --check --strict
unzip -q release.zip
sha256sum --check --strict SHA256SUMS
archive="nginx-overseas-cache-$version-linux-$arch.tar.gz"
tar -xzf "$archive"
cd "${archive%.tar.gz}"
```

### rc.3 升级至 rc.4

在现有 Ubuntu 22.04 VMware 创建升级前快照。已满足 Nginx 1.19.3、模块及配置要求的系统可直接继续。原配置、管理密码记录、TLS、ACL 和缓存随升级保留。安装器通过 `install` 识别现有 V2 并走升级事务。

```bash
sudo ./bin/overseas-ops preflight --archive "../$archive" --checksums ../SHA256SUMS
sudo bash scripts/install-admin.sh install
sudo /opt/overseas-cache-v2/bin/overseas-ops doctor --deep
sudo nginx -t
systemctl is-active nginx overseas-cache-admin.service \
  ws-fanout.service overseas-cache-diagnostics.service
```

用安装器打印的原管理地址登录，核对安装及运行版本、配置、缓存流量和诊断状态。检查 Renderer 入口、WSS 接收及 Nginx 回源。需要恢复到本次升级前的精确 rc.3 环境时，使用升级前 VMware 快照。

### 全新安装

Ubuntu 24.04 和 26.04 的干净系统可安装发行版 Nginx。包要求 Nginx 1.19.3 或更高版本。

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends nginx ca-certificates
```

Ubuntu 22.04 若尚未安装 Nginx，或仍为发行版 1.18，先审阅签名 nginx.org Jammy 依赖计划。

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends ca-certificates curl gnupg
bash scripts/prepare-nginx.sh --plan
```

确认计划、备份和维护窗口后执行依赖准备。

```bash
sudo bash scripts/prepare-nginx.sh --apply
```

依赖满足后执行 Preflight 和安装，并按交互提示设置初始管理密码。

```bash
sudo ./bin/overseas-ops preflight --archive "../$archive" --checksums ../SHA256SUMS
sudo bash scripts/install-admin.sh install
sudo /opt/overseas-cache-v2/bin/overseas-ops doctor --deep
sudo nginx -t
systemctl is-active nginx overseas-cache-admin.service \
  ws-fanout.service overseas-cache-diagnostics.service
```

唯一可信 RFC1918 管理网卡及网段明确时，默认保留回环并启用该管理网段。多网卡可在上面的安装步骤用 `sudo bash scripts/install-admin.sh install --lan-interface=设备名` 显式选接口，或用 `sudo bash scripts/install-admin.sh install --loopback` 仅监听回环。回环模式用 `ssh -L 23000:127.0.0.1:23000 operator@server` 后访问 `http://127.0.0.1:23000/`。

通过安装器打印的 Management URL 与用户名登录。需要 LAN HTTPS 时，在受保护的 `/etc/nginx/overseas-cache/admin-v2.env` 中按批准 IP 和 CIDR 设置 `OVERSEAS_ADMIN_HOST`、`OVERSEAS_ADMIN_ALLOWED_NETWORKS`，配置 `OVERSEAS_ADMIN_TLS_CERT`、`OVERSEAS_ADMIN_TLS_KEY` 和对应的 `OVERSEAS_ADMIN_ALLOWED_HOSTS`，移除 `OVERSEAS_ADMIN_ALLOW_HTTP`。确认证书名称及信任链正确，再在授权窗口重启 Admin 并运行 Doctor。使用可信管理网络核对 HTTPS 登录及 ACL。详见[部署说明](docs/DEPLOYMENT.md)。

### Owner 复验与恢复

从批准的管理网络验证登录、配置读取、诊断采样、Renderer 和 WSS 实际数据，再核对来自其他网段的访问边界。发生中断时由 Recovery Gate 回放事务。需要同次开机恢复时，从已校验包目录运行 `sudo bash scripts/install-admin.sh recover`，随后重新运行 Doctor。升级失败的自动恢复使用本次升级前的事务快照。安装器的 `rollback` 恢复首次安装 V2 前的原始快照。完整的 rc.3 测试机回退依赖升级前的 VMware 快照。

### 赛事维护

Preflight、Doctor 和控制台高级诊断只读显示 APT、needrestart 和待重启状态。自动安全更新开启只提示部署风险。赛事前在维护窗口安装安全补丁，完成所需重启和业务验收，经管理员授权后才暂停自动更新。比赛结束后恢复原策略并安排补丁。隔离实验已验证受控 systemd 批量重启，实际 APT 软件包升级触发链仍待单独验收。

[赛事维护流程](docs/DEPLOYMENT.md#event-maintenance) · [现场验收清单](docs/PREPRODUCTION-SITE-CHECKLIST.md)

## 控制台

以下是实际 rc.4 产品界面，使用合成数据。查看 [移动端](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4/screenshots/rc4-b-normal-traffic-390x844.png)、[维护策略摘要](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4/screenshots/rc4-b-maintenance-summary-1440x900.png)和[完整截图](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4/screenshots)。

![rc.4 控制台桌面截图](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4/screenshots/rc4-b-normal-traffic-1440x900.png)

## 构建和长期归档

生产运行依赖为 Nginx、systemd、CA 及 Preflight 列出的系统命令。Go、Node.js、npm 和 Python 用于构建或测试。已装 V1 的站点保留其回滚资产。

```sh
npm --prefix web ci --ignore-scripts
npm --prefix web run typecheck
npm --prefix web run build
go test ./...
go vet ./...
```

运行 `node web/node_modules/playwright-core/cli.js install chromium` 及 `npm --prefix web run browser` 可在 `artifacts/browser/` 生成截图。使用 `bash scripts/build-release.sh v2.0.0-rc.4` 从本页所列产品提交的独立检出重建发布包。旧版从 [固定 Git 基线](docs/RELEASE.md#rebuilding-historical-fixtures) 重建，再与候选归档记录核对。

- [架构与权限](docs/ARCHITECTURE.md) · [API](docs/API.md) · [安全边界](docs/SECURITY.md) · [界面规范](design.md)
- [rc.4 健康和控制台验收](docs/RC4-B-QUALIFICATION.md) · [rc.3 工具链审计与回归范围](docs/RC3-QUALIFICATION.md) · [Renderer 验收](docs/RENDERER-ACCEPTANCE.md) · [历史基线](docs/LEGACY-RETIREMENT.md) · [现场清单](docs/PREPRODUCTION-SITE-CHECKLIST.md)
