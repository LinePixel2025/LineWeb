param(
    [string]$Target = "servermaster"
)

$ErrorActionPreference = "Stop"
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
