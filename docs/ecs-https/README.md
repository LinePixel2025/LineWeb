# ECS 统一 HTTPS 入口与 LineWeb 界面收敛

ECS 上面向浏览器的服务统一到 `https://120.24.223.65`，通过路径区分服务。LineWeb 已删除娱乐、聊天与网盘模块，首页与侧边栏只保留 ECS 服务、文章和保留的站点工具。

![LineWeb ECS 工作台预览](./preview-workspace.png)

## 访问入口

| 服务 | 统一 HTTPS 地址 | 本机后端 | 原 HTTP 端口 |
| --- | --- | --- | --- |
| LineWeb | `https://120.24.223.65/` | `127.0.0.1:18780` | `8780` 返回 `308`，保留路径 |
| Aurora Center | `https://120.24.223.65/center/` | `127.0.0.1:18787` | `8787` 返回 `308` 到 `/center/...` |
| 班级留言 | `https://120.24.223.65/classmessage/` | `127.0.0.1:18788` | `8788` 返回 `308` 到 `/classmessage/...` |
| 知游 | `https://120.24.223.65/zhiyou/` | `127.0.0.1:18789` | 无独立旧端口，已恢复运行 |
| MCSManager | `https://120.24.223.65/mcsm/` | ECS 上 frpc 访问者 `17433`、`17444` → 隧道另一端 | 原已通过 HTTPS 路径访问 |
| FRP 管理 | `https://120.24.223.65/frp/` | `17400`、`17410` | 保留 FRP 登录鉴权与账号页 |
| ServerMaster | `https://120.24.223.65/servermaster/` | `127.0.0.1:18700` | `8700` 返回 `308` 到 `/servermaster/...` |
| 1Panel | `https://120.24.223.65/panel/` | `127.0.0.1:18790` | `18080` 返回 `308` 到 `/panel/` |

`80` 端口的 HTTP 请求由 Caddy 自动跳转到 HTTPS。`8700`、`8780`、`8787`、`8788`、`18080` 现在只由 Caddy 监听，用来返回 HTTPS 跳转，不再直接连接应用。各后端只监听本机回环地址，公网无法绕过网关访问它们。

其中 MCSManager 的实际主程序不在 ECS 上。ECS 只运行 Caddy 和 `frp-mcsm-visitor.service`，浏览器请求经 HTTPS 网关到达 ECS 本机 frpc 访问者端口，再通过 FRP 私有隧道转发到另一台机器上的 MCSManager。ECS 上没有 MCSManager 容器或主进程。

证书由现有 Caddy 进程管理，使用 Let's Encrypt 的 IP 短期证书，到期前自动续签。IP 证书有效期约 6 天，因此不要停用 Caddy 的自动续签，也不要手工用旧证书覆盖自动管理目录。

## LineWeb 界面

登录页保持原有账号密码登录方式。登录后，首页由两部分组成：

1. `ECS 服务`：按“站点与工具”“运维管理”分组展示服务卡片，包含服务名、用途、统一路径、当前页面标记和跳转箭头。
2. `文章`：显示最近 3 篇文章，支持直接打开文章和全部文章列表。
侧边栏显示 ECS 服务、文章、计算器、网页反代、应用中心和个人资料。ECS 服务列表来自 [portal.json](../../deploy/ecs-https/portal.json)，新增服务后首页和侧边栏会同时更新。

以下旧入口已从应用删除，Caddy 会直接返回首页：

- 游戏大厅、全部单机与联机游戏、农场、游戏排行榜
- 宠物、宠物对战、宠物商店、搜打撤、藏品室、官方商店
- 积分中心、积分抽奖
- 模拟股市、银行、公司、LineWeb 危机
- 主题商店与已佩戴的付费主题
- 聊天、独立 AI 对话、网盘、小说阅读器和音乐

对应前端页面、Context、组件、服务端路由、服务、定时任务、WebSocket 入口、依赖和功能开关均已删除。为允许非破坏性部署，历史数据库表、历史文件与旧 FeatureFlag 行暂未物理清理，但应用没有对应读写入口。相关网关重定向集中在：

- [portal.css](../../deploy/ecs-https/portal.css)：隐藏规则与 ECS 工作台样式
- [portal.js](../../deploy/ecs-https/portal.js)：首页、侧边栏与文章数据渲染
- [routes.caddy](../../deploy/ecs-https/routes.caddy)：隐藏路由的 `302` 规则

线上面向登录用户的预览采用等价 DOM 与接口数据生成，见 [工作台预览](./preview-workspace.png) 和 [登录页实测截图](./preview-login.png)。

## 文件与常用操作

所有可重复部署的源文件位于 [deploy/ecs-https](../../deploy/ecs-https)。

| 文件 | 用途 |
| --- | --- |
| `portal.json` | 服务名称、路径、描述、图标、分组、侧边栏开关 |
| `portal.css` | 隐藏旧 UI 残留、响应式服务卡片与文章样式 |
| `portal.js` | 注入首页和侧边栏，读取服务目录与文章 |
| `routes.caddy` | HTTPS 主站路径、API 转发、Cookie Path、隐藏路由 |
| `sites.caddy` | 旧 HTTP 端口到新 HTTPS 路径的 `308` 跳转 |
| `assets.py` | 子路径前端适配、首页注入、Cookie/API 兼容 |
| `sync-gateway-core.ps1` | 从 ECS 同步生产版 `assets.py` 与 `routes.caddy`，也提供只读部署预检 |
| `install.sh` | 备份、校验、安装、重启和失败自动回滚 |
| `deploy.ps1` | 预检核心文件一致后，从当前 Windows 工作区上传并执行安装 |

