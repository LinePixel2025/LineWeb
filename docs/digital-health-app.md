# 数字健康 App 接入 LineWeb

手机和桌面 App 推荐使用**统一登录 + 快速同步**。用户在系统浏览器登录并确认一次，App 即可后台上报，无需收集 LineWeb 密码。若还要查历史或设置目标，请看下方的完整 OAuth 接入方式。

**接入前先确定谁负责上报。** LineWeb 按「账号 + 上海日期」保存一条记录。电脑已上报 7200 秒，手机再上报 1800 秒，最终只剩 1800 秒。若已有电脑客户端运行，建议新 App 先只读。需要多端合计时，由一个上报端统一汇总、去重后写入，或先扩展服务端。当前接口没有设备维度，也不存分应用明细、步数或睡眠数据。

## 推荐方式：统一登录后快速同步

### 一次配置

管理员在 [统一登录与应用授权](https://120.24.223.65/admin/apps) 选择「接入登录服务」，客户端类型选「公开客户端」，填写 App 的 HTTPS 回调地址，选择「首次确认」，勾选「数字健康同步」，保存并复制客户端 ID。已有登录服务可以直接编辑。使用注册脚本时增加 `--field healthSync`。

### 登录并取得同步凭证

1. 按 [统一登录指南](oidc-sso.md) 使用 OIDC 客户端，签发方为 `https://120.24.223.65/oidc`。通过发现文档获取端点，使用授权码流程、PKCE S256、随机 state 和 nonce。申请 `scope=openid health:sync`。
2. 系统浏览器打开 `/oidc/authorize`。首次同步必须经过用户确认，即使服务配置为完全无感。若未勾选同步权限，会返回 `invalid_scope`。用户拒绝时停止同步。
3. 按 OIDC 流程在 `/oidc/token` 换码，验证 state、ID Token 的签名、签发方、受众、有效期和 nonce。读取令牌响应的两个扩展字段 `health_sync_token` 和 `health_sync_expires_in`（2592000 秒，即 30 天）。若 SDK 只暴露标准字段，请从 SDK 的额外响应参数中读取。以签发方、客户端 ID 和 sub 隔离保存凭证及待传数据。

### 每次同步只发一个请求

```http
POST /api/health/sync HTTP/1.1
Host: 120.24.223.65
Authorization: Bearer <health_sync_token>
Content-Type: application/json

{"date":"2026-12-20","totalSeconds":5400}
```

日期换成上海时区的实际统计日。仅接受以上两个字段，支持补报历史，拒绝未来日期、无效日期和超出 0–86400 的非整数或越界秒数。成功返回 HTTP 200，例如：

```json
{"date":"2026-12-20","totalSeconds":5400,"reportedAt":"2026-12-20T09:00:00.000Z"}
```

响应确认本次写入，无需回读。凭证只能上报本人每日累计时长，不能查询历史、修改目标或读取身份信息。不要发送 ID Token 或 UserInfo 的 access_token，也不要把同步凭证放进 URL、日志或普通配置文件。

- **400** 检查日期、整数秒数和多余字段。**401** 暂停上传，在用户下次主动连接时重新走统一登录。**403** 检查站点功能开关和账号限制。**429、网络错误或 5xx** 退避后只重传同一天的最新快照。
- 需要持续后台同步时，在登录时申请 `openid health:sync offline_access` 并传 `prompt=consent`。按 [离线访问和刷新令牌](oidc-sso.md#离线访问和刷新令牌) 在到期前续期，刷新成功后须一起替换刷新令牌和同步凭证。只上报时长的应用无需每 10 分钟刷新。未申请离线访问时，到期后需重新登录。个人资料页撤销应用授权会让该授权下所有凭证失效。
- 上线前用测试账号重复上报同一值，确认记录不会相加。再撤销授权，确认旧凭证收到 401。其他同步注意事项见下方「同步规则」。

## 完整 OAuth 方式（可读历史、可管理目标）

以下步骤仅适用于需要业务 API 的应用。快速同步接入到此已完成，无需再次注册或换码。

### 1. 注册应用

请管理员打开 [应用管理](https://120.24.223.65/admin/apps)，注册可申请业务 API 权限的第三方应用。「统一登录」服务不能申请健康权限。

| 配置 | 建议值 |
| --- | --- |
| 客户端类型 | 安装在用户设备上的 App 选公开客户端 `public`，保存分配的 `client_id` |
| 回调地址 | 例如 `https://app.example.com/oauth/lineweb`，替换为自己控制且能唤起 App 的 HTTPS 链接。桌面本机联调可用 `http://127.0.0.1:8765/callback` 并启动本地监听 |
| 允许权限 | 仅展示用 `health:read`，仅上报用 `health:write`，同步并回读时两项都选 |

写权限也允许修改今日目标。回调地址在注册、授权、换码三处须逐字符一致，包括端口和末尾斜杠。手机端先配置好系统应用链接并测试能否回到 App。若由可信后端负责换码，可选机密客户端，换码、刷新和撤销时由后端附带 `client_secret`，不要把密钥打包进 App。

下文所有路径相对于生产站点 `https://120.24.223.65`。POST 和 PUT 使用 `Content-Type: application/json`。

## 2. 用户点击「连接 LineWeb」

每次授权独立生成随机的 `state` 和 `code_verifier`，临时保存在发起授权的设备上。以下 JavaScript 使用 Web Crypto 演示参数生成，原生端可用平台等价 API。

```js
const base = 'https://120.24.223.65'
const clientId = 'YOUR_CLIENT_ID'
const redirectUri = 'https://app.example.com/oauth/lineweb'
const b64url = bytes => btoa(String.fromCharCode(...bytes))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const random = () => b64url(crypto.getRandomValues(new Uint8Array(32)))
const state = random()
const verifier = random()
const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
const query = new URLSearchParams({
  client_id: clientId, redirect_uri: redirectUri,
  scope: 'health:read health:write', state,
  code_challenge: b64url(new Uint8Array(hash)), code_challenge_method: 'S256'
})
const authorizeUrl = base + '/authorize?' + query
```

1. 保存本次的 `state`、`verifier` 和回调地址，再用系统浏览器打开 `authorizeUrl`。只申请已注册且实际需要的权限。
2. 收到回调后校验地址和 `state`，不匹配、缺失或已处理过的回调一律丢弃。若返回 `error=access_denied`，结束本次连接。
3. 从成功回调的查询参数取出 `code`，在 5 分钟内向 `POST /api/oauth/token` 发送以下 JSON。授权码只能用一次，`code_verifier` 填原始随机串。

```json
{
  "grant_type": "authorization_code",
  "client_id": "YOUR_CLIENT_ID",
  "redirect_uri": "https://app.example.com/oauth/lineweb",
  "code": "CODE_FROM_CALLBACK",
  "code_verifier": "ORIGINAL_VERIFIER"
}
```

成功响应包含 `access_token`、`refresh_token`、`scope`、`expires_in` 和 `refresh_expires_in`。按实际返回的权限启用功能。将令牌存入系统安全存储，清除本次授权临时数据，日志中排除回调查询串和令牌。

## 3. 上报并回读

以下命令适用于 PowerShell。用**独立测试账号**取得读写授权，将访问令牌通过环境变量 `LINEWEB_ACCESS_TOKEN` 提供给当前进程。示例会覆盖测试账号今天的时长。

```powershell
$base = 'https://120.24.223.65'
$headers = @{ Authorization = "Bearer $env:LINEWEB_ACCESS_TOKEN" }
$day = [DateTime]::UtcNow.AddHours(8).ToString('yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
$body = @{ date = $day; totalSeconds = 5400 } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$base/api/health/push" -Headers $headers -ContentType 'application/json' -Body $body
Invoke-RestMethod -Uri "$base/api/health/screen-time/range?from=$day&to=$day" -Headers $headers |
  Select-Object -ExpandProperty logs
```

上报成功返回 `{"message":"已同步"}`。回读应看到对应日期的 `totalSeconds` 为 5400，即 1 小时 30 分。重复提交仍为 5400。再使用 6000 上报，回读应变为 6000。

### 接口速查

每次业务请求都带 `Authorization: Bearer <access_token>`。账号由令牌确定，无需传用户 ID。GET 需要 `health:read`，POST 和 PUT 需要 `health:write`。

| 方法与路径 | 请求与响应 |
| --- | --- |
| `POST /api/health/push` | 例 `{"date":"2026-12-20","totalSeconds":5400}`。写入指定日期的累计秒数，保留已有目标 |
| `GET /api/health/screen-time` | 返回今日的 `date`、`totalSeconds`、`dailyGoalSeconds`、`reportedAt`、`updatedAt`。无记录时总秒数为 0，目标和时间戳为 null |
| `GET /api/health/screen-time/range?from=2026-12-01&to=2026-12-20` | 返回 `logs` 数组，元素含日期、累计秒数和目标。含首尾，按日期升序，仅返回已有记录。起止日期之差须为 0–62 天 |
| `PUT /api/health/daily-goal` | 发送 `{"goalSeconds":7200}` 设置今日目标为 2 小时，发送 `{"goalSeconds":null}` 清除。返回 `date` 和 `dailyGoalSeconds` |
| `GET /api/health/daily-goal` | 返回今日的 `date` 和 `dailyGoalSeconds`，未设置时目标为 null |

### 同步规则

- 按 `Asia/Shanghai` 划分自然日，日期格式为 `YYYY-MM-DD`。跨午夜的使用区间要拆开。离线补报保留原日期，今日目标接口不支持指定历史日期。
- 时长和目标用 0–86400 的整数秒。每次提交当天累计值。例如上次为 5400 秒，又使用 60 秒，本次发 5460。读取系统统计失败时跳过上报，避免用 0 覆盖已有数据。
- 按账号和日期隔离待上传数据。同一天串行发送，只保留最新快照，防止离线旧请求覆盖新值。切换账号时暂停旧队列。可在前台定期同步，回到前台或网络恢复时补报。
- 单独设置目标也可能创建时长为 0 的记录。仅凭记录存在或 `reportedAt` 有值无法判断设备是否成功采集。

## 4. 续期、断开与排错

访问令牌默认有效 1 小时，刷新令牌默认有效 30 天。按响应中的有效秒数安排续期。刷新仍调用 `POST /api/oauth/token`。

```json
{"grant_type":"refresh_token","client_id":"YOUR_CLIENT_ID","refresh_token":"CURRENT_REFRESH_TOKEN"}
```

**同一会话只允许一个刷新请求在途。** 其他请求等待它完成。成功后一次性替换两枚令牌，旧刷新令牌重放会吊销整条授权。若刷新响应丢失且无法确定是否已轮换，重新授权，避免自动重发旧令牌。

用户断开连接时停止同步，向 `POST /api/oauth/revoke` 发送 `{"client_id":"YOUR_CLIENT_ID","token":"CURRENT_REFRESH_TOKEN"}`，清除本地凭证和待传数据。用户也可在 LineWeb 个人资料页撤销整项授权。

| 现象 | 处理 |
| --- | --- |
| 授权页报错或无法回到 App | 检查应用类型、权限、回调地址及系统链接关联。授权入口为 `/authorize` |
| 换码或刷新返回 `invalid_grant` | 检查授权码是否过期、重复使用或 PKCE 不匹配。刷新失败时重新授权 |
| 健康接口返回 400 | 查看响应的 `details`，检查日期、整数秒数和查询跨度 |
| 健康接口返回 401 | 尝试刷新一次，成功后重试原请求一次。仍失败则提示重新连接 |
| 健康接口返回 403 | 核对令牌的 `scope`、管理员允许的权限和请求方法。调整权限后重新授权 |
| 上报遇到 429、5xx 或断网 | 退避重试，仅发送该日期最新快照 |

## 5. 上线验收

- [ ] 用户拒绝授权或回调 state 不匹配时，App 不换码、不上传。
- [ ] 只读令牌能查询，写入返回 403。读写令牌能完成上报、回读、设置和清除目标。
- [ ] 断网跨过上海午夜后，昨天和今天分别入账。切换账号不会上传前一个账号的数据。
- [ ] 并发请求只刷新一次。用户撤销授权后停止同步，不循环重试。

进一步查阅 [OAuth 授权协议](app-auth-api.md)、[健康路由](../server/src/routes/health.ts)、[应用权限白名单](../server/src/lib/appScopes.ts) 和 [屏幕时间存储逻辑](../server/src/services/screenTimeService.ts)。
