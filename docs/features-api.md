# LineWeb 功能开关 API

> 服务端实现：`server/src/lib/features.ts`、`services/featureService.ts`、`middleware/featureGuard.ts`、`routes/features.ts`
> 前端实现：`client/src/lib/features.ts`、`contexts/FeatureContext.tsx`、`components/Guards.tsx`、`pages/admin/FeatureAdminPage.tsx`

## 1. 语义

- 模块级全局开关；缺失 key 默认开启。
- 管理员（`role === 'admin'`）和被关闭功能的管理员入口始终可用。
- 普通用户：客户端隐藏入口 + 服务端返回 `403 { error: '该功能已关闭', code: 'FEATURE_DISABLED', feature: '<key>' }`。
- 纯前端功能（计算器）没有服务端 API，只能由前端 `RequireFeature` 拦截。

## 2. 开关键

`posts`、`comments`、`pages`、`aiAssistant`、`webProxy`、`calculator`、`oauthApps`、`registration`。

娱乐、聊天、网盘和独立 AI 对话已经删除，不再保留对应开关。数据库中的旧 `FeatureFlag` 行会被服务端忽略，不映射到任何路由。

## 3. 端点

- `GET /api/features`（公开）：`{ features: Record<key, boolean> }`
- `GET /api/admin/features`（`feature:manage`）：`{ features, definitions }`
- `PUT /api/admin/features/:key`（`feature:manage`）：`{ enabled: boolean }`

开关持久化到 `FeatureFlag` 表（`key` 主键、`enabled`、`updatedBy`、`updatedAt`），服务端 5 秒内存缓存，写入后立即失效。
