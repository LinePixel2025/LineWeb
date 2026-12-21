# Codex 项目指令

## 语言

- 所有自然语言回答使用中文。
- 工具调用和代码注释保持英文。

## LineWeb 当前产品边界

LineWeb 是个人内容与工具站点：React 19 SPA、Express 4 API、Prisma 6 数据层、JWT 账号/能力认证，以及供头像使用的 Python WebSocket 存储节点。

保留：

- 账号审核、登录、角色能力、头像
- 文章、评论、自定义动态页面
- 首页 AI 助手与 AI 写作辅助
- 数字健康、科学计算器
- 网页反代（ECS 生产网关默认阻止，需独立 Origin）
- 管理员个人空间、公告、用户管理、设备监控
- OIDC、OAuth 2.0 业务授权、应用更新托管

已删除且不得重新挂载：

- 游戏、战绩、积分、农场、宠物、宠物对战、搜打撤、抽奖、付费主题
- 股市、银行、公司、危机
- 私信、群聊、好友、红包、XMPP 桥接、独立多会话 AI 对话
- 网盘、收藏、文件同步、配额管理
- 小说阅读器、网易云音乐

历史 Prisma 表、历史文件和 `FeatureFlag` 行暂未物理清理，目的是允许非破坏性部署。删除代码时不要通过 schema 删除历史表；如需物理清理数据或外部文件，必须单独立项并明确获得数据删除授权。

## 架构

- `client/`：Vite 6 + React 19。入口路由在 `client/src/App.tsx`。
- `server/`：Express 4 + Prisma 6。入口在 `server/src/index.ts`。
- 服务端能力矩阵在 `server/src/lib/permissions.ts`，客户端有镜像副本并接受一致性测试。
- OAuth scope 与端点白名单在 `server/src/lib/appScopes.ts`，客户端有镜像副本。
- 功能开关在 `server/src/lib/features.ts` 与 `client/src/lib/features.ts`，只允许：`posts`、`comments`、`pages`、`aiAssistant`、`webProxy`、`calculator`、`oauthApps`、`registration`。
- `storageTunnel` 仍然存在，但只服务头像等保留能力，不代表网盘恢复。

## 生产部署

- ECS 应用更新使用 `scripts/deploy-low-memory.ps1`，默认只预检，明确发布时传入 `-Deploy`。详见 [低内存部署与回滚](docs/ecs-https/low-memory.md)。
- 前端在本地构建，生产机只做限额依赖准备和镜像组装。避免在 ECS 执行 `docker compose up --build`。应用和网关独立发布。

- ECS `120.24.223.65` 由 Caddy 在 `443` 提供统一 HTTPS。
- LineWeb 入口：`https://120.24.223.65/`。
- 容器：`lineweb-server-1`（宿主 `127.0.0.1:18780 → 容器 3001`）与 `lineweb-postgres`。
- 网关路径：`/center/` Aurora Center、`/classmessage/` 班级留言、`/mcsm/` MCSManager、`/frp/` FRP、`/servermaster/` ServerMaster、`/panel/` 1Panel。
- 当前拓扑见 `docs/ecs-https/README.md`，新服务注册见 `docs/ecs-https/new-service-routes.md`。

每次部署 ECS 网关前必须同步线上核心文件：

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\ecs-https\sync-gateway-core.ps1 -Target servermaster
git diff -- deploy/ecs-https/assets.py deploy/ecs-https/routes.caddy
```

禁止用仓库旧副本覆盖线上较新的 `assets.py` 或 `routes.caddy`。`deploy.ps1` 默认只读比较并在不一致时中止；确要升级核心文件，需先同步、审阅并显式使用 `-AllowCoreChanges`。

## 数据库

- 本地开发：SQLite。
- 生产：PostgreSQL 16。
- 仓库沿用 `prisma db push`，没有版本化迁移文件。
- 新模型应保持 additive；不要为了下线的旧功能引入会删除 PostgreSQL 表的破坏性 schema 变更。

## 常用命令

```bash
npm run dev
npm run build
npm run db:push
npm run db:seed
cd server && npx tsc --noEmit
cd server && npm run verify:oidc
cd server && npm run verify:webproxy
cd client && npm test
cd client && npm run build
```

客户端 Vitest 配置位于 `client/vitest.config.ts`，只包含 `src/**` 下的测试，避免误执行 `.e2e-tmp` 历史副本。
