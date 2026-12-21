# LineWeb 新项目接入指南

以 **Example** 为例，将一个独立 Web 服务发布到 `https://120.24.223.65/example/`，从 LineWeb 首页进入，并可使用 LineWeb 账号登录。文章、网盘等 LineWeb 数据按需另行授权。

## 1. 确定接入范围

| 项目需求 | 接入方式 | 在哪里配置 |
| --- | --- | --- |
| 通过统一 HTTPS 地址访问 | Caddy 子路径反向代理 | `deploy/ecs-https/routes.caddy` |
| 在首页和侧边栏展示入口 | ECS 服务目录 | `deploy/ecs-https/portal.json` |
| 使用 LineWeb 账号登录 | OpenID Connect（OIDC）授权码流程 | LineWeb `/admin/apps` → **接入登录服务** |
| 代表用户读写文章、网盘、屏幕时间等数据 | 业务 OAuth 授权码流程 | LineWeb `/admin/apps` → **注册 OAuth 应用** |

网关和门户负责转发与导航。用户也可以直接打开服务地址，服务端须对业务页面、API 和连接单独执行自己的登录与权限检查。公用工具可以只接网关和门户，使用已有账号体系的服务可以在准备好账号关联策略后再启用统一登录。

各子路径处于同一个浏览器来源，共享同源存储边界。只将互相信任的应用部署在该来源下。需要浏览器来源隔离的应用应使用独立来源，仍可用其实际 HTTPS 回调地址接入 OIDC。接入程序通过 OIDC 获取身份，应用的会话 Cookie 应使用自己的名称。 [MDN 同源策略](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy)

## 2. 约定地址与端口

| 参数 | 本地联调 | ECS 示例 |
| --- | --- | --- |
| 新项目浏览器入口 | `http://localhost:4100/example/` | `https://120.24.223.65/example/` |
| 新项目回源地址 | `http://127.0.0.1:18842` | `http://127.0.0.1:18842` |
| 应用公开路径前缀 | `/example` | `/example` |
| LineWeb 站点来源 | `http://localhost:5173` | `https://120.24.223.65` |
| OIDC 签发方 `OIDC_ISSUER` | `http://localhost:5173/oidc` | `https://120.24.223.65/oidc` |
| OIDC 回调 `OIDC_CALLBACK` | `http://localhost:4100/example/auth/lineweb/callback` | `https://120.24.223.65/example/auth/lineweb/callback` |

示例中的服务名、`/example/` 和 `18842` 均可替换。一级路径使用小写字母、数字和短横线。与网关维护者核对已同步的线上规则和服务目录，避开既有服务 `/center/`、`/classmessage/`、`/zhiyou/`、`/mcsm/`、`/frp/`、`/servermaster/`、`/panel/`、`/memoflow/`、`/docs/`，以及 `/api/`、`/ws/`、`/assets/`、`/admin/`、`/ecs-portal/`、`/oidc/`、`/sso`、`/authorize`、`/oauth/` 等平台路径。后端可从 `18842`–`18899` 选一个实际空闲的端口。旧端口 `8700/8780/8787/8788/18080` 已用于 HTTPS 跳转。

## 3. 让应用支持子路径

