param(
    [string]$SpotifySourcePath = "$env:APPDATA\Spotify",
    [string]$Profile = 'default',
    [int]$RemoteDebugPort = 9223,
    [string]$LocalMediaRoot = $env:STUDIFY_LOCAL_MEDIA_ROOT,
    [ValidateSet('prepared', 'managed')]
    [string]$SoulseekBootstrapMode = 'prepared',
    [ValidateRange(0, 500)]
    [int]$DownloadLimit = 0,
    [int]$ShellReadyWaitSeconds = 20,
    [switch]$NoHelperServices
)

$ErrorActionPreference = 'Stop'
$cycleStopwatch = [System.Diagnostics.Stopwatch]::StartNew()
$phaseStartedAt = $cycleStopwatch.ElapsedMilliseconds
$timings = [ordered]@{}

function Complete-DevPhase {
    param([Parameter(Mandatory = $true)][string]$Name)
    $now = $cycleStopwatch.ElapsedMilliseconds
    $timings[$Name] = [int]($now - $script:phaseStartedAt)
    $script:phaseStartedAt = $now
}

function Get-FirstSpotifyExecutable {
    param([Parameter(Mandatory = $true)][string]$Root)
    if (-not (Test-Path -LiteralPath $Root -PathType Container)) { return $null }
    return Get-ChildItem -Path $Root -Filter 'Spotify.exe' -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
}

