param(
    [string]$Profile = 'default',
    [string]$SpotifySourcePath = (Join-Path $env:APPDATA 'Spotify'),
    [string]$LocalMediaRoot = $env:STUDIFY_LOCAL_MEDIA_ROOT,
    [int]$RemoteDebugPort = 9223,
    [int]$StartupTimeoutSeconds = 90,
    [switch]$Online,
    [switch]$NoClientOffline,
    [switch]$Probe,
    [switch]$OfflineMode,
    [switch]$StudifyHelper,
    [switch]$DisableOfflineHome,
    [switch]$DisableOfflinePlaylists,
    [ValidateSet('', 'online', 'offline')]
    [string]$StudifyInitialMode = '',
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
    param(
        [string]$WorkspacePath,
        [datetime]$StartedAfter = [datetime]::MinValue
    )

    if (-not (Test-Path -LiteralPath $WorkspacePath -PathType Container)) {
        return $null
    }

    $resolvedWorkspace = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $WorkspacePath).Path).TrimEnd('\')
    $processes = Get-CimInstance Win32_Process -Filter "Name = 'Spotify.exe'" | Where-Object {
        $_.ExecutablePath -and $_.ExecutablePath.StartsWith($resolvedWorkspace, [System.StringComparison]::OrdinalIgnoreCase)
    }
    if ($StartedAfter -gt [datetime]::MinValue) {
        $processes = $processes | Where-Object {
            if (-not $_.CreationDate) {
                return $false
            }
            try {
                $createdAt = [System.Management.ManagementDateTimeConverter]::ToDateTime($_.CreationDate)
                return $createdAt -ge $StartedAfter
            }
            catch {
                return $false
            }
        }
    }
    if (-not $processes) {
        return $null
    }

    return $processes | Sort-Object CreationDate -Descending | Select-Object -First 1
}

function Get-SpotXLabLogTail {
    param(
        [string[]]$Paths,
        [int]$Tail = 80
    )

    $lines = [System.Collections.Generic.List[string]]::new()
    foreach ($path in @($Paths)) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
            continue
        }

        $lines.Add("----- $path -----")
        foreach ($line in @(Get-Content -LiteralPath $path -Tail $Tail -ErrorAction SilentlyContinue)) {
            $lines.Add($line)
        }
    }

    return ($lines -join [Environment]::NewLine)
}

function Find-SpotXLabSpotifyProcessFromLauncherLog {
    param(
        [string]$LogPath,
        [string]$WorkspacePath
    )

    if (-not (Test-Path -LiteralPath $LogPath -PathType Leaf)) {
        return $null
    }
    if (-not (Test-Path -LiteralPath $WorkspacePath -PathType Container)) {
        return $null
    }

    $content = Get-Content -LiteralPath $LogPath -Raw -ErrorAction SilentlyContinue
    if (-not $content -or $content -notmatch 'Spotify started\. PID=(\d+)') {
        return $null
    }

    $pidValue = [int]$Matches[1]
    $resolvedWorkspace = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $WorkspacePath).Path).TrimEnd('\')
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $pidValue" -ErrorAction SilentlyContinue | Where-Object {
        $_.ExecutablePath -and $_.ExecutablePath.StartsWith($resolvedWorkspace, [System.StringComparison]::OrdinalIgnoreCase)
    } | Select-Object -First 1

    return $process
}

function Stop-StaleRemoteDebugPortOwner {
    param(
        [int]$Port
    )

    if ($Port -le 0) {
        return
    }

    $listeners = @(netstat -ano | Select-String -Pattern (":$Port\s+.*LISTENING\s+(\d+)$"))
    foreach ($listener in $listeners) {
        $pidText = $listener.Matches[0].Groups[1].Value
        if (-not $pidText) {
            continue
        }

        $pidValue = [int]$pidText
        $process = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
        if (-not $process) {
            continue
        }

        if ($process.ProcessName -notlike 'Spotify*') {
            throw "Remote debug port $Port is already in use by PID $pidValue ($($process.ProcessName)); refusing to attach tests to an unrelated process."
        }

        Write-Host "Stopping stale Spotify remote debug owner on port ${Port}: PID=$pidValue"
        Stop-Process -Id $pidValue -Force -ErrorAction Stop
        Start-Sleep -Milliseconds 750
    }
}