示例采用 **浏览器使用 `/example/`，Caddy 剥离前缀，应用内部按根路径路由**。例如浏览器访问 `/example/api/items`，应用收到 `/api/items`。如果框架把所有后端路由直接挂在 `/example` 下，网关改用下一节的保留前缀规则。 [Caddy handle_path](https://caddyserver.com/docs/caddyfile/directives/handle_path)

应用侧用框架的 Base Path 或项目配置统一生成公开地址。逐项核对以下行为。

- 前端路由的 base、构建产物的资源前缀、API 请求和跳转均包含 `/example/`。例如 Vite 项目可用 `base: '/example/'`，使用 React Router 时还需设置 `basename="/example"`。动态加载、favicon 和下载链接也使用同一前缀。
- SPA 深链刷新时返回应用自己的入口 HTML。API、OIDC 回调和静态文件优先匹配，缺失的 API 或资源返回各自的错误响应。
- 服务端配置公开来源并仅信任实际网关转发。浏览器请求的生产 `Origin` 为 `https://120.24.223.65`。表单写操作照常做 CSRF 校验，WebSocket 握手照常验证会话和允许的 Origin。
- 生产会话 Cookie 使用独立名称，例如 `example_session`，取 `Path=/example/`、`HttpOnly`、`Secure`、`SameSite=Lax`。该 Path 必须覆盖登录起点和回调，退出也用相同 Path 清除 Cookie。本机 HTTP 联调单独配置 Cookie。 [MDN Set-Cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)
- 如果使用 Service Worker，将注册作用域限制在 `/example/`。生产长连接分别使用 `wss://120.24.223.65/example/…` 和 `https://120.24.223.65/example/…`。

原生进程在 ECS 上监听 `127.0.0.1:18842`。容器内进程监听容器接口，宿主机发布端口时绑定回环地址。

```yaml
services:
  example:
    image: example:release
    restart: unless-stopped
    ports:
      - "127.0.0.1:18842:8000"
```

约定 `GET /health` 返回服务健康状态及最少必要信息。示例可通过 `http://127.0.0.1:18842/health` 检查回源，保留前缀的应用则检查实际挂载的健康路径。

## 4. 登记 Caddy 路由和门户入口

### Caddy 路由

先按第 8 节同步网关核心文件，再在 `deploy/ecs-https/routes.caddy` 中加入一组规则，放在 LineWeb 文档处理及兜底 `handle` 前。下面两组按应用的内部路由选用其一。

应用内部处理 `/api/items`、`/auth/lineweb/callback` 时，剥离前缀。

```caddyfile
redir /example /example/ 308
handle_path /example/* {
    reverse_proxy 127.0.0.1:18842
}
```

应用内部处理 `/example/api/items`、`/example/auth/lineweb/callback` 时，保留前缀。

```caddyfile
redir /example /example/ 308
handle /example/* {
    reverse_proxy 127.0.0.1:18842
}
```

两种规则对应同一个浏览器回调 URL，应在 OIDC 管理面板填写公开地址。Caddy 的 `reverse_proxy` 支持 WebSocket 升级。SSE 先验证事件能逐条到达，需要关闭代理缓冲时，在相应的 `reverse_proxy` 块配置 `flush_interval -1`。上传大小上限按服务路径单独设置。只有应用无法配置子路径时，才考虑使用 `assets.py` 适配必要的页面或静态资源，并让 API、文件和长连接直接回源。独立旧 HTTP 入口的兼容跳转登记在 `sites.caddy`。 [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

### LineWeb 门户

在 `deploy/ecs-https/portal.json` 现有数组中追加一个对象。这里的 `path` 是服务首页，该页可以提供登录按钮或按需要发起登录。

```json
{
  "name": "Example",
  "path": "/example/",
  "icon": "EX",
  "accent": "cyan",
  "group": "站点与工具",
  "description": "示例项目工作台",
  "sidebar": true
}
```

`path` 首尾都带斜杠且应唯一。`icon` 建议使用 1–2 个字符，`accent` 支持 `blue`、`violet`、`cyan`、`green`、`amber`、`indigo`、`orange` 和 `rose`。`sidebar: false` 可只保留首页卡片。发布后可从 `/ecs-portal/services.json` 核对目录数据。

## 5. 注册 OIDC 登录服务

1. 用 LineWeb 管理员账号打开 **管理面板 → 统一登录与授权**（`/admin/apps`），点 **接入登录服务**。OIDC 使用站点的第三方应用授权功能开关 `oauthApps`。
2. 填服务名和简介。有后端且能保管密钥的服务选择 **机密客户端**，只能在用户设备运行的应用选择 **公开客户端**。创建后客户端类型固定。
3. 登记对应环境的完整回调。协议、主机、端口、路径和尾斜杠必须与请求逐字符相同。开发环境可用本机 HTTP，生产使用 HTTPS。回调使用固定 URL，避免通配符、片段和保留查询参数 `code`、`state`、`error`、`iss`。
4. 确认方式可选 **首次确认**（默认）、**完全无感**（可信服务）或 **每次确认**。首次接入用 `openid` 即可，其他字段按业务需要勾选。用户撤销授权后，下次登录需要重新同意。
5. 从面板复制签发方、发现地址和客户端 ID。将 `OIDC_CLIENT_ID`、`OIDC_ISSUER`、`OIDC_CALLBACK` 写入对应环境配置。机密客户端密钥只显示一次，通过服务端密钥配置注入 `OIDC_CLIENT_SECRET`。开发和生产各用一份客户端及配置。

需要自动注册时，可在 LineWeb 仓库根目录用 Node.js 22+ 调用以下脚本。执行环境通过密钥管理注入 `LINEWEB_ADMIN_TOKEN`，该变量使用具有应用管理权限的账号登录令牌。输出路径应指向受保护的新文件。

```sh
node client/public/oidc-register.mjs register --server https://120.24.223.65 --name "Example" --redirect-uri https://120.24.223.65/example/auth/lineweb/callback --client-type confidential --mode once --output ./oidc-credentials.json
```

发现文档的完整地址由签发方拼接 `/.well-known/openid-configuration` 得到。生产签发方为 `https://120.24.223.65/oidc`，尾部无斜杠，令牌中的 `iss` 必须与发现文档和服务配置一致。

## 6. 实现登录回调和本地账号

| scope | UserInfo 字段 | 使用方式 |
| --- | --- | --- |
| `openid` | `sub`、`preferred_username` | 必填。用户 ID 是字符串，用户名可变 |
| `profile` | `picture` | 管理员勾选头像且用户有头像时返回短期链接 |
| `email` | `email` | 管理员勾选邮箱时返回，平台未提供邮箱所有权验证声明 |
| `roles` | `role` | 管理员勾选角色时返回，表示 LineWeb 的角色 |

使用支持服务发现、PKCE S256 和 ID Token 验证的标准 OIDC 库。Node.js 项目可复用仓库里的 `openid-client@6` 示例。生产环境的会话和待完成登录事务使用服务端共享存储，确保跨实例回调也能消费同一笔事务。 [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html) · [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html)

1. **发起登录**。应用登录起点为 `GET /example/auth/lineweb`。生成一次性的 `state`、`nonce` 和 PKCE verifier，绑定当前浏览器会话并设置短期有效期。如果支持登录后返回深链，把验证过的本站路径一同保存。
2. **跳到 LineWeb**。浏览器顶层跳转到发现文档中的 `authorization_endpoint`（`/oidc/authorize`），传 `response_type=code`、`client_id`、`redirect_uri`、`scope`、`state`、`nonce`、`code_challenge` 和 `code_challenge_method=S256`。已有 LineWeb 会话可复用，默认省略 `prompt`。
3. **接收回调**。回调是 GET 查询参数。检查浏览器会话、事务有效期和 `state`，原子消费成功匹配的事务。若回调返回 `error`，显示可手动重试的页面。授权码有效 5 分钟，只能交换一次。
4. **交换并验证**。向发现文档的 `token_endpoint`（`/oidc/token`）提交表单，传 `grant_type=authorization_code`、`code`、原 `redirect_uri` 和 `code_verifier`。机密客户端使用 `client_secret_basic` 或 `client_secret_post`，公开客户端提供 `client_id`。由库根据 JWKS 验证 ID Token 签名、签发方、受众、有效期和 `nonce`。用访问令牌请求 `/oidc/userinfo`，验证其 `sub` 与 ID Token 一致。
5. **创建应用会话**。以验证过的 `(iss, sub)` 查询关联账号，检查账号状态、成员资格及本地角色，轮换会话 ID 后写入本地账号 ID。回调完成后跳转到无授权参数的应用页面。URL 和日志应避开授权码、令牌、密钥等凭据。

三种常见账号策略如下。

| 服务类型 | 本地账号处理 |
| --- | --- |
| 开放的新应用 | 首次登录按 `(iss, sub)` 创建本地账号，设置唯一约束，后续按该键查找 |
| 已有用户和历史数据 | 从原账号的设置页发起显式绑定，重新验证原账号并做 CSRF 检查，把原账号 ID 绑定到发起流程，回调确认仍是该账号 |
| 邀请制或运维管理服务 | 仅允许已绑定或已预先获准的账号进入，未获准返回 403，由应用独立分配权限 |

用户名、邮箱和 LineWeb 角色仅用于展示或作为应用明确约定的输入。账户关联使用 `(iss, sub)`，不要按同名、同邮箱自动合并。维护签发方时，若更改 `iss`，先规划关联数据迁移。

ID Token 有效 5 分钟，UserInfo 访问令牌有效 10 分钟，默认不返回刷新令牌。需要后台续期时追加 `offline_access` 并传 `prompt=consent`，按统一登录指南轮换和撤销凭证。各应用独立退出。应用自行设置本地会话有效期，退出时销毁本地会话并回到手动登录页。LineWeb 退出、撤销授权或者服务停用不会清除应用已经建立的本地会话，应用按自身管理规则处理会话失效。

可复用代码见 [Node.js OIDC 客户端](../server/scripts/oidc-client.mjs) · [账号关联示例](../server/scripts/oidc-accounts.mjs) · [完整登录及回调示例](./oidc-sso.md#4-nodejs-接入示例)

## 7. 按需接入 LineWeb 业务 API

仅统一登录的服务完成第 6 节即可。需要代表用户操作数据时，在 `/admin/apps` 另外注册 **OAuth 应用**，使用独立客户端 ID、授权事务和回调，例如 `https://120.24.223.65/example/auth/lineweb-api/callback`。

1. 只申请所需 scope，例如 `drive:read` 获取本人文件列表，`content:read` 获取站点内容，`health:write` 上报本人屏幕时间。需要写权限或管理能力时核对账号本身的权限。
2. 浏览器访问 LineWeb `/authorize`，传 `client_id`、`redirect_uri`、`scope`、`state`、`code_challenge`、`code_challenge_method=S256`。应用回调验证 `state`，将授权码、`grant_type=authorization_code`、`client_id`、`redirect_uri`、`code_verifier` 提交至 `POST /api/oauth/token`，机密客户端还须提供 `client_secret`。请求可用表单编码。
3. 用返回的 `access_token` 请求 **LineWeb 来源下** 的业务接口，例如 `GET https://120.24.223.65/api/drive/files`，请求头为 `Authorization: Bearer <access_token>`。具体可达端点由 scope、账号权限和端点白名单共同决定。OIDC 的 ID Token 和 UserInfo 访问令牌仅用于登录流程。
4. 访问令牌有效 1 小时，刷新令牌默认 30 天。用 `POST /api/oauth/token` 和 `grant_type=refresh_token` 续期，发送 `client_id`、`refresh_token` 及机密客户端的密钥。每条授权串行刷新并原子保存新令牌，重复使用旧刷新令牌会吊销整条授权。收到 401 时尝试受控刷新，失败后引导重新授权。收到 403 时检查 scope 和资源权限。用户可在个人资料页撤销授权，应用也可调用 `POST /api/oauth/revoke` 撤销刷新令牌。

各业务 API 的授权范围以 [业务 OAuth 接入指南](./app-auth-api.md) · [端点权限表源码](../server/src/lib/appScopes.ts) 为准。

## 8. 本地联调和正式上线

### 本地联调

在 LineWeb 工作区按本地启动说明配置 SQLite 和 `server/.env`，初始化数据库后运行 `npm run dev`。浏览器和 OIDC 客户端使用 Vite 的 `http://localhost:5173`，由它代理 `/api/` 与 `/oidc/` 到 `3001`。使用本地管理员登记开发客户端，把第 2 节的开发回调和签发方写入新项目。 [LineWeb 本地运行说明](../README.md)

在本地 Caddyfile 中复用第 4 节选定的路由，验证浏览器、代理和应用看到的路径与生产一致。以下是剥离前缀的完整本地配置。

```caddyfile
http://localhost:4100 {
    redir /example /example/ 308
    handle_path /example/* {
        reverse_proxy 127.0.0.1:18842
    }
}
```

访问 `http://localhost:4100/example/`，验证无会话登录、已有 LineWeb 会话、拒绝授权、退出、深链刷新和未授权 API。使用仓库协议测试可运行 `npm --prefix server run verify:oidc`，它测试 LineWeb 的 OIDC 实现。新项目仍需从自己的浏览器入口完成一次端到端回调。

### ECS 发布顺序

1. 部署应用，设置生产外部 URL、前缀和密钥，并确认回环健康检查通过。需要 OIDC 的服务先准备生产客户端和回调配置。
2. **每次部署网关前先同步生产核心文件**。同步命令会覆盖本地 `assets.py` 和 `routes.caddy`。如果已有未合并的改动，先保存补丁或提交到开发分支，避免被同步覆盖。在 LineWeb 仓库根目录执行下列命令。

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\ecs-https\sync-gateway-core.ps1 -Target servermaster
git diff -- deploy/ecs-https/assets.py deploy/ecs-https/routes.caddy
```

3. 审阅并提交同步差异，再基于同步后的版本应用新路由和目录改动。确认本次差异后，由拥有 ECS 发布权限的维护者运行相应命令。普通部署会先只读比较两份核心文件，有差异即停止。

```powershell
# Portal-only deployment after syncing the gateway core
powershell -ExecutionPolicy Bypass -File .\deploy\ecs-https\deploy.ps1 -Target servermaster

# Reviewed changes to routes.caddy or assets.py after syncing the gateway core
powershell -ExecutionPolicy Bypass -File .\deploy\ecs-https\deploy.ps1 -Target servermaster -AllowCoreChanges
```

4. 记录安装器输出的 `/root/lineweb-https-backup.*`，按下一节验收。安装器备份网关文件、校验 Caddy 候选配置、重启服务。Caddy 启动或 LineWeb 主站健康检查失败时会尝试自动恢复网关文件。配置校验失败时应检查备份和 `validation.log`，安装器在校验之前已写入网关片段。若 LineWeb 健康而新服务验收失败，由维护者按备份恢复网关，或基于当前生产文件撤回本次路由和目录改动并重新部署。应用容器、数据库和 OIDC 注册各自按对应方案回滚。

## 9. 验收与排错

在 ECS 检查私有端口和回源。其余命令可从能访问生产入口的终端执行。

```sh
# On ECS
ss -lntp 'sport = :18842'
curl -fsS http://127.0.0.1:18842/health

# Public entry points
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' https://120.24.223.65/example
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' https://120.24.223.65/example/
curl -fsS https://120.24.223.65/example/health
curl -fsS https://120.24.223.65/ecs-portal/services.json
curl -fsS https://120.24.223.65/oidc/.well-known/openid-configuration
curl -fsS https://120.24.223.65/api/health
```

- `/example` 返回指向 `/example/` 的 308。服务首页返回应用自己的页面或预期的登录跳转。首页目录无重复记录，卡片、侧边栏和移动端点击都到达预期地址。
- 深链、静态资源和 API 访问应用自己的路径。直接请求受保护 API 需要应用会话。按实际功能验证文件上传下载、WebSocket 重连、SSE 逐条输出。
- OIDC 发现结果为 JSON 且 `issuer` 与配置相同。分别测试首次登录、已有 LineWeb 会话、取消、过期回调、未获准账号、退出以及再次登录。浏览器 Cookie 的 Path 覆盖公开回调。
- 已启用业务 OAuth 时，验证允许的资源、权限不足时的 403、刷新和撤销。顺手测试 LineWeb 首页和其他关键服务入口，主站健康检查只覆盖主站本身。

| 现象 | 优先检查 |
| --- | --- |
| 502 或连接拒绝 | 后端是否监听分配的回环端口，容器映射和回源健康检查是否正确 |
| 页面空白，API 返回 HTML | 浏览器资源与 API 是否落到根路径，网关保留和剥离前缀是否匹配后端，SPA 回退是否截获 API |
| 目录有卡片，服务进不去 | 门户配置独立于路由。核对 `portal.json` 的实际路径、Caddy 规则和发布结果 |
| 回调地址不匹配 | 比较注册值、授权请求和换码请求，检查外部 HTTPS、前缀、端口和尾斜杠 |
| 回调找不到事务或 `state` 不匹配 | 检查 Cookie Path、公开回调主机、代理协议、会话过期及多实例共享存储 |
| `invalid_client` 或 `invalid_grant` | 核对环境、客户端类型、密钥、回调和 PKCE。换码失败后重新发起登录 |
| 发现请求返回 HTML 或签名验证失败 | 检查 `/oidc/*` 是否直通 LineWeb，确认签发方、服务器时钟、证书及 JWKS |
| 能登录但看不到资料，或无法进入服务 | 检查请求 scope 和管理员可共享字段，再检查本地账号绑定和准入规则 |

协议细节和网关适配维护见 [LineWeb 统一登录](./oidc-sso.md) · [业务 OAuth 授权](./app-auth-api.md) · [ECS 网关拓扑](./ecs-https/README.md) · [网关路由注册](./ecs-https/new-service-routes.md)
