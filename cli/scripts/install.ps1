<#
.SYNOPSIS
  安装 / 卸载 LineWeb Dev CLI，使 lineweb 可以在任意终端直接调用。

.DESCRIPTION
  把 lineweb.exe 安装到用户目录并写入用户 PATH；另外在「当前会话 PATH 里已经存在的用户目录」
  中放一个 lineweb.cmd 转发，使已经打开的终端无需重启即可使用。不需要管理员权限，不改系统级 PATH。
  登录凭据（%USERPROFILE%\.lineweb\auth.json）不受影响。

  既可在仓库内使用（npm run install:cli，缺 exe 时自动构建），
  也可随安装包分发（与 lineweb.exe 放在同一目录）。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File cli\scripts\install.ps1
  powershell -ExecutionPolicy Bypass -File cli\scripts\install.ps1 -Rebuild
  powershell -ExecutionPolicy Bypass -File cli\scripts\install.ps1 -Uninstall
#>
[CmdletBinding()]
param(
  # 安装目录，默认 %LOCALAPPDATA%\LineWeb\bin
  [string]$Dir = (Join-Path $env:LOCALAPPDATA 'LineWeb\bin'),
  # 仓库内使用时强制重新构建 exe
  [switch]$Rebuild,
  # 卸载：删除 lineweb.exe、PATH 条目与转发文件
  [switch]$Uninstall,
  # 只复制文件，不改用户 PATH（调试用）
  [switch]$NoPath,
  # 不创建 lineweb.cmd 转发
  [switch]$NoShim,
  # 手动指定转发目录（默认自动挑选当前 PATH 中已有的用户目录）
  [string[]]$ShimDir
)

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$cliRoot = Split-Path -Parent $here
$packaged = Join-Path $here 'lineweb.exe'
$built = Join-Path $cliRoot 'dist\LineWebCLI.exe'
$target = Join-Path $Dir 'lineweb.exe'
$shimList = Join-Path $Dir 'shims.txt'
$shimMarker = 'rem lineweb shim (installed by LineWeb Dev CLI)'