`assets.py` 与 `routes.caddy` 承载 Center、ServerMaster、FRP 等服务的生产适配，可能比仓库提交更新。**每次部署前都必须先把这两个文件从 ECS 同步回本地并提交差异**：

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\ecs-https\sync-gateway-core.ps1 -Target servermaster
git diff -- deploy/ecs-https/assets.py deploy/ecs-https/routes.caddy
git add deploy/ecs-https/assets.py deploy/ecs-https/routes.caddy
git commit -m "chore(ecs): sync production gateway core"
```

确认同步结果后再部署本次改动：

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\ecs-https\deploy.ps1
```

`deploy.ps1` 会先以只读模式比较本地与 ECS 的 `assets.py`、`routes.caddy`。任一文件不一致都会中止部署，避免用旧副本覆盖线上较新的适配规则。`sync-gateway-core.ps1` 只同步这两个生产核心文件；`portal.js`、`portal.css`、`portal.json` 等本次功能文件仍由开发者维护并随正常部署上传。

只有确实要升级网关核心适配器时，才在完成上述同步、重新应用改动并审阅差异后显式传入 `-AllowCoreChanges`：

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\ecs-https\deploy.ps1 -AllowCoreChanges
```

只改首页服务卡片时，编辑 `portal.json` 后重新部署即可。新增服务还需要登记 Caddy 路径，详见 [新服务路由注册指南](./new-service-routes.md)。

## 迁移文档

- [LineWeb](./lineweb.md)
- [Aurora Center](./aurora-center.md)
- [FRP 与 FRP 管理面板](./frp.md)
- [班级留言 ClassMessage](./classmessage.md)
- [MCSManager](./mcsm.md)
- [知游 Zhiyou](./zhiyou.md)
- [ServerMaster](./servermaster.md)
- [1Panel](./1panel.md)
- [RustDesk 原生协议服务](./rustdesk.md)
- [新服务路由注册指南](./new-service-routes.md)

## 非 HTTP 服务边界

下列端口属于协议服务，无法通过 `/路径` 访问：

| 服务 | 端口或方向 | 当前保护方式 |
| --- | --- | --- |
| SSH | TCP `22` | 密钥登录与 `servermaster` SSH 配置 |
| FRPS 穿透隧道 | TCP `7000`、`20001`–`20002` 等 | `frps.toml` 已设置 `transport.tls.force = true`，保留原生 TLS 隧道 |
| frpc 私有访问者 | 仅本机 `127.0.0.1:17400`、`17410`、`17433`、`17444` | 由 Caddy 或本机管理进程访问 |
| RustDesk | TCP `21115`–`21119`，UDP `21116`、`37445` | RustDesk 原生加密与密钥 |

这些端口继续提供各自协议，不改为 HTTP 路径。FRP 管理网页已经迁到 `/frp/`，RustDesk 没有可迁移的网页管理端。

## 验证与恢复

常用验证命令：

```bash
curl -fsS https://120.24.223.65/api/health
curl -fsS https://120.24.223.65/ecs-portal/services.json
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' http://120.24.223.65:8787/
curl -sS -o /dev/null -w '%{http_code}\n' https://120.24.223.65/center/
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' https://120.24.223.65/games
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' https://120.24.223.65/drive
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' https://120.24.223.65/chat
```

ECS 上保留了本次迁移前的配置备份：

- `/root/ecs-https-port-backup-20261219-134604`：迁移前的 Compose、ServerMaster 环境文件、1Panel 数据库备份与知游环境文件
- `/root/lineweb-https-backup.*`：每次部署前的 Caddy 配置与网关适配文件

`install.sh` 会先验证新 Caddy 配置，再替换正式文件。新进程启动或健康检查失败时，脚本会自动恢复上一份 Caddy 配置与适配文件。后端端口迁移的恢复步骤写在各个服务文档中。

## 外部存储节点与 Agent

LineWeb 的外部存储节点现在只负责头像文件，应使用 `wss://120.24.223.65/ws/storage`。它不再提供网盘、聊天图片、阅读器或音乐数据；`/api/health` 中的 `storageNode` 只反映头像存储连通性。

已安装的 ServerMaster agent 也需要把服务端地址切到 HTTPS 路径，旧 `http://120.24.223.65:8700` 可以通过跳转完成首次引导，长期运行建议使用 `https://120.24.223.65/servermaster`，详见 [ServerMaster 迁移指南](./servermaster.md)。

## 安全说明

所有管理面板都保留了各自原有的登录鉴权。1Panel、ServerMaster、FRP 与 LineWeb 现在共享同一个浏览器 Origin，路径隔离无法替代浏览器同源隔离。请只允许可信管理员访问这些路径，不要在 LineWeb 中开放可执行任意脚本的可信用户内容。需要更强隔离时，可给运维面板绑定独立域名或独立 HTTPS 端口。
