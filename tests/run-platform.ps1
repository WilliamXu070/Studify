param(
    [string]$Flow = 'studify-smoke-online-ready',
    [string]$Profile = 'default',
    [int]$RemoteDebugPort = 9223,
    [string]$SpotifySourcePath = (Join-Path $env:APPDATA 'Spotify'),
    [string]$LocalMediaRoot = $env:STUDIFY_LOCAL_MEDIA_ROOT,
    [switch]$Attach,
    [switch]$StopAttachedSession,
    [switch]$NoStopSession,
    [int]$StartupTimeoutSeconds = 90,
    [switch]$OfflineMode,
    [switch]$Online,
    [switch]$NoClientOffline,
    [switch]$NetworkBlock,
    [switch]$StudifyHelper,
    [switch]$DisableOfflineHome,
    [switch]$DisableOfflinePlaylists,
    [switch]$ForceRecreate,
    [ValidateSet('', 'online', 'offline')]
    [string]$StudifyInitialMode = '',
    [ValidateSet('PreserveRemote', 'RequireLocal', 'TransferLocal', 'NativeIsolation')]
    [string]$ConnectPolicy = 'PreserveRemote',
    [ValidateSet('None', 'Virtual')]
    [string]$ConnectHarness = 'None',
    [string]$ArtifactsDir,
    [string]$SuiteContext = ''
)

$ErrorActionPreference = 'Stop'

if ($Attach) {
    if ($ForceRecreate -or $OfflineMode -or $NetworkBlock) {
        throw '-Attach cannot be combined with -ForceRecreate, -OfflineMode, or -NetworkBlock. Attached flows always reset the existing renderer to online first.'
    }
    $Online = $true
    $StudifyHelper = $true
    $StudifyInitialMode = 'online'
}

$repoRoot = Split-Path -Path (Get-Location).Path -Parent
$ifRootCandidate = Join-Path $PSScriptRoot '..'
if (Test-Path -LiteralPath $ifRootCandidate -PathType Container) {
    $repoRoot = (Resolve-Path -LiteralPath $ifRootCandidate).Path
}
$testsRoot = Join-Path $repoRoot 'tests'

$runId = Get-Date -Format 'yyyyMMdd_HHmmss'
$runnerSessionId = [guid]::NewGuid().ToString('N')
$connectNonce = [guid]::NewGuid().ToString('N')
$artifactsDir = if ($ArtifactsDir) { $ArtifactsDir } else { Join-Path $testsRoot "platform\\artifacts\\$runId" }
New-Item -ItemType Directory -Path $artifactsDir -Force | Out-Null

$flowPath = Join-Path $testsRoot "platform\\flows\\$Flow.json"
$profilePath = Join-Path $repoRoot "labs\\spotx-lab\\profiles\\$Profile.json"
$selectorMapPath = Join-Path $testsRoot 'platform\\maps\\spotify-selectors.json'
$resolvedFlowPath = Join-Path $artifactsDir 'resolved-flow.json'
$aliasResolverPath = Join-Path $testsRoot 'platform\\runner\\Resolve-FlowAliases.ps1'

if (-not (Test-Path -LiteralPath $selectorMapPath -PathType Leaf)) {
    throw "Selector map not found: $selectorMapPath"
}
if (-not (Test-Path -LiteralPath $aliasResolverPath -PathType Leaf)) {
    throw "Flow alias resolver not found: $aliasResolverPath"
}

. $aliasResolverPath
$aliasResolution = Resolve-StudifyFlowAliases -FlowPath $flowPath -ProfilePath $profilePath -OutputPath $resolvedFlowPath
$aliasResolution.aliases | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath (Join-Path $artifactsDir 'resolved-aliases.json') -Encoding UTF8

$workspaceSpotifyPath = Join-Path $repoRoot "labs\\spotx-lab\\workspace\\$Profile\\spotify"
$workspaceExistedBeforeLaunch = Test-Path -LiteralPath $workspaceSpotifyPath -PathType Container
$mediaRoot = if ($LocalMediaRoot) {
    [System.IO.Path]::GetFullPath($LocalMediaRoot)
}
else {
    Join-Path ([Environment]::GetFolderPath('Desktop')) 'Spotify'
}
$mediaCacheRoot = Join-Path $repoRoot "labs\spotx-lab\state\$Profile\studify-download-cache"

