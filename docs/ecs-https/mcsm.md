# MCSManager 迁移指南

## 新入口

- 统一地址：`https://120.24.223.65/mcsm/`
- 节点子路径：`https://120.24.223.65/mcsm-node/*`
- ECS 本机隧道入口：主面板 `127.0.0.1:17433`，节点 `127.0.0.1:17444`

MCSManager 在本次迁移前已经由 Caddy 通过 `/mcsm` 提供 HTTPS，本次保留原路由，并把入口加入 LineWeb 的 ECS 服务目录。

MCSManager 本体不在 ECS 上。ECS 上运行的只有 HTTPS 网关和 `frp-mcsm-visitor.service`，`17433`、`17444` 由 `frpc-admin` 监听。真正的 MCSManager 面板、节点、Minecraft 实例与数据位于 FRP 隧道另一端，需要重启或备份时应在实际承载机器操作。

## 迁移内容

- `/mcsm` 返回 `308` 到 `/mcsm/`，子路径继续转发到本机 `17433`。
- `/mcsm-node/*` 继续转发到本机 `17444`。
- ECS 侧入口由 `frp-mcsm-visitor.service` 的私有 frpc 访问者提供，仅监听回环地址，并连接到实际承载 MCSManager 的隧道另一端。
- MCSManager 登录账号、实例、配置与数据目录未修改。
- Caddy 自动处理 MCSManager 的 WebSocket 升级，浏览器使用 `wss://120.24.223.65/mcsm/...`。

## 客户端与书签

- 浏览器使用 `https://120.24.223.65/mcsm/`，旧 `/mcsm` 自动补全尾斜杠。
- 无需重新安装 MCSManager 节点或改实例文件。
- 若外部脚本使用 MCSManager 自身的 API 或节点协议端口，该连接不属于本 HTTPS 网页入口，应继续根据 MCSManager 自身的节点安全策略管理。ECS 上仅本机 `17433`、`17444` 被 Caddy 使用。
- 管理员登录后确认实例列表、控制台输入、日志流和文件管理可用，这些功能依赖 WebSocket。

## 验收

```bash
curl -fsS -o /dev/null -w '%{http_code}\n' https://120.24.223.65/mcsm/
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' https://120.24.223.65/mcsm
curl -sS -o /dev/null -w '%{http_code}\n' https://120.24.223.65/mcsm-node/
```

浏览器登录 MCSManager 后检查控制台 WebSocket 无报错。若 MCSManager 自身返回带根路径 `/assets` 的页面，应优先在 MCSManager 配置中设置外部访问路径，或在 `assets.py` 增加专用适配，不建议放宽 LineWeb 根静态路由。

## 回滚

原 Caddy 主配置文件 `/etc/frp-panel/Caddyfile` 中对 `/mcsm` 与 `/mcsm-node` 的配置仍然保留。若只需撤销首页入口，从 `portal.json` 移除 MCSManager 并重新部署即可。完整回滚使用 `/root/lineweb-https-backup.*` 中最近一次正常配置。
