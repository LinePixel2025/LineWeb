# 知游 Zhiyou 迁移指南

## 新入口

- 主页面：`https://120.24.223.65/zhiyou/`
- API：`https://120.24.223.65/zhiyou/api/*`
- 本机后端：`127.0.0.1:18789` 转发到容器 `8000`
- 旧访问记录：迁移前曾使用 `http://120.24.223.65:8780`，该端口已归 LineWeb 使用

迁移盘点时 `zhiyou` 容器处于 `Exited (0)` 状态，Compose 声明的 `8780:8000` 又与 LineWeb 冲突。本次把它恢复到独立私有端口，并通过 `/zhiyou/` 上线。

## 已完成迁移

1. `/opt/zhiyou/docker-compose.yml` 使用 `127.0.0.1:18789:8000`，保留 `/opt/zhiyou/data:/app/backend/data` 和 SQLite 数据库。
2. `/opt/zhiyou/deploy/.env.production` 的安全相关配置更新为：

```dotenv
FRONTEND_ORIGINS=https://120.24.223.65
COOKIE_SECURE=true
```

3. Caddy 对 `/zhiyou/` 的入口 JS 注入 React Router 的 `basename="/zhiyou"`，并改写 API 基址、静态资源、Vite 动态预加载路径与 favicon。
4. Caddy 将上游 `Set-Cookie` 的 `Path=/` 改为 `Path=/zhiyou/`，会话 Cookie 同时带 `Secure`、`HttpOnly`、`SameSite=Lax`。
5. `/zhiyou/api/*`、SSE 与相关静态请求直接转发到本机后端，避免 Python 适配器阻塞流式响应。

知游数据库、用户、游戏与知识库数据均保留在原持久化目录。

## 登录与客户端迁移

- 打开 `https://120.24.223.65/zhiyou/`，重新登录一次。
- 旧 Origin `http://120.24.223.65:8780` 会被后端拒绝并返回 `403 请求来源不受信任`，这是预期行为。
- 浏览器只在 `/zhiyou/` 路径发送新会话 Cookie，LineWeb 根路径的其他服务不会收到知游会话 Cookie。
- 外部调用者将 Base URL 改为 `https://120.24.223.65/zhiyou`，并在需要会话的请求中保存和发送 `zhiyou_session` Cookie。
- 应用内 AI 模型或游戏运行时若配置了绝对回调 URL，需要把指回本站的地址改为 `https://120.24.223.65/zhiyou/...`。

## 验收

```bash
curl -fsS https://120.24.223.65/zhiyou/api/health
curl -fsS https://120.24.223.65/zhiyou/ | grep -o '/zhiyou/assets/index-[^" ]*\.js' | head -1
curl -sS -X POST -H 'Content-Type: application/json' -H 'Origin: https://120.24.223.65' --data '{}' -o /dev/null -w '%{http_code}\n' https://120.24.223.65/zhiyou/api/auth/logout
```

在浏览器打开登录页，确认没有请求 `https://120.24.223.65/assets/*` 的根资源，登录成功后检查开发者工具中的 `zhiyou_session` Cookie 路径为 `/zhiyou/` 且带 `Secure`。本次还验证了旧 Origin 返回 `403`，新 Origin 可进入登录接口校验流程。

## 升级注意事项

知游升级后如果 React Router 创建方式或 Vite 预加载助手变化，`assets.py` 中用于识别入口 bundle 的规则需要重新验收。适配器找不到预期路由结构时应停止部署并更新规则，不应直接跳过路径适配。

## 回滚

迁移前备份：

- `/root/ecs-https-port-backup-20261219-134604/zhiyou-docker-compose.yml`
- `/root/ecs-https-port-backup-20261219-134604/zhiyou.env.production`

只恢复旧环境会把知游退回 HTTP 根路径模型。正常回滚应先切回迁移前网关配置，再恢复 Compose 和环境文件并重建容器。
