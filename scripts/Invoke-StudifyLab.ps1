param(
    [ValidateSet('Build', 'Run', 'BuildRun', 'Probe', 'Screenshot', 'SeedOffline', 'BuildRunProbe', 'Cleanup')]
    [string]$Action = 'BuildRunProbe',

    [ValidateSet('Offline', 'Online')]
    [string]$Mode = 'Offline',

    [string]$Profile = 'default',
    [string]$SpotifySourcePath = "$env:APPDATA\Spotify",
    [int]$RemoteDebugPort = 9223,
    [int]$WaitSeconds = 12,
    [string]$PlaylistName,
    [string]$SeedPath,
    [switch]$SeedOffline,
    [switch]$ShowMarkers,
    [switch]$DeepElementPatch,
    [switch]$PatchNetworkData,
    [switch]$Repatch,
    [switch]$ForceRecreate,
    [switch]$NoInitialProbe,
    [switch]$RuntimeProbe,
    [switch]$IncludeStorageValues,
    [switch]$CloseAfterCapture,
    [switch]$NoStopExistingSpotify,
    [switch]$FastStartup
)

$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$labRoot = Join-Path $repoRoot 'labs\spotx-lab'
$workspaceRoot = Join-Path $labRoot 'workspace'
$workspaceProfile = Join-Path $workspaceRoot $Profile
$workspaceSpotify = Join-Path $workspaceProfile 'spotify'
$runsRoot = Join-Path $workspaceRoot "_runs\$Profile"
$profilePath = Join-Path $labRoot "profiles\$Profile.json"
$fixturePath = Join-Path $workspaceProfile 'offline-fixtures.json'
$readyFlag = Join-Path $workspaceProfile '.spotxlab.ready'

$runner = Join-Path $PSScriptRoot 'Run-SpotxLab.ps1'
$launcher = Join-Path $PSScriptRoot 'Start-SpotXLab-OneClick.ps1'
$seedFixtureScript = Join-Path $PSScriptRoot 'Build-SpotXLabOfflineFixtureFromSeed.ps1'
$probeScript = Join-Path $PSScriptRoot 'Get-SpotXLabUiStateProbe.ps1'
$captureScript = Join-Path $PSScriptRoot 'Capture-SpotXLabWindow.ps1'
$mediaServerScript = Join-Path $PSScriptRoot 'Start-StudifyLocalMediaServer.ps1'
$localDownloadsPath = 'C:\Users\William\Desktop\Spotify'
$studifyDownloadCacheRoot = Join-Path $workspaceProfile 'studify-download-cache'
$localMediaPort = 43879
$timingLog = [ordered]@{}
$runStartTime = (Get-Date)

function New-StudifyRunBundle {
    param([string]$ActionName)

    if (-not (Test-Path -LiteralPath $runsRoot -PathType Container)) {
        New-Item -ItemType Directory -Path $runsRoot -Force | Out-Null
    }

    $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
    $safeAction = $ActionName.ToLowerInvariant() -replace '[^a-z0-9_.-]', '-'
    $path = Join-Path $runsRoot "$stamp-$safeAction"
    New-Item -ItemType Directory -Path $path -Force | Out-Null
    return $path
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

function Save-Text {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path,
        [string]$Text = ''
    )

    [System.IO.File]::WriteAllText($Path, $Text + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
}

function ConvertTo-CommandLineArgument {
    param([string]$Value)

    if ($null -eq $Value) {
        return '""'
    }
    if ($Value -notmatch '[\s"]') {
        return $Value
    }

    return '"' + ($Value -replace '\\(?=\\*")', '$0$0' -replace '"', '\"') + '"'
}

function ConvertTo-CommandLine {
    param([string[]]$Arguments)

    return ($Arguments | ForEach-Object { ConvertTo-CommandLineArgument -Value $_ }) -join ' '
}

function Record-Stage {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][scriptblock]$StageAction
    )

    $start = Get-Date
    try {
        & $StageAction
    }
    finally {
        $timingLog[$Name] = [math]::Round((New-TimeSpan -Start $start -End (Get-Date)).TotalMilliseconds, 2)
    }
}

