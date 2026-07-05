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
    [int]$ShellReadyWaitSeconds = 20,
    [int]$RemoteDebugPort = 0
)

$ErrorActionPreference = 'Stop'

if ($Online) {
    $OfflineMode = $false
    $ClientOffline = $false
}
elseif (-not $PSBoundParameters.ContainsKey('OfflineMode')) {
    $OfflineMode = $true
}

$networkBlock = -not ($Online -or $NoClientOffline)

$repoRoot = Split-Path -Parent $PSScriptRoot
$labRoot = Join-Path $repoRoot 'labs\spotx-lab'
$runner = Join-Path $PSScriptRoot 'Run-SpotxLab.ps1'
$workspaceRoot = Join-Path $repoRoot 'labs\spotx-lab\workspace'
$workspaceProfile = Join-Path $workspaceRoot $Profile
$workspaceSpotify = Join-Path $workspaceProfile 'spotify'
$workspaceLocalAppData = Join-Path $workspaceProfile 'localappdata'
$workspaceLocalSpotify = Join-Path $workspaceLocalAppData 'Spotify'
$workspaceBrowserData = Join-Path $workspaceLocalSpotify 'BrowserUserData'
$readyFlag = Join-Path $workspaceProfile '.spotxlab.ready'
$offlineFixturePath = Join-Path $workspaceProfile 'offline-fixtures.json'
$offlineHelperFingerprintPath = Join-Path $workspaceProfile '.spotxlab.offline-helper.fingerprint'
$studifyDownloadCacheRoot = Join-Path $workspaceProfile 'studify-download-cache'
$studifyServiceLogDir = Join-Path $workspaceProfile '_services'
$studifyLocalDownloadsPath = 'C:\Users\William\Desktop\Spotify'
$studifyLocalMediaPort = 43879
$downloadHandlePort = 8000
$downloadHandleHost = '::1'

function Stop-LabSpotifyProcesses {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WorkspacePath
    )

    try {
        $resolvedWorkspace = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $WorkspacePath).Path).TrimEnd('\')
    }
    catch {
        return
    }

    $processes = Get-CimInstance Win32_Process -Filter "Name = 'Spotify.exe'" | Where-Object {
        $_.ExecutablePath -and $_.ExecutablePath.StartsWith($resolvedWorkspace, [System.StringComparison]::OrdinalIgnoreCase)
    }

    foreach ($process in @($processes)) {
        Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
    }
}

function Stop-ExistingSpotifyProcesses {
    $processes = Get-CimInstance Win32_Process -Filter "Name = 'Spotify.exe'"
    foreach ($process in @($processes)) {
        Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
    }
    if ($processes) {
        Start-Sleep -Milliseconds 750
    }
}

function Test-SpotXLabAdministrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Test-StudifyHttpEndpoint {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Uri
    )

    try {
        $response = Invoke-WebRequest -Uri $Uri -UseBasicParsing -TimeoutSec 1 -ErrorAction Stop
        return $response.StatusCode -ge 200 -and $response.StatusCode -lt 300
    }
    catch {
        return $false
    }
}

function Wait-StudifyHttpEndpoint {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Uri,
        [int]$TimeoutSeconds = 10
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        if (Test-StudifyHttpEndpoint -Uri $Uri) {
            return $true
        }
        Start-Sleep -Milliseconds 250
    } while ((Get-Date) -lt $deadline)

    return $false
}

function Get-PowerShellExe {
    $pwsh = Join-Path $PSHOME 'pwsh.exe'
    if (Test-Path -LiteralPath $pwsh -PathType Leaf) {
        return $pwsh
    }

    $powershell = Join-Path $PSHOME 'powershell.exe'
    if (Test-Path -LiteralPath $powershell -PathType Leaf) {
        return $powershell
    }

    return 'powershell.exe'
}

function Get-StudifyLogTail {
    param([string]$Path)

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        return ''
    }

    return ((Get-Content -LiteralPath $Path -Tail 20 -ErrorAction SilentlyContinue) -join [Environment]::NewLine)
}

