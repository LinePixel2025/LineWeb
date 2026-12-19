param(
    [string]$Target = "servermaster",
    [switch]$CheckOnly
)

$ErrorActionPreference = "Stop"
$coreFiles = @(
    "assets.py",
    "routes.caddy"
)
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("lineweb-gateway-sync-" + [Guid]::NewGuid().ToString("N"))
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Get-NormalizedContent {
    param([string]$Path)
    return ([System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)).Replace("`r`n", "`n").Replace("`r", "`n")
}

New-Item -ItemType Directory -Path $tempRoot | Out-Null

try {
    foreach ($file in $coreFiles) {
        $snapshot = Join-Path $tempRoot $file
        $local = Join-Path $PSScriptRoot $file
        $remote = "${Target}:/etc/frp-panel/ecs-https/${file}"

        scp -q $remote $snapshot
        if ($LASTEXITCODE -ne 0) {
            throw "Unable to read production $file from $Target."
        }

        $remoteContent = Get-NormalizedContent $snapshot
        if (Test-Path -LiteralPath $local -PathType Leaf) {
            $localContent = Get-NormalizedContent $local
        } else {
            $localContent = $null
        }

        if ($null -ne $localContent -and $localContent -ceq $remoteContent) {
            Write-Output "Gateway core is synchronized: $file"
            continue
        }

        if ($CheckOnly) {
            throw "Production $file differs from the local repository. Run deploy/ecs-https/sync-gateway-core.ps1 and commit the synchronized file before deploying."
        }

        $pending = "${local}.sync-${PID}.tmp"
        [System.IO.File]::WriteAllText($pending, $remoteContent, $utf8NoBom)
        Move-Item -LiteralPath $pending -Destination $local -Force
        Write-Output "Synchronized production file to repository: $file"
    }
} finally {
    if (Test-Path -LiteralPath $tempRoot) {
        Remove-Item -LiteralPath $tempRoot -Recurse -Force
    }
}