function Normalize-PathEntry([string]$entry) {
  if ($entry) { $entry.Trim().TrimEnd('\') } else { '' }
}

function Get-UserPath {
  [Environment]::GetEnvironmentVariable('Path', 'User')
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

# 当前会话 PATH 中已经存在、且用户可写的常见目录
function Get-ShimCandidates {
  $session = @($env:Path -split ';' | Where-Object { $_ } | ForEach-Object { Normalize-PathEntry $_ })
  $known = @(
    (Join-Path $env:USERPROFILE '.local\bin'),
    (Join-Path $env:APPDATA 'npm'),
    (Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps')
  )
  foreach ($dir in $known) {
    $normalized = Normalize-PathEntry $dir
    if ((Test-Path -LiteralPath $normalized) -and ($session -contains $normalized)) { $normalized }
  }
}

function Write-Shim([string]$dir) {
  $path = Join-Path $dir 'lineweb.cmd'
  $content = "@echo off`r`n$shimMarker`r`n`"$target`" %*`r`n"
  [System.IO.File]::WriteAllText($path, $content, [System.Text.UTF8Encoding]::new($false))
  $path
}

function Remove-Shim([string]$path) {
  $normalized = Normalize-PathEntry $path
  if (-not $normalized -or -not (Test-Path -LiteralPath $normalized)) { return $false }
  $lines = @(Get-Content -LiteralPath $normalized -TotalCount 2)
  if ($lines.Count -lt 2 -or $lines[1] -ne $shimMarker) { return $false }
  Remove-Item -LiteralPath $normalized -Force
  return $true
}

if ($Uninstall) {
  $removed = $false
  if (Test-Path -LiteralPath $target) {
    Remove-Item -LiteralPath $target -Force
    $removed = $true
  }
  $pathChanged = Remove-FromUserPath
  $shimsRemoved = @()
  $recorded = @()
  if (Test-Path -LiteralPath $shimList) {
    $recorded = @(Get-Content -LiteralPath $shimList)
    Remove-Item -LiteralPath $shimList -Force
  }
  if ($ShimDir) { $recorded += $ShimDir }
  foreach ($entry in $recorded) {
    if (Remove-Shim $entry) { $shimsRemoved += (Normalize-PathEntry $entry) }
  }
  if ((Test-Path -LiteralPath $Dir) -and -not (Get-ChildItem -LiteralPath $Dir -Force)) {
    Remove-Item -LiteralPath $Dir -Force
  }
  Write-Host ''
  Write-Host '  已卸载 lineweb'
  Write-Host "  文件：$(if ($removed) { '已删除' } else { '未找到' })  $target"
  Write-Host "  PATH：$(if ($pathChanged) { '已移除条目' } else { '无条目' })  $Dir"
  Write-Host "  转发：$(if ($shimsRemoved.Count) { $shimsRemoved -join '；' } else { '无' })"
  Write-Host '  登录凭据保留在 %USERPROFILE%\.lineweb\auth.json，需要时手动删除'
  Write-Host ''
  return
}

$exe = $null
if (Test-Path -LiteralPath $packaged) { $exe = $packaged }
elseif (Test-Path -LiteralPath $built) { $exe = $built }

if (($Rebuild -or -not $exe) -and (Test-Path -LiteralPath (Join-Path $cliRoot 'scripts\build.mjs'))) {
  Write-Host '  正在构建 LineWebCLI.exe（首次构建需下载 Node 基础二进制）...'
  Push-Location $cliRoot
  try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "构建失败（退出码 $LASTEXITCODE）" }
  } finally {
    Pop-Location
  }
  $exe = $built
}
if (-not $exe -or -not (Test-Path -LiteralPath $exe)) { throw "未找到 lineweb.exe 或构建产物：$built" }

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

$shims = @()
if (-not $NoShim) {
  $dirs = @()
  if ($ShimDir) { $dirs = @($ShimDir | ForEach-Object { Normalize-PathEntry $_ } | Where-Object { $_ }) }
  else { $dirs = @(Get-ShimCandidates) }
  foreach ($shimTarget in $dirs) {
    if (-not (Test-Path -LiteralPath $shimTarget)) {
      if (-not $ShimDir) { continue }
      New-Item -ItemType Directory -Path $shimTarget -Force | Out-Null
    }
    try { $shims += Write-Shim $shimTarget }
    catch { Write-Host "  跳过转发目录 $shimTarget：$($_.Exception.Message)" }
  }
  if ($shims.Count) { [System.IO.File]::WriteAllLines($shimList, $shims) }
}

# 当前会话能否直接解析（靠转发）；重放 PATH 后新终端能否解析
$sessionOk = [bool](Get-Command lineweb -ErrorAction SilentlyContinue)
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
$futureOk = [bool](Get-Command lineweb -ErrorAction SilentlyContinue)
$version = & $target version

Write-Host ''
Write-Host "  已安装 lineweb $version"
Write-Host "  文件：$target"
if ($NoPath) { Write-Host '  PATH：未修改（-NoPath）' }
else { Write-Host "  PATH：已加入用户环境变量  $Dir" }
if ($shims.Count) { Write-Host "  转发：$($shims -join '；')" }
else { Write-Host '  转发：未创建' }
Write-Host "  当前终端：$(if ($sessionOk) { '可直接使用 lineweb' } else { '需刷新 PATH 或新开终端' })"
Write-Host "  新开终端：$(if ($futureOk) { '可直接使用 lineweb' } else { '未解析到，请检查 PATH' })"
Write-Host ''
Write-Host '  下一步：执行  lineweb login  登录（凭据保存到 %USERPROFILE%\.lineweb\auth.json）'
Write-Host "  当前终端刷新 PATH：  `$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"
Write-Host '  卸载：  powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall'
Write-Host ''