function Save-RunTiming {
    param(
        [Parameter(Mandatory = $true)][string]$RunDir,
        [Parameter(Mandatory = $true)][string]$Status,
        [string]$ErrorMessage = ''
    )

    $timing = [ordered]@{
        action = $Action
        mode = $Mode
        profile = $Profile
        fastStartup = [bool]$FastStartup
        startedAt = $runStartTime.ToUniversalTime().ToString('o')
        finishedAt = (Get-Date).ToUniversalTime().ToString('o')
        status = $Status
        stages = $timingLog
    }
    if ($ErrorMessage) {
        $timing.error = $ErrorMessage
    }
    $timing.totalMs = [math]::Round((New-TimeSpan -Start $runStartTime -End (Get-Date)).TotalMilliseconds, 2)

    $timingPath = Join-Path $RunDir 'run-timing.json'
    Save-Text -Path $timingPath -Text (([pscustomobject]$timing) | ConvertTo-Json -Depth 10)
}

function Copy-IfExists {
    param(
        [string]$Source,
        [string]$Destination
    )

    if ($Source -and (Test-Path -LiteralPath $Source -PathType Leaf)) {
        Copy-Item -LiteralPath $Source -Destination $Destination -Force
    }
}

function Get-ProfilePatchPath {
    if (-not (Test-Path -LiteralPath $profilePath -PathType Leaf)) {
        return $null
    }

    try {
        $profileData = Get-Content -LiteralPath $profilePath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($profileData.runParameters -and $profileData.runParameters.patchesPath) {
            return Join-Path $labRoot $profileData.runParameters.patchesPath
        }
    }
    catch {
        return $null
    }

    return $null
}

function Write-RunMetadata {
    param(
        [string]$RunDir,
        [string]$Stage,
        [int]$SpotifyPid = 0,
        [string]$Status = 'running',
        [string]$ErrorMessage = ''
    )

    $metadata = [ordered]@{
        action = $Action
        stage = $Stage
        status = $Status
        profile = $Profile
        mode = $Mode
        spotifySourcePath = $SpotifySourcePath
        workspaceProfile = $workspaceProfile
        workspaceSpotify = $workspaceSpotify
        remoteDebugPort = $RemoteDebugPort
        playlistName = $PlaylistName
        seedPath = $SeedPath
        seedOffline = [bool]$SeedOffline
        showMarkers = [bool]$ShowMarkers
        deepElementPatch = [bool]$DeepElementPatch
        patchNetworkData = [bool]$PatchNetworkData
        spotifyPid = $SpotifyPid
        repatch = [bool]$Repatch
        forceRecreate = [bool]$ForceRecreate
        noInitialProbe = [bool]$NoInitialProbe
        runtimeProbe = [bool]$RuntimeProbe
        includeStorageValues = [bool]$IncludeStorageValues
        closeAfterCapture = [bool]$CloseAfterCapture
        fastStartup = [bool]$FastStartup
        startedAt = $script:StartedAt
        updatedAt = (Get-Date).ToUniversalTime().ToString('o')
    }
    if ($ErrorMessage) {
        $metadata.error = $ErrorMessage
    }

    $json = ([pscustomobject]$metadata) | ConvertTo-Json -Depth 8
    Save-Text -Path (Join-Path $RunDir 'run.json') -Text $json
}

function Save-RunSnapshots {
    param([string]$RunDir)

    Copy-IfExists -Source $profilePath -Destination (Join-Path $RunDir 'profile.json')
    Copy-IfExists -Source $fixturePath -Destination (Join-Path $RunDir 'offline-fixtures.json')

    $patchPath = Get-ProfilePatchPath
    if ($patchPath) {
        Copy-IfExists -Source $patchPath -Destination (Join-Path $RunDir 'patches.json')
    }

    $snapshot = [ordered]@{
        profilePath = $profilePath
        fixturePath = $fixturePath
        patchPath = $patchPath
        capturedAt = (Get-Date).ToUniversalTime().ToString('o')
    }
    Save-Text -Path (Join-Path $RunDir 'paths.json') -Text (([pscustomobject]$snapshot) | ConvertTo-Json -Depth 5)
}

