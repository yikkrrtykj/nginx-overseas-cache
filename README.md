# Nginx Overseas Web Cache

为可信赛事内网提供 Renderer 入口。Nginx 做 HTTPS 源站转发、静态缓存和域名改写。Go Fanout 按来源、Token、频道和渲染模式共享 WebSocket。Go Admin 提供连接、流量、系统诊断、上游配置和配置回滚。

**当前工程候选** [v2.0.0-rc.6](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6) 已通过隔离工程验收（29/29 PASS），等待 Owner VMware 与现场签核。**PRODUCTION HOLD**。

产品提交为 `eb04541e1f1f6d1fe64070b79c3cf3883edcd5ad`，Tree 为 `f019630c450e6160bdbc37ba7d14a162c12d7aa5`，永久归档提交为 `11854cff88d3d3ccab448f4edbbb32755285ee84`。本版合入 Go `1.27.5` / `golang.org/x/net v0.65.0` 安全修复（`govulncheck@v1.11.0` 零漏洞）及发布包/CI/Admin 缓存/轮询与 Nginx 配置优化。README 由独立的文档分支更新，产品包由上述产品提交构建；`main` 在 `rc.6` 之后已继续合入 PR #28 及后续缓存、时钟、控制台与安装脚本维护修复，不可变 `v2.0.0-rc.6` 归档仍固定于 `eb04541e1f1f6d1fe64070b79c3cf3883edcd5ad`。

| 下载 | SHA-256 |
|---|---|
| [release.zip](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/release.zip) | `4b45db574ebbde302a08b087da053025ec044a36d86fdad7632aee56b8a1de41` |
| [Linux amd64](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/nginx-overseas-cache-v2.0.0-rc.6-linux-amd64.tar.gz) | `08b6057739bcf9ce3eaf5ed08e02fb7ff62408b42c87d5007d35c4f33542c753` |
| [Linux arm64](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/nginx-overseas-cache-v2.0.0-rc.6-linux-arm64.tar.gz) | `db32e07087e996b5eb0db3790b6de5f60bc5d77eea66214d23a3d7509a2e2c47` |