function Get-DevBootstrapCommand {
    $sourceArgument = if ($SpotifySourcePath -ne "$env:APPDATA\Spotify") { " -SpotifySourcePath `"$SpotifySourcePath`"" } else { '' }
    $downloadLimitArgument = if ($DownloadLimit -gt 0) { " -DownloadLimit $DownloadLimit" } else { '' }
    return "powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Start-SpotXLab-OneClick.ps1 -Profile $Profile$sourceArgument$downloadLimitArgument -SoulseekBootstrapMode $SoulseekBootstrapMode -ForceRecreate -Online -StudifyHelper -StudifyInitialMode online -RemoteDebugPort $RemoteDebugPort"
}

function Stop-ForBootstrap {
    param([Parameter(Mandatory = $true)][string]$Reason)
    throw "$Reason`nBootstrap the prepared workspace once with:`n$(Get-DevBootstrapCommand)"
}

function Wait-DevToolsEndpoint {
    param([Parameter(Mandatory = $true)][int]$Port, [int]$TimeoutSeconds = 20)
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        try {
            $targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 1 -ErrorAction Stop
            if (@($targets | Where-Object { $_.type -eq 'page' }).Count -gt 0) { return $true }
        }
        catch {}
        Start-Sleep -Milliseconds 250
    } while ((Get-Date) -lt $deadline)
    return $false
}

. (Join-Path $PSScriptRoot 'lib\SpotXLab.Bootstrap.ps1')

if ($RemoteDebugPort -le 0) {
    throw 'RemoteDebugPort must be greater than zero for the development cycle.'
}
if (-not (Test-Path -LiteralPath $workspaceSpotify -PathType Container)) {
    Stop-ForBootstrap -Reason "Prepared Spotify workspace is missing: $workspaceSpotify"
}
if (-not (Test-Path -LiteralPath $readyFlag -PathType Leaf)) {
    Stop-ForBootstrap -Reason "Prepared workspace marker is missing: $readyFlag"
}

$readyData = $null
try {
    $readyData = Get-Content -LiteralPath $readyFlag -Raw -Encoding UTF8 | ConvertFrom-Json
}
catch {
    Stop-ForBootstrap -Reason "Prepared workspace marker is obsolete or malformed: $readyFlag"
}
if (-not $readyData -or $readyData.schemaVersion -ne 2 -or [string]$readyData.profile -ne $Profile) {
    Stop-ForBootstrap -Reason "Prepared workspace marker does not match profile '$Profile'."
}

$sourceSpotifyExe = Get-FirstSpotifyExecutable -Root $SpotifySourcePath
$spotifyExe = Get-FirstSpotifyExecutable -Root $workspaceSpotify
if (-not $sourceSpotifyExe) { Stop-ForBootstrap -Reason "Spotify source executable is missing under: $SpotifySourcePath" }
if (-not $spotifyExe) { Stop-ForBootstrap -Reason "Prepared Spotify executable is missing under: $workspaceSpotify" }
$sourceVersion = [string]$sourceSpotifyExe.VersionInfo.FileVersion
$workspaceVersion = [string]$spotifyExe.VersionInfo.FileVersion
if ([string]$readyData.sourceVersion -ne $sourceVersion) {
    Stop-ForBootstrap -Reason "Spotify base version changed from '$($readyData.sourceVersion)' to '$sourceVersion'."
}
if ([string]$readyData.workspaceVersion -ne $workspaceVersion) {
    Stop-ForBootstrap -Reason "Prepared Spotify version '$workspaceVersion' no longer matches marker '$($readyData.workspaceVersion)'."
}
Complete-DevPhase -Name 'preflightMs'

Stop-LabSpotifyProcesses -WorkspacePath $workspaceSpotify
Start-Sleep -Milliseconds 250
Complete-DevPhase -Name 'spotifyStopMs'

Set-SpotXLabRuntimeConfiguration -FixturePath $offlineFixturePath -Mode 'online' -ScriptsRoot $PSScriptRoot -ProbeEnabled:$false -DownloadCacheRoot $studifyDownloadCacheRoot -LocalMediaRoot $studifyLocalDownloadsPath -SoulseekBootstrapMode $SoulseekBootstrapMode -DownloadLimit $DownloadLimit
Disable-SpotXLabClientOffline -SpotifyPath $spotifyExe.DirectoryName
Complete-DevPhase -Name 'runtimeConfigMs'

if (-not $NoHelperServices) {
    Start-StudifyHelperServices
}
Complete-DevPhase -Name 'helperServicesMs'

$helperUpdate = Update-SpotXLabOfflineHelper -SpotifyPath $spotifyExe.DirectoryName -FixturePath $offlineFixturePath -LabRoot $labRoot -WorkspaceProfilePath $workspaceProfile -SkipIfUnchanged:$true -DisableOfflineHelper:$false
Assert-SpotXLabArchiveIntegrity -SpotifyPath $spotifyExe.DirectoryName -RequireStudifyHelper:$true
Complete-DevPhase -Name 'helperInjectionMs'

if (-not (Test-Path -LiteralPath $workspaceBrowserData -PathType Container)) {
    New-Item -ItemType Directory -Path $workspaceBrowserData -Force | Out-Null
}
$launchArgs = @(
    "--user-data-dir=$workspaceBrowserData",
    "--remote-debugging-port=$RemoteDebugPort",
    "--remote-allow-origins=http://127.0.0.1:$RemoteDebugPort"
)
$spotifyProcess = Start-SpotXLabSpotify -SpotifyExe $spotifyExe -WorkspaceProfilePath $workspaceProfile -WorkspaceLocalAppDataPath $workspaceLocalAppData -Arguments $launchArgs
Complete-DevPhase -Name 'spotifyLaunchMs'

$readyProcess = Wait-SpotXLabWindow -WorkspacePath $workspaceSpotify -MaxWaitSeconds $ShellReadyWaitSeconds
if (-not $readyProcess) {
    throw "Spotify process started but no lab window became ready within $ShellReadyWaitSeconds seconds. PID=$($spotifyProcess.Id)"
}
if (-not (Wait-DevToolsEndpoint -Port $RemoteDebugPort -TimeoutSeconds $ShellReadyWaitSeconds)) {
    throw "Spotify started but CDP did not become ready on port $RemoteDebugPort. PID=$($spotifyProcess.Id)"
}
Complete-DevPhase -Name 'readinessMs'

$cycleStopwatch.Stop()
$timings['totalMs'] = [int]$cycleStopwatch.ElapsedMilliseconds
$artifactDir = Join-Path $repoRoot 'tests\platform\artifacts\dev-cycle'
if (-not (Test-Path -LiteralPath $artifactDir -PathType Container)) {
    New-Item -ItemType Directory -Path $artifactDir -Force | Out-Null
}
$artifactPath = Join-Path $artifactDir ($safeServiceProfile + '-latest.json')
$report = [ordered]@{
    schemaVersion = 1
    recordedAt = (Get-Date).ToUniversalTime().ToString('o')
    profile = $Profile
    spotifyVersion = $workspaceVersion
    spotifyPid = $readyProcess.Id
    remoteDebugPort = $RemoteDebugPort
    helperChanged = [bool]$helperUpdate.Changed
    helperFingerprint = [string]$helperUpdate.Fingerprint
    archiveWriteCount = [int]$helperUpdate.ArchiveWriteCount
    patchAdapterInvoked = $false
    workspaceCopyOperations = 0
    timings = $timings
}
[System.IO.File]::WriteAllText($artifactPath, (([pscustomobject]$report | ConvertTo-Json -Depth 8) + [Environment]::NewLine), [System.Text.UTF8Encoding]::new($false))

Write-Host "SpotX Lab development cycle ready. PID=$($readyProcess.Id) helperChanged=$($helperUpdate.Changed) totalMs=$($timings.totalMs)"
Write-Host "Timing report: $artifactPath"
