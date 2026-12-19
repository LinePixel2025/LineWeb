# FRP 与 FRP 管理面板迁移指南

## 管理面板新入口

- 主面板：`https://120.24.223.65/frp/`
- 账号页：`https://120.24.223.65/frp/accounts/`
- 账号 API：`https://120.24.223.65/frp/account-api/*`
- 本机上游：管理 API `127.0.0.1:17400`，账号与鉴权 `127.0.0.1:17410`

FRP 面板的旧 `/accounts/*` 书签会 `308` 到 `/frp/accounts/*`。原 `/frp` 会跳到带尾斜杠的 `/frp/`。

## 管理页面迁移内容

管理页面仍由 Caddy 的 `frp-panel` 服务提供。本次将页面入口统一放在 `/frp/`，并在网关层完成：

1. 管理前端 JS/HTML 中的 `/api/status`、`/api/store/*`、`/api/proxy/*` 等路径改写为 `/frp/api/*`。
2. `/frp/account-api/*` 在网关内部映射回账号服务的 `/account-api/*`。
3. 管理页继续经过 `frp-panel-accounts` 的 `forward_auth`，未登录访问 `/frp/` 返回 `401`，账号管理页继续经过管理员鉴权。
4. 写请求保留 `Origin: https://120.24.223.65` 校验，跨源 POST/PUT/PATCH/DELETE 返回 `403`。
5. 账号服务与管理 API 仅监听回环地址，外部只能经 HTTPS 网关访问。

FRP 管理账号、代理配置、访问者配置与底层数据库未改变。原有账号密码继续使用。

## 浏览器与脚本书签

- 浏览器书签改为 `https://120.24.223.65/frp/`。
- 浏览器先退出旧页面再重新登录一次，确认会话 Cookie 在新路径下生效。
- 自动化脚本不要直接把 `https://120.24.223.65/api/status` 当作 FRP API，它属于 LineWeb。FRP 客户端脚本应调用 `/frp/api/*`，并保留登录 Cookie 或账号鉴权流程。
- 不要公网直连 `17400`、`17410`，它们位于 ECS 回环地址。

## frps 隧道协议

`frps` 是二进制隧道服务，没有网页 `/frp` 首页。它的原生端口继续保留：

- TCP `7000`：frpc 控制连接
- TCP `20001`、`20002`：当前已启用的公网代理端口
- 配置允许的代理端口范围 `20000`–`20049`

`/etc/frp/frps.toml` 已设置：

```toml
transport.tls.force = true
```

因此 frpc 到 frps 的控制连接强制使用 TLS 和现有证书。迁移网页不影响现有隧道。已有 frpc 客户端保持连接 `120.24.223.65:7000` 与原有 token 即可，无需把隧道端口改成 `443`。链路加密由 frps TLS 提供，隧道内业务若是 HTTP，其公网访问地址仍由各 frpc 代理端口决定。

私有访问者进程 `frp-admin-visitor.service` 与 `frp-mcsm-visitor.service` 只绑定 `127.0.0.1:174xx`，为 FRP 管理 API 和 MCSManager 提供上游，继续运行。

## 验收

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://120.24.223.65/frp/
curl -sS -o /dev/null -w '%{http_code}\n' https://120.24.223.65/frp/api/status
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' https://120.24.223.65/accounts/
ss -lntp | grep -E 'frps|frpc-admin'
```

前两项未登录时应为 `401`。账号旧路径应 `308` 到 `/frp/accounts/`。`frps` 应在 `7000`、`20001`、`20002` 等协议端口监听。

## 升级与回滚

FRP 页面资源来自 `/etc/frp-panel/site`。升级 `frp-panel` 后如果资源文件名或 API 路径改变，重新执行浏览器登录、代理列表、访问者列表与账号页验收。

FRP 隧道与面板本体没有迁移端口。若只需回滚网页适配，从 `/root/lineweb-https-backup.*` 恢复 Caddy 配置与 `/etc/frp-panel/ecs-https` 后重启 `frp-panel`。
