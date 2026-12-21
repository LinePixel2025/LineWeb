param(
    [string]$Target = "servermaster",
    [switch]$AllowCoreChanges
)

$ErrorActionPreference = "Stop"

# assets.py and routes.caddy evolve directly with production services. Never
# replace them with an older repository copy; require an explicit pre-deploy sync.
if ($AllowCoreChanges) {
    Write-Warning "Gateway core changes were explicitly allowed. Ensure assets.py and routes.caddy were synchronized and reviewed first."
} else {
    & (Join-Path $PSScriptRoot "sync-gateway-core.ps1") -Target $Target -CheckOnly
}

$manual = Join-Path $PSScriptRoot "manual"
node (Join-Path $PSScriptRoot "build-manual.mjs")
if ($LASTEXITCODE -ne 0) { throw "Manual build failed." }

$files = @(
    "assets.py",
    "portal.js",
    "portal.json",
    "portal.css",
    "routes.caddy",
    "sites.caddy",
    "install.sh",
    "lineweb-portal-assets.service"
)

ssh $Target "install -d -m 0700 /root/lineweb-https-release"
if ($LASTEXITCODE -ne 0) {
    throw "Unable to prepare the ECS staging directory."
}

scp "$manual/index.html" "$manual/llms.txt" "$manual/llms-full.txt" "${Target}:/root/lineweb-https-release/"
if ($LASTEXITCODE -ne 0) { throw "Manual upload failed." }

foreach ($file in $files) {
    $source = Join-Path $PSScriptRoot $file
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
        throw "Missing deployment file: $source"
    }
    scp $source "${Target}:/root/lineweb-https-release/"
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to upload $file."
    }
}

ssh $Target "bash /root/lineweb-https-release/install.sh"
if ($LASTEXITCODE -ne 0) {
    throw "Gateway activation failed. Review the backup path printed by the installer."
}
