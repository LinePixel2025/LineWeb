# LineWeb API 参考

本文描述当前保留的后端 API。除明确标记为公开的端点外，请求都必须携带账号登录令牌：

```http
Authorization: Bearer <token>
```

## 已移除的能力

以下模块的页面、前端状态、后端路由、服务代码、WebSocket 入口和功能开关均已移除：

- 游戏、游戏战绩、积分、农场、宠物、宠物对战、搜打撤、抽奖与主题装扮
- 模拟股市、银行、公司与 LineWeb 危机
- 私信、群聊、好友、红包、XMPP 桥接与独立 AI 对话
- 网盘、网盘收藏、文件同步与空间配额管理
- 小说阅读器与网易云音乐

历史数据库表和外部存储文件暂未执行破坏性清理，但应用不再提供读写入口。旧地址在生产网关层返回首页，在 Express 层不再注册。

## 公开端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 数据库与存储节点连通状态 |
| `GET` | `/api/version` | 部署版本 |
| `GET` | `/api/features` | 当前功能开关 |
| `POST` | `/api/auth/register` | 提交注册申请；审核前不签发令牌 |
| `POST` | `/api/auth/login` | 用户名或邮箱登录 |
| `POST` | `/api/oauth/token` | 授权码换令牌或轮换刷新令牌 |
| `POST` | `/api/oauth/revoke` | 撤销刷新令牌 |

## 账号与权限

| 方法 | 路径 | 权限 |
| --- | --- | --- |
| `GET` | `/api/auth/me` | 登录 |
| `PUT` | `/api/auth/profile` | 登录；修改用户名或密码 |
| `PUT` | `/api/auth/settings` | 登录 |
| `POST` | `/api/auth/logout` | 登录；使旧令牌失效 |
| `POST` | `/api/auth/avatar` | 登录；上传头像 |
| `GET` | `/api/auth/avatar` | 登录 |
| `DELETE` | `/api/auth/avatar` | 登录 |
| `GET` | `/api/users` | `user:manage` |
| `PUT` | `/api/users/:id` | `user:manage`；角色或密码 |
| `PUT` | `/api/users/:id/status` | `user:manage`；审核 |
| `PUT` | `/api/users/:id/rate-limit` | `user:manage` |
| `PUT` | `/api/users/:id/avatar` | `user:manage` |
| `DELETE` | `/api/users/:id` | `user:manage` |

角色为 `user`、`author`、`admin`。能力列表由服务端按当前数据库角色展开，令牌本身不携带可信能力声明。

## 内容

### 文章

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/posts` | 已发布文章列表 |
| `GET` | `/api/posts/:slug` | 已发布文章详情 |
| `GET` | `/api/posts/admin/all` | 管理列表；`content:write` |
| `GET` | `/api/posts/admin/:id` | 管理详情；作者本人或 `content:manage` |
| `POST` | `/api/posts` | 创建文章；`content:write` |
| `PUT` | `/api/posts/:id` | 更新文章；作者本人或 `content:manage` |
| `DELETE` | `/api/posts/:id` | 删除文章；作者本人或 `content:manage` |

### 评论

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/comments?postId=` | 评论列表 |
| `GET` | `/api/comments/post/:postId` | 评论树 |
| `POST` | `/api/comments` | 发表评论 |
| `GET` | `/api/comments/admin/posts` | 评论管理列表 |
| `GET` | `/api/comments/admin/post/:postId` | 文章评论管理详情 |
| `PUT` | `/api/comments/:id` | 编辑评论；`comment:moderate` |
| `DELETE` | `/api/comments/:id` | 删除评论；`comment:moderate` |

### 自定义页面

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/pages/featured` | 首页推荐页面 |
| `GET` | `/api/pages/slug/:slug` | 按 slug 读取已发布页面 |
| `GET` | `/api/pages` | 管理列表；`content:manage` |
| `POST` | `/api/pages` | 创建页面；`content:manage` |
| `PUT` | `/api/pages/:id` | 更新页面；`content:manage` |
| `DELETE` | `/api/pages/:id` | 删除页面；`content:manage` |

## 站点工具

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/stats` | 管理统计；`stats:view` |
| `GET` | `/api/stats/public` | 文章、用户、评论和页面数量 |
| `GET` | `/api/devices` | 设备监控；`device:view` |
| `GET` | `/api/announcements` | 站点公告 |
| `POST` | `/api/announcements/:id/ack` | 确认公告 |
| `GET/POST/PUT/DELETE` | `/api/admin/announcements` | 公告管理；`content:manage` |
| `GET` | `/api/features` | 功能开关 |
| `PUT` | `/api/admin/features/:key` | 修改开关；`feature:manage` |
| `GET/PUT` | `/api/personal-space` | 管理员个人空间；`personal:manage` |

## 数字健康

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health/screen-time` | 今日屏幕时间 |
| `GET` | `/api/health/screen-time/range` | 日期范围历史 |
| `POST` | `/api/health/push` | 上报屏幕时间 |
| `GET/PUT` | `/api/health/daily-goal` | 读取或设置每日目标 |
| `POST` | `/api/health/sync` | OIDC 数字健康同步；专用 `lhs_` 凭证 |

## AI 助手与写作

`/api/ai/chat/public` 与 `/api/ai/chat` 提供首页站点助手；配置管理需要 `ai:configure`。`/api/ai/write/*` 用于文章摘要、润色、标题和草稿辅助，需要 `content:write`。

这里保留的是首页助手和写作辅助；原独立多会话 AI 对话及其图片、联网搜索接口已移除。

## OAuth 与 OIDC

- OIDC 标准协议挂载在 `/oidc/*`。
- OAuth 2.0 业务授权挂载在 `/api/oauth/*`，强制 PKCE `S256`。
- 业务 scope：`profile:read`、`content:read`、`comment:write`、`health:read`、`health:write`、`content:write`、`comment:moderate`。
- 原 `drive:read`、`drive:write` 已删除；历史授权中的相关 scope 会在解析时被忽略。

完整流程见 [第三方应用授权](app-auth-api.md) 和 [OIDC 登录](oidc-sso.md)。

## 网页反代

`/api/proxy/*` 管理账号自己的代理站点，`/proxy/<siteId>/*` 提供同源代理，`/proxy-ws/<siteId>/*` 与 `/proxy-ws-http/*` 提供实时传输。该能力是账号工具，不属于已移除的娱乐模块。生产 ECS 网关如仍阻止 `/proxy`，需先单独配置独立 Origin 才能启用。

## 功能开关

当前只允许以下 key：

`posts`、`comments`、`pages`、`aiAssistant`、`webProxy`、`calculator`、`oauthApps`、`registration`。

旧数据库中的游戏、聊天、网盘等 `FeatureFlag` 行不会再被读取或返回。
