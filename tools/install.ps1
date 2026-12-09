# Builds House 3D and copies it into Home Assistant's /config/www/house3d (served as /local/house3d/).
#
#   .\tools\install.ps1 [-Force] <target>
#     a mounted folder:   .\tools\install.ps1 \\homeassistant.local\config\www\house3d
#     an SSH destination: .\tools\install.ps1 root@homeassistant.local:/config/www/house3d
#
# The target is only replaced when it is missing, empty, or looks like a previous install
# (index.html / .house3d). Anything else needs -Force. The previous copy is kept as <target>.old.
# Then refresh the dashboard:
#   $env:HASS_URL='http://homeassistant.local:8123'; $env:HASS_TOKEN='<token>'; python tools\setup_dashboard.py
param(
    [switch]$Force,
    [Parameter(Mandatory = $true, Position = 0)][string]$Target
)
$ErrorActionPreference = 'Stop'

function Refuse([string]$why) {
    Write-Host "Refusing to replace $Target : $why" -ForegroundColor Red
    Write-Host "Pass -Force if this really is the House 3D folder." -ForegroundColor Red
    exit 1
}

$isSsh = $Target -match '^[^\\/]+@[^:]+:'
if ($isSsh) {
    $hostPart, $dir = $Target -split ':', 2
    if (-not $Force) {
        ssh $hostPart "if [ -e '$dir' ]; then [ -d '$dir' ] || exit 3; [ -z `"`$(ls -A '$dir')`" ] || [ -f '$dir/index.html' ] || exit 4; fi"
        $code = $LASTEXITCODE
        if ($code -eq 3) { Refuse 'it exists and is not a directory' }
        if ($code -eq 4) { Refuse 'it is a non-empty directory without index.html' }
        if ($code -ne 0) { exit $code }
    }
} else {
    if (Test-Path $Target) {
        if (-not (Test-Path $Target -PathType Container)) { Refuse 'it exists and is not a directory' }
        $entries = @(Get-ChildItem -Force $Target)
        $installed = (Test-Path (Join-Path $Target 'index.html')) -or (Test-Path (Join-Path $Target '.house3d'))
        if ($entries.Count -gt 0 -and -not $installed -and -not $Force) {
            Refuse 'it is a non-empty directory without index.html'
        }
    }
}

Push-Location (Join-Path $PSScriptRoot '..\web')
try {
    npm ci --no-audit --no-fund
    npm run build

    # A build id that changes whenever panel.js changes; setup_dashboard.py puts it in the URL.
    $hash = (Get-FileHash 'dist\panel.js' -Algorithm SHA256).Hash.Substring(0, 12).ToLowerInvariant()
    Set-Content -NoNewline -Path 'dist\build.txt' -Value $hash

    if ($isSsh) {
        ssh $hostPart "rm -rf '$dir.new' && mkdir -p '$dir.new'"
        scp -rq dist/. "${hostPart}:$dir.new/"
        ssh $hostPart "rm -rf '$dir.old'; if [ -e '$dir' ]; then mv '$dir' '$dir.old'; fi; mv '$dir.new' '$dir'"
        Write-Host "Installed build $hash into $Target (previous kept as $dir.old)."
    } else {
        $new = "$Target.new"
        $old = "$Target.old"
        if (Test-Path $new) { Remove-Item -Recurse -Force $new }
        if (Test-Path $old) { Remove-Item -Recurse -Force $old }
        New-Item -ItemType Directory -Force $new | Out-Null
        Copy-Item -Recurse -Force dist\* $new
        if (Test-Path $Target) { Move-Item $Target $old }
        Move-Item $new $Target
        Write-Host "Installed build $hash into $Target (previous kept as $old)."
    }
    Write-Host "Now run tools\setup_dashboard.py to refresh the dashboard resource (build $hash)."
} finally { Pop-Location }
