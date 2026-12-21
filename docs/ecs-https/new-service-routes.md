# 新服务路由注册指南

新增一个 ECS 服务时，需要完成三件事：让后端只监听本机、在统一 HTTPS 网关登记路径、把服务加入 LineWeb 首页目录。下面以服务名 `Example`、访问路径 `/example/`、后端端口 `18800` 为例。

## 1. 选择路径和后端端口

路径使用小写字母、数字和短横线，并以 `/` 结尾，例如 `/example/`。路径不能与已有入口重复：

```text
/                  LineWeb
/center/           Aurora Center
/classmessage/     班级留言
/zhiyou/           知游
/mcsm/             MCSManager
/frp/              FRP 管理
/servermaster/     ServerMaster
/panel/            1Panel
/ecs-portal/       LineWeb 网关内部脚本
```

后端端口建议使用 `18800`–`18899` 中未占用的端口。目前私有端口为 `18700`、`18780`、`18787`、`18788`、`18789`、`18790`，`17400`–`17444` 是现有内部管理进程端口。不要重新占用 `8700`、`8780`、`8787`、`8788`、`18080`，这些端口由 Caddy 用来做 HTTPS 跳转。

原生服务只绑定回环地址。Docker Compose 示例：

```yaml
services:
  example:
    image: example:latest
    restart: unless-stopped
    ports:
      - "127.0.0.1:18800:8000"
```

systemd 或 Node/Python 服务应监听 `127.0.0.1:18800`，不能监听 `0.0.0.0:18800`。

## 2. 优先使用应用原生 Base Path

如果应用支持 `BASE_PATH`、`PUBLIC_URL`、`ROOT_PATH` 或等价设置，先把应用的外部地址配置为：

```text
https://120.24.223.65/example
```

检查应用的 Cookie Path、OAuth 回调、可信 Origin、WebSocket URL 与静态资源前缀是否同步改变。应用原生支持子路径时，网关只需反向代理。

## 3. 在 `routes.caddy` 登记路径

编辑 `deploy/ecs-https/routes.caddy`，放在 `/ecs-portal/`、根首页与兜底 `handle` 之前。新增块如下：

```caddyfile
redir /example /example/ 308
handle /example/* {
	handle_path /example/* {
		reverse_proxy 127.0.0.1:18800
	}
}
```

`handle_path` 会把 `/example/api/items` 变成 `/api/items` 后传给后端。若应用配置了原生 Base Path 并要求看到 `/example/...`，改用不剥离前缀的写法：

```caddyfile
redir /example /example/ 308
handle /example/* {
	reverse_proxy 127.0.0.1:18800
}
```

### WebSocket、SSE 与大文件

Caddy 的 `reverse_proxy` 会自动处理 WebSocket `Upgrade`。SSE 或长连接可以加：

```caddyfile
reverse_proxy 127.0.0.1:18800 {
	flush_interval -1
}
```

大文件上传需要在入口设置请求体上限，例如 1Panel 的请求体限制在它自己的路由中单独控制。不要为所有路径无差别放开极大请求体。

### Cookie Path

应用若把会话 Cookie 写为 `Path=/`，可以通过 Caddy 限制到子路径。以下规则已用于 `/panel/` 与 `/servermaster/`：

```caddyfile
header_down Set-Cookie "(?i);\s*Path=/([;]|$)" "; Path=/example/${1}"
```

启用后，用退出登录或真实登录响应确认 `Set-Cookie` 已变为 `Path=/example/`。Cookie 名称也应避免与 LineWeb、知游、1Panel、ServerMaster 冲突。登录 Cookie 应保留 `HttpOnly`、`Secure` 与合适的 `SameSite`。

### Origin 与 CSRF

浏览器从 `https://120.24.223.65` 提交表单时，`Origin` 是 `https://120.24.223.65`，不会包含 `/example/`。如果应用有可信 Origin 白名单，将 `https://120.24.223.65` 加入白名单。知游的 `FRONTEND_ORIGINS` 与 `COOKIE_SECURE` 就是本次迁移中需要同步修改的实例。

## 4. 处理只支持根路径的应用

应用把 `/assets`、`/api`、`/login` 写死在浏览器代码中时，直接反向代理会出现空白页、API 落到 LineWeb 或登录后跳回根路径。可以选择应用原生 Base Path，或在 `deploy/ecs-https/assets.py` 增加专用适配。

适配原则：

1. 只让 HTML 与需要改写的浏览器 JS/CSS 经过本机 `17411` 适配器。
2. API、文件下载、SSE、WebSocket 直接由 Caddy 转发到后端，避免缓冲或超时。
3. 改写同时覆盖 `/api/*`、动态 import、预加载列表、路由 history base、静态图片与 favicon。
4. 不匹配预期 bundle 结构时抛出错误，不要静默返回半兼容页面。
5. 适配函数中从环境变量或常量读取本机后端端口，不能接受外部 Host 作为代理目标。

例如路由可以写成“页面与入口 JS 经过适配器，其余直接回源”：

