# LineWeb CLI 自动化与 Agent

先按 [安装教程](cli-guide.md) 准备 CLI 3.0。Agent 可从 [手册全文](https://120.24.223.65/docs/llms-full.txt) 搜索本章标题。每次启动一个带参数的进程，避免无参数启动后等待交互输入。

## 先发现命令，再选择凭据

```powershell
lineweb version --json
lineweb help --json
lineweb oidc register --help --json
```

读取 `commands` 中的 `usage`、`flags`、`required`、`credentials`，结合 `repeatable` 和 `confidentialRequires` 校验参数。执行前固定可信的 `--server`，用参数数组传值，避免将用户文本拼进 shell。

| 任务 | 凭据与检查 |
| --- | --- |
| 发现登录端点、查看权限或公开版本 | `oidc discover`、`oauth scopes`、`release check` 和 `release logs` 无需登录 |
| 管理应用 | 指定 `--auth-file`，先运行 `auth whoami --json` 确认账号 |
| 发布版本 | 用 `--key-file` 或由 CI 注入 `LINEWEB_PUBLISH_KEY`，核对应用 ID |

账号凭据依次取自 `--auth-file`、`LINEWEB_ADMIN_TOKEN`、`LINEWEB_TOKEN`、默认登录文件。隔离不同站点的环境变量。需要登录时让操作者在终端登录，或由密钥管理器将密码通过标准输入送给 `lineweb login --username admin --password-stdin --json`。不要把密码、令牌、密钥文件内容写入提示词、命令行参数或日志。

## 运行一次只读检查

在仓库根目录构建好 `cli/dist/cli.cjs` 后，将下列代码保存为 `check-lineweb.mjs`，执行 `node check-lineweb.mjs`。示例使用 Node.js 直接调用构建产物，避免依赖 Windows 的命令转发脚本。

```js
import { spawnSync } from 'node:child_process'

const server = 'https://120.24.223.65'
function run(...args) {
  const p = spawnSync(process.execPath,
    ['cli/dist/cli.cjs', ...args, '--server', server, '--json'],
    { encoding: 'utf8', timeout: 20000, shell: false })
  if (p.error || p.status === null) throw new Error('CLI unavailable or timed out')
  const data = JSON.parse(p.status === 0 ? p.stdout : p.stderr)
  if (p.status !== 0) {
    throw new Error('CLI exit ' + p.status + ', HTTP ' + (data.status ?? 'n/a'))
  }
  return data
}

const { issuer } = run('oidc', 'discover')
if (issuer !== server + '/oidc') throw new Error('Unexpected issuer')
console.log({ issuer, scopes: run('oauth', 'scopes').scopes })
```

成功时 stdout 提供一个 JSON 值。失败时从 stderr 读取 `error`、`exitCode` 和可选的 HTTP `status`。启动失败、超时或输出无法解析时停止后续写操作。

| 退出码 | 处理方式 |
| --- | --- |
| 0 | 校验返回字段，再进入下一步 |
| 1 | 检查本地文件和网络，仅读请求可有限重试 |
| 2 | 对照单条命令帮助修正参数 |
| 3 | 核对站点、身份、权限和凭据类型 |
| 4 | 检查服务响应，核实远端状态 |

## 示例任务：按需注册登录应用

1. 从任务中取得已授权的站点、应用名称、精确回调 URL 和私有输出路径。用 `oidc list --json` 查询 `clients`，对候选项执行 `oidc show <clientId> --json`。有多个匹配或配置冲突时暂停核对。
2. 仅在确认需要新建时执行下方命令。示例使用环境变量提供文件路径和业务参数，输出文件必须是新文件。
3. 从成功结果读取 `client.clientId`，用同一账号执行 `oidc show` 复核。向操作者报告 ID、回调和验证结果，密钥由后端从受保护的文件接收。

```powershell
lineweb oidc register --server https://120.24.223.65 --auth-file $env:AUTH_PATH --name $env:APP_NAME --redirect-uri $env:CALLBACK_URL --mode once --output $env:NEW_CONFIG_PATH --json
```

若注册超时，先重新查询列表。若远端已创建但本地未保存密钥，报告缺失情况，取得轮换授权后再处理。发布超时则用 `release history <id> --json` 核实目标版本。停用、删除和密钥轮换必须先确认授权及目标，再传 `--yes`。不要自动重试这些操作。