[主线工程与恢复 14/14 及发布/A05 矩阵 15/15](https://github.com/yikkrrtykj/nginx-overseas-cache/blob/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/CI.json) · [Owner 验收 #13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13) · [历史 rc.5 归档](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/bd41fcbf55fa0da99cb2748d84558eebbd656580/archives/v2.0.0-rc.5) · [历史 rc.4 归档](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/d90309de3142b41c00276691f5d2d18d2cee0cc0/archives/v2.0.0-rc.4) · [历史 rc.3 归档](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/d1ce5efda2e064494cfe6e22c6128c4ed28a3689/archives/v2.0.0-rc.3)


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

以下命令用于获批的 Owner 测试机。升级前建立 VMware 快照，暂停配置操作。已满足 Nginx 1.19.3、模块和现有配置要求时，可直接从 rc.4 或 rc.5 升级。先确认 `curl`、`tar` 和 `sha256sum` 可用。

### 从 rc.4 / rc.5 直接升级

以下命令在 Bash 子 shell 内执行。下载、Preflight 或升级命令失败时，当前 SSH 会话仍可用于诊断。请保留下载包和解包目录。

```bash
(
  set -euo pipefail
  sudo -v
  apt_is_idle() {
    if systemctl is-active --quiet apt-daily.service apt-daily-upgrade.service; then
      echo 'APT 正在运行，等待完成后再升级' >&2
      exit 1
    fi
    locks=$(sudo lslocks --noheadings --notruncate --output PATH)
    if grep -Eq '/var/lib/dpkg/lock(-frontend)?$|/var/lib/apt/lists/lock$|/var/cache/apt/archives/lock$' <<<"$locks"; then
      echo 'APT 或 dpkg 持有锁，等待完成后再升级' >&2
      exit 1
    fi
  }
  apt_is_idle
  sudo nginx -v
  case "$(dpkg --print-architecture)" in
    amd64) arch=amd64; sha=08b6057739bcf9ce3eaf5ed08e02fb7ff62408b42c87d5007d35c4f33542c753 ;;
    arm64) arch=arm64; sha=db32e07087e996b5eb0db3790b6de5f60bc5d77eea66214d23a3d7509a2e2c47 ;;
    *) echo 'Unsupported architecture' >&2; exit 1 ;;
  esac
  work_dir=$(mktemp -d "$PWD/overseas-cache-rc6.XXXXXX")
  cd "$work_dir"
  pkg="nginx-overseas-cache-v2.0.0-rc.6-linux-$arch"
  curl --fail --silent --show-error --location --retry 3 \
    --output "$pkg.tar.gz" "https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/$pkg.tar.gz"
  printf '%s  %s\n' "$sha" "$pkg.tar.gz" > SHA256SUMS
  sha256sum --check --strict SHA256SUMS
  tar -xzf "$pkg.tar.gz"
  cd "$pkg"
  printf '解包目录 %s\n' "$PWD"
  cat build.json
  sudo ./bin/overseas-ops preflight --archive "../$pkg.tar.gz" --checksums ../SHA256SUMS
  read -r -p '复核 Preflight 警告后，输入 rc6 继续升级：' go_ahead
  [[ "$go_ahead" == rc6 ]]
  apt_is_idle
  sudo bash scripts/install-admin.sh install
  sudo /opt/overseas-cache-v2/bin/overseas-ops doctor --deep
  sudo nginx -t
  systemctl is-active nginx overseas-cache-admin.service \
    ws-fanout.service overseas-cache-diagnostics.service
)
```

用安装器打印的原管理地址和原密码登录。核对 Renderer 配置、TLS、ACL 和缓存，实际检查 H5 与 WSS。恢复到升级前的精确 rc.4 或 rc.5 环境使用升级前 VMware 快照。

### 全新安装

从上表下载对应架构包，在单独目录中使用表中固定 SHA-256 校验，再解包。示例为 amd64。arm64 使用对应的文件名和摘要。

```bash
(
  set -euo pipefail
  archive=nginx-overseas-cache-v2.0.0-rc.6-linux-amd64.tar.gz
  curl -fLsS --retry 3 -o "$archive" "https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/$archive"
  printf '%s  %s\n' '08b6057739bcf9ce3eaf5ed08e02fb7ff62408b42c87d5007d35c4f33542c753' "$archive" > SHA256SUMS
  sha256sum --check --strict SHA256SUMS
  tar -xzf "$archive"
)
cd nginx-overseas-cache-v2.0.0-rc.6-linux-amd64
```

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

确认 APT 和 dpkg 均已停止当前工作后，再执行 Preflight 和安装。按交互提示设置初始管理密码。

```bash
archive="${PWD##*/}.tar.gz"
sudo ./bin/overseas-ops preflight --archive "../$archive" --checksums ../SHA256SUMS &&
sudo bash scripts/install-admin.sh install
sudo /opt/overseas-cache-v2/bin/overseas-ops doctor --deep
sudo nginx -t
systemctl is-active nginx overseas-cache-admin.service \
  ws-fanout.service overseas-cache-diagnostics.service
```

唯一可信 RFC1918 管理网卡及网段明确时，默认保留回环并启用该管理网段。多网卡可在上面的安装步骤用 `sudo bash scripts/install-admin.sh install --lan-interface=设备名` 显式选接口，或用 `sudo bash scripts/install-admin.sh install --loopback` 仅监听回环。回环模式用 `ssh -L 23000:127.0.0.1:23000 operator@server` 后访问 `http://127.0.0.1:23000/`。

通过安装器打印的 Management URL 与用户名登录。需要 LAN HTTPS 时，在受保护的 `/etc/nginx/overseas-cache/admin-v2.env` 中按批准 IP 和 CIDR 设置 `OVERSEAS_ADMIN_HOST`、`OVERSEAS_ADMIN_ALLOWED_NETWORKS`，配置 `OVERSEAS_ADMIN_TLS_CERT`、`OVERSEAS_ADMIN_TLS_KEY` 和对应的 `OVERSEAS_ADMIN_ALLOWED_HOSTS`，移除 `OVERSEAS_ADMIN_ALLOW_HTTP`。确认证书名称及信任链正确，再在授权窗口重启 Admin 并运行 Doctor。使用可信管理网络核对 HTTPS 登录及 ACL。详见[部署说明](docs/DEPLOYMENT.md)。

### Owner 复验与恢复

从批准的管理网络验证登录、配置读取、诊断采样、Renderer 和 WSS 实际数据，再核对来自其他网段的访问边界。发生中断时由 Recovery Gate 回放事务。需要同次开机恢复时，从已校验包目录运行 `sudo bash scripts/install-admin.sh recover`，随后重新运行 Doctor。升级失败的自动恢复使用本次升级前的事务快照。安装器的 `rollback` 恢复首次安装 V2 前的原始快照。恢复到本次升级前的 rc.4 或 rc.5 使用升级前的 VMware 快照。网页内的配置回滚只恢复已备份的上游配置。

### 赛事维护

Preflight、Doctor 和控制台系统诊断只读显示 APT、needrestart 和待重启状态。自动安全更新开启只提示部署风险。赛事前在维护窗口安装安全补丁，完成所需重启和业务验收，经管理员授权后才暂停自动更新。比赛结束后恢复原策略并安排补丁。隔离实验已验证受控 systemd 批量重启，实际 APT 软件包升级触发链仍待单独验收。

[赛事维护流程](docs/DEPLOYMENT.md#event-maintenance) · [现场验收清单](docs/PREPRODUCTION-SITE-CHECKLIST.md)

## 控制台

正式控制台采用 Native TypeScript 和 Neutral 深浅主题。四个页面依次为运行总览、上游配置、共享连接和系统诊断。缓存与请求统计来自有限访问日志采样，显示 UTC 时间窗与截取状态。

以下截图来自 `V2 verification` Chromium 验收运行（Artifact `17568266755`，Go Admin 测试固件加载正式构建资源），业务与故障状态使用隔离合成数据。[登录](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/screenshots/v2-login.png) · [浅色总览](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/screenshots/product-overview-light-1440x900.png) · [移动端](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/screenshots/r3-normal-traffic-390x844.png) · [完整截图](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/screenshots)。

![rc.6 深色运行总览及缓存请求（合成数据）](https://raw.githubusercontent.com/yikkrrtykj/nginx-overseas-cache/11854cff88d3d3ccab448f4edbbb32755285ee84/archives/v2.0.0-rc.6/screenshots/r3-normal-traffic-1440x900.png)

## 构建和长期归档

生产运行依赖为 Nginx、systemd、CA 及 Preflight 列出的系统命令。Go、Node.js、npm 和 Python 用于构建或测试。已装 V1 的站点保留其回滚资产。

```sh
npm --prefix web ci --ignore-scripts
npm --prefix web run typecheck
npm --prefix web run build
go test ./...
go vet ./...
```

运行 `node web/node_modules/playwright-core/cli.js install chromium` 及 `npm --prefix web run browser` 可在 `artifacts/browser/` 生成截图。使用 `bash scripts/build-release.sh v2.0.0-rc.6` 从本页所列产品提交的独立检出重建发布包（需使用 Go `1.27.5`）。旧版从 [固定 Git 基线](docs/RELEASE.md#rebuilding-historical-fixtures) 重建，再与候选归档记录核对。

- [架构与权限](docs/ARCHITECTURE.md) · [API](docs/API.md) · [安全边界](docs/SECURITY.md) · [界面规范](design.md)
- [控制台功能与 API 保留矩阵](docs/UI-R3-QUALIFICATION.md) · [rc.4 健康和控制台验收](docs/RC4-B-QUALIFICATION.md) · [rc.3 工具链审计与回归范围](docs/RC3-QUALIFICATION.md) · [Renderer 验收](docs/RENDERER-ACCEPTANCE.md) · [历史基线](docs/LEGACY-RETIREMENT.md) · [现场清单](docs/PREPRODUCTION-SITE-CHECKLIST.md)
