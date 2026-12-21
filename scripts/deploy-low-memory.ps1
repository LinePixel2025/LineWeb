[CmdletBinding()]
param([switch]$Deploy)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$targetHost = 'servermaster'
$sshFlags = @('-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=10')
$remoteScript = Get-Content -Raw -Encoding UTF8 scripts/deploy.sh

function Assert-CommandSuccess([string]$Step) {
    if ($LASTEXITCODE -ne 0) { throw "$Step failed (exit $LASTEXITCODE)" }
}

function Invoke-ReleaseStep([string]$Arguments) {
    $remoteScript | ssh @sshFlags $targetHost "tr -d '\r' | bash -s -- $Arguments"
    Assert-CommandSuccess 'Remote release step'
}

Invoke-ReleaseStep 'check'
if (-not $Deploy) {
    Write-Output 'Preflight passed. No changes made. Use -Deploy to publish a clean commit.'
    return
}

$revision = git rev-parse --verify HEAD
Assert-CommandSuccess 'Resolve HEAD'
if ($revision -notmatch '^[0-9a-f]{40}$') { throw 'Unexpected commit ID' }
function Assert-ReleaseSource {
    $changes = git status --porcelain --untracked-files=normal
    Assert-CommandSuccess 'Check source'
    if ($changes -or (git rev-parse HEAD) -ne $revision) { throw 'Commit changes and retry from a clean working tree.' }
}
Assert-ReleaseSource
$remote = git remote get-url --push deploy
Assert-CommandSuccess 'Resolve deployment remote'
if ($remote -ne 'ssh://root@120.24.223.65/root/lineweb-deploy.git') { throw 'Unexpected deploy remote' }

Push-Location client
try {
    npm.cmd test
    Assert-CommandSuccess 'Client tests'
    npm.cmd run build
    Assert-CommandSuccess 'Client build'
} finally { Pop-Location }
Push-Location server
try {
    npx.cmd --no-install tsc --noEmit
    Assert-CommandSuccess 'Server typecheck'
} finally { Pop-Location }
Assert-ReleaseSource
$archive = Join-Path ([IO.Path]::GetTempPath()) ("lineweb-" + [guid]::NewGuid().ToString('N') + ".tar.gz")
try {
    tar.exe -czf $archive -C client/dist .
    Assert-CommandSuccess 'Package client'
    $hash = (Get-FileHash -Algorithm SHA256 $archive).Hash.ToLowerInvariant()
    $indexHash = (Get-FileHash -Algorithm SHA256 client/dist/index.html).Hash.ToLowerInvariant()
    git push deploy "${revision}:refs/heads/master"
    Assert-CommandSuccess 'Fast-forward deployment repository'
    $stage = ssh @sshFlags $targetHost 'mktemp -d /root/lineweb-stage.XXXXXXXX'
    Assert-CommandSuccess 'Create staging directory'
    if ($stage -cnotmatch '^/root/lineweb-stage\.[A-Za-z0-9]{8}$') { throw 'Unexpected staging path' }
    scp @sshFlags -q $archive "${targetHost}:$stage/client.tar.gz"
    Assert-CommandSuccess 'Upload bundle'
    Invoke-ReleaseStep "publish $revision $stage $hash $indexHash"
} finally {
    if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive }
}
