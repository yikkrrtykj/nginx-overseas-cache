# Nginx Overseas Web Cache

为可信赛事内网提供 Renderer 入口。Nginx 做 HTTPS 源站转发、静态缓存和域名改写。Go Fanout 按来源、Token、频道和渲染模式共享 WebSocket。Go Admin 提供连接、流量、系统诊断、上游配置和配置回滚。

**当前工程基线** [v2.0.0-rc.2](https://github.com/yikkrrtykj/nginx-overseas-cache/tree/archive/v2.0.0-rc.2)，合并后 CI 17/17。**v2.0.0-rc.3** 为 [Draft 候选](https://github.com/yikkrrtykj/nginx-overseas-cache/pull/15)。真实现场验收见 [#13](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/13)。**PRODUCTION HOLD**。

| Ubuntu | 架构 | Nginx | 支持状态 |
|---|---|---|---|
| 22.04 LTS | amd64 / arm64 | 原装 1.18 需先准备 nginx.org 签名包 | 已支持，官方 amd64 来宾机全生命周期验证通过 |
| 24.04 LTS | amd64 / arm64 | Ubuntu Nginx ≥1.19.3 | 已支持 |
| 26.04 LTS | amd64 / arm64 | Ubuntu Nginx ≥1.19.3 | 已支持 |

| 入口 | 端口 | 可达范围 |
|---|---:|---|
| Renderer | 23333 | Nginx 允许的渲染网段 |
| Admin | 23000 | 回环及新安装检测到的可信 IPv4 管理子网 |
| Fanout | 3001 | 回环 |
| Nginx health | 23334 | 回环 |

## 获取并校验安装包

从 [Linux release preparation](https://github.com/yikkrrtykj/nginx-overseas-cache/actions/workflows/release-preparation.yml) 选取获准使用的运行记录，核对 Commit、Tree 和双架构 SHA256。GitHub CLI 下载需要有对应 Artifact 的访问权。在独立 Linux 压测机或者获准现场主机执行：

```sh
repo=yikkrrtykj/nginx-overseas-cache
: "${RUN_ID:?先将 RUN_ID 设置为已核验的 GitHub Actions 运行 ID}"
version=v2.0.0-rc.3
case "$(uname -m)" in
  x86_64) arch=amd64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) echo 'Unsupported architecture' >&2; exit 1 ;;
esac
gh run download "$RUN_ID" --repo "$repo" --name prepared-linux-release --dir ./overseas-assets
cd ./overseas-assets
archive="nginx-overseas-cache-$version-linux-$arch.tar.gz"
grep -F "  $archive" SHA256SUMS | sha256sum --check --strict
tar -xzf "$archive"
cd "${archive%.tar.gz}"
```

Ubuntu 24.04/26.04 安装 Nginx 和 CA 证书后执行 Preflight。Ubuntu 22.04 原装 Nginx 需要显式准备，先审查计划，确认维护窗口与现有站点备份，再授权执行：

```sh
bash scripts/prepare-nginx.sh --plan                 # 只读，Ubuntu 22.04
sudo bash scripts/prepare-nginx.sh --apply          # 经授权后执行，Ubuntu 22.04
sudo ./bin/overseas-ops preflight --archive "../$archive" --checksums ../SHA256SUMS
sudo bash scripts/install-admin.sh
sudo /opt/overseas-cache-v2/bin/overseas-ops doctor --deep
```

安装后读取终端打印的 Management URL、Renderer URL 和用户名。新安装在明确的 RFC1918 单网卡子网上默认启用 HTTP 管理，并保留回环。多网卡可用 `install --lan-interface=设备名` 显式选择，或者用 `install --loopback` 配合 SSH 转发。在共享网络使用 HTTPS 或回环加 SSH；HTTP 仅限隔离的可信管理网。原有 V1 管理 ACL 和 V2 显式配置随升级保留。

升级从已校验的新包重复运行安装器。配置事务和安装中断可用 `sudo bash scripts/install-admin.sh recover`。 `rollback` 恢复首次安装前快照，`uninstall` 卸载当前 V2。详见 [安装、升级及恢复](docs/DEPLOYMENT.md) 和 [Preflight 与 Doctor](docs/OPERATIONS.md)。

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
