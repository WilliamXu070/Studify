param(
    [string]$Flow = 'playlist-icon-smoke',
    [string]$Profile = 'default',
    [int]$RemoteDebugPort = 9223,
    [string]$SpotifySourcePath = (Join-Path $env:APPDATA 'Spotify'),
    [switch]$NoStopSession,
    [int]$StartupTimeoutSeconds = 90,
    [switch]$OfflineMode,
    [switch]$Online,
    [switch]$NoClientOffline,
    [switch]$NetworkBlock,
    [switch]$StudifyHelper,
    [switch]$DisableOfflineHome,
    [switch]$DisableOfflinePlaylists,
    [ValidateSet('', 'online', 'offline')]
    [string]$StudifyInitialMode = '',
    [string]$ArtifactsDir
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Path (Get-Location).Path -Parent
$ifRootCandidate = Join-Path $PSScriptRoot '..'
if (Test-Path -LiteralPath $ifRootCandidate -PathType Container) {
    $repoRoot = (Resolve-Path -LiteralPath $ifRootCandidate).Path
}
$testsRoot = Join-Path $repoRoot 'tests'

$runId = Get-Date -Format 'yyyyMMdd_HHmmss'
$artifactsDir = if ($ArtifactsDir) { $ArtifactsDir } else { Join-Path $testsRoot "platform\\artifacts\\$runId" }
New-Item -ItemType Directory -Path $artifactsDir -Force | Out-Null

function Test-StudifyMediaServer {
    try {
        $response = Invoke-WebRequest -Uri 'http://127.0.0.1:43879/health' -UseBasicParsing -TimeoutSec 1
        return $response.StatusCode -ge 200 -and $response.StatusCode -lt 300
    }
    catch {
        return $false
    }
}

$mediaServerProcess = $null
if ($StudifyHelper -and -not (Test-StudifyMediaServer)) {
    $mediaRoot = 'C:\Users\William\Desktop\Spotify'
    $mediaServerScript = Join-Path $repoRoot 'scripts\Start-StudifyLocalMediaServer.ps1'
    if ((Test-Path -LiteralPath $mediaRoot -PathType Container) -and (Test-Path -LiteralPath $mediaServerScript -PathType Leaf)) {
        $mediaStdout = Join-Path $artifactsDir 'media-server.stdout.log'
        $mediaStderr = Join-Path $artifactsDir 'media-server.stderr.log'
        $mediaServerProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList @(
            '-NoProfile',
            '-ExecutionPolicy', 'Bypass',
            '-File', $mediaServerScript,
            '-RootPath', $mediaRoot,
            '-Port', '43879'
        ) -WindowStyle Hidden -PassThru -RedirectStandardOutput $mediaStdout -RedirectStandardError $mediaStderr
        Start-Sleep -Milliseconds 500
    }
}

$sessionFile = Join-Path $artifactsDir 'session.json'
$flowPath = Join-Path $testsRoot "platform\\flows\\$Flow.json"
$selectorMapPath = Join-Path $testsRoot 'platform\\maps\\spotify-selectors.json'

if (-not (Test-Path -LiteralPath $flowPath -PathType Leaf)) {
    throw "Flow file not found: $flowPath"
}
if (-not (Test-Path -LiteralPath $selectorMapPath -PathType Leaf)) {
    throw "Selector map not found: $selectorMapPath"
}

Write-Host "Starting SpotX lab session..."
$effectiveNoClientOffline = $NoClientOffline
if ($OfflineMode -and -not $Online -and -not $NetworkBlock) {
    $effectiveNoClientOffline = $true
    Write-Host "Offline UI mode requested without -NetworkBlock; network isolation is disabled for non-admin test launch."
}
& (Join-Path $testsRoot 'platform\\orchestrator\\Start-TestSession.ps1') `
    -Profile $Profile `
    -SpotifySourcePath $SpotifySourcePath `
    -RemoteDebugPort $RemoteDebugPort `
        -StartupTimeoutSeconds $StartupTimeoutSeconds `
    -Online:$Online `
    -NoClientOffline:$effectiveNoClientOffline `
    -StudifyHelper:$StudifyHelper `
    -DisableOfflineHome:$DisableOfflineHome `
    -DisableOfflinePlaylists:$DisableOfflinePlaylists `
    -StudifyInitialMode $StudifyInitialMode `
    -Probe:(-not $Online) `
    -OfflineMode:$OfflineMode `
    -OutputPath $sessionFile `
    -RepoRoot $repoRoot

$session = Get-Content -LiteralPath $sessionFile -Raw -Encoding UTF8 | ConvertFrom-Json
Write-Host "Session started. SpotifyPid=$($session.spotifyProcessId) RemoteDebugPort=$($session.remoteDebugPort) RemoteDebugReady=$($session.remoteDebugReady)"

try {
    Write-Host "Running flow: $Flow"
    & (Join-Path $testsRoot 'platform\\runner\\Execute-Flow.ps1') `
        -FlowPath $flowPath `
        -SelectorMapPath $selectorMapPath `
        -RemoteDebugPort $RemoteDebugPort `
        -ArtifactsDir $artifactsDir
    Write-Host "Flow completed. Artifacts: $artifactsDir"
}
finally {
    if (-not $NoStopSession) {
        Write-Host "Stopping session..."
        & (Join-Path $testsRoot 'platform\\orchestrator\\Stop-TestSession.ps1') `
            -WorkspacePath (Split-Path -Path $session.workspaceProfile -Parent) `
            -ProcessId $session.spotifyProcessId
    }
    else {
        Write-Host "Session kept running by request. Artifacts: $artifactsDir"
    }
    if ($mediaServerProcess -and -not $mediaServerProcess.HasExited) {
        Stop-Process -Id $mediaServerProcess.Id -Force -ErrorAction SilentlyContinue
    }
}
