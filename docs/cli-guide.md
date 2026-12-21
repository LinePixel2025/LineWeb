# LineWeb CLI 上手教程

第一次使用时，先用 PowerShell 完成安装和只读检查，再根据目标选择一个操作。自动化调用请看 [Agent 教程](cli-agent.md)。

## 安装并确认连接

Windows 用户拿到维护者提供的 `lineweb-setup-3.0.0.zip` 后，解压到独立目录，双击 `install.bat`。安装仅对当前用户生效。若终端找不到 `lineweb`，重新打开 PowerShell，用 `Get-Command lineweb` 检查路径。

有仓库源码和 Node.js 18+ 时，也可以在仓库根目录执行以下命令。

```powershell
npm --prefix cli install
npm --prefix cli run build:bundle
Push-Location cli
npm link
Pop-Location
```

安装后，在任意目录运行以下命令，无需登录。

```powershell
lineweb version
lineweb help
lineweb oidc discover
lineweb oauth scopes
```

本教程适用于 3.0。默认站点的发现结果应包含 `"issuer":"https://120.24.223.65/oidc"`。若与预期不符，先检查 `$env:LINEWEB_URL` 和命令中的 `--server`。`oauth scopes` 列出本地支持的权限，不能用来判断网络是否连通。

## 登录与确认身份

在独立终端运行以下命令。直接输入 `lineweb` 会进入交互控制台，输入 `exit` 可返回 PowerShell。

```powershell
lineweb login
lineweb auth whoami
```

按提示输入用户名和密码，密码不会回显。核对账号后再继续，管理应用需要 `app:manage` 权限。默认登录文件 `$HOME\.lineweb\auth.json` 含明文令牌，勿分享或提交。使用完共享电脑后运行 `lineweb logout` 删除默认文件，另存的凭据需单独保管。

## 让网站使用 LineWeb 登录

下面的命令会创建真实应用。先将示例域名和路径换成网站实际处理回调的完整 URL，确认输出文件尚不存在。

```powershell
$config = Join-Path $HOME 'notes.oidc.json'
lineweb oidc register --name "我的笔记" --redirect-uri https://notes.example.org/auth/callback --mode once --field picture --output $config
lineweb oidc list
```

在列表中找到「我的笔记」，复制字符串 `clientId` 并核对回调。

```powershell
$clientId = Read-Host 'clientId'
lineweb oidc show $clientId
```

将配置文件中的 `clientId`、`clientSecret` 和发现地址交给网站后端，按 [OIDC 登录指南](oidc-sso.md) 完成回调。用新浏览器会话登录一次，确认返回原网站且显示正确用户。不要把密钥打包进浏览器或桌面客户端。

## 让桌面应用读取用户资料

如需调用业务 API，改用 [OAuth 授权](app-auth-api.md)。以下公开客户端只申请读取资料，应用需要在登记的端口监听回调并实现 PKCE。

```powershell
lineweb oauth register --name "桌面笔记" --client-type public --redirect-uri http://127.0.0.1:4300/callback --scope profile:read
lineweb oauth list
```

修改已有配置前先用 `oauth show` 或 `oidc show` 核对。更新时，传入的 `--scope`、`--field` 或 `--redirect-uri` 会替换对应的整个列表。要保留两个回调，就在同一条命令中写两次 `--redirect-uri`。

## 发布安装包并验证更新

将 `notes-win` 换成自己的应用标识。首次注册时保存发布密钥，后续发布复用该文件。已有托管应用可跳过注册。

```powershell
$key = Join-Path $HOME 'notes.publish.json'
lineweb release register notes-win "桌面笔记" --output $key
```

在包含安装包与更新日志的目录中，确认版本和文件可公开下载后再执行发布。

```powershell
lineweb release publish notes-win 1.2.0 .\Setup.exe .\CHANGELOG.md --key-file $key
lineweb release check notes-win 1.1.0
lineweb release logs notes-win
```

核对返回的版本和更新日志。若发布时断网，先用 `lineweb release history notes-win` 查询版本是否已写入。详见 [应用更新](app-updates.md)。
