# LineWeb 迁移指南

## 新入口

- 网站首页：`https://120.24.223.65/`
- 文章：`https://120.24.223.65/posts`
- 网盘：`https://120.24.223.65/drive`
- API 与 WebSocket：继续使用同源 `/api/*`、`/ws/*`，由 Caddy 自动升级为 HTTPS/WSS
- 本机后端：`127.0.0.1:18780` 转发到容器的 `3001`

原 `http://120.24.223.65:8780/...` 会返回 `308` 并保留路径。例如 `/posts?x=1` 跳转到 `https://120.24.223.65/posts?x=1`。

## ECS 上已完成的改动

1. 将 `/opt/lineweb/docker-compose.yml` 的端口映射从 `8780:3001` 改为 `127.0.0.1:18780:3001`。
2. 重新创建 LineWeb 应用容器，保留 PostgreSQL 数据卷与原有环境变量。
3. 将 Caddy 的根路径、API 与 WebSocket 上游改为 `127.0.0.1:18780`。
4. 在 LineWeb HTML 中注入统一的 `portal.css` 与 `portal.js`，提供 ECS 工作台、侧边栏收敛、文章与网盘首页卡片及隐藏规则。
5. 恢复当时停机的 `lineweb-postgres`，验收时数据库状态为 `connected`。

LineWeb 数据表、上传文件与 PostgreSQL 数据卷未改动。

## LineWeb 界面收敛

首页只保留：

- ECS 服务卡片与统一 HTTPS 状态
- 最近文章与全部文章入口
- 我的网盘入口、配额、公共网盘提示

主侧边栏只保留 ECS 服务、文章、网盘。顶部隐藏积分、称号、音乐播放器。游戏、积分、银行、股市、公司、危机、宠物资讯、搜打撤、抽奖、主题商店等路由在网关层返回 `302` 到首页。

后端 API 和数据仍保留，管理员仍可直接维护 `/admin` 内容。`/profile`、`/reader`、`/music`、`/chat` 等页面没有从路由层删除，但不再出现在主侧边栏与首页。已购买的付费主题会被清除 `data-lw-theme` 属性，基础明暗切换仍由用户偏好控制。

## 外部存储节点迁移

存储在 ECS 之外的文件节点需要单独更新配置。旧地址：

```text
ws://120.24.223.65:8780/ws/storage
```

新地址：

```text
wss://120.24.223.65/ws/storage
```

节点侧使用支持 WSS 的配置字段或连接命令，证书由公网 CA 签发，不需要关闭 TLS 校验。若节点程序把协议与地址分开配置，将协议设为 `wss`、端口设为 `443`、路径设为 `/ws/storage`。

当前验收结果：

```json
{"status":"ok","db":"connected","storageNode":"disconnected"}
```

`disconnected` 是迁移开始时已存在的状态。ECS 网页不依赖该节点才能打开，但上传、下载等依赖存储通道的功能需要外部节点切到 `wss://120.24.223.65/ws/storage` 后恢复。

## 客户端与书签

- 浏览器使用 `https://120.24.223.65/`，旧 HTTP 书签会自动跳转。
- 第三方脚本将 Base URL 从 `http://120.24.223.65:8780` 改为 `https://120.24.223.65`。
- WebSocket 客户端将 `ws://120.24.223.65:8780/ws/...` 改为 `wss://120.24.223.65/ws/...`。
- 已登录浏览器无需改账号，API 登录态与本地存储 token 保持兼容。

## 验收

```bash
curl -fsS https://120.24.223.65/api/health
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' http://120.24.223.65:8780/posts
curl -sS -o /dev/null -w '%{http_code}\n' https://120.24.223.65/posts
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' https://120.24.223.65/games
```

浏览器验收登录页、首页 ECS 卡片、文章列表、网盘入口、旧路由跳转与退出登录。当前登录页已经通过无头 Chromium 实测，见 [登录页截图](./preview-login.png)。

## 回滚

ECS 备份目录 `/root/ecs-https-port-backup-20261219-134604` 保存迁移前的 `/opt/lineweb/docker-compose.yml`。整站回滚时先恢复迁移前 Caddy 配置并重启 `frp-panel`，释放 `8780`，再恢复 Compose 并重新创建容器：

```bash
cd /opt/lineweb
docker compose up -d --no-build --no-deps --pull never
```

只回滚 LineWeb 页面样式时，移除 `portal.css`/`portal.js` 注入，保留当前端口映射与 Caddy 路由即可，网页仍可通过 HTTPS 正常访问。