function Get-SpotXLabRemoteDebugTargets {
    param(
        [int]$Port
    )

    if ($Port -le 0) {
        return @()
    }

    try {
        return @(Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 1 -ErrorAction Stop)
    }
    catch {
        return @()
    }
}

function Test-SpotXLabRemoteDebugReady {
    param(
        [int]$Port
    )

    $targets = @(Get-SpotXLabRemoteDebugTargets -Port $Port)
    $pageTarget = @($targets | Where-Object {
        $_.type -eq 'page' -and $_.webSocketDebuggerUrl
    } | Select-Object -First 1)[0]

    return [bool]$pageTarget
}

function Get-SpotXLabPortDiagnostics {
    param(
        [int]$Port
    )

    if ($Port -le 0) {
        return "Remote debug port disabled."
    }

    $lines = @(netstat -ano | Select-String -Pattern (":$Port\s+"))
    if (-not $lines -or $lines.Count -eq 0) {
        return "No process is listening on or connected to port $Port."
    }

    return ($lines | ForEach-Object { $_.Line }) -join [Environment]::NewLine
}

function Wait-SpotXLabRemoteDebugReady {
    param(
        [int]$Port,
        [int]$TimeoutSeconds = 30
    )

    if ($Port -le 0) {
        return $true
    }

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        if (Test-SpotXLabRemoteDebugReady -Port $Port) {
            return $true
        }
        Start-Sleep -Milliseconds 250
    } while ((Get-Date) -lt $deadline)

    return $false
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
if ($LocalMediaRoot) {
    $launcherArgs += '-LocalMediaRoot'
    $launcherArgs += $LocalMediaRoot
}

if ($Probe) { $launcherArgs += '-Probe' }
if ($OfflineMode) { $launcherArgs += '-OfflineMode' }
if ($Online) { $launcherArgs += '-Online' }
if ($StudifyHelper) { $launcherArgs += '-StudifyHelper' }
if ($StudifyInitialMode) {
    $launcherArgs += '-StudifyInitialMode'
    $launcherArgs += $StudifyInitialMode
}
if ($NoClientOffline) { $launcherArgs += '-NoClientOffline' }
if ($DisableOfflineHome) { $launcherArgs += '-DisableOfflineHome' }
if ($DisableOfflinePlaylists) { $launcherArgs += '-DisableOfflinePlaylists' }
if ($NoStopExistingSpotify) { $launcherArgs += '-NoStopExistingSpotify' }
if ($ForceRecreate) { $launcherArgs += '-ForceRecreate' }

if (-not (Test-Path -LiteralPath $workspaceSpotify -PathType Container)) {
    Write-Host "Preparing SpotX lab workspace for profile '$Profile'..."
} else {
    Write-Host "Reusing SpotX lab workspace for profile '$Profile'..."
}

$outputDir = Split-Path -Path $OutputPath -Parent
if (-not (Test-Path -LiteralPath $outputDir -PathType Container)) {
    New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
}

$launcherStdout = Join-Path $outputDir 'spotx-launcher.stdout.log'
$launcherStderr = Join-Path $outputDir 'spotx-launcher.stderr.log'
Remove-Item -LiteralPath $launcherStdout, $launcherStderr -Force -ErrorAction SilentlyContinue

if (-not $NoStopExistingSpotify) {
    Stop-StaleRemoteDebugPortOwner -Port $RemoteDebugPort
}