function Invoke-LoggedProcess {
    param(
        [string]$RunDir,
        [string]$Name,
        [string[]]$Arguments,
        [int]$TimeoutSeconds = 0,
        [string]$SuccessPattern = ''
    )

    $stdout = Join-Path $RunDir "$Name.stdout.log"
    $stderr = Join-Path $RunDir "$Name.stderr.log"
    $argumentLine = ConvertTo-CommandLine -Arguments $Arguments
    $commandLine = "powershell.exe " + $argumentLine
    Save-Text -Path (Join-Path $RunDir "$Name.command.txt") -Text $commandLine

    if ($TimeoutSeconds -gt 0) {
        $proc = Start-Process -FilePath (Get-PowerShellExe) -ArgumentList $argumentLine -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr
        $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
        while (-not $proc.HasExited -and (Get-Date) -lt $deadline) {
            Start-Sleep -Milliseconds 500
            if ($SuccessPattern -and (Test-Path -LiteralPath $stdout -PathType Leaf)) {
                $text = Get-Content -LiteralPath $stdout -Raw -ErrorAction SilentlyContinue
                if ($text -match $SuccessPattern) {
                    try {
                        $proc.Kill()
                    }
                    catch {}
                    return @{
                        Stdout = $stdout
                        Stderr = $stderr
                    }
                }
            }
        }

        if (-not $proc.HasExited) {
            try {
                $proc.Kill()
            }
            catch {}
            throw "$Name timed out after $TimeoutSeconds seconds."
        }
    }
    else {
        $proc = Start-Process -FilePath (Get-PowerShellExe) -ArgumentList $argumentLine -Wait -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    }

    if ($null -ne $proc.ExitCode -and $proc.ExitCode -ne 0) {
        $errText = ''
        if (Test-Path -LiteralPath $stderr -PathType Leaf) {
            $errText = Get-Content -LiteralPath $stderr -Raw -ErrorAction SilentlyContinue
        }
        throw "$Name failed with exit code $($proc.ExitCode). $errText"
    }

    return @{
        Stdout = $stdout
        Stderr = $stderr
    }
}

function Get-SpotifyPidFromLog {
    param([string]$Path)

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        return 0
    }

    $text = Get-Content -LiteralPath $Path -Raw
    $match = [regex]::Match($text, 'Spotify started\. PID=(\d+)')
    if ($match.Success) {
        return [int]$match.Groups[1].Value
    }

    return 0
}

function Get-LabSpotifyProcesses {
    if (-not (Test-Path -LiteralPath $workspaceSpotify -PathType Container)) {
        return @()
    }

    $resolvedWorkspace = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $workspaceSpotify).Path).TrimEnd('\')
    return @(Get-CimInstance Win32_Process -Filter "Name = 'Spotify.exe'" -ErrorAction SilentlyContinue | Where-Object {
        $_.ExecutablePath -and $_.ExecutablePath.StartsWith($resolvedWorkspace, [System.StringComparison]::OrdinalIgnoreCase)
    })
}

function Stop-LabSpotifyProcesses {
    foreach ($process in @(Get-LabSpotifyProcesses)) {
        Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
    }
}

function Test-LocalMediaServer {
    try {
        $response = Invoke-WebRequest -Uri "http://127.0.0.1:$localMediaPort/health" -UseBasicParsing -TimeoutSec 1 -ErrorAction Stop
        return $response.StatusCode -eq 200
    }
    catch {
        return $false
    }
}

function Stop-StaleLocalMediaServer {
    $lines = @(netstat -ano | Select-String -Pattern ":$localMediaPort\s+.*LISTENING\s+(\d+)")
    foreach ($line in $lines) {
        $match = [regex]::Match([string]$line, 'LISTENING\s+(\d+)')
        if ($match.Success) {
            $pid = [int]$match.Groups[1].Value
            Stop-Process -Id $pid -Force -ErrorAction SilentlyContinue
        }
    }
}