function Test-StudifyMediaServer {
    try {
        $response = Invoke-WebRequest -Uri 'http://127.0.0.1:43879/health' -UseBasicParsing -TimeoutSec 1
        if ($response.StatusCode -lt 200 -or $response.StatusCode -ge 300) {
            return $false
        }
        $health = $response.Content | ConvertFrom-Json
        if (-not $health.cacheRoot -or -not $health.localMediaRoot) {
            return $false
        }
        if ([System.IO.Path]::GetFullPath([string]$health.cacheRoot).TrimEnd('\') -ine [System.IO.Path]::GetFullPath($mediaCacheRoot).TrimEnd('\')) {
            return $false
        }
        if ([System.IO.Path]::GetFullPath([string]$health.localMediaRoot).TrimEnd('\') -ine [System.IO.Path]::GetFullPath($mediaRoot).TrimEnd('\')) {
            return $false
        }
        try {
            Invoke-WebRequest -Uri 'http://127.0.0.1:43879/studify/download-job?id=__probe__' -UseBasicParsing -TimeoutSec 1 -ErrorAction Stop | Out-Null
            return $true
        }
        catch {
            $statusCode = $_.Exception.Response.StatusCode.value__
            $body = ''
            if ($_.ErrorDetails -and $_.ErrorDetails.Message) {
                $body = [string]$_.ErrorDetails.Message
            }
            return $statusCode -eq 404 -and $body -like '*Unknown download job*'
        }
    }
    catch {
        return $false
    }
}

function Stop-StaleStudifyMediaServer {
    $listeners = @(netstat -ano | Select-String -Pattern ':43879\s+.*LISTENING\s+(\d+)')
    foreach ($listener in $listeners) {
        $match = [regex]::Match([string]$listener, 'LISTENING\s+(\d+)')
        if ($match.Success) {
            Stop-Process -Id ([int]$match.Groups[1].Value) -Force -ErrorAction SilentlyContinue
        }
    }
}

$mediaServerProcess = $null
if ($StudifyHelper -and -not (Test-StudifyMediaServer)) {
    Stop-StaleStudifyMediaServer
    $mediaServerScript = Join-Path $repoRoot 'scripts\Start-StudifyLocalMediaServer.ps1'
    if ((Test-Path -LiteralPath $mediaRoot -PathType Container) -and (Test-Path -LiteralPath $mediaServerScript -PathType Leaf)) {
        if (-not (Test-Path -LiteralPath $mediaCacheRoot -PathType Container)) {
            New-Item -ItemType Directory -Path $mediaCacheRoot -Force | Out-Null
        }
        $mediaStdout = Join-Path $artifactsDir 'media-server.stdout.log'
        $mediaStderr = Join-Path $artifactsDir 'media-server.stderr.log'
        $mediaServerProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList @(
            '-NoProfile',
            '-ExecutionPolicy', 'Bypass',
            '-File', $mediaServerScript,
            '-RootPath', $mediaRoot,
            '-Port', '43879',
            '-CacheRootPath', $mediaCacheRoot,
            '-RepoRootPath', $repoRoot
        ) -WindowStyle Hidden -PassThru -RedirectStandardOutput $mediaStdout -RedirectStandardError $mediaStderr
        Start-Sleep -Milliseconds 500
    }
}

$windowsMediaBridgeProcess = $null
$resolvedFlowSource = Get-Content -LiteralPath $resolvedFlowPath -Raw -Encoding UTF8
$requiresWindowsMediaBridge = $resolvedFlowSource -match '"bridgeCommand"\s*:\s*true'
if (-not $requiresWindowsMediaBridge -and $resolvedFlowSource -match '"type"\s*:\s*"windowsMediaSession"') {
    # Native Local Files acceptance must observe Spotify's own Windows media
    # session. A bridge left by a legacy flow would otherwise become the
    # Windows "current" session and mask the real Spotify transport.
    Get-Process -Name 'StudifyWindowsMediaBridge' -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and $_.Path.StartsWith((Join-Path $repoRoot 'scripts\StudifyWindowsMediaBridge'), [System.StringComparison]::OrdinalIgnoreCase) } |
        Stop-Process -Force -ErrorAction SilentlyContinue
}
if ($requiresWindowsMediaBridge) {
    $bridgeScript = Join-Path $repoRoot 'scripts\Start-StudifyWindowsMediaBridge.ps1'
    if (-not (Test-Path -LiteralPath $bridgeScript -PathType Leaf)) {
        throw "Windows media bridge launcher not found: $bridgeScript"
    }
    $bridgeListener = netstat -ano | Select-String -Pattern ':43880\s+.*LISTENING\s+(\d+)' | Select-Object -First 1
    if (-not $bridgeListener) {
        $bridgeStdout = Join-Path $artifactsDir 'windows-media-bridge.stdout.log'
        $bridgeStderr = Join-Path $artifactsDir 'windows-media-bridge.stderr.log'
        $windowsMediaBridgeProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList @(
            '-NoProfile',
            '-ExecutionPolicy', 'Bypass',
            '-File', $bridgeScript,
            '-HostName', '127.0.0.1',
            '-Port', '43880'
        ) -WindowStyle Hidden -PassThru -RedirectStandardOutput $bridgeStdout -RedirectStandardError $bridgeStderr
    }
    $bridgeReady = $false
    $bridgeDeadline = (Get-Date).AddSeconds(20)
    do {
        try {
            $response = Invoke-WebRequest -Uri 'http://127.0.0.1:43880/health' -UseBasicParsing -TimeoutSec 1
            $bridgeReady = $response.StatusCode -ge 200 -and $response.StatusCode -lt 300
        }
        catch {}
        if (-not $bridgeReady) { Start-Sleep -Milliseconds 250 }
    } while (-not $bridgeReady -and (Get-Date) -lt $bridgeDeadline)
    if (-not $bridgeReady) {
        throw "Windows media bridge did not become ready on port 43880."
    }
}

$sessionFile = Join-Path $artifactsDir 'session.json'

Write-Host ($(if ($Attach) { 'Attaching to SpotX lab session...' } else { 'Starting SpotX lab session...' }))
$effectiveNoClientOffline = $NoClientOffline
if ($OfflineMode -and -not $Online -and -not $NetworkBlock) {
    $effectiveNoClientOffline = $true
    Write-Host "Offline UI mode requested without -NetworkBlock; network isolation is disabled for non-admin test launch."
}
if ($Attach) {
    & (Join-Path $testsRoot 'platform\\orchestrator\\Attach-TestSession.ps1') `
        -Profile $Profile `
        -RemoteDebugPort $RemoteDebugPort `
        -StartupTimeoutSeconds ([Math]::Min($StartupTimeoutSeconds, 45)) `
        -OutputPath $sessionFile `
        -RepoRoot $repoRoot
}
else {
    & (Join-Path $testsRoot 'platform\\orchestrator\\Start-TestSession.ps1') `
        -Profile $Profile `
        -SpotifySourcePath $SpotifySourcePath `
        -LocalMediaRoot $mediaRoot `
        -RemoteDebugPort $RemoteDebugPort `
        -StartupTimeoutSeconds $StartupTimeoutSeconds `
        -Online:$Online `
        -NoClientOffline:$effectiveNoClientOffline `
        -StudifyHelper:$StudifyHelper `
        -DisableOfflineHome:$DisableOfflineHome `
        -DisableOfflinePlaylists:$DisableOfflinePlaylists `
        -ForceRecreate:$ForceRecreate `
        -StudifyInitialMode $StudifyInitialMode `
        -Probe:(-not $Online) `
        -OfflineMode:$OfflineMode `
        -OutputPath $sessionFile `
        -RepoRoot $repoRoot
}

$session = Get-Content -LiteralPath $sessionFile -Raw -Encoding UTF8 | ConvertFrom-Json
Write-Host "Session started. SpotifyPid=$($session.spotifyProcessId) RemoteDebugPort=$($session.remoteDebugPort) RemoteDebugReady=$($session.remoteDebugReady)"

try {
    $gitCommit = [string](& git -C $repoRoot rev-parse HEAD 2>$null | Select-Object -First 1)
    $gitDirty = @(& git -C $repoRoot status --porcelain --untracked-files=normal 2>$null).Count -gt 0
    $spotXBaseCommit = if ($env:SPOTX_UPSTREAM_REF) {
        [string]$env:SPOTX_UPSTREAM_REF
    }
    else {
        '3284673df69e276c5c0ee90bb1cc9185cecb9ad4'
    }
    $spotifyExe = Get-ChildItem -LiteralPath $session.workspaceSpotify -Filter 'Spotify.exe' -File -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    $spotifyVersion = if ($spotifyExe) { [string]$spotifyExe.VersionInfo.FileVersion } else { '' }
    $runMetadata = [ordered]@{
        schemaVersion = 1
        flowId = $Flow
        suiteContext = $SuiteContext
        profile = $Profile
        remoteDebugPort = $RemoteDebugPort
        launchedAt = (Get-Date).ToString('o')
        mode = if ($Online) { 'online' } elseif ($OfflineMode) { 'offline' } else { 'default' }
        online = [bool]$Online
        offlineMode = [bool]$OfflineMode
        noClientOffline = [bool]$effectiveNoClientOffline
        networkBlock = [bool]$NetworkBlock
        studifyHelper = [bool]$StudifyHelper
        studifyInitialMode = [string]$StudifyInitialMode
        forceRecreate = [bool]$ForceRecreate
        sessionMode = if ($Attach) { 'attached' } else { 'launched' }
        helperFingerprint = [string]$session.helperFingerprint
        connectPolicy = [string]$ConnectPolicy
        connectHarness = [string]$ConnectHarness
        runnerSessionId = [string]$runnerSessionId
        connect = [ordered]@{
            connectPolicy = [string]$ConnectPolicy
            connectHarness = [string]$ConnectHarness
            sessionId = [string]$runnerSessionId
        }
        spotifySourcePath = $SpotifySourcePath
        spotifyVersion = $spotifyVersion
        git = [ordered]@{
            commit = $gitCommit.Trim()
            dirty = [bool]$gitDirty
        }
        spotX = [ordered]@{
            baseCommit = $spotXBaseCommit.Trim()
            remote = 'SpotX-Official/SpotX'
        }
        workspace = [ordered]@{
            profilePath = [string]$session.workspaceProfile
            state = if ($ForceRecreate -or -not $workspaceExistedBeforeLaunch) { 'rebuilt' } else { 'reused' }
            existedBeforeLaunch = [bool]$workspaceExistedBeforeLaunch
        }
        resolvedAliases = $aliasResolution.aliases
        session = $session
    }
    $runMetadata | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath (Join-Path $artifactsDir 'run-metadata.json') -Encoding UTF8

    Write-Host "Running flow: $Flow"
    & (Join-Path $testsRoot 'platform\\runner\\Execute-Flow.ps1') `
        -FlowPath $resolvedFlowPath `
        -SelectorMapPath $selectorMapPath `
        -RemoteDebugPort $RemoteDebugPort `
        -ArtifactsDir $artifactsDir `
        -ConnectPolicy $ConnectPolicy `
        -ConnectHarness $ConnectHarness `
        -RunnerSessionId $runnerSessionId `
        -ConnectNonce $connectNonce
    Write-Host "Flow completed. Artifacts: $artifactsDir"
}
finally {
    $shouldStopSession = if ($Attach) { [bool]$StopAttachedSession } else { -not [bool]$NoStopSession }
    if ($shouldStopSession) {
        Write-Host "Stopping session..."
        & (Join-Path $testsRoot 'platform\\orchestrator\\Stop-TestSession.ps1') `
            -WorkspacePath (Split-Path -Path $session.workspaceProfile -Parent) `
            -ProcessId $session.spotifyProcessId
    }
    else {
        Write-Host "Session kept running. Artifacts: $artifactsDir"
    }
    if ($mediaServerProcess -and -not $mediaServerProcess.HasExited) {
        Stop-Process -Id $mediaServerProcess.Id -Force -ErrorAction SilentlyContinue
    }
    if ($windowsMediaBridgeProcess -and -not $windowsMediaBridgeProcess.HasExited) {
        Stop-Process -Id $windowsMediaBridgeProcess.Id -Force -ErrorAction SilentlyContinue
    }
}
