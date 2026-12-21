# LineWeb 统一登录接入指南

> 数字健康应用可在登录时额外申请 `health:sync`。管理员先勾选「数字健康同步」（脚本参数 `--field healthSync`），首次使用即使在完全无感模式下也需用户确认。该权限不会增加 UserInfo 字段，换码时会额外返回仅供上报的 30 天凭证。详见 [快速同步指南](digital-health-app.md)。

适用于希望用 LineWeb 账号登录的服务。LineWeb 使用 OpenID Connect（OIDC）授权码流程，服务通过标准客户端验证身份，再自行决定是否创建账号、分配权限和建立本地会话。需要文章、评论等业务接口时，另行注册 [OAuth 应用](./app-auth-api.md)。

## 1. 注册登录服务

1. 使用 LineWeb 管理员账号进入 **管理面板 → 统一登录与授权**（`/admin/apps`），点 **接入登录服务**。
2. 填写用户能识别的服务名称和简介。有后端的服务选机密客户端，无法保管密钥的应用选公开客户端。客户端类型创建后固定。
3. 逐行登记完整的回调地址，例如 `https://service.example.org/auth/lineweb/callback`。必须精确匹配协议、主机、端口、路径及末尾斜杠。仅本机开发可使用 HTTP。不要使用通配符、片段、账号密码或 `code`、`state`、`error`、`iss` 参数。
4. 选择登录确认方式和可共享字段。保存后复制客户端 ID。机密客户端的密钥只展示一次，保存在服务端的密钥管理系统中，切勿交给浏览器或提交到仓库。更换密钥时同步更新服务端配置。
5. 从面板复制签发方和发现地址。将门户入口指向接入服务自身的登录起点或能自动发起登录的首页。单纯登记应用不会改变其他服务的登录逻辑。

| 配置 | 本地开发 | 生产部署后的默认值 |
|---|---|---|
| 签发方 `issuer` | `http://localhost:5173/oidc` | `https://120.24.223.65/oidc` |
| 发现地址 | `http://localhost:5173/oidc/.well-known/openid-configuration` | `https://120.24.223.65/oidc/.well-known/openid-configuration` |
| 回调示例 | `http://localhost:4100/auth/lineweb/callback` | 使用服务实际对外的 HTTPS 地址 |

统一登录继承站点的第三方应用授权功能开关。LineWeb 不按角色或用户名单限制登录。**登录成功只证明身份**，服务仍需检查自己的账号状态和访问权限。角色字段仅代表 LineWeb 角色。

### 命令行注册

Agent 可以使用 Node.js 22 或更新版本运行独立脚本。下载后先查看 `--help`，再由执行环境的密钥管理器注入 `LINEWEB_ADMIN_TOKEN`。该变量需要管理员账号的登录令牌，普通账号和应用令牌无法注册。命令与管理面板使用同一个注册接口，注册成功后可在 `/admin/apps` 查看、编辑、停用或重置密钥。

```sh
curl -fSLo oidc-register.mjs https://120.24.223.65/oidc-register.mjs
node oidc-register.mjs register --name "Example Service" --redirect-uri https://service.example.org/auth/lineweb/callback --client-type confidential --mode once --field email --output ./oidc-credentials.json
```

命令支持重复提供 `--redirect-uri` 和 `--field`。`--mode` 可选 `once`（首次确认）、`silent`（完全无感）和 `always`（每次确认）。`--field` 可选 `picture`、`email`、`role`，默认只共享用户 ID 和用户名。自建站点通过 `--server` 指定入口来源。本地开发也可直接运行仓库中的 [`oidc-register.mjs`](../client/public/oidc-register.mjs)。

标准输出是一行 JSON，包含 `clientId`、`issuer`、`discovery` 和注册信息。机密客户端必须指定 `--output`，客户端密钥只写入该新建文件。命令不会覆盖现有文件。请将该文件保存在受保护的位置，避免纳入版本控制。公开客户端用 `--client-type public`，可省略 `--output`。如果请求超时或返回结果不确定，先到管理面板检查是否已经注册，必要时重置密钥。

此命令通过 `POST /api/oauth/clients` 注册，适用于有管理员授权的自动化流程。

## 2. 确认方式与身份字段

| 模式 | 已登录用户首次访问 | 再次访问 | 新增本次请求的共享字段 |
|---|---|---|---|
| 首次确认（默认） | 展示确认页 | 已同意的范围自动通过 | 重新确认 |
| 完全无感 | 自动通过 | 自动通过 | 自动通过，仅用于可信服务 |
| 每次确认 | 展示确认页 | 每次发起登录都展示 | 展示最新字段 |

