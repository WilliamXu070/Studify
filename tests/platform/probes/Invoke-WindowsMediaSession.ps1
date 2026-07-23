param(
    [ValidateSet('get', 'play', 'pause', 'next', 'previous', 'stop', 'pause-spotify')]
    [string]$Action = 'get'
)

$ErrorActionPreference = 'Stop'
$script:WindowsMediaSessionProbePhase = 'start'

function ConvertTo-PlainError {
    param([Parameter(Mandatory = $true)] $ErrorRecord)

    $exception = $ErrorRecord.Exception
    $details = [ordered]@{
        message = [string]$exception.Message
        type = [string]$exception.GetType().FullName
        phase = [string]$script:WindowsMediaSessionProbePhase
    }
    if ($exception.InnerException) {
        $details.innerMessage = [string]$exception.InnerException.Message
        $details.innerType = [string]$exception.InnerException.GetType().FullName
    }
    return $details
}

function Initialize-WindowsRuntime {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction Stop
    [void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
    [void][Windows.Media.Control.GlobalSystemMediaTransportControlsSession, Windows.Media.Control, ContentType = WindowsRuntime]
    [void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
}

function Wait-WinRtOperation {
    param(
        [Parameter(Mandatory = $true)] $Operation,
        [Parameter(Mandatory = $true)] [type]$ResultType
    )

    $method = [System.WindowsRuntimeSystemExtensions].GetMethods() |
        Where-Object {
            $_.Name -eq 'AsTask' -and
            $_.IsGenericMethodDefinition -and
            $_.GetParameters().Count -eq 1 -and
            $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
        } |
        Select-Object -First 1

    if (-not $method) {
        throw 'Could not find WindowsRuntimeSystemExtensions.AsTask for IAsyncOperation.'
    }

    $task = $method.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    try {
        $task.Wait()
    }
    catch {
        if ($task.Exception) {
            $flattened = $task.Exception.Flatten()
            if ($flattened.InnerExceptions.Count -gt 0) {
                throw $flattened.InnerExceptions[0]
            }
        }
        throw
    }
    return $task.Result
}

function Get-WindowsMediaSessionManager {
    $operation = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()
    return Wait-WinRtOperation -Operation $operation -ResultType ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
}

function Get-WindowsMediaSessionProperties {
    param($Session)

    if (-not $Session) {
        return $null
    }

    $operation = $Session.TryGetMediaPropertiesAsync()
    return Wait-WinRtOperation -Operation $operation -ResultType ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
}

function Invoke-WindowsMediaSessionCommand {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$Command
    )

    switch ($Command) {
        'play' { $operation = $Session.TryPlayAsync() }
        'pause' { $operation = $Session.TryPauseAsync() }
        'stop' { $operation = $Session.TryStopAsync() }
        'next' { $operation = $Session.TrySkipNextAsync() }
        'previous' { $operation = $Session.TrySkipPreviousAsync() }
        default { throw "Unsupported media session command: $Command" }
    }

    return Wait-WinRtOperation -Operation $operation -ResultType ([bool])
}

function Test-SpotifyMediaSession {
    param($Session)

    if (-not $Session) {
        return $false
    }
    $source = [string]$Session.SourceAppUserModelId
    return $source.ToLowerInvariant().Contains('spotify')
}

function Invoke-PauseSpotifySessions {
    param($Manager)

    $matched = 0
    $paused = 0
    $results = @()

    foreach ($session in @($Manager.GetSessions())) {
        $isSpotify = Test-SpotifyMediaSession -Session $session
        $playbackInfo = $session.GetPlaybackInfo()
        $entry = [ordered]@{
            sourceAppUserModelId = [string]$session.SourceAppUserModelId
            matched = [bool]$isSpotify
            playbackStatusBefore = [string]$playbackInfo.PlaybackStatus
            pauseResult = $null
        }
        if ($isSpotify) {
            $matched += 1
            $result = Invoke-WindowsMediaSessionCommand -Session $session -Command 'pause'
            $entry.pauseResult = [bool]$result
            if ($result) {
                $paused += 1
            }
        }
        $results += [pscustomobject]$entry
    }

    [ordered]@{
        matched = $matched
        paused = $paused
        sessions = $results
    }
}

function Convert-WindowsMediaSession {
    param($Session)

    if (-not $Session) {
        return $null
    }

    $properties = $null
    $propertiesError = $null
    try {
        $properties = Get-WindowsMediaSessionProperties -Session $Session
    }
    catch {
        $propertiesError = ConvertTo-PlainError -ErrorRecord $_
    }
    $playbackInfo = $Session.GetPlaybackInfo()
    $timeline = $Session.GetTimelineProperties()

    [ordered]@{
        sourceAppUserModelId = [string]$Session.SourceAppUserModelId
        title = if ($properties) { [string]$properties.Title } else { '' }
        artist = if ($properties) { [string]$properties.Artist } else { '' }
        albumTitle = if ($properties) { [string]$properties.AlbumTitle } else { '' }
        albumArtist = if ($properties) { [string]$properties.AlbumArtist } else { '' }
        propertiesError = $propertiesError
        playbackStatus = [string]$playbackInfo.PlaybackStatus
        playbackType = [string]$playbackInfo.PlaybackType
        positionMs = [int64]$timeline.Position.TotalMilliseconds
        durationMs = [int64]$timeline.EndTime.TotalMilliseconds
    }
}

try {
    $script:WindowsMediaSessionProbePhase = 'initialize-runtime'
    Initialize-WindowsRuntime
    $script:WindowsMediaSessionProbePhase = 'request-manager'
    $manager = Get-WindowsMediaSessionManager
    $script:WindowsMediaSessionProbePhase = 'get-current-session'
    $current = @($manager.GetSessions() | Where-Object { Test-SpotifyMediaSession -Session $_ } | Select-Object -First 1)[0]
    if (-not $current) {
        $current = $manager.GetCurrentSession()
    }
    $commandResult = $null

    $pauseSpotifyResult = $null
    if ($Action -eq 'pause-spotify') {
        $script:WindowsMediaSessionProbePhase = 'pause-spotify-sessions'
        $pauseSpotifyResult = Invoke-PauseSpotifySessions -Manager $manager
        Start-Sleep -Milliseconds 350
        $script:WindowsMediaSessionProbePhase = 'request-manager-after-pause-spotify'
        $manager = Get-WindowsMediaSessionManager
        $script:WindowsMediaSessionProbePhase = 'get-current-session-after-pause-spotify'
        $current = $manager.GetCurrentSession()
    }
    elseif ($Action -ne 'get') {
        if (-not $current) {
            throw 'No current Windows media session is available.'
        }
        $script:WindowsMediaSessionProbePhase = "command-$Action"
        $commandResult = Invoke-WindowsMediaSessionCommand -Session $current -Command $Action
        Start-Sleep -Milliseconds 350
        $script:WindowsMediaSessionProbePhase = 'request-manager-after-command'
        $manager = Get-WindowsMediaSessionManager
        $script:WindowsMediaSessionProbePhase = 'get-current-session-after-command'
        $current = @($manager.GetSessions() | Where-Object { Test-SpotifyMediaSession -Session $_ } | Select-Object -First 1)[0]
        if (-not $current) {
            $current = $manager.GetCurrentSession()
        }
    }

    $script:WindowsMediaSessionProbePhase = 'get-sessions'
    $sessions = @($manager.GetSessions() | ForEach-Object { Convert-WindowsMediaSession -Session $_ })

    $script:WindowsMediaSessionProbePhase = 'convert-current-session'
    [ordered]@{
        success = $true
        action = $Action
        commandResult = $commandResult
        pauseSpotifyResult = $pauseSpotifyResult
        current = Convert-WindowsMediaSession -Session $current
        sessions = $sessions
        capturedAt = (Get-Date).ToString('o')
    } | ConvertTo-Json -Depth 20
}
catch {
    [ordered]@{
        success = $false
        action = $Action
        error = ConvertTo-PlainError -ErrorRecord $_
        capturedAt = (Get-Date).ToString('o')
    } | ConvertTo-Json -Depth 20
    exit 1
}
