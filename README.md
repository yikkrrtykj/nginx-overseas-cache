# Nginx Overseas Web Cache

为可信赛事内网提供 Renderer 入口。Nginx 做 HTTPS 源站转发、静态缓存和域名改写。Go Fanout 按来源、Token、频道和渲染模式共享 WebSocket。Go Admin 提供连接、流量、系统诊断、上游配置和配置回滚。

**当前工程候选** [v2.0.0-rc.3](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/d1ce5efda2e064494cfe6e22c6128c4ed28a3689/archives/v2.0.0-rc.3) 已合入，隔离验收通过，等待 Owner 复验。真实现场验收见 [#13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13)。**PRODUCTION HOLD**。

安装包来自运行时提交 `e5c71103dbb794b441708ff48958b2758aeaa140`，Tree `b664a7ffd20013e6360744038cd6ca1135963d96`。首页下载指南单独提交。详情见 [归档记录](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/d1ce5efda2e064494cfe6e22c6128c4ed28a3689/archives/v2.0.0-rc.3/ARCHIVE.md)、[标准 CI](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46299497517)、[恢复矩阵](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46299520824)、[原生发布验证](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46299522857) 和 [Jammy 同次开机恢复](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/runs/46299508038)。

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

下列命令适用于 Ubuntu Bash。下载地址固定到公开归档 Commit，校验 ZIP 和其中的清单，再按系统架构解包。保留生成的工作目录供复验和恢复使用。

### rc.2 升级到 rc.3

先保存 VMware 快照。已经满足 Nginx 版本、模块及配置要求的 Ubuntu 22.04，包括已适配 nginx.org Nginx 1.30.8 的主机，直接执行下面的升级命令。已有管理绑定、ACL 和密码随升级保留。

```bash
(
set -euo pipefail
if ! command -v curl >/dev/null || ! command -v unzip >/dev/null; then
  sudo apt-get update
  sudo apt-get install -y --no-install-recommends ca-certificates curl unzip
fi
version=v2.0.0-rc.3
case "$(dpkg --print-architecture)" in
  amd64) arch=amd64 ;;
  arm64) arch=arm64 ;;
  *) echo "Unsupported architecture" >&2; exit 1 ;;
esac
work_dir=$(mktemp -d "$PWD/overseas-cache-rc3.XXXXXX")
cd "$work_dir"
curl --fail --silent --show-error --location --retry 3 \
  --output release.zip 'https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/d1ce5efda2e064494cfe6e22c6128c4ed28a3689/archives/v2.0.0-rc.3/release.zip'
printf '%s  %s\n' 'c4eaaa64fdd61cb0e94822f11cf7aee1f836fbc9b0e6e7ad3fe0cacf27b00bc3' release.zip | sha256sum --check --strict
unzip -q release.zip
sha256sum --check --strict SHA256SUMS
archive="nginx-overseas-cache-$version-linux-$arch.tar.gz"
tar -xzf "$archive"
cd "${archive%.tar.gz}"
sudo ./bin/overseas-ops preflight --archive "../$archive" --checksums ../SHA256SUMS
sudo bash scripts/install-admin.sh install
sudo /opt/overseas-cache-v2/bin/overseas-ops doctor --deep
)
```

### 全新安装

在干净虚拟机从下列命令开始，后续命令在同一个 Bash 会话执行。

```bash
set -euo pipefail
if ! command -v curl >/dev/null || ! command -v unzip >/dev/null; then
  sudo apt-get update
  sudo apt-get install -y --no-install-recommends ca-certificates curl unzip
fi
version=v2.0.0-rc.3
case "$(dpkg --print-architecture)" in
  amd64) arch=amd64 ;;
  arm64) arch=arm64 ;;
  *) echo "Unsupported architecture" >&2; exit 1 ;;
esac
work_dir=$(mktemp -d "$PWD/overseas-cache-rc3.XXXXXX")
cd "$work_dir"
curl --fail --silent --show-error --location --retry 3 \
  --output release.zip 'https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/d1ce5efda2e064494cfe6e22c6128c4ed28a3689/archives/v2.0.0-rc.3/release.zip'
printf '%s  %s\n' 'c4eaaa64fdd61cb0e94822f11cf7aee1f836fbc9b0e6e7ad3fe0cacf27b00bc3' release.zip | sha256sum --check --strict
unzip -q release.zip
sha256sum --check --strict SHA256SUMS
archive="nginx-overseas-cache-$version-linux-$arch.tar.gz"
tar -xzf "$archive"
cd "${archive%.tar.gz}"
```

**Ubuntu 24.04 / 26.04** 在未安装 Nginx 的干净系统上准备发行版包。

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends nginx ca-certificates
```

**Ubuntu 22.04** 已满足 Preflight 的 Nginx 跳到安装。原装 Nginx 1.18 或未安装 Nginx 的系统先查看签名源适配计划。

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends ca-certificates curl gnupg
bash scripts/prepare-nginx.sh --plan
```

审阅计划、保留站点备份并确认变更窗口后，再执行适配。

```bash
sudo bash scripts/prepare-nginx.sh --apply
```

完成相应的依赖准备后执行安装，按提示设置初始管理密码。

```bash
sudo ./bin/overseas-ops preflight --archive "../$archive" --checksums ../SHA256SUMS
sudo bash scripts/install-admin.sh install
sudo /opt/overseas-cache-v2/bin/overseas-ops doctor --deep
```

以安装器打印的 Management URL、Renderer URL 和用户名为准。单一可信 RFC1918 网卡且网段明确时，新安装默认允许该子网通过 HTTP 访问，同时保留回环。用同一管理子网的浏览器打开所打印的 LAN URL 并登录。多网卡可选择 `sudo bash scripts/install-admin.sh install --lan-interface=设备名`，或用 `install --loopback` 配合 SSH 转发。HTTP 管理入口仅用于隔离的可信管理网。

### Owner 复验与恢复

用原管理地址和密码登录，核对全宽布局。在测试虚拟机确认没有配置保存或回滚任务后，保留已打开的控制台页面并执行下列命令。Helper 两次均应显示 inactive，采样文件时间应推进，控制台诊断应继续更新。重新打开页面读取配置时，socket 会按需启动 Helper。「运行版本未验证」表示受限采样器无法读取进程映像。

```bash
sudo systemctl stop overseas-cache-config.service
systemctl show overseas-cache-config.service --property=ActiveState --value
systemctl is-active overseas-cache-diagnostics.service
sudo stat -c '%y' /run/overseas-cache-diagnostics/status.json
sleep 10
systemctl show overseas-cache-config.service --property=ActiveState --value
sudo stat -c '%y' /run/overseas-cache-diagnostics/status.json
```

安装或配置事务中断时，从已校验的包目录执行 `sudo bash scripts/install-admin.sh recover`。恢复到本次升级前的精确 rc.2 虚拟机使用升级前的 VMware 快照。安装器的 `rollback` 指向首次安装 V2 前的快照。详见 [安装、升级及恢复](docs/DEPLOYMENT.md) 和 [Preflight 与 Doctor](docs/OPERATIONS.md)。

## 控制台

新版界面采用全宽操作栏，独立显示共享连接、缓存流量和系统采样状态。下图由 Chromium 使用合成连接和诊断数据实拍。查看 [390px 移动端](docs/screenshots/rc3-mobile.png)。

![rc.3 Graphite 控制台桌面截图](docs/screenshots/rc3-desktop.png)

完整的桌面和移动端截图由 [Chromium 回归](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/workflows/v2.yml) 上传至 `console-before-after`。

## 构建和长期归档

生产运行依赖为 Nginx、systemd、CA 及 Preflight 列出的系统命令。Go、Node.js、npm 和 Python 用于构建或测试。已装 V1 的站点保留其回滚资产。

```sh
npm --prefix web ci --ignore-scripts
npm --prefix web run typecheck
npm --prefix web run build
go test ./...
go vet ./...
```

运行 `node web/node_modules/playwright-core/cli.js install chromium` 及 `npm --prefix web run browser` 可在 `artifacts/browser/` 生成截图。使用 `bash scripts/build-release.sh v2.0.0-rc.3` 从获准的精确 Git 树重建发布包。旧版从 [固定 Git 基线](docs/RELEASE.md#rebuilding-historical-fixtures) 重建，再与候选归档记录核对。

- [架构与权限](docs/ARCHITECTURE.md) · [API](docs/API.md) · [安全边界](docs/SECURITY.md) · [界面规范](design.md)
- [rc.3 工具链审计与回归范围](docs/RC3-QUALIFICATION.md) · [Renderer 验收](docs/RENDERER-ACCEPTANCE.md) · [历史基线](docs/LEGACY-RETIREMENT.md) · [现场清单](docs/PREPRODUCTION-SITE-CHECKLIST.md)
