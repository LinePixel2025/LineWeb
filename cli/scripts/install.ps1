<#
.SYNOPSIS
  安装 / 卸载 LineWeb Dev CLI，使 lineweb 可以在任意终端直接调用。

.DESCRIPTION
  把 cli/dist/LineWebCLI.exe 安装为用户目录下的 lineweb.exe，并把该目录写入用户 PATH。
  不需要管理员权限，不改动系统级 PATH。凭据文件（%USERPROFILE%\.lineweb\auth.json）不受影响。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File cli\scripts\install.ps1
  powershell -ExecutionPolicy Bypass -File cli\scripts\install.ps1 -Rebuild
  powershell -ExecutionPolicy Bypass -File cli\scripts\install.ps1 -Uninstall
#>
[CmdletBinding()]
param(
  # 安装目录，默认 %LOCALAPPDATA%\LineWeb\bin
  [string]$Dir = (Join-Path $env:LOCALAPPDATA 'LineWeb\bin'),
  # 强制重新构建 exe（默认只在缺少 exe 时构建）
  [switch]$Rebuild,
  # 卸载：删除 lineweb.exe 与 PATH 条目
  [switch]$Uninstall,
  # 只复制文件，不改 PATH（调试用）
  [switch]$NoPath
)

$ErrorActionPreference = 'Stop'
$cliRoot = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $cliRoot 'dist\LineWebCLI.exe'
$target = Join-Path $Dir 'lineweb.exe'

function Get-UserPath {
  [Environment]::GetEnvironmentVariable('Path', 'User')
}

function Normalize-PathEntry([string]$entry) {
  if ($entry) { $entry.Trim().TrimEnd('\') } else { '' }
}

function Remove-FromUserPath {
  $current = Get-UserPath
  if (-not $current) { return $false }
  $kept = @($current -split ';' | Where-Object { $_ -and (Normalize-PathEntry $_) -ne (Normalize-PathEntry $Dir) })
  $next = ($kept -join ';')
  if ($next -eq $current) { return $false }
  [Environment]::SetEnvironmentVariable('Path', $next, 'User')
  return $true
}

if ($Uninstall) {
  $removed = $false
  if (Test-Path -LiteralPath $target) {
    Remove-Item -LiteralPath $target -Force
    $removed = $true
  }
  $pathChanged = Remove-FromUserPath
  if ((Test-Path -LiteralPath $Dir) -and -not (Get-ChildItem -LiteralPath $Dir -Force)) {
    Remove-Item -LiteralPath $Dir -Force
  }
  Write-Host ''
  Write-Host "  已卸载 lineweb"
  Write-Host "  文件：$(if ($removed) { '已删除' } else { '未找到' })  $target"
  Write-Host "  PATH：$(if ($pathChanged) { '已移除条目' } else { '无条目' })  $Dir"
  Write-Host "  登录凭据保留在 %USERPROFILE%\.lineweb\auth.json，需要时手动删除"
  Write-Host ''
  return
}

if ($Rebuild -or -not (Test-Path -LiteralPath $exe)) {
  Write-Host '  正在构建 LineWebCLI.exe（首次构建需下载 Node 基础二进制）...'
  Push-Location $cliRoot
  try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "构建失败（退出码 $LASTEXITCODE）" }
  } finally {
    Pop-Location
  }
}
if (-not (Test-Path -LiteralPath $exe)) { throw "未找到构建产物：$exe" }

New-Item -ItemType Directory -Path $Dir -Force | Out-Null
try {
  Copy-Item -LiteralPath $exe -Destination $target -Force
} catch {
  throw "无法写入 $target，请先关闭正在运行的 lineweb 后重试。原始错误：$($_.Exception.Message)"
}

if (-not $NoPath) {
  $current = Get-UserPath
  $kept = @()
  if ($current) { $kept = @($current -split ';' | Where-Object { $_ -and (Normalize-PathEntry $_) -ne (Normalize-PathEntry $Dir) }) }
  [Environment]::SetEnvironmentVariable('Path', ((@($kept) + $Dir) -join ';'), 'User')
}

# 用「机器 PATH + 用户 PATH」重放当前会话，验证新终端能解析到 lineweb
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
$version = & $target version
if ($NoPath) {
  $resolved = $true
} else {
  $resolved = [bool](Get-Command lineweb -ErrorAction SilentlyContinue)
}

Write-Host ''
Write-Host "  已安装 lineweb $version"
Write-Host "  文件：$target"
if ($NoPath) {
  Write-Host "  PATH：未修改（-NoPath）"
} elseif ($resolved) {
  Write-Host "  PATH：已加入用户环境变量  $Dir"
} else {
  Write-Host "  PATH：已写入用户环境变量，但当前会话未能解析，请新开终端确认"
}
Write-Host ''
Write-Host '  下一步：新开一个终端，执行  lineweb login  登录（凭据保存到 %USERPROFILE%\.lineweb\auth.json）'
Write-Host "  当前终端立即可用：  `$env:Path += ';$Dir'"
Write-Host '  卸载：  powershell -ExecutionPolicy Bypass -File cli\scripts\install.ps1 -Uninstall'
Write-Host ''
