# LineWeb 服务接入手册

从你的目标开始。各项能力可以单独接入。外部网站可以保留自己的域名，只使用 LineWeb 登录。桌面应用可以直接接入版本更新。

| 我要做什么 | 从哪里开始 | 完成标志 |
| --- | --- | --- |
| 用命令行接入或交给 Agent 执行 | [CLI 上手教程](cli-guide.md) · [Agent 自动化](cli-agent.md) | 能核对登录站点并读取权限列表 |
| 发布网站并显示在首页 | [子路径与门户](lineweb-service-onboarding.md) | 从首页进入，刷新深链，API 返回预期数据 |
| 用 LineWeb 账号登录 | [OIDC 登录](oidc-sso.md) | 两次登录映射到同一账号，退出后本地会话失效 |
| 读取资料、文章、评论或网盘，代用户写入 | [业务 OAuth](app-auth-api.md) | 获准请求成功，越权请求返回 403 |
| 同步屏幕时间或管理目标 | [数字健康](digital-health-app.md) | 同一天重复上报不会重复累计，按需回读 |
| 分发安装包和更新日志 | [更新托管](app-updates.md) | 旧版检测到更新，同版本无需更新，下载校验通过 |

## 给 Agent 的执行清单

1. 读取 [Markdown 全文](https://120.24.223.65/docs/llms-full.txt)，确认目标环境、服务名、公开 URL、回调、客户端能否保密、所需数据及读写范围。从 [服务目录](https://120.24.223.65/ecs-portal/services.json) 核对现有入口。目录只列已展示项目，还需向维护者核对路由及端口占用。
2. 先在开发环境跑通最小链路。检查 [OIDC 发现文档](https://120.24.223.65/oidc/.well-known/openid-configuration) 时核对 issuer。使用不同配置区分开发、生产、登录和业务授权。
3. 已安装 LineWeb CLI 时，可用下列只读命令核对环境。需要创建应用时由具备权限的管理员在 [应用管理](https://120.24.223.65/admin/apps) 操作或使用登录章节的注册脚本。密钥只交给目标服务的密钥存储。
4. 交付时列出改动、公开 URL、所需变量名、实测状态码、待验证项和回滚办法。不要记录密码、令牌、Cookie、授权码或带凭证的回调地址。发布前确认本次任务包含对目标环境的发布授权。

```powershell
$env:LINEWEB_URL = 'https://120.24.223.65'
lineweb oidc discover
lineweb oauth scopes
```

## 已接入服务怎么验收

这些入口展示了几种常见的接入方式。进入服务后仍需遵守各自的登录和权限要求。

| 入口 | 接入要点 | 验证方法 |
| --- | --- | --- |
| [LineWeb](https://120.24.223.65/) | 主站负责服务目录、文章和网盘 | 打开服务卡片，核对地址，再检查主站 `/api/health` |
| [Aurora Center](https://120.24.223.65/center/) | 网关剥离 `/center` | 从设备页刷新，确认请求仍带公开前缀 |
| [MemoFlow](https://120.24.223.65/memoflow/) | 独立应用使用子路径回源 | 打开记忆看板，确认资源与登录回跳留在该路径 |
| [班级留言](https://120.24.223.65/classmessage/) | 页面适配与接口分流 | 用测试数据打开回复链接，核对链接参数与回执 |
| [知游](https://120.24.223.65/zhiyou/) | 页面适配，API 支持流式响应 | 检查登录 Cookie 范围和回答分段到达情况 |
| [MCSManager](https://120.24.223.65/mcsm/) | 网关经隧道连接远端实例 | 分别验证面板加载和节点连接，异常时分段检查隧道 |
| [FRP 管理](https://120.24.223.65/frp/) | 管理网页与隧道协议分开 | 验证账号页和代理列表，保留客户端原协议配置 |
| [ServerMaster](https://120.24.223.65/servermaster/) | 网页、终端与客户端协议分流 | 检查终端重连和节点在线状态，避免占用现有 OAuth 路径 |
| [1Panel](https://120.24.223.65/panel/) | 面板资源和 API 分流 | 通过授权入口登录，刷新面板并检查会话范围 |

## 用最小权限验证业务 API

在业务 OAuth 注册页选取下表需要的权限，按业务授权章节完成 PKCE 换码。把访问令牌注入环境变量 `LW_ACCESS_TOKEN`。下面以只读文章为例，输出仅包含状态码。按需替换请求路径，列表返回空数组也可能是正常结果。

```sh
curl -sS -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $LW_ACCESS_TOKEN" https://120.24.223.65/api/posts
```

| 目标 | 先验证读取 | 需要写入时 |
| --- | --- | --- |
| 本人资料 | `profile:read` → `GET /api/auth/me` | 账号设置由本人在主站完成 |
| 文章与评论 | `content:read` → `GET /api/posts`、`GET /api/comments/post/:id` | 发文用 `content:write`，评论用 `comment:write`，审核用 `comment:moderate` |
| 网盘 | `drive:read` → `GET /api/drive/files` | `drive:write` 只操作本人文件，先在测试文件夹验证 |
| 数字健康 | `health:read` → `GET /api/health/screen-time` | `health:write` 可设置目标并上报。只需上报可用 OIDC 的 `health:sync` |

将 `:id` 换成实际数字。只读测试后，用测试账号验证拒绝授权、越权和撤销。对未开放给应用令牌的接口，不要让用户把账号密码或主站令牌交给第三方。
