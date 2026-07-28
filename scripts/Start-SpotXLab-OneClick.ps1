param(
    [string]$SpotifySourcePath = "$env:APPDATA\Spotify",
    [string]$Profile = 'default',
    [switch]$ForceRecreate,
    [switch]$Repatch,
    [switch]$OfflineMode,
    [switch]$ClientOffline,
    [switch]$NoClientOffline,
    [switch]$HardNetworkBlock,
    [switch]$NoStopExistingSpotify,
    [switch]$Online,
    [switch]$CleanupNetworkRules,
    [switch]$Probe,
    [switch]$NoProbe,
    [switch]$StudifyHelper,
    [switch]$DisableOfflineHome,
    [switch]$DisableOfflinePlaylists,
    [switch]$ResetStudifyDownloadCache,
    [ValidateSet('', 'online', 'offline')]
    [string]$StudifyInitialMode = '',
    [switch]$SkipRuntimeCacheClear,
    [switch]$FastStartup,
    [string]$LocalMediaRoot = $env:STUDIFY_LOCAL_MEDIA_ROOT,
    [ValidateSet('prepared', 'managed')]
    [string]$SoulseekBootstrapMode = 'managed',
    [ValidateRange(0, 500)]
    [int]$DownloadLimit = 0,
    [int]$ShellReadyWaitSeconds = 20,
    [int]$RemoteDebugPort = 0
)

$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'lib\SpotXLab.Bootstrap.ps1')

if ($Online) {
    $OfflineMode = $false
    $ClientOffline = $false
}
elseif (-not $PSBoundParameters.ContainsKey('OfflineMode')) {
    $OfflineMode = $true
}
$networkBlock = -not ($Online -or $NoClientOffline)

if ($CleanupNetworkRules) {
    if (-not (Test-SpotXLabAdministrator)) {
        throw "Firewall cleanup requires an elevated PowerShell/terminal."
    }
    Remove-SpotXLabFirewallRules -Profile $Profile
    Write-Host "Removed SpotX Lab firewall rules for profile '$Profile'."
    return
}
if ($Probe -and $NoProbe) {
    throw "Pass only one of -Probe or -NoProbe."
}
if (-not (Test-Path -LiteralPath $SpotifySourcePath -PathType Container)) {
    throw "Spotify source not found: $SpotifySourcePath"
}
if (-not (Test-Path -LiteralPath $workspaceRoot -PathType Container)) {
    New-Item -ItemType Directory -Path $workspaceRoot -Force | Out-Null
}

$instanceExists = Test-Path -LiteralPath $workspaceSpotify -PathType Container
$needRecreate = $ForceRecreate -or -not $instanceExists -or $Repatch -or -not (Test-Path -LiteralPath $readyFlag -PathType Leaf)
$workspace = Initialize-SpotXLabWorkspace -RepoRoot $repoRoot -LabRoot $labRoot -Profile $Profile -SpotifySourcePath $SpotifySourcePath -WorkspaceRoot $workspaceRoot -ForceRecreate:$ForceRecreate

if ($needRecreate) {
    Write-Host "Starting SpotX one-click"
    Write-Host "Profile: $Profile"
    Write-Host "Source : $SpotifySourcePath"
    Write-Host "Workspace: $workspaceSpotify"
    Write-Host "Patch/prepare needed: $needRecreate (recreate=$ForceRecreate, repatch=$Repatch)"

    Invoke-SpotXLabPatchAdapter -RepoRoot $repoRoot -LabRoot $labRoot -Workspace $workspace -OfflineMode:$OfflineMode
    if (-not (Test-Path -LiteralPath $workspaceSpotify -PathType Container)) {
        throw "Patched Spotify workspace not found after patch run: $workspaceSpotify"
    }
    $preparedSpotifyExe = Get-ChildItem -Path $workspaceSpotify -Filter 'Spotify.exe' -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
    $sourceSpotifyExe = Get-ChildItem -Path $SpotifySourcePath -Filter 'Spotify.exe' -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
    $readyData = [ordered]@{
        schemaVersion = 2
        preparedAt = (Get-Date).ToUniversalTime().ToString('o')
        profile = $Profile
        sourceSpotifyPath = if ($sourceSpotifyExe) { $sourceSpotifyExe.FullName } else { '' }
        sourceVersion = if ($sourceSpotifyExe) { [string]$sourceSpotifyExe.VersionInfo.FileVersion } else { '' }
        workspaceSpotifyPath = if ($preparedSpotifyExe) { $preparedSpotifyExe.FullName } else { '' }
        workspaceVersion = if ($preparedSpotifyExe) { [string]$preparedSpotifyExe.VersionInfo.FileVersion } else { '' }
    }
    [System.IO.File]::WriteAllText($readyFlag, (([pscustomobject]$readyData | ConvertTo-Json -Depth 5) + [Environment]::NewLine), [System.Text.UTF8Encoding]::new($false))
    Write-Host "Workspace prepared: $workspaceProfile"
}
else {
    Write-Host "Starting SpotX one-click (cache hit)"
    Write-Host "Profile: $Profile"
    Write-Host "Source : $SpotifySourcePath"
    Write-Host "Workspace: $workspaceSpotify"
    Write-Host "Reusing prepared workspace (skip SpotX patch)"
}

$spotifyExe = Get-ChildItem -Path $workspaceProfile -Filter 'Spotify.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $spotifyExe) {
    throw "Patched Spotify.exe not found under workspace: $workspaceProfile"
}

