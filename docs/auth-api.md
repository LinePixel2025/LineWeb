# LineWeb 账号认证与权限

## 登录

`POST /api/auth/login` 接受用户名或邮箱：

```json
{
  "identifier": "admin",
  "password": "your-password",
  "rememberDays": 30
}
```

成功响应：

```json
{
  "token": "<JWT>",
  "user": {
    "id": 1,
    "username": "admin",
    "email": "admin@example.com",
    "role": "admin",
    "status": "active",
    "capabilities": ["content:write", "user:manage"],
    "settings": null
  }
}
```

默认令牌有效期为 7 天；`rememberDays` 可设为 `1–90`。后续请求使用：

```http
Authorization: Bearer <token>
```

注册通过 `POST /api/auth/register` 提交。新账号状态为 `pending`，管理员通过后才能登录；注册本身不返回令牌。

## 令牌失效

- 登出调用 `POST /api/auth/logout`，更新 `tokenValidAfter`。
- 修改密码或管理员重置密码也会更新 `tokenValidAfter`。
- 修改密码后，当前客户端会收到一个新令牌；其他旧令牌立即失效。
- JWT 只作为身份索引。角色、账号状态、API 限额与能力每次请求从数据库重新解析，所以角色变化即时生效。

## 角色与能力

| 角色 | 说明 |
| --- | --- |
| `user` | 基础账号：阅读内容、评论、数字健康与个人资料 |
| `author` | 基础账号 + `content:write`，可维护自己的文章并使用 AI 写作辅助 |
| `admin` | 自动拥有全部管理能力，且不受 API 限额与功能开关限制 |

当前能力清单：

| 能力 | 用途 |
| --- | --- |
| `content:write` | 创建和维护自己的文章、使用 AI 写作 |
| `content:manage` | 管理全站文章、页面和公告 |
| `comment:moderate` | 编辑、删除评论 |
| `user:manage` | 用户审核、角色、密码、头像和 API 限额 |
| `stats:view` | 管理统计 |
| `device:view` | 设备监控 |
| `ai:configure` | AI 助手配置 |
| `app:manage` | OAuth 应用与发布包管理 |
| `proxy:manage` | 网页反代治理 |
| `feature:manage` | 功能开关 |
| `personal:manage` | 管理员个人空间 |

原 `drive:all`、`points:manage`、`chat:manage` 已随对应功能删除。历史 JWT 中的角色不会带来这些能力，因为令牌从不被信任为权限来源。

## 公开路径

全局认证白名单为：

- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/health`
- `GET /api/version`
- `POST /api/oauth/token`
- `POST /api/oauth/revoke`
- `GET /api/features`

`/api/updates` 使用独立发布凭证；`/api/health/sync` 使用 OIDC 专用 `lhs_` 凭证；OAuth 应用令牌走作用域白名单。其余 `/api/**` 默认要求登录。

## 第三方应用令牌

OAuth 业务令牌的类型为 `app`，只能访问实现于 `server/src/lib/appScopes.ts` 的端点白名单。可用业务 scope：

`profile:read`、`content:read`、`comment:write`、`health:read`、`health:write`、`content:write`、`comment:moderate`。

`drive:read` 与 `drive:write` 已删除。历史授权记录中的这两个字符串解析时自动丢弃，不会授予任何端点。完整流程见 [OAuth 业务授权](app-auth-api.md)。

## 错误语义

| 状态码 | 含义 |
| --- | --- |
| `401` | 未登录、令牌过期、签名无效或已被 `tokenValidAfter` 作废 |
| `403` | 已登录但角色能力、账号状态、应用 scope 或端点白名单不允许 |
| `409` | 注册或资料变更冲突 |
| `429` | 触发登录限流或账号 API 限额 |

认证失败后客户端应清除本地令牌并回到登录页；权限不足时不要清除令牌。

## 示例

```bash
BASE=https://120.24.223.65

TOKEN=$(curl -fsS -X POST "$BASE/api/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{"identifier":"admin","password":"your-password"}' \
  | python -c 'import json,sys; print(json.load(sys.stdin)["token"])')

curl -fsS "$BASE/api/auth/me" \
  -H "Authorization: Bearer $TOKEN"
```

## 限流

- 登录/注册：每 IP 每 15 分钟 20 次。
- API 默认：每 IP 每 15 分钟 30000 次，认证后普通用户默认每账号 8000 次；管理员豁免。
- 管理员可在用户管理中把账号 `apiRateLimit` 设为 `0–100000`，`0` 表示不限账号业务限额。
