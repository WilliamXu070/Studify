[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')]
    [string]$Profile = 'soulseek-first-run'
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$stateBase = [System.IO.Path]::GetFullPath((Join-Path $repoRoot 'labs\spotx-lab\state'))
$profileStateRoot = [System.IO.Path]::GetFullPath((Join-Path $stateBase $Profile))
$cacheRoot = Join-Path $profileStateRoot 'studify-download-cache'
$mediaRoot = [System.IO.Path]::GetFullPath((Join-Path $env:USERPROFILE 'Desktop\Studify-Soulseek-Canary'))
$backupBase = [System.IO.Path]::GetFullPath((Join-Path $env:USERPROFILE 'Downloads\Studify-Quarantine'))

if (-not $profileStateRoot.StartsWith($stateBase + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to reset a profile outside the isolated Studify state root."
}

$expectedMediaRoot = [System.IO.Path]::GetFullPath((Join-Path $env:USERPROFILE 'Desktop\Studify-Soulseek-Canary'))
if (-not $mediaRoot.Equals($expectedMediaRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to reset an unexpected media root."
}

$testPorts = @(8000, 43879, 43880, 9223)
$listeners = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $testPorts -contains [int]$_.LocalPort })
$sldlProcesses = @(Get-Process -Name 'sldl' -ErrorAction SilentlyContinue)
if ($listeners.Count -gt 0 -or $sldlProcesses.Count -gt 0) {
    throw "Stop the isolated Studify services and sldl before resetting the canary state."
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupRoot = Join-Path $backupBase ("soulseek-canary-state-{0}" -f $stamp)
$moved = [System.Collections.Generic.List[string]]::new()

function Test-DirectoryHasContent {
    param([Parameter(Mandatory = $true)][string]$Path)
    return (Test-Path -LiteralPath $Path -PathType Container) -and
        $null -ne (Get-ChildItem -LiteralPath $Path -Force -ErrorAction Stop | Select-Object -First 1)
}

$hasCacheState = Test-DirectoryHasContent -Path $cacheRoot
$hasMediaState = Test-DirectoryHasContent -Path $mediaRoot
if ($hasCacheState -or $hasMediaState) {
    if ($PSCmdlet.ShouldProcess($backupRoot, 'Quarantine isolated Soulseek canary state')) {
        New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
        if ($hasCacheState) {
            Move-Item -LiteralPath $cacheRoot -Destination (Join-Path $backupRoot 'studify-download-cache')
            $moved.Add($cacheRoot)
        }
        if ($hasMediaState) {
            Move-Item -LiteralPath $mediaRoot -Destination (Join-Path $backupRoot 'media')
            $moved.Add($mediaRoot)
        }
    }
}

foreach ($path in @(
    $cacheRoot,
    (Join-Path $cacheRoot 'audio'),
    (Join-Path $cacheRoot 'logs'),
    (Join-Path $cacheRoot 'service-logs'),
    (Join-Path $cacheRoot 'sldl-home'),
    (Join-Path $cacheRoot 'tmp'),
    $mediaRoot
)) {
    New-Item -ItemType Directory -Path $path -Force | Out-Null
}

$cacheFiles = @(Get-ChildItem -LiteralPath $cacheRoot -File -Recurse -ErrorAction Stop |
    Where-Object { $_.Extension -in @('.json', '.mp3', '.m4a', '.flac', '.ogg', '.opus', '.wav') })
$mediaFiles = @(Get-ChildItem -LiteralPath $mediaRoot -File -Recurse -ErrorAction Stop)
if ($cacheFiles.Count -ne 0 -or $mediaFiles.Count -ne 0) {
    throw "The isolated canary did not reset to an empty download state."
}

[ordered]@{
    ok = $true
    profile = $Profile
    cacheRoot = $cacheRoot
    mediaRoot = $mediaRoot
    backupRoot = if ($moved.Count -gt 0) { $backupRoot } else { '' }
    movedRoots = @($moved)
    cacheMediaFileCount = $cacheFiles.Count
    localMediaFileCount = $mediaFiles.Count
    toolPreserved = $true
    identityPreserved = $true
    legacyQuarantinePreserved = $true
} | ConvertTo-Json -Depth 4
