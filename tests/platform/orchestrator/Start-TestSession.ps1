param(
    [string]$Profile = 'default',
    [string]$SpotifySourcePath = (Join-Path $env:APPDATA 'Spotify'),
    [int]$RemoteDebugPort = 9223,
    [int]$StartupTimeoutSeconds = 90,
    [switch]$Online,
    [switch]$NoClientOffline,
    [switch]$Probe,
    [switch]$OfflineMode,
    [switch]$NoStopExistingSpotify,
    [switch]$ForceRecreate,
    [string]$OutputPath = (Join-Path (Get-Location) 'tests/platform/artifacts/session.json'),
    [string]$RepoRoot = (Join-Path (Get-Location) '' )
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $RepoRoot -PathType Container)) {
    $RepoRoot = (Resolve-Path -LiteralPath $PSScriptRoot).Path
    $RepoRoot = Split-Path -Path $RepoRoot -Parent
}

$launcher = Join-Path $RepoRoot 'scripts\Start-SpotXLab-OneClick.ps1'
if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) {
    throw "Cannot find launcher script at: $launcher"
}

$workspaceProfile = Join-Path $RepoRoot "labs\spotx-lab\workspace\$Profile"
$workspaceSpotify = Join-Path $workspaceProfile 'spotify'

function Find-SpotXLabSpotifyProcess {
    param([string]$WorkspacePath)

    if (-not (Test-Path -LiteralPath $WorkspacePath -PathType Container)) {
        return $null
    }

    $resolvedWorkspace = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $WorkspacePath).Path).TrimEnd('\')
    $processes = Get-CimInstance Win32_Process -Filter "Name = 'Spotify.exe'" | Where-Object {
        $_.ExecutablePath -and $_.ExecutablePath.StartsWith($resolvedWorkspace, [System.StringComparison]::OrdinalIgnoreCase)
    }
    if (-not $processes) {
        return $null
    }

    return $processes | Select-Object -First 1
}

$launcherArgs = @(
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    $launcher,
    '-Profile',
    $Profile,
    '-SpotifySourcePath',
    $SpotifySourcePath,
    '-RemoteDebugPort',
    $RemoteDebugPort
)

if ($Probe) { $launcherArgs += '-Probe' }
if ($OfflineMode) { $launcherArgs += '-OfflineMode' }
if ($Online) { $launcherArgs += '-Online' }
if ($NoClientOffline) { $launcherArgs += '-NoClientOffline' }
if ($NoStopExistingSpotify) { $launcherArgs += '-NoStopExistingSpotify' }
if ($ForceRecreate) { $launcherArgs += '-ForceRecreate' }

if (-not (Test-Path -LiteralPath $workspaceSpotify -PathType Container)) {
    Write-Host "Preparing SpotX lab workspace for profile '$Profile'..."
} else {
    Write-Host "Reusing SpotX lab workspace for profile '$Profile'..."
}

$proc = Start-Process -FilePath 'powershell.exe' -ArgumentList $launcherArgs -WindowStyle Normal -PassThru
$startTime = Get-Date
$spotifyProcess = $null
$deadline = $startTime.AddSeconds($StartupTimeoutSeconds)

while (-not $spotifyProcess -and (Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
    $spotifyProcess = Find-SpotXLabSpotifyProcess -WorkspacePath $workspaceSpotify
}

if (-not $spotifyProcess) {
    throw "Spotify process did not start from lab workspace within ${StartupTimeoutSeconds}s."
}

$state = [pscustomobject]@{
    profile              = $Profile
    repoRoot             = $RepoRoot
    workspaceProfile     = $workspaceProfile
    workspaceSpotify     = $workspaceSpotify
    remoteDebugPort      = $RemoteDebugPort
    spotifyProcessId     = [int]$spotifyProcess.ProcessId
    launcherProcessId    = [int]$proc.Id
    startedAt            = (Get-Date).ToString('o')
    startupSeconds       = [int]([math]::Max(1, [int](New-TimeSpan -Start $startTime -End (Get-Date)).TotalSeconds))
}

if (-not (Test-Path -LiteralPath (Split-Path -Path $OutputPath -Parent) -PathType Container)) {
    New-Item -ItemType Directory -Path (Split-Path -Path $OutputPath -Parent) -Force | Out-Null
}

$state | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $OutputPath -Encoding UTF8
$state
