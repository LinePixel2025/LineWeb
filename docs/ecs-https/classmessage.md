# 班级留言 ClassMessage 迁移指南

## 新入口

- 留言首页：`https://120.24.223.65/classmessage/`
- 管理页：`https://120.24.223.65/classmessage/admin`
- 回复页：`https://120.24.223.65/classmessage/reply`
- 本机后端：`127.0.0.1:18788`
- 旧端口：`http://120.24.223.65:8788/...`

旧路径跳转示例：`http://120.24.223.65:8788/admin` 返回 `308` 到 `https://120.24.223.65/classmessage/admin`。

## 已完成迁移

`/opt/classmessage/docker-compose.yml` 的 `8788:8788` 已改为 `127.0.0.1:18788:8788`。数据目录 `/opt/classmessage/data`、镜像 `classmessage:0.6.2` 与环境变量均保留。

ClassMessage 的 HTML 与 `reply.js` 使用根绝对路径 `/style.css`、`/reply.js`、`/api/*`。适配器只改写以下页面资源：

- 首页、管理页、回复页与 `reply.js`
- `/style.css`
- `/api/status`、`/api/send`、`/api/messages`、`/api/read`、`/api/reply`、`/api/receipts` 与 `/api/admin/*` 等 ClassMessage API

API 请求与事件流继续由 Caddy 直接转发到本机后端，不经过 Python 适配器。`/classmessage/api/events` 的事件流关闭缓冲，适合服务端推送。

## 链接与客户端迁移

- 已发布到班级群或二维码中的旧链接可直接打开，网关会跳转到新路径。
- 回复链接、二维码或分享消息由应用生成。升级后应重新生成并验证是否带 `/classmessage/` 前缀。
- 浏览器登录 Cookie 若仍记录旧路径，退出一次并重新登录。
- 外部脚本若请求 `/api/*`，改为 `https://120.24.223.65/classmessage/api/*`。

## 验收

```bash
curl -fsS https://120.24.223.65/classmessage/
curl -fsS https://120.24.223.65/classmessage/api/status
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' http://120.24.223.65:8788/
```

页面脚本、样式和 API 状态均应返回 `200`，旧端口返回 `308`。

## 升级注意事项

适配器对 `public/index.html`、`admin.html`、`reply.html`、`reply.js` 的路径规则集中在 `deploy/ecs-https/assets.py`。ClassMessage 若新增静态 HTML 文件，需要把文件加入 `allowed` 列表并验证它引用的绝对路径。

## 回滚

迁移前 Compose 位于 `/root/ecs-https-port-backup-20261219-134604/classmessage-docker-compose.yml`。整站回滚先恢复旧网关释放端口，再恢复 Compose 与数据目录，容器重建不会删除 `/opt/classmessage/data`。