function Start-StudifyHelperServices {
    if (-not (Test-Path -LiteralPath $studifyServiceLogDir -PathType Container)) {
        New-Item -ItemType Directory -Path $studifyServiceLogDir -Force | Out-Null
    }
    if (-not (Test-Path -LiteralPath $studifyDownloadCacheRoot -PathType Container)) {
        New-Item -ItemType Directory -Path $studifyDownloadCacheRoot -Force | Out-Null
    }

    $mediaHealth = "http://127.0.0.1:$studifyLocalMediaPort/health"
    if (Test-StudifyHttpEndpoint -Uri $mediaHealth) {
        Write-Host "Studify local media server already listening at $mediaHealth."
    }
    else {
        if (-not (Test-Path -LiteralPath $studifyLocalDownloadsPath -PathType Container)) {
            throw "Studify local downloads folder not found: $studifyLocalDownloadsPath"
        }

        $mediaServerScript = Join-Path $PSScriptRoot 'Start-StudifyLocalMediaServer.ps1'
        if (-not (Test-Path -LiteralPath $mediaServerScript -PathType Leaf)) {
            throw "Studify local media server script not found: $mediaServerScript"
        }

        $mediaStdout = Join-Path $studifyServiceLogDir 'media-server.stdout.log'
        $mediaStderr = Join-Path $studifyServiceLogDir 'media-server.stderr.log'
        $mediaArgs = @(
            '-NoProfile',
            '-ExecutionPolicy', 'Bypass',
            '-File', $mediaServerScript,
            '-RootPath', $studifyLocalDownloadsPath,
            '-Port', [string]$studifyLocalMediaPort,
            '-CacheRootPath', $studifyDownloadCacheRoot,
            '-RepoRootPath', $repoRoot
        )

        $mediaProcess = Start-Process -FilePath (Get-PowerShellExe) -ArgumentList $mediaArgs -PassThru -WindowStyle Hidden -RedirectStandardOutput $mediaStdout -RedirectStandardError $mediaStderr
        if (-not (Wait-StudifyHttpEndpoint -Uri $mediaHealth -TimeoutSeconds 10)) {
            $tail = Get-StudifyLogTail -Path $mediaStderr
            throw "Studify local media server did not become ready on $mediaHealth. PID=$($mediaProcess.Id). $tail"
        }
        Write-Host "Studify local media server started. PID=$($mediaProcess.Id) URL=$mediaHealth"
    }

    $downloadHealth = "http://[::1]:$downloadHandlePort/health"
    if (Test-StudifyHttpEndpoint -Uri $downloadHealth) {
        Write-Host "Studify download-handle already listening at $downloadHealth."
        return
    }

    $downloadHandleRoot = Join-Path $repoRoot 'download-handle'
    $downloadHandleServer = Join-Path $downloadHandleRoot 'server.js'
    if (-not (Test-Path -LiteralPath $downloadHandleServer -PathType Leaf)) {
        throw "download-handle server not found: $downloadHandleServer"
    }

    $nodeCommand = Get-Command 'node.exe' -ErrorAction SilentlyContinue
    if (-not $nodeCommand) {
        $nodeCommand = Get-Command 'node' -ErrorAction SilentlyContinue
    }
    if (-not $nodeCommand) {
        throw "Node.js was not found on PATH; cannot start download-handle."
    }

    $downloadStdout = Join-Path $studifyServiceLogDir 'download-handle.stdout.log'
    $downloadStderr = Join-Path $studifyServiceLogDir 'download-handle.stderr.log'
    $previousCacheRoot = $env:STUDIFY_DOWNLOAD_CACHE_ROOT
    $previousHost = $env:DOWNLOAD_HANDLE_HOST
    $previousPort = $env:DOWNLOAD_HANDLE_PORT
    try {
        $env:STUDIFY_DOWNLOAD_CACHE_ROOT = $studifyDownloadCacheRoot
        $env:DOWNLOAD_HANDLE_HOST = $downloadHandleHost
        $env:DOWNLOAD_HANDLE_PORT = [string]$downloadHandlePort
        $downloadProcess = Start-Process -FilePath $nodeCommand.Source -ArgumentList @('server.js') -WorkingDirectory $downloadHandleRoot -PassThru -WindowStyle Hidden -RedirectStandardOutput $downloadStdout -RedirectStandardError $downloadStderr
    }
    finally {
        $env:STUDIFY_DOWNLOAD_CACHE_ROOT = $previousCacheRoot
        $env:DOWNLOAD_HANDLE_HOST = $previousHost
        $env:DOWNLOAD_HANDLE_PORT = $previousPort
    }

    if (-not (Wait-StudifyHttpEndpoint -Uri $downloadHealth -TimeoutSeconds 10)) {
        $tail = Get-StudifyLogTail -Path $downloadStderr
        throw "download-handle did not become ready on $downloadHealth. PID=$($downloadProcess.Id). $tail"
    }
    Write-Host "Studify download-handle started. PID=$($downloadProcess.Id) URL=$downloadHealth"
}

function Get-SpotXLabFirewallRuleNames {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Profile
    )

    $safeProfile = $Profile -replace '[^A-Za-z0-9_.-]', '_'
    return @{
        Outbound = "SpotX Lab Spotify Block Out ($safeProfile)"
        Inbound  = "SpotX Lab Spotify Block In ($safeProfile)"
    }
}

