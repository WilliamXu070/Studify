param(
    [string]$Profile = 'default',
    [int]$RemoteDebugPort = 9223,
    [int]$StartupTimeoutSeconds = 30,
    [Parameter(Mandatory = $true)]
    [string]$OutputPath,
    [Parameter(Mandatory = $true)]
    [string]$RepoRoot
)

$ErrorActionPreference = 'Stop'
$workspaceProfile = Join-Path $RepoRoot "labs\spotx-lab\workspace\$Profile"
$workspaceSpotify = Join-Path $workspaceProfile 'spotify'
$fingerprintPath = Join-Path $workspaceProfile '.spotxlab.offline-helper.fingerprint'
$readyPath = Join-Path $workspaceProfile '.spotxlab.ready'
$cdpTransport = Join-Path $RepoRoot 'tests\platform\runner\lib\CdpTransport.ps1'

if (-not (Test-Path -LiteralPath $workspaceSpotify -PathType Container)) {
    throw "Cannot attach: prepared workspace is missing for profile '$Profile'. Start it with .\scripts\Start-SpotXLab-Dev.ps1 -Profile $Profile -RemoteDebugPort $RemoteDebugPort"
}
if (-not (Test-Path -LiteralPath $fingerprintPath -PathType Leaf)) {
    throw "Cannot attach: helper fingerprint is missing: $fingerprintPath"
}
if (-not (Test-Path -LiteralPath $readyPath -PathType Leaf)) {
    throw "Cannot attach: prepared workspace marker is missing: $readyPath"
}
if (-not (Test-Path -LiteralPath $cdpTransport -PathType Leaf)) {
    throw "Cannot attach: CDP transport is missing: $cdpTransport"
}

$resolvedWorkspace = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $workspaceSpotify).Path).TrimEnd('\')
$portOwner = Get-NetTCPConnection -State Listen -LocalPort $RemoteDebugPort -ErrorAction SilentlyContinue | Select-Object -First 1
$spotifyProcess = $null
if ($portOwner -and $portOwner.OwningProcess -gt 0) {
    $spotifyProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $($portOwner.OwningProcess)" -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -eq 'Spotify.exe' -and $_.ExecutablePath -and $_.ExecutablePath.StartsWith($resolvedWorkspace, [System.StringComparison]::OrdinalIgnoreCase)
    } | Select-Object -First 1
}
if (-not $spotifyProcess) {
    throw "Cannot attach: CDP port $RemoteDebugPort is not owned by Spotify from profile '$Profile'. Start the lab with .\scripts\Start-SpotXLab-Dev.ps1 -Profile $Profile -RemoteDebugPort $RemoteDebugPort"
}

$readyData = Get-Content -LiteralPath $readyPath -Raw -Encoding UTF8 | ConvertFrom-Json
$spotifyExe = Get-Item -LiteralPath $spotifyProcess.ExecutablePath
$spotifyVersion = [string]$spotifyExe.VersionInfo.FileVersion
if ([string]$readyData.profile -ne $Profile) {
    throw "Cannot attach: ready marker profile '$($readyData.profile)' does not match '$Profile'."
}
if ([string]$readyData.workspaceVersion -ne $spotifyVersion) {
    throw "Cannot attach: running Spotify version '$spotifyVersion' does not match prepared version '$($readyData.workspaceVersion)'."
}
$expectedFingerprint = (Get-Content -LiteralPath $fingerprintPath -Raw -Encoding UTF8).Trim()

. $cdpTransport
$webSocketUrl = Wait-CdpTarget -Port $RemoteDebugPort -TimeoutSeconds $StartupTimeoutSeconds
$cdpSession = New-CdpSession -WebSocketUrl $webSocketUrl -RemoteDebugPort $RemoteDebugPort

$onlineNetworkStateJson = '{"offline":false,"latency":0,"downloadThroughput":-1,"uploadThroughput":-1,"connectionType":"wifi"}'
$onlineNetworkRuleJson = '{"offline":false,"matchedNetworkConditions":[{"urlPattern":"","latency":0,"downloadThroughput":-1,"uploadThroughput":-1,"connectionType":"wifi"}]}'
try { Invoke-Cdp -Session $cdpSession -Method 'Network.emulateNetworkConditions' -ParamsJson $onlineNetworkStateJson -TimeoutMs 5000 | Out-Null } catch {}
try { Invoke-Cdp -Session $cdpSession -Method 'Network.emulateNetworkConditionsByRule' -ParamsJson $onlineNetworkRuleJson -TimeoutMs 5000 | Out-Null } catch {}
try { Invoke-Cdp -Session $cdpSession -Method 'Network.overrideNetworkState' -ParamsJson $onlineNetworkStateJson -TimeoutMs 5000 | Out-Null } catch {}

function Get-AttachedRendererState {
    $expression = @'
(() => JSON.stringify({
  readyState: document.readyState,
  href: String(location.href || ""),
  helperFingerprint: String(window.__studifyHelperFingerprint || ""),
  helperVersion: String(window.__studifyOfflineSignal && window.__studifyOfflineSignal.version || ""),
  mode: String(window.__studifyModeStore && window.__studifyModeStore.get() || ""),
  signalActive: Boolean(window.__studifyOfflineSignal && window.__studifyOfflineSignal.getState().active),
  navigatorOnline: navigator.onLine !== false
}))()
'@
    $raw = Invoke-CdpEvaluate -Session $cdpSession -Expression $expression -TimeoutMs 5000
    if (-not $raw) { return $null }
    return $raw | ConvertFrom-Json
}

