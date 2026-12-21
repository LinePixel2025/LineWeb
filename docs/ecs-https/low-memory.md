# LineWeb 低内存部署与回滚

适用于已经初始化的 ECS 单机环境。应用、PostgreSQL、Caddy 网关分别管理。发布只替换 `lineweb-server-1`，切换期间应用可能短暂不可用。网关变更另按 [网关手册](README.md) 同步、审阅和发布。

## 从 Windows 发布

在仓库根目录运行。准备好 PowerShell、Git、OpenSSH、tar、Node.js、npm 和前后端开发依赖。确认 SSH 别名 `servermaster` 指向已核验主机密钥的生产机，Git 远端 `deploy` 指向该机的 `/root/lineweb-deploy.git`。前端构建使用本机现有依赖和 Vite 环境，锁文件有变化时先在对应子目录运行 `npm ci`，检查本地生产环境变量。

```powershell
# Read-only preflight
powershell -ExecutionPolicy Bypass -File .\scripts\deploy-low-memory.ps1

# Publish the current clean commit
powershell -ExecutionPolicy Bypass -File .\scripts\deploy-low-memory.ps1 -Deploy
```

1. 默认只预检。检查主机余量、earlyoom、当前镜像、Compose、512 MiB 容器限制、数据库连接和初始化标记。主机需已有 `node:22-alpine`，预检不会拉取镜像。
2. 发布时先在本机执行客户端测试、生产构建和服务端类型检查，再将当前提交快进推送到部署仓的 master 分支。前端压缩包和入口 HTML 均按 SHA-256 校验。不会推送到 origin。
3. 远端脚本 `scripts/deploy.sh` 在 `/opt/lineweb` 上持有非阻塞文件锁。检测到另一份脚本运行、部署仓版本变化、线上已跟踪文件被修改，或不能快进时停止。Prisma schema、启动脚本或 Compose 功能配置变化时，需单独审阅和规划发布。
4. 使用提交中的服务端文件，串行运行临时容器安装生产依赖、离线生成 Prisma 客户端。每个临时容器最多用 288 MiB 内存、192 MiB 额外 Swap、0.75 核、96 个进程或线程。沿用相同 Alpine 版本的现有 Bash 和动态库。版本或 Prisma 引擎布局变化时先重新验证。
5. `Dockerfile.low-memory` 仅复制已准备的文件。Docker 守护进程和镜像导出不受临时容器限额约束。不要与其他大型构建并行，也不要在 ECS 上直接运行 `docker compose up --build`。
6. 切换前保留旧镜像标签和 Compose 快照。通过 `--no-build --no-deps --pull never` 只更新应用。验证容器健康、实际镜像、内网和公网数据库健康接口、首页哈希与八项功能开关，再快进更新 `/opt/lineweb`。

## 内存保护与失败处理

当 Node 基础镜像层、服务端 `package.json`、`package-lock.json` 和 `.npmrc` 完全一致且工具齐全时，脚本从当前生产镜像离线复制依赖，再重新生成 Prisma 客户端。其他情况仍执行 `npm ci`。下载超时会在切换前退出，旧服务继续运行。

每个关键阶段检查可用内存和空闲 Swap 均至少 512 MiB，且 `/proc/pressure/memory` 中 `full avg10` 低于 2%。检测到新的内核 OOM 事件也会停止。这是阶段性检查，不保证捕获阶段内所有峰值。远端暂存分区需要至少 3 GiB 可用空间。

切换前失败，旧容器继续运行。切换后检查失败，脚本尝试恢复旧镜像及 Compose 并验证回源。部署仓 master 可能已经快进，确认失败原因后可以重试。若主机重启或脚本被强制终止，请根据发布输出中的回滚标签和快照路径，登录 ECS 后执行以下命令。将两个占位符换成本次发布实际输出的值。

```bash
cd /opt/lineweb
docker tag lineweb-server:rollback-XXXXXXXX lineweb-server:latest
docker compose --project-directory /opt/lineweb -p lineweb \
  -f /root/lineweb-stage.XXXXXXXX/rollback.yml up -d \
  --no-build --no-deps --pull never --wait --wait-timeout 100 server
curl -fsS http://127.0.0.1:18780/api/health
```

回滚只恢复应用，不回退数据库、Git 历史和网关。每次发布保留镜像标签和回滚文件，定期用 `docker system df` 检查磁盘余量。

## RustDesk 与主机保护

`/etc/default/earlyoom` 的 `--avoid` 包含 `hbbs` 和 `hbbr`。当前内核 `oom_score_adj` 均为 `-300`，已写入 `/opt/rustdesk/compose.yaml` 供下次重建使用。当前容器未重建，直接重启旧容器后需复查进程权重。earlyoom 规则跨重启生效。两个容器各保留 64 MiB 内存与 32 MiB 额外 Swap，仍可能触发容器自身的 OOM。

```bash
systemctl is-active earlyoom
journalctl -u earlyoom -n 10 --no-pager
for name in hbbs hbbr; do
  pid=$(docker inspect -f '{{.State.Pid}}' "$name")
  echo "$name $(cat /proc/$pid/oom_score_adj)"
done
free -m
cat /proc/pressure/memory
```