function Remove-SpotXLabFirewallRules {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Profile
    )

    $ruleNames = Get-SpotXLabFirewallRuleNames -Profile $Profile
    foreach ($ruleName in $ruleNames.Values) {
        Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
    }
}

function Set-SpotXLabFirewallRules {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Profile,
        [Parameter(Mandatory = $true)]
        [string]$ProgramPath
    )

    if (-not (Get-Command New-NetFirewallRule -ErrorAction SilentlyContinue)) {
        throw "Windows Firewall cmdlets are unavailable. Run this on Windows with the NetSecurity module."
    }
    if (-not (Test-SpotXLabAdministrator)) {
        throw "Firewall isolation requires an elevated PowerShell/terminal. Re-run as Administrator, or pass -Online for a non-blocked lab launch."
    }

    Remove-SpotXLabFirewallRules -Profile $Profile

    $ruleNames = Get-SpotXLabFirewallRuleNames -Profile $Profile
    New-NetFirewallRule -DisplayName $ruleNames.Outbound -Direction Outbound -Program $ProgramPath -Action Block -Profile Any -Enabled True | Out-Null
}

function Test-SpotXLabFirewallRulesReady {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Profile,
        [Parameter(Mandatory = $true)]
        [string]$ProgramPath
    )

    if (-not (Get-Command Get-NetFirewallRule -ErrorAction SilentlyContinue)) {
        return $false
    }

    $ruleNames = Get-SpotXLabFirewallRuleNames -Profile $Profile
    foreach ($ruleName in @($ruleNames.Outbound)) {
        $rule = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Where-Object {
            $_.Enabled -eq 'True' -and $_.Action -eq 'Block'
        } | Select-Object -First 1
        if (-not $rule) {
            return $false
        }

        $app = $rule | Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $app -or -not $app.Program -or
            -not $app.Program.Equals($ProgramPath, [System.StringComparison]::OrdinalIgnoreCase)) {
            return $false
        }
    }

    return $true
}

function Wait-SpotXLabWindow {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WorkspacePath,
        [int]$MaxWaitSeconds = 45
    )

    try {
        $resolvedWorkspace = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $WorkspacePath).Path).TrimEnd('\')
    }
    catch {
        return $null
    }

    $deadline = (Get-Date).AddSeconds($MaxWaitSeconds)
    do {
        $candidate = Get-CimInstance Win32_Process -Filter "Name = 'Spotify.exe'" | Where-Object {
            $_.ExecutablePath -and $_.ExecutablePath.StartsWith($resolvedWorkspace, [System.StringComparison]::OrdinalIgnoreCase)
        } | Select-Object -First 1

        if ($candidate) {
            $process = Get-Process -Id $candidate.ProcessId -ErrorAction SilentlyContinue
            if ($process -and $process.MainWindowHandle -ne 0) {
                return $process
            }
        }

        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $deadline)

    return $null
}

function Set-SpotXLabPreference {
    param(
        [Parameter(Mandatory = $true)]
        [string]$PrefsPath,
        [Parameter(Mandatory = $true)]
        [string]$Name,
        [Parameter(Mandatory = $true)]
        [string]$Value
    )

    $line = "$Name=$Value"
    if (-not (Test-Path -LiteralPath $PrefsPath -PathType Leaf)) {
        Set-Content -LiteralPath $PrefsPath -Value $line -Encoding UTF8
        return
    }

    $lines = [System.Collections.Generic.List[string]]::new()
    $lines.AddRange([string[]](Get-Content -LiteralPath $PrefsPath -Encoding UTF8))
    $updated = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match ("^{0}=" -f [regex]::Escape($Name))) {
            $lines[$i] = $line
            $updated = $true
        }
    }
    if (-not $updated) {
        $lines.Add($line)
    }
    [System.IO.File]::WriteAllLines($PrefsPath, $lines, [System.Text.UTF8Encoding]::new($false))
}

function Get-SpotXLabPrefsPaths {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SpotifyPath
    )

    $paths = [System.Collections.Generic.List[string]]::new()
    $rootPrefs = Join-Path $SpotifyPath 'prefs'
    $paths.Add($rootPrefs)

    $usersPath = Join-Path $SpotifyPath 'Users'
    if (Test-Path -LiteralPath $usersPath -PathType Container) {
        $userPrefs = Get-ChildItem -LiteralPath $usersPath -Filter 'prefs' -Recurse -File -ErrorAction SilentlyContinue
        foreach ($prefs in @($userPrefs)) {
            if (-not $paths.Contains($prefs.FullName)) {
                $paths.Add($prefs.FullName)
            }
        }
    }

    return @($paths)
}

