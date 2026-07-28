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

function Test-StudifyServiceCacheRoot {
    param(
        [Parameter(Mandatory = $true)][string]$Uri,
        [Parameter(Mandatory = $true)][string]$ExpectedCacheRoot,
        [string]$ExpectedLocalMediaRoot = '',
        [string]$ExpectedProfile = '',
        [string]$ExpectedSoulseekBootstrapMode = ''
    )

    try {
        $health = Invoke-RestMethod -Uri $Uri -TimeoutSec 2 -ErrorAction Stop
        $actual = if ($health.PSObject.Properties.Name -contains 'cacheRoot') { [string]$health.cacheRoot } else { '' }
        if (-not $actual) { return $false }
        if ([System.IO.Path]::GetFullPath($actual).TrimEnd('\') -ine [System.IO.Path]::GetFullPath($ExpectedCacheRoot).TrimEnd('\')) {
            return $false
        }
        if ($ExpectedLocalMediaRoot) {
            $actualMediaRoot = if ($health.PSObject.Properties.Name -contains 'localMediaRoot') { [string]$health.localMediaRoot } else { '' }
            if (-not $actualMediaRoot) { return $false }
            if ([System.IO.Path]::GetFullPath($actualMediaRoot).TrimEnd('\') -ine [System.IO.Path]::GetFullPath($ExpectedLocalMediaRoot).TrimEnd('\')) {
                return $false
            }
        }
        if ($ExpectedProfile) {
            $actualProfile = if ($health.PSObject.Properties.Name -contains 'profile') { [string]$health.profile } else { '' }
            if ($actualProfile -ine $ExpectedProfile) {
                return $false
            }
        }
        if ($ExpectedSoulseekBootstrapMode) {
            $actualMode = if ($health.PSObject.Properties.Name -contains 'soulseekBootstrapMode') { [string]$health.soulseekBootstrapMode } else { '' }
            if ($actualMode -ine $ExpectedSoulseekBootstrapMode) {
                return $false
            }
        }
        return $true
    }
    catch {
        return $false
    }
}

function Stop-StudifyMismatchedService {
    param(
        [Parameter(Mandatory = $true)][string]$Uri,
        [Parameter(Mandatory = $true)][int]$Port,
        [Parameter(Mandatory = $true)][string]$ExpectedCacheRoot,
        [string]$ExpectedLocalMediaRoot = '',
        [string]$ExpectedProfile = '',
        [string]$ExpectedSoulseekBootstrapMode = ''
    )

    if ((Test-StudifyHttpEndpoint -Uri $Uri) -and -not (Test-StudifyServiceCacheRoot -Uri $Uri -ExpectedCacheRoot $ExpectedCacheRoot -ExpectedLocalMediaRoot $ExpectedLocalMediaRoot -ExpectedProfile $ExpectedProfile -ExpectedSoulseekBootstrapMode $ExpectedSoulseekBootstrapMode)) {
        $listenerPid = Get-StudifyListenerProcessId -Port $Port
        if ($listenerPid -gt 0) {
            try {
                Stop-Process -Id $listenerPid -Force -ErrorAction Stop
            }
            catch {
                throw "Studify service PID $listenerPid on port $Port uses a different cache root and could not be stopped. Open PowerShell as Administrator, run: taskkill /PID $listenerPid /F ; then rerun Start-SpotXLab-Dev.ps1. $($_.Exception.Message)"
            }
            Start-Sleep -Milliseconds 300
        }
    }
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

function Set-StudifyServicePid {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Name,
        [Parameter(Mandatory = $true)]
        [int]$ProcessId
    )

    if (-not (Test-Path -LiteralPath $studifyServiceStateDir -PathType Container)) {
        New-Item -ItemType Directory -Path $studifyServiceStateDir -Force | Out-Null
    }
    $pidPath = Join-Path $studifyServiceStateDir ($Name + '.pid')
    [System.IO.File]::WriteAllText($pidPath, [string]$ProcessId, [System.Text.UTF8Encoding]::new($false))
}

function Get-StudifyListenerProcessId {
    param([Parameter(Mandatory = $true)][int]$Port)

    $listener = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($listener -and $listener.OwningProcess -gt 0) {
        return [int]$listener.OwningProcess
    }
    return 0
}

function Start-StudifyHelperServices {
    if (-not (Test-Path -LiteralPath $studifyServiceLogDir -PathType Container)) {
        New-Item -ItemType Directory -Path $studifyServiceLogDir -Force | Out-Null
    }
    if (-not (Test-Path -LiteralPath $studifyDownloadCacheRoot -PathType Container)) {
        New-Item -ItemType Directory -Path $studifyDownloadCacheRoot -Force | Out-Null
    }

    $mediaHealth = "http://127.0.0.1:$studifyLocalMediaPort/health"
    Stop-StudifyMismatchedService -Uri $mediaHealth -Port $studifyLocalMediaPort -ExpectedCacheRoot $studifyDownloadCacheRoot -ExpectedLocalMediaRoot $studifyLocalDownloadsPath
    if (Test-StudifyHttpEndpoint -Uri $mediaHealth) {
        $mediaPid = Get-StudifyListenerProcessId -Port $studifyLocalMediaPort
        if ($mediaPid -gt 0) { Set-StudifyServicePid -Name 'media-server' -ProcessId $mediaPid }
        Write-Host "Studify local media server already listening at $mediaHealth."
    }
    else {
        if (-not (Test-Path -LiteralPath $studifyLocalDownloadsPath -PathType Container)) {
            throw "Studify local downloads folder not found: $studifyLocalDownloadsPath"
        }

        $mediaServerScript = Join-Path $spotxLabScriptsRoot 'Start-StudifyLocalMediaServer.ps1'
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
        Set-StudifyServicePid -Name 'media-server' -ProcessId $mediaProcess.Id
        Write-Host "Studify local media server started. PID=$($mediaProcess.Id) URL=$mediaHealth"
    }

    $downloadHealth = "http://[::1]:$downloadHandlePort/health"
    Stop-StudifyMismatchedService -Uri $downloadHealth -Port $downloadHandlePort -ExpectedCacheRoot $studifyDownloadCacheRoot -ExpectedLocalMediaRoot $studifyLocalDownloadsPath -ExpectedProfile $safeServiceProfile -ExpectedSoulseekBootstrapMode $studifySoulseekBootstrapMode
    if (Test-StudifyHttpEndpoint -Uri $downloadHealth) {
        $downloadPid = Get-StudifyListenerProcessId -Port $downloadHandlePort
        if ($downloadPid -gt 0) { Set-StudifyServicePid -Name 'download-handle' -ProcessId $downloadPid }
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
    $previousLocalMediaRoot = $env:STUDIFY_LOCAL_MEDIA_ROOT
    $previousStudifyProfile = $env:STUDIFY_PROFILE
    $previousSoulseekBootstrapMode = $env:STUDIFY_SOULSEEK_BOOTSTRAP_MODE
    try {
        $env:STUDIFY_DOWNLOAD_CACHE_ROOT = $studifyDownloadCacheRoot
        $env:STUDIFY_LOCAL_MEDIA_ROOT = $studifyLocalDownloadsPath
        $env:DOWNLOAD_HANDLE_HOST = $downloadHandleHost
        $env:DOWNLOAD_HANDLE_PORT = [string]$downloadHandlePort
        $env:STUDIFY_PROFILE = $safeServiceProfile
        $env:STUDIFY_SOULSEEK_BOOTSTRAP_MODE = $studifySoulseekBootstrapMode
        $downloadProcess = Start-Process -FilePath $nodeCommand.Source -ArgumentList @('server.js') -WorkingDirectory $downloadHandleRoot -PassThru -WindowStyle Hidden -RedirectStandardOutput $downloadStdout -RedirectStandardError $downloadStderr
    }
    finally {
        $env:STUDIFY_DOWNLOAD_CACHE_ROOT = $previousCacheRoot
        $env:DOWNLOAD_HANDLE_HOST = $previousHost
        $env:DOWNLOAD_HANDLE_PORT = $previousPort
        $env:STUDIFY_LOCAL_MEDIA_ROOT = $previousLocalMediaRoot
        $env:STUDIFY_PROFILE = $previousStudifyProfile
        $env:STUDIFY_SOULSEEK_BOOTSTRAP_MODE = $previousSoulseekBootstrapMode
    }

    if (-not (Wait-StudifyHttpEndpoint -Uri $downloadHealth -TimeoutSeconds 10)) {
        $tail = Get-StudifyLogTail -Path $downloadStderr
        throw "download-handle did not become ready on $downloadHealth. PID=$($downloadProcess.Id). $tail"
    }
    Set-StudifyServicePid -Name 'download-handle' -ProcessId $downloadProcess.Id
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