function Start-LocalMediaServer {
    param(
        [string]$RunDir,
        [switch]$Async
    )

    if (Test-LocalMediaServer) {
        Save-Text -Path (Join-Path $RunDir 'media-server.txt') -Text "Studify local media server already listening at http://127.0.0.1:$localMediaPort/"
        return
    }
    Stop-StaleLocalMediaServer
    Start-Sleep -Milliseconds 300
    if (Test-LocalMediaServer) {
        Save-Text -Path (Join-Path $RunDir 'media-server.txt') -Text "Studify local media server recovered at http://127.0.0.1:$localMediaPort/"
        return
    }
    if (-not (Test-Path -LiteralPath $mediaServerScript -PathType Leaf)) {
        throw "Media server script not found: $mediaServerScript"
    }
    if (-not (Test-Path -LiteralPath $localDownloadsPath -PathType Container)) {
        throw "Local downloads folder not found: $localDownloadsPath"
    }
    if (-not (Test-Path -LiteralPath $studifyDownloadCacheRoot -PathType Container)) {
        New-Item -ItemType Directory -Path $studifyDownloadCacheRoot -Force | Out-Null
    }

    $stdout = Join-Path $RunDir 'media-server.stdout.log'
    $stderr = Join-Path $RunDir 'media-server.stderr.log'
    $args = ConvertTo-CommandLine -Arguments @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $mediaServerScript,
        '-RootPath', $localDownloadsPath,
        '-Port', [string]$localMediaPort,
        '-CacheRootPath', $studifyDownloadCacheRoot,
        '-RepoRootPath', $repoRoot
    )
    Save-Text -Path (Join-Path $RunDir 'media-server.command.txt') -Text "powershell.exe $args"
    $proc = Start-Process -FilePath (Get-PowerShellExe) -ArgumentList $args -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    Save-Text -Path (Join-Path $RunDir 'media-server.pid') -Text ([string]$proc.Id)

    if ($Async) {
        Save-Text -Path (Join-Path $RunDir 'media-server.txt') -Text "Studify local media server launch requested asynchronously. PID=$($proc.Id) URL=http://127.0.0.1:$localMediaPort/"
        return
    }

    $deadline = (Get-Date).AddSeconds(5)
    while ((Get-Date) -lt $deadline) {
        if (Test-LocalMediaServer) {
            Save-Text -Path (Join-Path $RunDir 'media-server.txt') -Text "Studify local media server started. PID=$($proc.Id) URL=http://127.0.0.1:$localMediaPort/"
            return
        }
        Start-Sleep -Milliseconds 250
    }

    throw "Local media server did not become ready on port $localMediaPort."
}

function Invoke-Build {
    param([string]$RunDir)

    if (-not (Test-Path -LiteralPath $runner -PathType Leaf)) {
        throw "Runner not found: $runner"
    }
    if (-not (Test-Path -LiteralPath $SpotifySourcePath -PathType Container)) {
        throw "Spotify source not found: $SpotifySourcePath"
    }
    if (-not (Test-Path -LiteralPath $profilePath -PathType Leaf)) {
        throw "Profile not found: $profilePath"
    }

    $args = @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $runner,
        '-Profile', $Profile,
        '-SpotifySourcePath', $SpotifySourcePath,
        '-LabRoot', $labRoot
    )
    if ($ForceRecreate) {
        $args += '-ForceRecreate'
    }
    if ($Mode -eq 'Offline') {
        $args += '-OfflineMode'
    }

    Invoke-LoggedProcess -RunDir $RunDir -Name 'build' -Arguments $args | Out-Null

    if (-not (Test-Path -LiteralPath $workspaceSpotify -PathType Container)) {
        throw "Workspace was not created: $workspaceSpotify"
    }
    Save-Text -Path $readyFlag -Text (Get-Date).ToUniversalTime().ToString('o')
}

function Invoke-SeedOfflineFixture {
    param([string]$RunDir)

    if (-not (Test-Path -LiteralPath $seedFixtureScript -PathType Leaf)) {
        throw "Seed fixture script not found: $seedFixtureScript"
    }

    $args = @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $seedFixtureScript,
        '-Profile', $Profile,
        '-Probe'
    )
    if ($PlaylistName) {
        $args += @('-PlaylistName', $PlaylistName)
    }
    if ($SeedPath) {
        $args += @('-SeedPath', $SeedPath)
    }
    if ($ShowMarkers) {
        $args += '-ShowMarkers'
    }
    if ($DeepElementPatch) {
        $args += '-DeepElementPatch'
    }
    if ($PatchNetworkData) {
        $args += '-PatchNetworkData'
    }

    Invoke-LoggedProcess -RunDir $RunDir -Name 'seed-offline' -Arguments $args | Out-Null
}

