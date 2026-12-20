# 应用更新托管

每个应用 ID 对应一个独立版本序列。不同平台或测试渠道可分别注册，例如 `demo-win-x64` 和 `demo-android`。ID 为 1 至 64 个小写字母、数字、下划线或连字符，首位须为字母或数字。包和日志公开可读，适用于公开分发。

## 发布

命令可在项目外运行。在 PowerShell 中通过安全的密钥管理工具注入 `LINEWEB_TOKEN`（具有 `app:manage` 权限的账号登录 JWT），仅注册时需要。不要把密钥提交到代码库或打包进客户端。

```powershell
$env:LINEWEB_URL = 'https://120.24.223.65'
.\LineWebCLI.exe release register demo-win-x64 "示例应用" --output .\demo.publish.json
```

CLI 3.0 将 `publishKey` 保存到指定的新文件，终端仅返回元数据。请在受保护的目录运行，发布时通过 `--key-file` 读取，或在 CI 中设置 `LINEWEB_PUBLISH_KEY`。安装包不得为空，最大 1 GiB，文件名建议仅用中英文字母、数字、点、下划线和短横线。日志用非空 UTF-8 文本，小于 64 KiB。

```powershell
.\LineWebCLI.exe release publish demo-win-x64 1.2.0 .\Setup.exe .\CHANGELOG.md --key-file .\demo.publish.json
.\LineWebCLI.exe release check demo-win-x64 1.1.0
.\LineWebCLI.exe release logs demo-win-x64
```

版本为严格递增的三段十进制数，每段最多 9 位，无前导零。已发布版本不可覆盖。发布超时后先查最新版本和 SHA-256，再决定是否重试。

## 客户端接入

以下路径以 `/api/updates` 为前缀。读取无需认证。

| 请求 | 用途 |
| --- | --- |
| POST /register | 账号 Bearer 认证，JSON 字段 id、name |
| POST /:id/releases/:version | X-Publish-Key 请求头，multipart/form-data 字段 package 为文件、notes 为文本 |
| GET /:id/latest?current=1.1.0 | 返回 id、name、updateAvailable、latest。未发布时 latest 为 null。省略 current 时存在版本即返回 true |
| GET /:id/releases | releases 按版本降序，每页 20 项。将非空 nextBefore 作为下一页 before 参数 |
| GET /:id/download/:version | 二进制附件，支持 Range |
| GET /:id/events | SSE，连接成功、重连和发布时发送 update 事件，收到后查询 latest |

```js
const base = 'https://120.24.223.65/api/updates/demo-win-x64'
async function check() {
  const response = await fetch(base + '/latest?current=1.1.0')
  if (!response.ok) throw new Error(String(response.status))
  const { updateAvailable, latest } = await response.json()
  if (updateAvailable) {
    const url = new URL(latest.downloadUrl, base)
    console.log(latest.version, latest.notes, url.href, latest.sha256)
  }
}
const stream = new EventSource(base + '/events')
stream.addEventListener('update', () => check().catch(console.error))
```

不支持 SSE 的客户端可在启动时和定时调用 check。版本记录还包括 filename、size（字节）、publishedAt（UTC）。日志按不可信文本显示。下载后核对文件长度、SHA-256 和应用签名，再由客户端决定是否安装。

## 运维

管理员可从后台「平台 → 应用更新托管」进入 `/admin/updates`。具有 `app:manage` 权限的账号可直接注册应用、上传新版本、查看日志及下载次数，或重置单个应用的发布密钥。重置后旧密钥立即失效，需更新发布环境中的 `LINEWEB_PUBLISH_KEY`。

删除安装包会永久删除文件并从公开列表下架版本。后台保留版本元数据及统计，原版本号不可复用。删除最新包后，公开接口返回剩余最高版本，已有客户端不会自动降级。下载次数从管理功能上线后开始累计，按服务器完成的 HTTP 200 GET 响应统计，不含 HEAD、分段请求和中断传输，不代表独立用户数。

管理接口使用账号 Bearer 认证，以 `/api/updates/manage` 为前缀。GET 根路径列出应用，GET `/:id/history` 按 before 分页，POST `/:id/releases/:version` 与 CLI 使用相同表单，DELETE 同一路径删除安装包，POST `/:id/reset-key` 重置发布密钥。

Compose 复用 lineweb-init 持久卷的 `/var/lib/lineweb/updates`，本地默认工作目录下的 `.updates`，可用 UPDATE_STORAGE_DIR 覆盖。整个目录一起备份，包含应用登记、密钥摘要、版本元数据和安装包。无需网盘、存储节点或数据库迁移。当前按单进程部署，发布互斥和通知在进程内完成。历史版本长期保留，需监控磁盘余量。进程异常退出后可能留下 .upload- 临时目录，停服确认无上传后可清理。

本地验证在 server 目录执行 `node --import tsx scripts/verify-updates.mts`，使用临时目录和模拟管理员身份。
