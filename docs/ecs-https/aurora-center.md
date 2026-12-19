# Aurora Center 迁移指南

## 新入口

- 新地址：`https://120.24.223.65/center/`
- 本机后端：`127.0.0.1:18787`
- 容器内端口：`8787`
- 旧地址：`http://120.24.223.65:8787/...`

旧地址会返回 `308`。例如 `http://120.24.223.65:8787/devices?tab=all` 跳转到 `https://120.24.223.65/center/devices?tab=all`。

## 已完成迁移

Aurora Center 前端使用相对资源路径与 `./` base，API 使用根绝对路径 `/api/*`。本次在网关层做了两类处理：

1. `/center/assets/*.js` 经过本机适配器，将前端使用的 `/api/*` 前缀改写为 `/center/api/*`。
2. `/center/*` 去掉 `/center` 后转发到 Aurora Center，后端仍收到原有的 `/api/*`、`/ws` 与静态资源路径。

`/opt/aurora-center/docker-compose.yml` 的端口映射已从 `8787:8787` 改为 `127.0.0.1:18787:8787`。容器、镜像 `aurora-center:0.9.1`、`/opt/aurora-center/data` 与原有环境变量均保留。

## 客户端迁移

- 打开 `https://120.24.223.65/center/` 并重新登录一次，避免旧 Origin 下保存的状态或 Cookie 残留。
- 前端 API 自动走 `/center/api/*`，无需手工修改。
- 设备 WebSocket 由浏览器按同源 HTTPS 使用 `wss://120.24.223.65/center/api/...`，Caddy 负责升级。
- 文档中旧的 `http://120.24.223.65:8787` 链接改为新 HTTPS 地址。
- Aurora 客户端程序如仍指向 `ws://120.24.223.65:8787` 或直连 `/api`，需要将公网基址设为 `https://120.24.223.65/center` 并使用 `wss://120.24.223.65/center/...`。桌面端若只能填写主机端口，应升级到支持反向代理路径的版本，不能走 `/center` 时保留本机回环映射或独立域名。

## 验收

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://120.24.223.65/center/
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' https://120.24.223.65/center/api/me
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' http://120.24.223.65:8787/
```

`/center/` 返回 `200`，未登录访问 `/center/api/me` 返回 JSON `401`，说明 API 已到达 Aurora 后端。旧端口返回 `308`。

## 升级注意事项

Aurora Center 升级后若前端 bundle 文件名或接口前缀改变，重新部署并执行浏览器登录验收。适配器只改写以 `/api/` 开头的绝对请求，不处理 `/api/v1/` 的第三方 SDK 路径。

## 回滚

迁移前的 Compose 文件位于 `/root/ecs-https-port-backup-20261219-134604/aurora-center-docker-compose.yml`。回滚到旧端口前必须先恢复旧版 Caddy 路由，释放 `8787`，再恢复 Compose 并重新创建容器。