个人资料中的 **已授权的应用** 可撤销授权。即使服务设置为完全无感，撤销后也必须重新同意一次。拒绝或取消后仍保留撤销状态。

| 请求 scope | UserInfo 字段 | 条件 |
|---|---|---|
| `openid` | `sub`、`preferred_username` | 必填，分别为字符串用户 ID 和用户名 |
| `profile` | `picture` | 管理员允许且有头像时返回短期图片链接 |
| `email` | `email` | 管理员允许。平台没有提供邮箱所有权验证声明 |
| `roles` | `role` | 管理员允许，LineWeb 扩展字段 |

可选信息只在服务请求且获准后返回。不要依赖可选字段一定存在。头像链接有效期不超过本次访问令牌，按需获取，避免记录完整链接。修改共享字段、确认模式、回调地址或停用时，服务现有的登录授权码与 UserInfo 访问令牌会失效。重新发起登录以取得最新配置，已取得的数据无法从接入方收回。

## 3. 完成一次登录

1. 用户访问服务。若本地会话有效且符合服务策略，直接进入。否则由服务为本次登录创建随机 `state`、`nonce` 和 PKCE 校验值，绑定到浏览器对应的服务端会话。
2. 浏览器顶层跳转到发现文档中的 `authorization_endpoint`。LineWeb 未登录时先登录，随后按该服务的模式完成身份确认。
3. 服务接收一次性 `code` 和原始 `state`。校验会话、有效期和 `state`，消费本次事务。若返回 `error`，结束本次登录并给用户重试入口。
4. 通过后端或合规公开客户端向 `token_endpoint` 提交表单，用授权码换取 ID Token 和访问令牌。用标准库核对签名、签发方、受众、有效期、`nonce`。使用 Bearer 访问令牌读取 `userinfo_endpoint`，核对其 `sub` 与 ID Token 一致。
5. 以验证过的 `(iss, sub)` 作为关联键，执行下节的账号策略。通过本地访问检查后轮换服务会话 ID 并保存本地账号 ID。只返回本站验证过的目标路径。不要把 LineWeb 的账号令牌、客户端密钥或 OIDC 令牌放进跳转地址。

| 地址 | 用法 |
|---|---|
| `GET /oidc/authorize` | `response_type=code`、`client_id`、`redirect_uri`、`scope`、`state`、`nonce`、`code_challenge`、`code_challenge_method=S256` |
| `POST /oidc/token` | `application/x-www-form-urlencoded`，传 `grant_type=authorization_code`、`code`、`redirect_uri`、`code_verifier`。机密客户端使用 `client_secret_basic` 或 `client_secret_post`，公开客户端使用 `client_id` 且不传密钥 |
| `GET /oidc/jwks` | RS256 验签公钥，支持多个 `kid` |
| `GET /oidc/userinfo` 或 `POST /oidc/userinfo` | `Authorization: Bearer <access_token>`，返回获准的资料 |

授权码有效期 5 分钟，只能使用一次。ID Token 有效期 5 分钟，UserInfo 访问令牌有效期 10 分钟。普通登录无需刷新令牌。需要后台续期时按下节申请离线访问。平台使用 query 回调，不提供开放式动态注册或联动退出。

### 离线访问和刷新令牌

已有 OIDC 应用无需重新注册。发起一次新的授权码登录，在原有 scope 中追加 `offline_access`，并传 `prompt=consent`。例如数字健康应用申请 `openid health:sync offline_access`。每次申请离线访问都需用户明确确认，包括完全无感模式。已登录时使用 `prompt=none` 申请会收到 `consent_required`。已有令牌不能直接换取刷新令牌。

换码成功后请安全保存 `refresh_token`，有效期见 `refresh_expires_in`（2592000 秒）。在需要访问 UserInfo 或同步凭证即将到期时，用最新的刷新令牌向发现文档中的 token_endpoint 发起 POST。以下示例适用于公开客户端。机密客户端还须使用与换码相同的客户端认证。

```http
POST /oidc/token HTTP/1.1
Host: 120.24.223.65
Content-Type: application/x-www-form-urlencoded

grant_type=refresh_token&client_id=YOUR_CLIENT_ID&refresh_token=CURRENT_REFRESH_TOKEN
```

