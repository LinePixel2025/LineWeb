# RustDesk 原生协议服务迁移说明

RustDesk 没有网页管理端，因此不存在可挂到 `/rustdesk` 的 HTTP 页面。它不需要修改端口或客户端服务器地址，本次迁移没有更改 `hbbs`、`hbbr` 容器、密钥或数据。

## 当前服务

| 容器 | 作用 | 监听 |
| --- | --- | --- |
| `hbbs` | ID 注册、信令与中继发现 | TCP `21115`、`21116`、`21118`，UDP `21116`、`37445` |
| `hbbr` | 中继 | TCP `21117`、`21119` |

两个容器均使用 host 网络模式，镜像为 `rustdesk/rustdesk-server:latest`。实际监听以 ECS 上 `ss -lntup` 为准。

## 为何保留原生端口

RustDesk 使用自定义二进制协议，包含 UDP 打洞与 TCP/TLS 中继。Caddy 的 HTTP 路径路由无法解析其数据包，把端口改到 `/rustdesk` 会使客户端无法连接。RustDesk 已有端到端加密和服务器公钥校验，继续使用原有原生端口即可。

不要把 RustDesk 端口交给普通 HTTP 跳转规则。`sites.caddy` 只处理 `8700`、`8780`、`8787`、`8788`、`18080` 这些旧网页入口。

## 客户端验证

1. 保持 RustDesk 客户端中原有的 ID Server、Relay Server 和 Key。
2. 从公网设备连接一次远程桌面，确认 TCP 直连可用。
3. 从移动网络测试一次中继连接，确认 `hbbr` 端口可达。
4. 在 ECS 执行以下检查：

```bash
docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
ss -lntup | grep -E 'hbbs|hbbr'
```

## 改动与回滚

本次没有修改 RustDesk 配置，因此无需回滚。若后续要换端口或启用独立中继，应同时修改 Docker 端口、安全组和所有客户端配置，并保留原 Key。