$initialState = $null
$stateDeadline = (Get-Date).AddSeconds($StartupTimeoutSeconds)
do {
    try { $initialState = Get-AttachedRendererState } catch {}
    if ($initialState -and $initialState.helperFingerprint) { break }
    Start-Sleep -Milliseconds 250
} while ((Get-Date) -lt $stateDeadline)

if (-not $initialState) {
    throw "Cannot attach: Spotify renderer did not expose Studify helper state on CDP port $RemoteDebugPort."
}
if ([string]$initialState.helperFingerprint -ne $expectedFingerprint) {
    throw "Cannot attach: running helper fingerprint '$($initialState.helperFingerprint)' does not match '$expectedFingerprint'. Restart with .\scripts\Start-SpotXLab-Dev.ps1 -Profile $Profile -RemoteDebugPort $RemoteDebugPort"
}

$resetExpression = @'
(async () => {
  const authorization = window.__studifyConnectRunnerAuthorization || null;
  const virtualAuthorized = Boolean(
    authorization &&
    authorization.authorized === true &&
    authorization.runnerGenerated === true &&
    authorization.connectHarness === "Virtual"
  );
  try {
    const adapter = window.__studifyNativeConnectOwnership || window.__studifyConnectOwnership || window.__studifyNativeConnect || null;
    if (virtualAuthorized && adapter && typeof adapter.clearVirtualProvider === "function") await adapter.clearVirtualProvider({ reason: "attached-session-reuse" });
    else if (virtualAuthorized && adapter && typeof adapter.stopVirtualConnectSession === "function") await adapter.stopVirtualConnectSession({ reason: "attached-session-reuse" });
  } catch (_) {}
  try {
    const provider = window.__studifyVirtualConnectProvider || null;
    if (virtualAuthorized && provider && typeof provider.destroy === "function") await provider.destroy({ reason: "attached-session-reuse" });
    else if (virtualAuthorized && provider && typeof provider.clear === "function") await provider.clear({ reason: "attached-session-reuse" });
  } catch (_) {}
  try { delete window.__studifyVirtualConnectProvider; } catch (_) { window.__studifyVirtualConnectProvider = null; }
  try { delete window.__studifyConnectRunnerAuthorization; } catch (_) { window.__studifyConnectRunnerAuthorization = null; }
  try { sessionStorage.setItem("studify-mode", "online"); } catch (_) {}
  try { if (window.__studifyOfflineSignal) window.__studifyOfflineSignal.setOffline(false); } catch (_) {}
  try { if (window.__studifyModeStore) window.__studifyModeStore.set("online"); } catch (_) {}
  return true;
})()
'@
Invoke-CdpEvaluate -Session $cdpSession -Expression $resetExpression -TimeoutMs 5000 | Out-Null
try {
    Invoke-Cdp -Session $cdpSession -Method 'Page.reload' -ParamsJson '{"ignoreCache":false}' -TimeoutMs 5000 | Out-Null
}
catch {
    $cdpSession.WebSocketUrl = Wait-CdpTarget -Port $RemoteDebugPort -TimeoutSeconds $StartupTimeoutSeconds
}

$onlineState = $null
$onlineDeadline = (Get-Date).AddSeconds($StartupTimeoutSeconds)
do {
    try { $onlineState = Get-AttachedRendererState } catch { $onlineState = $null }
    $readyOnline = $onlineState -and
        $onlineState.readyState -eq 'complete' -and
        [string]$onlineState.helperFingerprint -eq $expectedFingerprint -and
        $onlineState.mode -eq 'online' -and
        -not [bool]$onlineState.signalActive -and
        [bool]$onlineState.navigatorOnline
    if ($readyOnline) { break }
    Start-Sleep -Milliseconds 250
} while ((Get-Date) -lt $onlineDeadline)

if (-not $readyOnline) {
    throw "Cannot attach: renderer failed to reset to native online readiness. LastState=$($onlineState | ConvertTo-Json -Compress)"
}

$outputDir = Split-Path -Parent $OutputPath
if (-not (Test-Path -LiteralPath $outputDir -PathType Container)) {
    New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
}
$state = [pscustomobject]@{
    profile = $Profile
    repoRoot = $RepoRoot
    workspaceProfile = $workspaceProfile
    workspaceSpotify = $workspaceSpotify
    remoteDebugPort = $RemoteDebugPort
    spotifyProcessId = [int]$spotifyProcess.ProcessId
    launcherProcessId = 0
    remoteDebugReady = $true
    sessionMode = 'attached'
    helperFingerprint = $expectedFingerprint
    spotifyVersion = $spotifyVersion
    initialRendererState = $initialState
    onlineRendererState = $onlineState
    startedAt = (Get-Date).ToString('o')
    startupSeconds = 0
}
[System.IO.File]::WriteAllText($OutputPath, (($state | ConvertTo-Json -Depth 10) + [Environment]::NewLine), [System.Text.UTF8Encoding]::new($false))
$state