```caddyfile
redir /example /example/ 308
handle /example/* {
	@exampleAssets path_regexp ^/example/assets/.*\.(js|css)$
	@examplePages path /example/ /example/login
	handle @examplePages {
		reverse_proxy 127.0.0.1:17411
	}
	handle @exampleAssets {
		reverse_proxy 127.0.0.1:17411
	}
	handle {
		handle_path /example/* {
			reverse_proxy 127.0.0.1:18800
		}
	}
}
```

并在 `assets.py` 的 `get_asset()` 中为这些内部路径返回改写后的内容。上线前至少验证登录页、懒加载菜单、刷新深链、API、WebSocket、上传下载和退出登录。

## 5. 把服务加入 LineWeb 首页与侧边栏

编辑 `deploy/ecs-https/portal.json`，追加对象：

```json
{
  "name": "Example",
  "path": "/example/",
  "icon": "EX",
  "accent": "cyan",
  "group": "站点与工具",
  "description": "用一句话说明服务用途",
  "sidebar": true
}
```

字段说明：

| 字段 | 规则 |
| --- | --- |
| `name` | 卡片与侧边栏显示名称，建议不超过 20 个字符 |
| `path` | 必须以 `/` 开头和结尾，只能包含小写字母、数字、短横线与斜杠 |
| `icon` | 1–2 个字符的图形标记，例如 `EX`、`A`、`班` |
| `accent` | `blue`、`violet`、`cyan`、`green`、`amber`、`indigo`、`orange`、`rose` |
| `group` | 首页分组，例如“站点与工具”或“运维管理” |
| `description` | 首页卡片用途说明，建议 10–24 个汉字 |
| `sidebar` | 是否在侧边栏显示，当前站点自身设为 `false` |

`portal.js` 会自动生成 ECS 卡片、分组数量、侧边栏链接与当前页面标记。首页只另外渲染最近文章，不需要为新服务改动。新增分组会自动出现，空分组不会渲染。

## 6. 旧端口兼容跳转

如果新服务此前通过独立 HTTP 端口开放，可以把旧端口加入 `deploy/ecs-https/sites.caddy`：

```caddyfile
http://:18801 {
	redir https://120.24.223.65/example{uri} 308
}
```

前提是应用已从 `18801` 迁到回环私有端口，旧端口已释放。协议服务、SSH、数据库端口不要加入 HTTP 跳转。

## 7. 部署

`assets.py` 和 `routes.caddy` 包含所有子路径服务的生产适配。部署前先在仓库根目录把 ECS 当前版本同步回来，检查并提交差异：

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\ecs-https\sync-gateway-core.ps1 -Target servermaster
git diff -- deploy/ecs-https/assets.py deploy/ecs-https/routes.caddy
```

然后执行部署：

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\ecs-https\deploy.ps1
```

脚本会：

1. 只读比较本地与 ECS 的 `assets.py`、`routes.caddy`，不一致时中止，防止覆盖线上新版。
2. 上传已同步的核心文件及 `portal.json`、`portal.css`、`portal.js` 等本次改动。
3. 备份当前 `/etc/frp-panel/Caddyfile` 与 `/etc/frp-panel/ecs-https`。
4. 用当前环境变量校验候选 Caddy 配置。
5. 重启 `lineweb-portal-assets` 与 `frp-panel`。
6. 健康检查失败时恢复上一份配置。

如果本次确实要升级 `assets.py` 或 `routes.caddy`，仍需先同步线上版本、重新合并改动并审阅，再为部署命令显式增加 `-AllowCoreChanges`；未传该参数时，任何核心文件差异都会中止部署。

如果服务还需要新的环境变量、Compose 或 systemd 配置，单独备份并重建该服务，再把网关切换过来。先确认本机后端可用：

```bash
curl -fsS http://127.0.0.1:18800/health
```

## 8. 上线验收清单

```bash
curl -fsS -o /dev/null -w '%{http_code}\n' https://120.24.223.65/example/
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' https://120.24.223.65/example
curl -fsS https://120.24.223.65/ecs-portal/services.json
```

同时检查：

- 页面标题、图标、样式与懒加载文件都来自 `/example/`，没有请求落到 LineWeb 根 `/assets/`。
- API 返回应用自己的 JSON，未授权响应是应用的 `401/403`，没有 LineWeb HTML。
- 登录、刷新深链、退出登录可用，Cookie Path 与 Secure 属性正确。
- WebSocket 使用 `wss://120.24.223.65/example/...`，SSE 不被缓冲。
- `ss -lntp` 中后端只监听 `127.0.0.1`。
- LineWeb 首页出现新卡片，侧边栏出现入口，移动端宽度 390px 下卡片不溢出。
- 原 HTTP 端口若保留，只返回 `308` 到新 HTTPS 路径。

## 9. 升级维护

应用升级后重复登录、刷新、API 与 WebSocket 验收。若前端哈希、路由 history 或预加载格式发生变化，更新 `assets.py` 中对应服务的适配规则。不要删除其他服务的适配规则，也不要把管理面板无鉴权地映射到公网路径。
