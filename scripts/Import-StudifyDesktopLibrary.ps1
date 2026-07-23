param(
    [string]$Profile = 'default',
    [string]$LocalMediaRoot = $env:STUDIFY_LOCAL_MEDIA_ROOT,
    [string]$DownloadHandleBaseUrl = 'http://[::1]:8000',
    [switch]$Force,
    [int]$TimeoutSeconds = 900
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$expectedCacheRoot = [System.IO.Path]::GetFullPath(
    (Join-Path $repoRoot "labs\spotx-lab\state\$Profile\studify-download-cache")
)
$resolvedMediaRoot = if ($LocalMediaRoot) {
    [System.IO.Path]::GetFullPath($LocalMediaRoot)
}
else {
    [System.IO.Path]::GetFullPath(
        (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Spotify')
    )
}

if (-not (Test-Path -LiteralPath $resolvedMediaRoot -PathType Container)) {
    throw "Desktop media root not found: $resolvedMediaRoot"
}

$healthUri = "$($DownloadHandleBaseUrl.TrimEnd('/'))/health"
try {
    $health = Invoke-RestMethod -Uri $healthUri -Method Get -TimeoutSec 5 -ErrorAction Stop
}
catch {
    throw "Studify download service is not ready at $healthUri. Start the prepared lab first with: powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Start-SpotXLab-Dev.ps1 -Profile $Profile -RemoteDebugPort 9223"
}

if ($health.cacheRoot) {
    $actualCacheRoot = [System.IO.Path]::GetFullPath([string]$health.cacheRoot)
    if ($actualCacheRoot.TrimEnd('\') -ine $expectedCacheRoot.TrimEnd('\')) {
        throw "The running download service belongs to a different profile cache. Expected '$expectedCacheRoot', got '$actualCacheRoot'. Restart the lab for profile '$Profile'."
    }
}
if ($health.localMediaRoot) {
    $actualMediaRoot = [System.IO.Path]::GetFullPath([string]$health.localMediaRoot)
    if ($actualMediaRoot.TrimEnd('\') -ine $resolvedMediaRoot.TrimEnd('\')) {
        throw "The running download service is configured for a different media root. Expected '$resolvedMediaRoot', got '$actualMediaRoot'. Restart the lab with -LocalMediaRoot '$resolvedMediaRoot'."
    }
}

$request = [ordered]@{
    rootPath = $resolvedMediaRoot
    force = [bool]$Force
}
$importUri = "$($DownloadHandleBaseUrl.TrimEnd('/'))/cache/import-legacy"
Write-Host "Importing existing Desktop media into schema v3..."
Write-Host "Profile: $Profile"
Write-Host "Media root: $resolvedMediaRoot"
Write-Host "Cache root: $expectedCacheRoot"

$result = Invoke-RestMethod `
    -Uri $importUri `
    -Method Post `
    -ContentType 'application/json' `
    -Body ($request | ConvertTo-Json -Depth 5) `
    -TimeoutSec $TimeoutSeconds `
    -ErrorAction Stop

if (-not $result.ok) {
    throw "Desktop media import failed: $($result | ConvertTo-Json -Depth 10 -Compress)"
}

$result | ConvertTo-Json -Depth 10