$launcherStartedAt = (Get-Date).AddSeconds(-1)
$proc = Start-Process -FilePath 'powershell.exe' `
    -ArgumentList $launcherArgs `
    -WindowStyle Hidden `
    -RedirectStandardOutput $launcherStdout `
    -RedirectStandardError $launcherStderr `
    -PassThru
$startTime = Get-Date
$spotifyProcess = $null
$deadline = $startTime.AddSeconds($StartupTimeoutSeconds)

while (-not $spotifyProcess -and (Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 250
    $spotifyProcess = Find-SpotXLabSpotifyProcess -WorkspacePath $workspaceSpotify -StartedAfter $launcherStartedAt
    $proc.Refresh()
    if (-not $spotifyProcess -and $proc.HasExited) {
        $graceDeadline = (Get-Date).AddSeconds(2)
        while (-not $spotifyProcess -and (Get-Date) -lt $graceDeadline) {
            Start-Sleep -Milliseconds 250
            $spotifyProcess = Find-SpotXLabSpotifyProcess -WorkspacePath $workspaceSpotify -StartedAfter $launcherStartedAt
        }
        if (-not $spotifyProcess) {
            $spotifyProcess = Find-SpotXLabSpotifyProcessFromLauncherLog -LogPath $launcherStdout -WorkspacePath $workspaceSpotify
        }
        if ($spotifyProcess) {
            break
        }
        $logTail = Get-SpotXLabLogTail -Paths @($launcherStdout, $launcherStderr)
        throw "SpotX lab launcher exited before Spotify started. ExitCode=$($proc.ExitCode). Logs: $([Environment]::NewLine)$logTail"
    }
}

if (-not $spotifyProcess) {
    $logTail = Get-SpotXLabLogTail -Paths @($launcherStdout, $launcherStderr)
    throw "Spotify process did not start from lab workspace within ${StartupTimeoutSeconds}s. LauncherPid=$($proc.Id). Logs: $([Environment]::NewLine)$logTail"
}

if ($RemoteDebugPort -gt 0) {
    $cdpTimeoutSeconds = [Math]::Max(15, [Math]::Min(45, [int]($StartupTimeoutSeconds / 2)))
    if (-not (Wait-SpotXLabRemoteDebugReady -Port $RemoteDebugPort -TimeoutSeconds $cdpTimeoutSeconds)) {
        $proc.Refresh()
        $logTail = Get-SpotXLabLogTail -Paths @($launcherStdout, $launcherStderr)
        $portDiagnostics = Get-SpotXLabPortDiagnostics -Port $RemoteDebugPort
        throw "Spotify started from lab workspace but DevTools/CDP did not become reachable on localhost:$RemoteDebugPort within ${cdpTimeoutSeconds}s. SpotifyPid=$($spotifyProcess.ProcessId). LauncherPid=$($proc.Id). LauncherExited=$($proc.HasExited). Port diagnostics: $([Environment]::NewLine)$portDiagnostics$([Environment]::NewLine)Logs: $([Environment]::NewLine)$logTail"
    }
}

$state = [pscustomobject]@{
    profile              = $Profile
    repoRoot             = $RepoRoot
    workspaceProfile     = $workspaceProfile
    workspaceSpotify     = $workspaceSpotify
    remoteDebugPort      = $RemoteDebugPort
    spotifyProcessId     = [int]$spotifyProcess.ProcessId
    launcherProcessId    = [int]$proc.Id
    launcherStdoutLog    = $launcherStdout
    launcherStderrLog    = $launcherStderr
    remoteDebugReady     = if ($RemoteDebugPort -gt 0) { $true } else { $false }
    sessionMode          = 'launched'
    helperFingerprint    = if (Test-Path -LiteralPath (Join-Path $workspaceProfile '.spotxlab.offline-helper.fingerprint') -PathType Leaf) { (Get-Content -LiteralPath (Join-Path $workspaceProfile '.spotxlab.offline-helper.fingerprint') -Raw -Encoding UTF8).Trim() } else { '' }
    spotifyVersion       = if ($spotifyProcess.ExecutablePath) { [string](Get-Item -LiteralPath $spotifyProcess.ExecutablePath).VersionInfo.FileVersion } else { '' }
    startedAt            = (Get-Date).ToString('o')
    startupSeconds       = [int]([math]::Max(1, [int](New-TimeSpan -Start $startTime -End (Get-Date)).TotalSeconds))
}

$state | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $OutputPath -Encoding UTF8
$state