function Enable-SpotXLabClientOffline {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SpotifyPath
    )

    if (-not (Test-Path -LiteralPath $SpotifyPath -PathType Container)) {
        return
    }

    $storagePath = Join-Path $SpotifyPath 'Storage'
    if (-not (Test-Path -LiteralPath $storagePath -PathType Container)) {
        New-Item -ItemType Directory -Path $storagePath -Force | Out-Null
    }

    foreach ($prefsPath in @(Get-SpotXLabPrefsPaths -SpotifyPath $SpotifyPath)) {
        Set-SpotXLabPreference -PrefsPath $prefsPath -Name 'app.offline-mode' -Value 'true'
        Set-SpotXLabPreference -PrefsPath $prefsPath -Name 'network.proxy.mode' -Value '0'
        Set-SpotXLabPreference -PrefsPath $prefsPath -Name 'storage.last-location' -Value ('"{0}"' -f ($storagePath -replace '\\', '\\'))
    }
}

function Disable-SpotXLabClientOffline {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SpotifyPath
    )

    if (-not (Test-Path -LiteralPath $SpotifyPath -PathType Container)) {
        return
    }

    foreach ($prefsPath in @(Get-SpotXLabPrefsPaths -SpotifyPath $SpotifyPath)) {
        Set-SpotXLabPreference -PrefsPath $prefsPath -Name 'app.offline-mode' -Value 'false'
        Set-SpotXLabPreference -PrefsPath $prefsPath -Name 'network.proxy.mode' -Value '0'
    }
}

function Initialize-SpotXLabLocalAppData {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WorkspaceLocalSpotifyPath
    )

    if (Test-Path -LiteralPath $WorkspaceLocalSpotifyPath -PathType Container) {
        return
    }

    $sourceLocalSpotify = Join-Path $env:LOCALAPPDATA 'Spotify'
    if (-not (Test-Path -LiteralPath $sourceLocalSpotify -PathType Container)) {
        return
    }

    $destinationParent = Split-Path -Parent $WorkspaceLocalSpotifyPath
    if (-not (Test-Path -LiteralPath $destinationParent -PathType Container)) {
        New-Item -ItemType Directory -Path $destinationParent -Force | Out-Null
    }

    Write-Host "Seeding lab LocalAppData from: $sourceLocalSpotify"
    Copy-Item -Path $sourceLocalSpotify -Destination $destinationParent -Recurse -Force -ErrorAction SilentlyContinue
}