刷新时省略 scope，权限沿用原授权。成功后验证新 ID Token 的签名、签发方、受众、有效期和 sub。刷新响应不含初次登录的 nonce。把 `access_token`、`id_token`、`refresh_token` 和可选的 `health_sync_token` 一起原子替换。每次刷新后，访问令牌重新计时 10 分钟，刷新令牌和同步凭证重新计时 30 天。旧访问令牌和旧同步凭证立即失效。

- 同一登录会话只允许一个刷新请求在途。重复提交已使用的刷新令牌会使该次登录的后续凭证全部失效，其他登录会话不受影响。若响应丢失且无法确定是否成功，请重新授权。
- `invalid_grant` 时停止重试并重新登录。`invalid_client` 时检查客户端认证。`invalid_scope` 时检查是否改变了原授权范围。
- 应用退出时可向 `POST /oidc/revoke` 提交表单 `client_id=YOUR_CLIENT_ID&token=CURRENT_REFRESH_TOKEN`，机密客户端附带认证。成功返回 200，清除本机凭证。用户也可在个人资料中撤销该应用的全部会话。OIDC 凭证与 `/api/oauth/token` 的业务令牌不能混用。

## 4. Node.js 接入示例

完整代码见 [OIDC 客户端](../server/scripts/oidc-client.mjs)、[三种账号策略](../server/scripts/oidc-accounts.mjs) 和 [本地联调测试](../server/scripts/verify-oidc.ts)。将前两个文件放到接入项目的同一目录。以下示例使用 Node.js 22.13 以上、`openid-client` 6 和内置 SQLite。服务可用自己的数据库替换示例账号表。

```sh
npm install openid-client@6
```

### 登录与回调

下面的 Express 示例假设服务已配置服务端会话、错误处理和自己的访问检查 `canEnter`。生产会话 Cookie 设置 `HttpOnly`、`Secure`、`SameSite=Lax`，同一主机的服务应使用不同 Cookie 名称。示例同一浏览器会话保留一笔待完成事务，并发登录可改为按 `state` 分开保存。

```js
import { connect } from './oidc-client.mjs'
import { openAccounts } from './oidc-accounts.mjs'

const accounts = openAccounts('./accounts.db')
const login = await connect({
  issuer: process.env.OIDC_ISSUER,
  clientId: process.env.OIDC_CLIENT_ID,
  clientSecret: process.env.OIDC_CLIENT_SECRET,
  callback: process.env.OIDC_CALLBACK,
  scope: 'openid profile',
})

app.get('/auth/lineweb', async (req, res, next) => {
  try {
    const { url, transaction } = await login.start()
    req.session.pending = transaction
    req.session.save(err => err ? next(err) : res.redirect(url.href))
  } catch (err) { next(err) }
})

app.get('/auth/lineweb/callback', async (req, res, next) => {
  const pending = req.session.pending
  delete req.session.pending
  try {
    const query = new URL(req.originalUrl, process.env.OIDC_CALLBACK).search
    const identity = await login.finish(query, pending)
    const account = accounts.resolve(identity, 'create')
    if (!await canEnter(account)) return res.sendStatus(403)
    req.session.regenerate(err => {
      if (err) return next(err)
      req.session.accountId = account.id
      req.session.save(err => err ? next(err) : res.redirect('/'))
    })
  } catch {
    res.status(403).send('登录未完成，请返回服务重新发起登录。')
  }
})
```

`connect` 使用服务发现，示例只允许本机开发地址使用 HTTP。`finish` 验证身份令牌和 UserInfo 后返回身份对象。实际系统应对事务执行原子消费，并在授权失败时清理事务。后台日志避免保存授权码、登录链接、令牌和个人资料。

### 选择账号策略

下列三种策略共用上面的回调。可按服务需求组合，例如首次绑定后改用仅已绑定登录。示例数据库对 `(issuer, subject)` 和 `(issuer, account_id)` 设置唯一约束，并用事务处理创建和关联。

**A. 自动创建账号**。适用于开放注册的服务。首次创建本地账号，后续返回原账号，改名不会重复建号。

```js
const account = accounts.resolve(identity, 'create')
```

**B. 绑定已有账号**。从服务原账号的设置页发起绑定。先按原服务规则重新验证账号，并对绑定动作执行 CSRF 检查。把刚验证过的本地账号 ID 写入本次服务端事务，回调时检查当前账号仍与发起时一致。不要根据用户名、邮箱或浏览器提交的账号 ID 自动合并。

