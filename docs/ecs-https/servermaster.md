# ServerMaster 迁移指南

## 新入口

- 管理网页：`https://120.24.223.65/servermaster/`
- 浏览器 API：`https://120.24.223.65/servermaster/api/*`
- 终端 WebSocket：`wss://120.24.223.65/servermaster/terminal`
- 健康检查：`https://120.24.223.65/servermaster/healthz`
- 本机后端：`127.0.0.1:18700`
- 旧 HTTP 基址：`http://120.24.223.65:8700`

旧地址会 `308` 到新路径。例如 `http://120.24.223.65:8700/api/v1/public-config` 跳转到 `https://120.24.223.65/servermaster/api/v1/public-config`。

## ECS 上已完成的改动

`/etc/servermaster-server.secret` 中更新了以下非敏感运行参数，原 `ADMIN_KEY`、`AGENT_KEYS` 与其他密钥保持不变：

```dotenv
PORT=18700
SM_PUBLIC_HTTP=no
SM_PUBLIC_URL=https://120.24.223.65
```

`SM_PUBLIC_HTTP=no` 使 ServerMaster 只监听 `127.0.0.1`。`SM_PUBLIC_URL` 继续保存站点 Origin，因为程序内部把它同时用于 OAuth issuer、Cookie Secure 判断和邮件链接生成，直接附加路径会破坏这些值。

`servermaster-server.service` 通过原启动器加载签名运行包，仍可通过原更新机制升级。环境文件位于运行包外部，升级不会丢失本次 HTTPS 参数。

## 子路径适配

ServerMaster 的前端和 API 假定自己位于根路径。网关适配层完成以下转换：

1. HTML 将 `/app.js`、`/style.css` 改写为 `/servermaster/app.js`、`/servermaster/style.css`。
2. `app.js` 将 `/api/*` 改写为 `/servermaster/api/*`，将终端连接改写为 `/servermaster/terminal`。
3. 浏览器路由在调用 `history.pushState`/`replaceState` 前补充 `/servermaster` 前缀，匹配路由时临时去掉该前缀。
4. Caddy 去掉 `/servermaster` 后把 API、OAuth、Agent 与管理请求转给 `18700`。
5. 会话 Cookie 从 `Path=/` 改为 `Path=/servermaster/`，仍保留 `HttpOnly`、`SameSite=Lax` 与 HTTPS 下的 `Secure`。

前端 bundle 结构变化时，`assets.py` 会拒绝套用不匹配的补丁并返回错误，避免静默生成无法登录的页面。升级 ServerMaster 后必须重新做浏览器登录验收。

## OAuth、MCP 与邮件链接兼容

ServerMaster 后端会在 OAuth 发现文档中公布站点 Origin 下的协议端点。为保持已经安装的 MCP 客户端可用，以下协议端点仍由 ServerMaster 在 Origin 根路径接收：

```text
/.well-known/oauth-authorization-server
/.well-known/oauth-protected-resource
/mcp
/oauth/token
/oauth/register
/oauth/revoke
```

浏览器授权页 `/oauth/authorize` 会跳转到 `/servermaster/oauth/authorize` 并由适配后的 SPA 处理。邮件中的 `/verify-email`、`/reset-password`、`/accept-invite`、`/accept-transfer` 也跳到 `/servermaster/...`。

MCP 客户端按 `https://120.24.223.65/.well-known/oauth-protected-resource` 发现服务即可，无需手工改 SSE 或 JSON-RPC 路径。普通 Web API 与网页统一使用 `/servermaster/`。

## 已安装 Agent 的迁移

已安装的节点 Agent 如果仍调用 `http://120.24.223.65:8700`：

1. 升级到新的 HTTPS 基址 `https://120.24.223.65/servermaster`。
2. 新 Agent 应使用当前 ServerMaster 页面生成的新安装命令，使服务端地址、注册码和更新地址都来自新的 `SM_PUBLIC_URL`。
3. 若节点只支持填写主机与端口，改为 `120.24.223.65:443`，启用 TLS，并将路径前缀设为 `/servermaster`。
4. 更新后重启节点 Agent，在 ServerMaster 页面确认节点重新在线，并执行一次只读命令或更新检查。

旧 `8700` 只返回 `308`。会自动跟随重定向的 HTTP 客户端可以完成 GET 引导，但自定义 Agent、长连接、签名校验或严格 Host 校验的客户端不应假设 308 一定保留全部行为，应直接配置新 HTTPS 基址。

## 浏览器与书签

- 书签改为 `https://120.24.223.65/servermaster/`。
- 退出旧会话并重新登录一次，确认新会话 Cookie 的 Path 为 `/servermaster/`。
- 登录后检查服务器列表、终端输入、实时输出、上传与节点更新提示。
- 直接访问 `/servermaster/api/v1/public-config` 应返回 JSON，不应落到 LineWeb。

## 验收

```bash
curl -fsS https://120.24.223.65/servermaster/healthz
curl -fsS https://120.24.223.65/servermaster/api/v1/public-config
curl -sS -o /dev/null -w '%{http_code}\n' https://120.24.223.65/servermaster/manage
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' http://120.24.223.65:8700/
```

健康检查返回 `{"ok":true,"ready":true,...}`，管理接口未授权返回 `401`，旧端口返回 `308`。本次已通过无头 Chromium 验证 `/servermaster/` 登录界面实际渲染，并验证无效登录为 JSON 响应而非 LineWeb 页面。

## 回滚

迁移前环境文件位于 `/root/ecs-https-port-backup-20261219-134604/servermaster-server.secret`。整站回滚时先恢复旧 Caddy 配置并释放 `8700`，再把环境文件恢复为 `PORT=8700`、`SM_PUBLIC_HTTP=yes`、`SM_PUBLIC_URL=http://120.24.223.65:8700`，然后执行：

```bash
systemctl restart servermaster-server
```

回滚会把管理界面和 Agent 恢复到旧明文 HTTP 地址。