function Disable-OfflineFixtureForOnlineRuntime {
    param([string]$RunDir)

    $fixtureDir = Split-Path -Parent $fixturePath
    if (-not (Test-Path -LiteralPath $fixtureDir -PathType Container)) {
        New-Item -ItemType Directory -Path $fixtureDir -Force | Out-Null
    }

    if (Test-Path -LiteralPath $fixturePath -PathType Leaf) {
        Copy-Item -LiteralPath $fixturePath -Destination (Join-Path $RunDir 'offline-fixtures.before-online.json') -Force
    }

    $properties = [ordered]@{}
    if (Test-Path -LiteralPath $fixturePath -PathType Leaf) {
        try {
            $existingFixture = Get-Content -LiteralPath $fixturePath -Raw -Encoding UTF8 | ConvertFrom-Json
            foreach ($property in $existingFixture.PSObject.Properties) {
                $properties[$property.Name] = $property.Value
            }
        }
        catch {
            $properties.Clear()
        }
    }

    if (-not $properties.Contains('enabled')) {
        $properties['enabled'] = $false
    }
    if (-not $properties.Contains('tracks')) {
        $properties['tracks'] = @()
    }
    $properties['runtimeMode'] = 'online'
    $properties['forceOffline'] = $false
    $properties['probe'] = $false
    $properties['onlineRuntimePreparedAt'] = (Get-Date).ToUniversalTime().ToString('o')

    $fixture = $properties
    Save-Text -Path $fixturePath -Text (([pscustomobject]$fixture) | ConvertTo-Json -Depth 8)
}

function Invoke-Launch {
    param(
        [string]$RunDir,
        [bool]$FastStartup = $false
    )

    if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) {
        throw "Launcher not found: $launcher"
    }
    if (Test-Path -LiteralPath $fixturePath -PathType Leaf) {
        try {
            $fixture = Get-Content -LiteralPath $fixturePath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($fixture.enabled -and $fixture.tracks -and @($fixture.tracks | Where-Object { $_.localDownloadUrl }).Count -gt 0) {
                Start-LocalMediaServer -RunDir $RunDir -Async:([bool]$FastStartup)
            }
        }
        catch {
            Save-Text -Path (Join-Path $RunDir 'media-server.warning.txt') -Text "Media server startup skipped or failed: $($_.Exception.Message)"
            if (-not $FastStartup) {
                throw
            }
        }
    }

    $args = @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $launcher,
        '-Profile', $Profile,
        '-SpotifySourcePath', $SpotifySourcePath,
        '-RemoteDebugPort', $RemoteDebugPort
    )
    if ($RuntimeProbe) {
        $args += '-Probe'
    }
    else {
        $args += '-NoProbe'
    }

    if ($Mode -eq 'Online') {
        $args += '-Online'
    }
    else {
        $args += '-ClientOffline'
    }
    if ($Repatch) {
        $args += '-Repatch'
    }
    if ($ForceRecreate) {
        $args += '-ForceRecreate'
    }
    if ($NoStopExistingSpotify) {
        $args += '-NoStopExistingSpotify'
    }
    if ($FastStartup) {
        $args += '-SkipRuntimeCacheClear'
    }

    $result = Invoke-LoggedProcess -RunDir $RunDir -Name 'launch' -Arguments $args -TimeoutSeconds 120 -SuccessPattern 'Spotify started\. PID=\d+'
    $launchedPid = Get-SpotifyPidFromLog -Path $result.Stdout
    if ($launchedPid -le 0) {
        $errText = ''
        if (Test-Path -LiteralPath $result.Stderr -PathType Leaf) {
            $errText = Get-Content -LiteralPath $result.Stderr -Raw -ErrorAction SilentlyContinue
        }
        throw "Launch did not start Spotify. $errText"
    }
    return $launchedPid
}

function Invoke-Probe {
    param([string]$RunDir)

    if ($NoInitialProbe) {
        return
    }
    if (-not (Test-Path -LiteralPath $probeScript -PathType Leaf)) {
        throw "Probe script not found: $probeScript"
    }

    $output = Join-Path $RunDir 'ui-state.json'
    $args = @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $probeScript,
        '-Profile', $Profile,
        '-RemoteDebugPort', $RemoteDebugPort,
        '-OutputPath', $output,
        '-TimeoutSeconds', 20
    )
    if ($IncludeStorageValues) {
        $args += '-IncludeStorageValues'
    }

    Invoke-LoggedProcess -RunDir $RunDir -Name 'probe' -Arguments $args | Out-Null
}

