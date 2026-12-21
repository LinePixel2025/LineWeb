# LineWeb Dev CLI 3.0

用一个命令 `lineweb` 注册 OIDC 登录服务、管理 OAuth 业务授权和发布应用更新。安装后可在任意终端直接调用，开发命令可在项目外运行。不带参数运行时进入交互控制台，输入 `exit` 退出。自动化请使用单次命令和 `--json`。

## 安装

任选一种，装完在任意终端输入 `lineweb` 即可。

### 方式一：安装包（推荐，运行时不依赖 Node）

在仓库根目录执行 `npm run package:cli` 生成 `cli/dist/lineweb-setup-<版本>.zip`（内含 `lineweb.exe`、`install.bat`、`uninstall.bat`、`install.ps1`）。把它发给用户，解压后双击 `install.bat` 即可：

- 安装到 `%LOCALAPPDATA%\LineWeb\bin\lineweb.exe`，并写入用户 PATH（不需要管理员权限，不改系统级 PATH）；
- 同时在当前 PATH 里已有的用户目录（`%USERPROFILE%\.local\bin`、`%APPDATA%\npm`、`%LOCALAPPDATA%\Microsoft\WindowsApps` 中存在的那些）放一个 `lineweb.cmd` 转发，所以**已经打开的终端不用重启**就能用 `lineweb`；
- 双击 `uninstall.bat` 卸载（只删自己创建的转发文件，不动登录凭据）。

仓库内也可以直接装：

```powershell
npm run install:cli                                          # 构建并安装
powershell -ExecutionPolicy Bypass -File cli\scripts\install.ps1 -Rebuild
powershell -ExecutionPolicy Bypass -File cli\scripts\install.ps1 -Uninstall
```

常用参数：`-Dir` 换安装目录，`-NoShim` 不建转发，`-ShimDir <目录>` 手动指定转发目录，`-NoPath` 不改 PATH。

### 方式二：npm 全局链接（已装 Node 18+，跨平台）

```powershell
npm --prefix cli run build:bundle   # 只打包 dist/cli.cjs；npm run build:cli 会连 exe 一起生成
cd cli; npm link                    # 全局注册 lineweb；卸载：npm unlink -g lineweb-cli
```

`lineweb` 入口优先调用同目录的 `LineWebCLI.exe`，没有时用 Node 运行 `dist/cli.cjs`。

## 快速开始

默认站点固定为 `https://120.24.223.65`，命令无需再带站点参数。可用 `LINEWEB_URL` 或 `--server` 覆盖，仅回环地址允许 HTTP。

```powershell
lineweb help
lineweb login
lineweb oidc discover
lineweb oauth scopes
lineweb release check demo-win 1.0.0 --json
```

### 身份与凭据

管理应用需要具有 `app:manage` 权限的账号。首次使用执行 `login`：在终端交互输入用户名和密码（密码不回显），账号令牌持久化到 `%USERPROFILE%\.lineweb\auth.json`，之后的命令自动使用，不再需要传凭据参数。`logout` 删除该文件。

```powershell
lineweb login
lineweb auth whoami
lineweb logout
```

凭据选择顺序为 `--auth-file`、`LINEWEB_ADMIN_TOKEN`、`LINEWEB_TOKEN`、`login` 保存的默认文件。文件与站点绑定：默认文件属于其他站点时会直接拒绝执行，需要重新 `login` 或改用 `--auth-file`；环境变量只应注入受信任的目标站点。

脚本和 CI 改用非交互方式，密码走管道：

```powershell
# PowerShell 7
Read-Host 'LineWeb 密码' -MaskInput | lineweb login --username admin --password-stdin
```

`login` 可用 `--output` 改存到指定文件，重复登录会原子替换已有文件（先写临时文件再改名，失败不影响原凭据）；`auth login --output` 保持旧行为，只接受新文件。凭据文件是明文 JSON，请保存在仅当前用户可读的目录，不要提交、粘贴到聊天或放入应用安装包。账号令牌过期后重新 `login`，使用默认文件时 401 会提示重新登录。发布流水线只需对应应用的发布密钥。

### OIDC 统一登录

```powershell
lineweb oidc register --auth-file $auth --name "示例网站" --redirect-uri https://example.org/callback --mode once --field picture --field email --output "$HOME/demo.oidc.json"
lineweb oidc list --auth-file $auth
lineweb oidc show (Get-Content -Raw -Encoding utf8 "$HOME/demo.oidc.json" | ConvertFrom-Json).clientId --auth-file $auth
```

模式可选 `once`、`silent`、`always`。可选字段为 `picture`、`email`、`role`、`healthSync`。使用精确的回调 URL。注册和发现时会核对 issuer。输出文件含 clientId、clientSecret、issuer 和 discovery 等配置。桌面端等无法保密的客户端可用 `--client-type public`，无需密钥文件。

### OAuth 业务授权

```powershell
lineweb oauth register --auth-file $auth --name "示例客户端" --redirect-uri http://127.0.0.1:4300/callback --client-type public --scope profile:read --scope content:read
lineweb oauth list --auth-file $auth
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
lineweb release register demo-win "示例应用" --auth-file $auth --output $key
lineweb release publish demo-win 1.2.0 .\Setup.exe .\CHANGELOG.md --key-file $key
lineweb release check demo-win 1.0.0
lineweb release logs demo-win
lineweb release list --auth-file $auth
lineweb release history demo-win --auth-file $auth
```

`release reset-key <id> --output 新文件 --yes` 立即使旧密钥失效。`release delete <id> <版本> --yes` 永久删除安装包，版本号不可复用。两者都需要账号凭据。发布可直接用环境变量 `LINEWEB_PUBLISH_KEY`。公开日志和历史记录都可将 nextBefore 作为下一个位置参数翻页。详见 [更新协议](../docs/app-updates.md)。

### Agent 接入

1. 执行 `lineweb help --json` 读取命令清单、参数、必填选项、凭据类型及退出码。单条命令可追加 `--help --json`。不要将凭据文件内容传入模型上下文。
2. 使用参数数组调用，添加 `--json`。成功时 stdout 仅输出一条 JSON，失败时 stderr 输出含 error、exitCode 和可选 HTTP status 的 JSON。退出码 0 成功，1 本地或网络错误，2 参数错误，3 认证或权限错误，4 服务错误。
3. 涉及停用、删除或密钥轮换时先核对目标和用户授权，再传 `--yes`。写请求超时后先用 list、show 或 history 核实远端状态，避免重复注册或轮换。
4. CI 可执行 `lineweb release publish demo-win 1.2.0 Setup.exe CHANGELOG.md --json`，通过环境注入发布密钥，读取返回的 version、sha256 和 downloadUrl。

### 迁移和测试

2.x 的 `release register` 现在需要 `--output`，请改用凭据文件。本地运维命令（`setup` / `start` / `stop` / `restart` / `status` / `update` / `autoupdate` / `token` / `logs` / `open` 及 `ops` 入口）已从 CLI 移除，本地开发请直接使用仓库根目录的 `npm run dev` 与 `scripts/` 下的运维脚本。

```powershell
npm --prefix cli run typecheck
npm run build:cli                  # 或 npm --prefix cli run build:bundle（不编译 exe）
cd server
node --import tsx scripts/verify-dev-cli.mts ../cli/dist/LineWebCLI.exe
node --import tsx scripts/verify-updates.mts
```