```js
// After local reauthentication, in the binding handler
const { url, transaction } = await login.start()
req.session.pending = { ...transaction, verifiedId: req.session.accountId }
req.session.save(err => err ? next(err) : res.redirect(url.href))

// In the binding callback, after login.finish
if (!pending.verifiedId || pending.verifiedId !== req.session.accountId) {
  return res.sendStatus(403)
}
const account = accounts.resolve(identity, 'bind', pending.verifiedId)
```

若身份已关联其他账号，事务失败，保留原账号和原数据。正常登录入口应使用策略 C，只有已验证的绑定流程使用策略 B。可参照 [账号关联指引](https://auth0.com/docs/manage-users/user-accounts/user-account-linking)。

**C. 仅允许已绑定账号**。适用于已有准入规则的服务。未绑定时返回 403，可提示用户先用原账号登录并绑定。

```js
let account
try {
  account = accounts.resolve(identity, 'linked')
} catch {
  return res.status(403).send('尚未完成账号关联，请先通过原服务登录并绑定。')
}
```

### 退出

服务退出时销毁本地会话，返回提供手动登录按钮的页面，避免自动发起登录后立即恢复。退出 LineWeb 只影响 LineWeb 登录及后续身份获取，不会清除服务自己的会话。撤销授权与退出同样无法强制清除服务端已建立的本地会话。

## 5. 部署与运维

- 服务端 `OIDC_ISSUER` 必须与外部访问地址、发现文档 `issuer` 和身份令牌 `iss` 一致，路径为 `/oidc`，末尾不加斜杠。变更签发方会改变账号关联键，需事先迁移。不要使用容器内网地址。
- 首次签发或读取公钥时，服务端在 `OIDC_KEY_DIR` 中生成 `active.pem`。本地默认使用用户主目录下的 `.lineweb/oidc`。Compose 使用持久卷内的 `/var/lib/lineweb/oidc`。仅服务进程可读写，妥善备份私钥，禁止提交到 Git 或放入静态目录。
- 轮换前导出旧公钥为 `previous-日期.pub.pem`，在密钥目录中放好新的 RSA 私钥 `active.pem`，最少 2048 位。重启服务后检查 JWKS 同时包含新旧公钥，保留旧公钥直至旧令牌过期且缓存更新。多实例需共用一致的密钥和签发方。
- 应用部署需同步 Prisma 结构、前端构建、服务端和 [Caddy 路由](../deploy/ecs-https/routes.caddy)。`/oidc/*` 直接转发 LineWeb，`/sso` 为用户交互页面，保留 ServerMaster 现有 `/oauth/*` 地址。部署后检查发现地址返回 JSON，不能返回门户 HTML。
- ECS 当前多个服务共享 HTTPS 来源。浏览器按来源划分存储，不同路径无法隔离 `localStorage`。只在同一来源承载互相信任的服务，不受信任的应用应使用独立来源。接入代码只使用 OIDC 流程，不读取 LineWeb 浏览器存储。参见 [MDN 同源策略](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy)。

## 6. 验收与常见问题

仓库根目录执行下列命令。测试创建临时 SQLite 数据库、本地测试账号和独立签名目录。浏览器测试另外需要已安装的 Playwright Chromium。

```sh
npm --prefix server run verify:oidc
npm --prefix client run build
npm --prefix server run verify:oidc -- --browser
```

| 现象 | 检查方法 |
|---|---|
| `login_required` 或 `consent_required` | 使用顶层跳转重新发起登录，移除 `prompt=none`，允许用户完成交互 |
| `access_denied` | 用户已拒绝，给出返回服务的入口，避免反复跳转 |
| `invalid_client` | 检查认证方式、客户端 ID、密钥是否已轮换 |
| `invalid_grant` | 核对回调、PKCE 和客户端，重新发起登录获取新授权码 |
| `invalid_scope` 或缺少字段 | 检查 `openid`、相应 scope 和管理员勾选的字段，配置变更后重新登录 |
| UserInfo 返回 401 | 检查访问令牌是否过期、服务是否停用、配置是否更新、授权是否撤销或账号是否退出 |
| 发现失败或签名校验失败 | 检查 HTTPS 证书、签发方、网关、服务器时间和 JWKS，检查客户端是否支持带路径的签发方及 PKCE S256 |

协议参考 [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html)、[Discovery](https://openid.net/specs/openid-connect-discovery-1_0.html)、[OAuth 安全最佳实践](https://www.rfc-editor.org/rfc/rfc9700.html)。