function Remove-SpotXLabRuntimeCachePath {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WorkspaceLocalSpotifyPath,
        [Parameter(Mandatory = $true)]
        [string]$RelativePath
    )

    if (-not (Test-Path -LiteralPath $WorkspaceLocalSpotifyPath -PathType Container)) {
        return
    }

    $root = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $WorkspaceLocalSpotifyPath).Path).TrimEnd('\')
    $target = [System.IO.Path]::GetFullPath((Join-Path $root $RelativePath))
    if (-not $target.StartsWith($root + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to remove cache path outside lab Spotify profile: $target"
    }
    if (Test-Path -LiteralPath $target -PathType Container) {
        Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Clear-SpotXLabRuntimeCaches {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WorkspaceLocalSpotifyPath,
        [bool]$PreserveBrowserUserData = $false
    )

    $cachePaths = @(
        'Data',
        'BrowserMetrics',
        'Default\Cache',
        'Default\Code Cache',
        'Default\GPUCache',
        'Default\Service Worker\CacheStorage',
        'Default\Service Worker\ScriptCache',
        'GrShaderCache',
        'ShaderCache'
    )
    if (-not $PreserveBrowserUserData) {
        $cachePaths += 'BrowserUserData'
    }

    foreach ($cachePath in $cachePaths) {
        Remove-SpotXLabRuntimeCachePath -WorkspaceLocalSpotifyPath $WorkspaceLocalSpotifyPath -RelativePath $cachePath
    }
}

function Set-SpotXLabFixtureProbeMode {
    param(
        [Parameter(Mandatory = $true)]
        [string]$FixturePath,
        [Parameter(Mandatory = $true)]
        [bool]$Enabled
    )

    $fixtureDir = Split-Path -Parent $FixturePath
    if (-not (Test-Path -LiteralPath $fixtureDir -PathType Container)) {
        New-Item -ItemType Directory -Path $fixtureDir -Force | Out-Null
    }

    if (Test-Path -LiteralPath $FixturePath -PathType Leaf) {
        $fixture = Get-Content -LiteralPath $FixturePath -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    else {
        $fixture = [pscustomobject]@{
            enabled = $false
            forceOffline = $true
            showMarkers = $false
            tracks = @()
        }
    }

    $properties = [ordered]@{}
    foreach ($property in $fixture.PSObject.Properties) {
        if ($property.Name -ne 'probe') {
            $properties[$property.Name] = $property.Value
        }
    }
    $properties['probe'] = $Enabled

    $json = ([pscustomobject]$properties) | ConvertTo-Json -Depth 20
    [System.IO.File]::WriteAllText($FixturePath, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
}

function Update-SpotXLabOfflineHelper {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SpotifyPath,
        [Parameter(Mandatory = $true)]
        [string]$FixturePath,
        [Parameter(Mandatory = $true)]
        [string]$LabRoot,
        [Parameter(Mandatory = $true)]
        [string]$WorkspaceProfilePath,
        [bool]$SkipIfUnchanged = $false,
        [bool]$DisableOfflineHelper = $false
    )

    $templatePath = Join-Path $LabRoot 'helpers\js-helper\offlineFixture.js'
    $runtimeBoundaryPath = Join-Path $LabRoot 'helpers\js-helper\studify\runtimeBoundary.js'
    $studifyModulePaths = @(
        (Join-Path $LabRoot 'helpers\js-helper\studify\modeStore.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\networkMonitor.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\backendClient.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\playlistIconCache.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\bridge.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\reactPatch.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\downloadInterceptor.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\playlistScrollCapture.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\playback\playbackQueue.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\playback\playbackStore.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\playback\playbackSelectors.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\playback\playbackController.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\components\homeView.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\components\playlistPage.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\components\rightPanel.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\components\bottomPlayerTemplate.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\components\bottomPlayer.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\components\nativeBottomPlayerAdapter.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offlineShell.js')
    )
    $studifyStylePaths = @(
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\styles\shell.css'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\styles\homeView.css'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\styles\playlistPage.css'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\styles\trackRows.css'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\styles\rightPanel.css'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\styles\bottomPlayer.css')
    )
    $archivePath = Join-Path (Join-Path $SpotifyPath 'Apps') 'xpui.spa'

    function Get-OfflineHelperFingerprint {
        param([string]$TemplatePath, [string]$FixturePath, [string]$RuntimeBoundaryPath, [string[]]$StudifyModulePaths, [string[]]$StudifyStylePaths)

        $templateHash = if (Test-Path -LiteralPath $TemplatePath -PathType Leaf) {
            (Get-FileHash -LiteralPath $TemplatePath -Algorithm SHA256).Hash
        } else {
            ''
        }

        $fixtureHash = if (Test-Path -LiteralPath $FixturePath -PathType Leaf) {
            (Get-FileHash -LiteralPath $FixturePath -Algorithm SHA256).Hash
        } else {
            ''
        }

        $runtimeBoundaryHash = if (Test-Path -LiteralPath $RuntimeBoundaryPath -PathType Leaf) {
            (Get-FileHash -LiteralPath $RuntimeBoundaryPath -Algorithm SHA256).Hash
        } else {
            ''
        }

        $studifyModuleHash = (($StudifyModulePaths | ForEach-Object {
            if (Test-Path -LiteralPath $_ -PathType Leaf) {
                (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash
            } else {
                'missing'
            }
        }) -join ',')

        $studifyStyleHash = (($StudifyStylePaths | ForEach-Object {
            if (Test-Path -LiteralPath $_ -PathType Leaf) {
                (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash
            } else {
                'missing'
            }
        }) -join ',')

        return ($templateHash + '|' + $runtimeBoundaryHash + '|' + $studifyModuleHash + '|' + $studifyStyleHash + '|' + $fixtureHash + '|disable=' + $DisableOfflineHelper + '|v8')
    }

    $fingerprint = Get-OfflineHelperFingerprint -TemplatePath $templatePath -FixturePath $FixturePath -RuntimeBoundaryPath $runtimeBoundaryPath -StudifyModulePaths $studifyModulePaths -StudifyStylePaths $studifyStylePaths
    if ($SkipIfUnchanged -and (Test-Path -LiteralPath $offlineHelperFingerprintPath -PathType Leaf)) {
        try {
            $previous = Get-Content -LiteralPath $offlineHelperFingerprintPath -Raw -Encoding UTF8
            if (($previous -replace '\\r','').Trim() -eq $fingerprint) {
                return
            }
        }
        catch {
        }
    }

    if (-not (Test-Path -LiteralPath $templatePath -PathType Leaf)) {
        throw "Offline helper template not found: $templatePath"
    }
    if (-not (Test-Path -LiteralPath $archivePath -PathType Leaf)) {
        throw "Patched xpui.spa not found: $archivePath"
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $entryName = 'spotx-helper/offlineFixture.js'
    $scriptVersion = if ($fingerprint.Length -gt 16) { $fingerprint.Substring(0, 16) } else { $fingerprint }
    $scriptTag = '<script defer="defer" src="/spotx-helper/offlineFixture.js?v=' + $scriptVersion + '"></script>'

    function Update-SpotXLabIndexHelperReference {
        param(
            [Parameter(Mandatory = $true)]
            [System.IO.Compression.ZipArchive]$Archive,
            [Parameter(Mandatory = $true)]
            [bool]$Enabled
        )

        $indexEntry = $Archive.GetEntry('index.html')
        if (-not $indexEntry) {
            return
        }

        $stream = $indexEntry.Open()
        $reader = [System.IO.StreamReader]::new($stream)
        $indexContent = $reader.ReadToEnd()
        $reader.Dispose()
        $stream.Dispose()

        $indexContent = [regex]::Replace($indexContent, '<script\s+defer="defer"\s+src="/spotx-helper/offlineFixture\.js(?:\?[^"]*)?"></script>', '')

        if ($Enabled) {
            $scriptTagIndex = $indexContent.IndexOf('<script')
            $headTagIndex = $indexContent.IndexOf('</head>')
            if ($scriptTagIndex -ge 0) {
                $indexContent = $indexContent.Insert($scriptTagIndex, $scriptTag)
            }
            elseif ($headTagIndex -ge 0) {
                $indexContent = $indexContent.Insert($headTagIndex, $scriptTag)
            }
        }

        $indexEntry.Delete()
        $newIndexEntry = $Archive.CreateEntry('index.html').Open()
        $writer = [System.IO.StreamWriter]::new($newIndexEntry, [System.Text.UTF8Encoding]::new($false))
        $writer.Write($indexContent)
        $writer.Dispose()
        $newIndexEntry.Dispose()
    }

    if ($DisableOfflineHelper) {
        $archive = $null
        try {
            $archive = [System.IO.Compression.ZipFile]::Open($archivePath, 'Update')
            $entry = $archive.GetEntry($entryName)
            if ($entry) {
                $entry.Delete()
            }
            Update-SpotXLabIndexHelperReference -Archive $archive -Enabled:$false
        }
        finally {
            if ($archive) {
                $archive.Dispose()
            }
        }

        $extractHelperPath = Join-Path $WorkspaceProfilePath 'xpui-extract\spotx-helper\offlineFixture.js'
        if (Test-Path -LiteralPath $extractHelperPath -PathType Leaf) {
            Remove-Item -LiteralPath $extractHelperPath -Force
        }

        Set-Content -LiteralPath $offlineHelperFingerprintPath -Value $fingerprint -Encoding UTF8
        return
    }

    $fixtureJson = '{"enabled":false,"tracks":[]}'
    if (Test-Path -LiteralPath $FixturePath -PathType Leaf) {
        $fixtureJson = Get-Content -LiteralPath $FixturePath -Raw -Encoding UTF8 | ConvertFrom-Json | ConvertTo-Json -Depth 20 -Compress
    }

    $runtimeBoundary = if (Test-Path -LiteralPath $runtimeBoundaryPath -PathType Leaf) {
        Get-Content -LiteralPath $runtimeBoundaryPath -Raw -Encoding UTF8
    } else {
        ''
    }

    $template = Get-Content -LiteralPath $templatePath -Raw -Encoding UTF8
    $helper = $template.Replace('/* SPOTX_OFFLINE_FIXTURES_JSON */ {"enabled":false,"tracks":[]}', $fixtureJson)
    $availableStudifyModules = @($studifyModulePaths | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf })
    if ($availableStudifyModules.Count -eq $studifyModulePaths.Count) {
        $componentCss = (($studifyStylePaths | ForEach-Object {
            if (Test-Path -LiteralPath $_ -PathType Leaf) {
                Get-Content -LiteralPath $_ -Raw -Encoding UTF8
            }
        }) -join [Environment]::NewLine)
        $componentCssJson = $componentCss | ConvertTo-Json -Compress
        $moduleSource = (($studifyModulePaths | ForEach-Object {
            Get-Content -LiteralPath $_ -Raw -Encoding UTF8
        }) -join [Environment]::NewLine)
        $helper = "window.__studifyEmbeddedFixture = $fixtureJson;" + [Environment]::NewLine + "window.__studifyOfflineComponentCss = $componentCssJson;" + [Environment]::NewLine + $moduleSource
    }
    elseif (-not [string]::IsNullOrWhiteSpace($runtimeBoundary)) {
        $helper = $runtimeBoundary + [Environment]::NewLine + $helper
    }

    $archive = $null
    try {
        $archive = [System.IO.Compression.ZipFile]::Open($archivePath, 'Update')
        $entry = $archive.GetEntry($entryName)
        if ($entry) {
            $entry.Delete()
        }
        $stream = $archive.CreateEntry($entryName).Open()
        $writer = [System.IO.StreamWriter]::new($stream, [System.Text.UTF8Encoding]::new($false))
        $writer.Write($helper)
        $writer.Dispose()
        $stream.Dispose()
        Update-SpotXLabIndexHelperReference -Archive $archive -Enabled:$true
    }
    finally {
        if ($archive) {
            $archive.Dispose()
        }
    }

    $extractHelperPath = Join-Path $WorkspaceProfilePath 'xpui-extract\spotx-helper\offlineFixture.js'
    $extractHelperDir = Split-Path -Parent $extractHelperPath
    if (Test-Path -LiteralPath $extractHelperDir -PathType Container) {
        [System.IO.File]::WriteAllText($extractHelperPath, $helper, [System.Text.UTF8Encoding]::new($false))
    }

    Set-Content -LiteralPath $offlineHelperFingerprintPath -Value $fingerprint -Encoding UTF8
}

function Repair-SpotXLabArchivePathSeparators {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SpotifyPath
    )

    $archivePath = Join-Path (Join-Path $SpotifyPath 'Apps') 'xpui.spa'
    if (-not (Test-Path -LiteralPath $archivePath -PathType Leaf)) {
        throw "Patched xpui.spa not found: $archivePath"
    }

    $archive = $null
    $createdCount = 0
    try {
        $archive = [System.IO.Compression.ZipFile]::Open($archivePath, 'Update')
        $backslashEntries = @($archive.Entries | Where-Object { $_.FullName.Contains('\') })
        foreach ($entry in $backslashEntries) {
            $slashName = $entry.FullName -replace '\\', '/'
            if ($archive.GetEntry($slashName)) {
                continue
            }

            $newEntry = $archive.CreateEntry($slashName, [System.IO.Compression.CompressionLevel]::Optimal)
            $sourceStream = $entry.Open()
            try {
                $targetStream = $newEntry.Open()
                try {
                    $sourceStream.CopyTo($targetStream)
                }
                finally {
                    $targetStream.Dispose()
                }
            }
            finally {
                $sourceStream.Dispose()
            }
            $createdCount++
        }
    }
    finally {
        if ($archive) {
            $archive.Dispose()
        }
    }

    if ($createdCount -gt 0) {
        Write-Host "Normalized $createdCount xpui.spa archive entries to forward-slash paths."
    }
}
function Start-SpotXLabSpotify {
    param(
        [Parameter(Mandatory = $true)]
        [System.IO.FileInfo]$SpotifyExe,
        [Parameter(Mandatory = $true)]
        [string]$WorkspaceProfilePath,
        [Parameter(Mandatory = $true)]
        [string]$WorkspaceLocalAppDataPath,
        [string[]]$Arguments = @()
    )

    $startParams = @{
        FilePath         = $SpotifyExe.FullName
        WorkingDirectory = $SpotifyExe.DirectoryName
        PassThru         = $true
        WindowStyle      = 'Normal'
    }
    if ($Arguments.Count -gt 0) {
        $startParams['ArgumentList'] = $Arguments
    }

    $originalAppData = $env:APPDATA
    $originalLocalAppData = $env:LOCALAPPDATA
    try {
        $env:APPDATA = $WorkspaceProfilePath
        $env:LOCALAPPDATA = $WorkspaceLocalAppDataPath
        return Start-Process @startParams
    }
    finally {
        $env:APPDATA = $originalAppData
        $env:LOCALAPPDATA = $originalLocalAppData
    }
}

if ($CleanupNetworkRules) {
    if (-not (Test-SpotXLabAdministrator)) {
        throw "Firewall cleanup requires an elevated PowerShell/terminal."
    }
    Remove-SpotXLabFirewallRules -Profile $Profile
    Write-Host "Removed SpotX Lab firewall rules for profile '$Profile'."
    return
}

if (-not (Test-Path $runner)) {
    throw "Runner not found: $runner"
}
if (-not (Test-Path $SpotifySourcePath)) {
    throw "Spotify source not found: $SpotifySourcePath"
}

if (-not (Test-Path $workspaceRoot)) {
    New-Item -ItemType Directory -Path $workspaceRoot -Force | Out-Null
}

$instanceExists = Test-Path $workspaceSpotify -PathType Container
$needRecreate = $ForceRecreate -or -not $instanceExists -or $Repatch -or -not (Test-Path $readyFlag)

if ($needRecreate) {
    $runArgs = @(
        '-NoProfile'
        '-ExecutionPolicy'
        'Bypass'
        '-File'
        $runner
        '-Profile'
        $Profile
        '-SpotifySourcePath'
        $SpotifySourcePath
        '-LabRoot'
        $labRoot
    )
    if ($OfflineMode) {
        $runArgs += '-OfflineMode'
    }
    if ($ForceRecreate) {
        $runArgs += '-ForceRecreate'
    }

    Write-Host "Starting SpotX one-click"
    Write-Host "Profile: $Profile"
    Write-Host "Source : $SpotifySourcePath"
    Write-Host "Workspace: $workspaceSpotify"
    Write-Host "Patch/prepare needed: $needRecreate (recreate=$ForceRecreate, repatch=$Repatch)"
    Write-Host "Invoking runner:"
    Write-Host ("  powershell.exe " + ($runArgs -join ' '))

    $runnerProc = Start-Process -FilePath 'powershell.exe' -ArgumentList $runArgs -Wait -PassThru -WindowStyle Normal
    if ($runnerProc.ExitCode -ne 0) {
        throw "Runner failed with exit code $($runnerProc.ExitCode). Open this file for details: $runner"
    }

    if (-not (Test-Path $workspaceSpotify -PathType Container)) {
        throw "Patched Spotify workspace not found after patch run: $workspaceSpotify"
    }

    Get-Date -Format o | Set-Content -LiteralPath $readyFlag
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

$hasMatchingNetworkRules = $false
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
        throw "Online mode is still blocked by an existing SpotX Lab firewall rule for this Spotify.exe. Run this once from an elevated terminal: powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Invoke-StudifyLab.ps1 -Action Cleanup -Profile $Profile"
    }
}

if (-not $NoStopExistingSpotify) {
    Stop-ExistingSpotifyProcesses
}

Initialize-SpotXLabLocalAppData -WorkspaceLocalSpotifyPath $workspaceLocalSpotify
if ($SkipRuntimeCacheClear) {
    Write-Host "Skipping SpotX runtime cache clear due fast startup."
} else {
    $preserveBrowserUserData = [bool]($StudifyHelper -and -not $ResetStudifyDownloadCache)
    Clear-SpotXLabRuntimeCaches -WorkspaceLocalSpotifyPath $workspaceLocalSpotify -PreserveBrowserUserData:$preserveBrowserUserData
    if ($preserveBrowserUserData) {
        Write-Host "Preserving SpotX browser user data so Studify download database/localStorage survives this launch."
    }
}
if (-not (Test-Path -LiteralPath $workspaceBrowserData -PathType Container)) {
    New-Item -ItemType Directory -Path $workspaceBrowserData -Force | Out-Null
}

if ($Probe -and $NoProbe) {
    throw "Pass only one of -Probe or -NoProbe."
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
Set-SpotXLabFixtureProbeMode -FixturePath $offlineFixturePath -Enabled $probeEnabled
Write-Host ("Offline fixture probe mode: " + ($(if ($probeEnabled) { 'enabled' } else { 'disabled' })))

$studifyRuntimeConfigScript = Join-Path $PSScriptRoot 'Set-StudifyRuntimeConfig.ps1'
if (Test-Path -LiteralPath $studifyRuntimeConfigScript -PathType Leaf) {
    $resetPlaylistCaptureCache = [bool]$ResetStudifyDownloadCache
    & $studifyRuntimeConfigScript `
        -FixturePath $offlineFixturePath `
        -Mode $studifyRuntimeMode `
        -ProbeEnabled $probeEnabled `
        -DisableOfflineHome:$DisableOfflineHome `
        -DisableOfflinePlaylists:$DisableOfflinePlaylists `
        -ResetPlaylistCaptureCache:$resetPlaylistCaptureCache
    Write-Host ("Studify runtime config: " + $studifyRuntimeMode)
    if ($resetPlaylistCaptureCache) {
        Write-Host "Studify playlist capture cache reset requested for this launch."
    }
}
if ($StudifyHelper) {
    Start-StudifyHelperServices
}
$disableStudifyHelper = $Online -and -not $StudifyHelper
Update-SpotXLabOfflineHelper -SpotifyPath $spotifyExe.DirectoryName -FixturePath $offlineFixturePath -LabRoot $labRoot -WorkspaceProfilePath $workspaceProfile -SkipIfUnchanged:$FastStartup -DisableOfflineHelper:$disableStudifyHelper
if ($disableStudifyHelper) {
    Write-Host "Studify offline helper removed from patched Spotify archive for online mode."
}
else {
    Write-Host "Studify offline helper refreshed in patched Spotify archive."
}
Repair-SpotXLabArchivePathSeparators -SpotifyPath $spotifyExe.DirectoryName

Write-Host ('Launching: ' + $spotifyExe.FullName)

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
$spotifyProcess = Start-SpotXLabSpotify -SpotifyExe $spotifyExe -WorkspaceProfilePath $workspaceProfile -WorkspaceLocalAppDataPath $workspaceLocalAppData -Arguments $launchArgs
Write-Host ('Spotify started. PID=' + $spotifyProcess.Id)
