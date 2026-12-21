# LineWeb

LineWeb 是一个 Apple 视觉风格的个人内容与工具站点：React 19 SPA、Express 4 API、Prisma 6 数据层，以及用于头像的外部 Python WebSocket 存储节点。

## 当前功能

- 账号注册审核、用户名/邮箱登录、JWT 与角色能力矩阵
- 文章、评论和自定义动态页面
- 首页 AI 助手与文章写作辅助
- 数字健康 / 屏幕时间记录
- 科学计算器
- 网页反代（前端与 API；ECS 生产网关默认阻止，需要独立 Origin）
- 管理员个人空间、公告、设备监控与用户管理
- OIDC 统一登录、OAuth 2.0 业务授权与 LineWeb CLI
- 头像上传和外部存储节点通信

以下模块已删除：游戏与战绩、积分及股市/银行/公司/危机、农场、宠物/对战/搜打撤、抽奖、付费主题、私信/群聊/XMPP、独立 AI 对话、网盘、小说阅读器和网易云音乐。

为避免不可逆数据损失，历史 PostgreSQL 表、历史文件和 FeatureFlag 行暂未执行物理清理；应用代码不再挂载对应页面、API、WebSocket、定时器或功能开关。

## 技术栈

| 范围 | 技术 |
| --- | --- |
| 前端 | React 19、Vite 6、TypeScript、React Router 7、TanStack Query |
| 后端 | Express 4、Prisma 6、JWT、Zod、WebSocket |
| 数据库 | SQLite（本地）/ PostgreSQL 16（生产） |
| 外部存储 | Python 3 WebSocket 节点，用于头像文件 |
| 部署 | ECS Caddy HTTPS 网关；LineWeb 与 PostgreSQL 各一个 Docker 容器 |

## 目录

```text
client/              React SPA
server/              Express API、Prisma schema 与验证脚本
storage-node/        外部头像存储节点
cli/                 LineWeb CLI
deploy/ecs-https/    Caddy 路由、首页覆盖层与部署脚本
docs/                API、认证、部署和服务接入文档
```

历史数据库模型中保留已删除模块的表，是为安全上线和非破坏性 `prisma db push`；它们不属于当前产品面。

## 本地开发

前置条件：Node.js 18+、Python 3.10+。

```bash
npm install
```

按下方变量创建 `server/.env`，然后启动：

```bash
npm run dev
```

`server/.env` 至少需要：

```dotenv
DATABASE_URL="file:./dev.db"
JWT_SECRET="replace-with-a-random-secret"
STORAGE_NODE_TOKEN="lineweb-storage-node-secret"
```

常用命令：

```bash
npm run dev
npm run dev:server
npm run dev:client
npm run build
npm run db:push
npm run db:seed
npm run db:studio
npm run build:cli
npm run install:cli
```

种子管理员为 `admin@lineweb.dev` / `admin123`。首次本地使用后应修改密码。

## 验证

```bash
cd server && npx tsc --noEmit
cd client && npm test
cd client && npm run build
cd server && npm run verify:oidc
cd server && npm run verify:webproxy
```

客户端 Vitest 只扫描 `client/src`，不会把 `.e2e-tmp` 下的历史工作副本当作测试。

## API 与认证

- 除健康检查、功能开关、登录注册和 OAuth 协议端点外，所有 `/api/**` 请求默认需要 `Authorization: Bearer <token>`。
- 角色为 `user`、`author`、`admin`；能力由服务端按当前角色实时解析。
- 第三方业务授权使用 OAuth 2.0 授权码 + PKCE `S256`。
- 当前 OAuth 业务 scope 不包含网盘权限。

见 [API 参考](docs/api.md)、[认证与权限](docs/auth-api.md)、[OAuth 业务授权](docs/app-auth-api.md) 和 [OIDC 单点登录](docs/oidc-sso.md)。

## ECS 生产部署

更新应用请使用 [LineWeb 低内存部署手册](docs/ecs-https/low-memory.md)。在仓库根目录先预检，确认要发布当前提交时再加 `-Deploy`。

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\deploy-low-memory.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\deploy-low-memory.ps1 -Deploy
```

当前入口为 `https://120.24.223.65/`。Caddy 在 ECS 公网 `443` 终止 HTTPS，LineWeb 容器只映射到 `127.0.0.1:18780`，PostgreSQL 使用独立 Docker 容器和持久化卷。

生产拓扑、端口、逐服务迁移和新路由注册统一见 [ECS HTTPS 文档](docs/ecs-https/README.md)。部署网关前必须执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\ecs-https\sync-gateway-core.ps1 -Target servermaster
```

`deploy.ps1` 会拒绝在本地 `assets.py` / `routes.caddy` 与 ECS 不一致时覆盖线上核心文件。

原娱乐、聊天、网盘、小说和音乐地址由 Caddy 以 `302` 返回首页。直接访问 Express 时对应路由不存在。

## 数据库升级说明

当前仓库仍采用 `prisma db push`，没有可回滚的版本化迁移文件。删除应用代码不会自动删表，因此本次功能下线可以直接部署，不会触发 `prisma db push` 删除历史模型。若之后要物理清理历史表或外部文件，应另做经过备份、授权和回滚演练的数据清理任务。

## License

MIT
