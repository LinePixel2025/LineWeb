# LineWeb Dev CLI 3.0

用一个可执行文件注册 OIDC 登录服务、管理 OAuth 业务授权和发布应用更新。开发命令可在项目外运行。双击进入交互控制台，输入 `exit` 退出。自动化请使用单次命令和 `--json`。

## 快速开始

在仓库根目录执行 `npm run build:cli` 生成 `cli/dist/LineWebCLI.exe`。以下 PowerShell 示例假定可执行文件已加入 PATH。默认站点为 `https://120.24.223.65`。可用 `LINEWEB_URL` 或 `--server` 指定站点根地址，仅回环地址允许 HTTP。

```powershell
LineWebCLI.exe help
LineWebCLI.exe oidc discover
LineWebCLI.exe oauth scopes
LineWebCLI.exe release check demo-win 1.0.0 --json
```

### 身份与凭据

管理应用需要具有 `app:manage` 权限的账号。可直接注入 `LINEWEB_TOKEN` 或 `LINEWEB_ADMIN_TOKEN`，也可以通过一次登录生成账号凭据。凭据选择顺序为 `--auth-file`、`LINEWEB_ADMIN_TOKEN`、`LINEWEB_TOKEN`。文件与站点绑定，环境变量只应注入受信任的目标站点。

```powershell
# PowerShell 7
$auth = Join-Path $HOME 'lineweb.auth.json'
Read-Host 'LineWeb 密码' -MaskInput | LineWebCLI.exe auth login --username admin --password-stdin --output $auth
LineWebCLI.exe auth whoami --auth-file $auth
```

凭据文件是明文 JSON。请保存在仅当前用户可读的目录，不要提交、粘贴到聊天或放入应用安装包。所有 `--output` 均要求新文件，CLI 会在写请求前独占创建文件。账号令牌过期后重新登录到新文件。发布流水线只需对应应用的发布密钥。

### OIDC 统一登录

```powershell
LineWebCLI.exe oidc register --auth-file $auth --name "示例网站" --redirect-uri https://example.org/callback --mode once --field picture --field email --output "$HOME/demo.oidc.json"
LineWebCLI.exe oidc list --auth-file $auth
LineWebCLI.exe oidc show (Get-Content -Raw -Encoding utf8 "$HOME/demo.oidc.json" | ConvertFrom-Json).clientId --auth-file $auth
```

模式可选 `once`、`silent`、`always`。可选字段为 `picture`、`email`、`role`、`healthSync`。使用精确的回调 URL。注册和发现时会核对 issuer。输出文件含 clientId、clientSecret、issuer 和 discovery 等配置。桌面端等无法保密的客户端可用 `--client-type public`，无需密钥文件。

### OAuth 业务授权

```powershell
LineWebCLI.exe oauth register --auth-file $auth --name "示例客户端" --redirect-uri http://127.0.0.1:4300/callback --client-type public --scope profile:read --scope content:read
LineWebCLI.exe oauth list --auth-file $auth
```

OIDC 和 OAuth 都支持以下管理操作。请把示例中的 `<clientId>` 换成注册结果中的字符串 clientId。传入重复的 `--redirect-uri`、`--scope`、`--field` 会整组替换对应配置。默认客户端类型为 confidential，注册时必须指定 `--output`。公开客户端不可重置密钥。

```text
oauth show <clientId>
oauth update <clientId> --name 新名称 --scope profile:read
oidc update <clientId> --mode always --field picture
oauth disable <clientId> --yes
oauth enable <clientId>
oidc reset-secret <clientId> --output new-secret.json --yes
oauth delete <clientId> --yes
```

授权回调、PKCE、令牌交换和会话管理由接入应用实现，详见 [OIDC](../docs/oidc-sso.md) 和 [OAuth](../docs/app-auth-api.md)。

### 更新托管

```powershell
$key = Join-Path $HOME 'demo.publish.json'
LineWebCLI.exe release register demo-win "示例应用" --auth-file $auth --output $key
LineWebCLI.exe release publish demo-win 1.2.0 .\Setup.exe .\CHANGELOG.md --key-file $key
LineWebCLI.exe release check demo-win 1.0.0
LineWebCLI.exe release logs demo-win
LineWebCLI.exe release list --auth-file $auth
LineWebCLI.exe release history demo-win --auth-file $auth
```

`release reset-key <id> --output 新文件 --yes` 立即使旧密钥失效。`release delete <id> <版本> --yes` 永久删除安装包，版本号不可复用。两者都需要账号凭据。发布可直接用环境变量 `LINEWEB_PUBLISH_KEY`。公开日志和历史记录都可将 nextBefore 作为下一个位置参数翻页。详见 [更新协议](../docs/app-updates.md)。

### Agent 接入

1. 执行 `LineWebCLI.exe help --json` 读取命令清单、参数、必填选项、凭据类型及退出码。单条命令可追加 `--help --json`。不要将凭据文件内容传入模型上下文。
2. 使用参数数组调用，添加 `--json`。成功时 stdout 仅输出一条 JSON，失败时 stderr 输出含 error、exitCode 和可选 HTTP status 的 JSON。退出码 0 成功，1 本地或网络错误，2 参数错误，3 认证或权限错误，4 服务错误。
3. 涉及停用、删除或密钥轮换时先核对目标和用户授权，再传 `--yes`。写请求超时后先用 list、show 或 history 核实远端状态，避免重复注册或轮换。
4. CI 可执行 `LineWebCLI.exe release publish demo-win 1.2.0 Setup.exe CHANGELOG.md --json`，通过环境注入发布密钥，读取返回的 version、sha256 和 downloadUrl。

### 迁移和测试

2.x 的 `release register` 现在需要 `--output`，请改用凭据文件。原运维入口保留为 `LineWebCLI.exe ops help`，旧命令别名仍可使用，详见 [运维说明](OPERATIONS.md)。运维命令不支持 JSON 模式。

```powershell
npm --prefix cli run typecheck
npm run build:cli
cd server
node --import tsx scripts/verify-dev-cli.mts ../cli/dist/LineWebCLI.exe
node --import tsx scripts/verify-updates.mts
```
