# 1Panel 迁移指南

## 新入口

- 管理面板：`https://120.24.223.65/panel/`
- 面板 API 与 WebSocket：`https://120.24.223.65/panel/api/*`
- 本机后端：`127.0.0.1:18790`
- 旧入口：`http://120.24.223.65:18080/lineweb_panel`

旧 `18080` 上的任意路径现在返回 `308` 到 `https://120.24.223.65/panel/`。原 1Panel 登录账号、密码、MFA 与用户数据未改变。

## 后端监听迁移

1Panel 的监听设置保存在 `/opt/1panel/db/core.db` 的 `settings` 表。本次停止 `1panel-core` 后，将以下两项改为：

```text
ServerPort = 18790
BindAddress = 127.0.0.1
```

原 `SecurityEntrance=lineweb_panel` 保留在后端配置中，网关内部访问 `/lineweb_panel` 入口。外部用户统一使用 `/panel/`，不再依赖把安全入口路径当书签。

`1panel-agent` 与 `1panel-core` 均保持 `active`。修改数据库前已使用 SQLite 备份接口生成一致副本，备份位于 `/root/ecs-https-port-backup-20261219-134604/core.db`。

## 子路径适配

1Panel 前端是带模块预加载的 Vue SPA，默认部署在根路径。本次由 Caddy 和本机适配器完成：

1. 将 HTML 的 `/assets/*`、`/public/*` 改写到 `/panel/` 下。
2. 将 1Panel 自有 JS/CSS 中的 `/api/*` 改写为 `/panel/api/*`，将资源引用改为 `/panel/assets/*`。
3. 将 Vue Router history base 从 `/` 调整为 `/panel/`。
4. 将 Vite 预加载助手的根路径拼接改为 `/panel/`，动态语言包和懒加载路由不再请求 LineWeb 的 `/assets/*`。
5. `/panel/api/*` 去掉前缀后交给 `18790`，保留 WebSocket 升级。
6. 将上游 Cookie 的 `Path=/` 改写为 `Path=/panel/`，其余 Cookie 属性保留。

适配器会识别当前入口 bundle 的 router 与 preload 结构。1Panel 升级导致结构变化时，应先在新版本上验证登录页、语言包、菜单懒加载与 WebSocket，再上线。

## 登录与浏览器迁移

- 访问 `https://120.24.223.65/panel/`，使用原 1Panel 账号登录。
- 旧 `18080` 书签自动跳到新入口。
- 退出旧会话并重新登录一次，确认 Cookie Path 为 `/panel/`。
- 依次验证概览、主机终端、文件管理、容器日志、应用商店与系统设置。
- 浏览器开发者工具中不应出现访问 `https://120.24.223.65/assets/js/...` 的 1Panel 资源，所有面板资源应在 `/panel/assets/` 下。

## 验收

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://120.24.223.65/panel/
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' http://120.24.223.65:18080/lineweb_panel
ss -lntp | grep -E ':18790|:18080'
systemctl is-active 1panel-core 1panel-agent
```

预期 `/panel/` 为 `200`，旧入口 `308`，监听表中 `18790` 只绑定 `127.0.0.1`，`18080` 只由 `frp-panel-caddy` 提供跳转。本次已用无头 Chromium 验证登录页完成渲染，页面只引用 `/panel/assets/*`，无效登录请求由面板返回参数校验 JSON。

## 常见问题

- 页面空白或仍加载根 `/assets/*`：清理浏览器缓存，确认最近一次部署的 `assets.py` 与 1Panel 版本匹配。
- 登录后马上回到登录页：检查浏览器 Cookie Path、系统时间以及 1Panel 自带登录安全策略。
- WebSocket 连接失败：先直接访问新入口，确认 `frp-panel` 状态和 `/panel/api/*` 转发，再检查浏览器控制台。
- 无法打开：SSH 仍可用，执行 `1pctl status` 或查看 `journalctl -u 1panel-core -n 100 --no-pager`。

## 回滚

恢复旧监听必须先停止 `1panel-core`，将备份的 `core.db` 恢复到 `/opt/1panel/db/core.db`，再启动服务。恢复 `18080` 公网监听前要先撤销旧端口跳转，否则 Caddy 与 1Panel 会争用端口。正常回滚应整体恢复迁移前网关配置与数据库备份。
