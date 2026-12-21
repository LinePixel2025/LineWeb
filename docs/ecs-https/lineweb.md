# LineWeb ECS 入口与当前边界

## 入口

- 首页：`https://120.24.223.65/`
- 文章：`https://120.24.223.65/posts`
- 自定义页面：`https://120.24.223.65/features`
- API 与保留的 WebSocket：`/api/*`、`/ws/storage`
- 本机后端：`127.0.0.1:18780` → LineWeb 容器 `3001`

旧 HTTP 入口 `8780` 返回 `308` 到 HTTPS 并保留路径。

## 当前产品范围

保留文章、评论、自定义页面、账号权限、AI 助手/写作、数字健康、计算器、网页反代、个人空间、公告、OAuth/OIDC 与头像。

以下模块已从代码删除：

- 游戏、战绩、积分、农场、宠物、搜打撤、抽奖、付费主题
- 股市、银行、公司、危机
- 私信、群聊、好友、红包、XMPP 与独立 AI 对话
- 网盘及空间配额
- 小说阅读器和网易云音乐

历史数据库表和文件尚未物理清理，但应用没有对应页面、API、WebSocket 或定时任务。网关把这些旧地址以 `302` 返回首页，避免 SPA fallback 渲染空路由。

ECS 首页覆盖层 `portal.js` 不再读取网盘配额或展示网盘卡片；主侧栏只保留服务入口、文章、应用中心和个人资料等当前功能。

## 外部存储节点

外部 Python 存储节点现在用于头像：

```text
wss://120.24.223.65/ws/storage
```

节点未连接时，`/api/health` 的 `storageNode` 为 `disconnected`，头像上传与读取返回 503；文章、账号及其他 API 不受影响。

## 验收

```bash
curl -fsS https://120.24.223.65/api/health
curl -sS -o /dev/null -w '%{http_code}\n' https://120.24.223.65/posts
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' https://120.24.223.65/drive
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' https://120.24.223.65/chat
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' https://120.24.223.65/games
```

旧模块路径应为 `302` 到 `/`。Express 自身已不注册这些端点。
