# LineWeb Server 协作说明

Express 4 + Prisma 6 + JWT + Zod。运行时为 `tsx`，相对导入使用 `.js` 后缀。

## 入口结构

- `src/index.ts`：中间件、API 路由、静态 SPA、存储节点隧道、网页反代 WebSocket 与优雅停机。
- `src/config/index.ts`：环境变量与保留端点所需的 Zod schema。
- `src/routes/`：账号、文章、评论、页面、用户、统计、设备、头像、健康、AI、OAuth/OIDC、公告、功能开关、网页反代、个人空间与更新。
- `src/services/`：认证、文章、头像、AI、OAuth/OIDC、屏幕时间、设备、网页反代与存储隧道。
- `src/middleware/auth.ts`：账号 JWT、OAuth 应用令牌及端点白名单校验。
- `src/lib/permissions.ts`：角色能力矩阵。
- `src/lib/appScopes.ts`：OAuth scope 与端点白名单。
- `src/lib/features.ts`：功能开关。

## 已删除功能

入口中不得重新挂载：

- `/api/games`、游戏战绩、积分、农场、宠物、搜打撤、抽奖、主题
- `/api/stocks`、`/api/bank`、`/api/company`、`/api/crisis`
- `/api/chat*`、`/api/ai-chat*`、`/ws/chat`、`/ws/xmpp`
- `/api/drive*`、网盘同步、文件配额、下载票据
- `/api/reader`、`/api/music`

`storageTunnel.ts` 仍用于头像，不得把它的存在误判为网盘功能仍启用。`prisma/schema.prisma` 中的旧模型暂时用于保护历史数据和避免破坏性 `db push`，路由与 service 不应再使用这些模型。

## 认证

- JWT 只签 `userId`、`role`、签发时间；能力逐请求由数据库角色重新展开。
- 当前能力：`content:write`、`content:manage`、`comment:moderate`、`user:manage`、`stats:view`、`device:view`、`ai:configure`、`app:manage`、`proxy:manage`、`feature:manage`、`personal:manage`。
- 应用令牌是 `role=app`，只能访问 `APP_ENDPOINT_RULES` 白名单。
- 当前 OAuth scope 不包含 drive；历史存储中的 drive scope 会被自动忽略。
- 公开路径集合在 `src/index.ts`；新增公开端点必须同步更新该集合和文档。

## 开发规范

- 用 `lib/prisma.ts` 单例访问数据库。
- 不恢复被删模块的路由、定时器、WebSocket 初始化或依赖。
- 修改权限或 scope 时，同步 `client/src/lib/permissions.ts`、`client/src/lib/appScopes.ts` 并运行客户端一致性测试。
- 修改功能开关时，同步 `client/src/lib/features.ts`。
- 验证：`npx tsc --noEmit`、`npm run verify:oidc`、`npm run verify:webproxy`。
