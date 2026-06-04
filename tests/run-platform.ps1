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
& (Join-Path $testsRoot 'platform\\orchestrator\\Start-TestSession.ps1') `
    -Profile $Profile `
    -SpotifySourcePath $SpotifySourcePath `
    -RemoteDebugPort $RemoteDebugPort `
        -StartupTimeoutSeconds $StartupTimeoutSeconds `
    -Online:$Online `
    -NoClientOffline:$NoClientOffline `
    -Probe:(-not $Online) `
    -OfflineMode:$OfflineMode `
    -OutputPath $sessionFile `
    -RepoRoot $repoRoot

$session = Get-Content -LiteralPath $sessionFile -Raw -Encoding UTF8 | ConvertFrom-Json
Write-Host "Session started. SpotifyPid=$($session.spotifyProcessId)"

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
}