function Invoke-Screenshot {
    param([string]$RunDir)

    if (-not (Test-Path -LiteralPath $captureScript -PathType Leaf)) {
        throw "Screenshot script not found: $captureScript"
    }

    $output = Join-Path $RunDir 'screenshot.png'
    $args = @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $captureScript,
        '-Profile', $Profile,
        '-OutputPath', $output,
        '-MaxWaitSeconds', 45
    )

    Invoke-LoggedProcess -RunDir $RunDir -Name 'screenshot' -Arguments $args | Out-Null
}

function Invoke-Cleanup {
    param([string]$RunDir)

    Stop-LabSpotifyProcesses

    $args = @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $launcher,
        '-Profile', $Profile,
        '-SpotifySourcePath', $SpotifySourcePath,
        '-CleanupNetworkRules'
    )

    try {
        Invoke-LoggedProcess -RunDir $RunDir -Name 'cleanup-firewall' -Arguments $args | Out-Null
    }
    catch {
        Save-Text -Path (Join-Path $RunDir 'cleanup.warning.txt') -Text "Firewall cleanup was skipped or failed: $($_.Exception.Message)"
        throw
    }
}

$script:StartedAt = (Get-Date).ToUniversalTime().ToString('o')
$runStartTime = Get-Date
$runDir = New-StudifyRunBundle -ActionName $Action
$spotifyPid = 0

try {
    Write-RunMetadata -RunDir $runDir -Stage 'start'
    Save-RunSnapshots -RunDir $runDir

    Record-Stage -Name 'seed-offline-setup' -StageAction {
        if ($SeedOffline -and $Action -ne 'SeedOffline') {
            Invoke-SeedOfflineFixture -RunDir $runDir
            Save-RunSnapshots -RunDir $runDir
        }
        elseif ($Mode -eq 'Online' -and $Action -in @('Run', 'BuildRun', 'BuildRunProbe')) {
            Disable-OfflineFixtureForOnlineRuntime -RunDir $runDir
            Save-RunSnapshots -RunDir $runDir
        }
    }

    Record-Stage -Name 'operation' -StageAction {
        switch ($Action) {
            'Build' {
                Invoke-Build -RunDir $runDir
            }
            'Run' {
                $spotifyPid = Invoke-Launch -RunDir $runDir -FastStartup $FastStartup
            }
            'BuildRun' {
                $spotifyPid = Invoke-Launch -RunDir $runDir -FastStartup $FastStartup
            }
            'Probe' {
                Invoke-Probe -RunDir $runDir
            }
            'Screenshot' {
                Invoke-Screenshot -RunDir $runDir
            }
            'SeedOffline' {
                Invoke-SeedOfflineFixture -RunDir $runDir
            }
            'BuildRunProbe' {
                $spotifyPid = Invoke-Launch -RunDir $runDir -FastStartup $FastStartup
                if ($WaitSeconds -gt 0) {
                    Start-Sleep -Seconds $WaitSeconds
                }
                Invoke-Probe -RunDir $runDir
                Invoke-Screenshot -RunDir $runDir
            }
            'Cleanup' {
                Invoke-Cleanup -RunDir $runDir
            }
        }
    }

    Record-Stage -Name 'shutdown' -StageAction {
        if ($CloseAfterCapture -and $Action -in @('BuildRunProbe', 'BuildRun', 'Run')) {
            Stop-LabSpotifyProcesses
        }
    }

    Save-RunSnapshots -RunDir $runDir
    Save-RunTiming -RunDir $runDir -Status 'complete'
    Write-RunMetadata -RunDir $runDir -Stage 'complete' -SpotifyPid $spotifyPid -Status 'complete'
    Write-Host "Studify lab action complete."
    Write-Host "  Action : $Action"
    Write-Host "  Mode   : $Mode"
    Write-Host "  Run dir: $runDir"
    if ($spotifyPid -gt 0 -and -not $CloseAfterCapture) {
        Write-Host "  Studify runtime is still open. PID=$spotifyPid"
    }
}
catch {
    Write-RunMetadata -RunDir $runDir -Stage 'failed' -SpotifyPid $spotifyPid -Status 'failed' -ErrorMessage $_.Exception.Message
    Save-RunTiming -RunDir $runDir -Status 'failed' -ErrorMessage $_.Exception.Message
    Write-Host "Studify lab action failed."
    Write-Host "  Run dir: $runDir"
    throw
}