$hasMatchingNetworkRules = Test-SpotXLabFirewallRulesReady -Profile $Profile -ProgramPath $spotifyExe.FullName
if ($networkBlock -and -not (Test-SpotXLabAdministrator) -and -not $hasMatchingNetworkRules) {
    throw "Firewall isolation requires an elevated PowerShell/terminal. Re-run as Administrator, or pass mode 'online' for a non-blocked lab launch."
}
if (-not $networkBlock -and $hasMatchingNetworkRules) {
    if (Test-SpotXLabAdministrator) {
        Remove-SpotXLabFirewallRules -Profile $Profile
        $hasMatchingNetworkRules = $false
    }
    else {
        throw "Online mode is still blocked by an existing SpotX Lab firewall rule for this Spotify.exe. Run cleanup once from an elevated terminal."
    }
}
if (-not $NoStopExistingSpotify) {
    Stop-ExistingSpotifyProcesses
}

Initialize-SpotXLabLocalAppData -WorkspaceLocalSpotifyPath $workspaceLocalSpotify
if ($SkipRuntimeCacheClear) {
    Write-Host "Skipping SpotX runtime cache clear due fast startup."
}
else {
    $preserveBrowserUserData = [bool]($StudifyHelper -and -not $ResetStudifyDownloadCache)
    Clear-SpotXLabRuntimeCaches -WorkspaceLocalSpotifyPath $workspaceLocalSpotify -PreserveBrowserUserData:$preserveBrowserUserData
    if ($preserveBrowserUserData) {
        Write-Host "Preserving SpotX browser user data so Studify download database/localStorage survives this launch."
    }
}
if (-not (Test-Path -LiteralPath $workspaceBrowserData -PathType Container)) {
    New-Item -ItemType Directory -Path $workspaceBrowserData -Force | Out-Null
}

$studifyRuntimeMode = if ($StudifyInitialMode) {
    $StudifyInitialMode
}
elseif ($Online) {
    'online'
}
else {
    'offline'
}
$probeEnabled = [bool]$Probe -and ($studifyRuntimeMode -eq 'offline')
Set-SpotXLabRuntimeConfiguration -FixturePath $offlineFixturePath -Mode $studifyRuntimeMode -ScriptsRoot $PSScriptRoot -ProbeEnabled:$probeEnabled -DisableOfflineHome:$DisableOfflineHome -DisableOfflinePlaylists:$DisableOfflinePlaylists -ResetPlaylistCaptureCache:$ResetStudifyDownloadCache -DownloadCacheRoot $studifyDownloadCacheRoot -LocalMediaRoot $studifyLocalDownloadsPath -SoulseekBootstrapMode $SoulseekBootstrapMode -DownloadLimit $DownloadLimit

if ($StudifyHelper) {
    Start-StudifyHelperServices
}
$disableStudifyHelper = $Online -and -not $StudifyHelper
$helperUpdate = Update-SpotXLabOfflineHelper -SpotifyPath $spotifyExe.DirectoryName -FixturePath $offlineFixturePath -LabRoot $labRoot -WorkspaceProfilePath $workspaceProfile -SkipIfUnchanged:$FastStartup -DisableOfflineHelper:$disableStudifyHelper
if ($disableStudifyHelper) {
    Write-Host "Studify offline helper removed from patched Spotify archive for online mode."
}
else {
    $helperAction = if ($helperUpdate -and $helperUpdate.Changed) { 'refreshed' } else { 'unchanged' }
    Write-Host "Studify connectivity helper $helperAction in patched Spotify archive."
}
Repair-SpotXLabArchivePathSeparators -SpotifyPath $spotifyExe.DirectoryName
Assert-SpotXLabArchiveIntegrity -SpotifyPath $spotifyExe.DirectoryName -RequireStudifyHelper:(-not $disableStudifyHelper)

if ($ClientOffline) {
    Enable-SpotXLabClientOffline -SpotifyPath $spotifyExe.DirectoryName
    Write-Host "Spotify client offline mode enabled in lab prefs."
}
else {
    Disable-SpotXLabClientOffline -SpotifyPath $spotifyExe.DirectoryName
    Write-Host "Spotify client offline mode disabled in lab prefs."
}
if ($networkBlock) {
    if (Test-SpotXLabAdministrator) {
        Set-SpotXLabFirewallRules -Profile $Profile -ProgramPath $spotifyExe.FullName
        Write-Host "Firewall isolation enabled for lab Spotify only."
    }
    else {
        Write-Host "Reusing existing firewall isolation for lab Spotify only."
    }
}
else {
    if (Test-SpotXLabAdministrator) {
        Remove-SpotXLabFirewallRules -Profile $Profile
    }
    Write-Host "Network isolation disabled for this lab launch."
}

$launchArgs = @("--user-data-dir=$workspaceBrowserData")
if ($RemoteDebugPort -gt 0) {
    $launchArgs += "--remote-debugging-port=$RemoteDebugPort"
    $launchArgs += "--remote-allow-origins=http://127.0.0.1:$RemoteDebugPort"
    Write-Host "Remote debug port enabled on localhost:$RemoteDebugPort."
}

Write-Host "Launching: $($spotifyExe.FullName)"
$spotifyProcess = Start-SpotXLabSpotify -SpotifyExe $spotifyExe -WorkspaceProfilePath $workspaceProfile -WorkspaceLocalAppDataPath $workspaceLocalAppData -Arguments $launchArgs
if ($ShellReadyWaitSeconds -gt 0) {
    $readyProcess = Wait-SpotXLabWindow -WorkspacePath $workspaceSpotify -MaxWaitSeconds $ShellReadyWaitSeconds
    if (-not $readyProcess) {
        throw "Spotify process started but no lab window became ready within $ShellReadyWaitSeconds seconds. PID=$($spotifyProcess.Id)"
    }
}
Write-Host "Spotify started. PID=$($spotifyProcess.Id)"
