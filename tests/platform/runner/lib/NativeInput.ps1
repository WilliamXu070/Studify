function ConvertTo-SendKeysToken {
    param([Parameter(Mandatory = $true)] [string]$Key)

    switch -Regex ($Key) {
        '^( |Space|Spacebar)$' { return ' ' }
        '^Enter$' { return '{ENTER}' }
        '^Escape$' { return '{ESC}' }
        '^Tab$' { return '{TAB}' }
        '^ArrowLeft$' { return '{LEFT}' }
        '^ArrowRight$' { return '{RIGHT}' }
        '^ArrowUp$' { return '{UP}' }
        '^ArrowDown$' { return '{DOWN}' }
        default {
            if ($Key.Length -eq 1) {
                return $Key
            }
            throw "nativeKeyPress does not know how to send key '$Key'. Add it to ConvertTo-SendKeysToken."
        }
    }
}

function Invoke-NativeKeyPress {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$ArtifactsDir,
        [Parameter(Mandatory = $true)] [string]$Key
    )

    $metadata = Get-SessionMetadataFromArtifacts -ArtifactsDir $ArtifactsDir
    $spotifyPid = if ($metadata -and $metadata.spotifyProcessId) { [int]$metadata.spotifyProcessId } else { 0 }
    if ($spotifyPid -le 0) {
        throw "nativeKeyPress requires session.json with spotifyProcessId in artifacts: $ArtifactsDir"
    }

    Invoke-Cdp -Session $Session -Method 'Page.bringToFront' -ParamsJson '{}' -TimeoutMs 5000 | Out-Null
    Invoke-CdpEvaluate -Session $Session -Expression '(() => { window.focus(); return { success: true, activeTag: document.activeElement && document.activeElement.tagName }; })();' -TimeoutMs 5000 | Out-Null

    $shell = New-Object -ComObject WScript.Shell
    $activated = $false
    for ($attempt = 0; $attempt -lt 10 -and -not $activated; $attempt++) {
        $activated = [bool]$shell.AppActivate($spotifyPid)
        if (-not $activated) {
            Start-Sleep -Milliseconds 200
        }
    }
    if (-not $activated) {
        throw "nativeKeyPress could not activate Spotify process $spotifyPid."
    }

    Add-Type -AssemblyName System.Windows.Forms
    $sendKeysToken = ConvertTo-SendKeysToken -Key $Key
    [System.Windows.Forms.SendKeys]::SendWait($sendKeysToken)
    Start-Sleep -Milliseconds 250

    return @{
        success = $true
        action = 'nativeKeyPress'
        key = $Key
        sendKeysToken = $sendKeysToken
        spotifyProcessId = $spotifyPid
        activated = $activated
    }
}

function ConvertTo-NormalizedMediaText {
    param($Value)

    return ([string]$Value).Trim().ToLowerInvariant() -replace '\s+', ' '
}

function ConvertTo-NormalizedMediaArtist {
    param($Value)

    return (ConvertTo-NormalizedMediaText $Value) -replace '\s*[,;]\s*', '|'
}

function Invoke-WindowsMediaSessionStep {
    param(
        [Parameter(Mandatory = $true)] [string]$PlatformRoot,
        [Parameter(Mandatory = $true)] [string]$ArtifactsDir,
        [Parameter(Mandatory = $true)] $Step,
        [Parameter(Mandatory = $true)] [hashtable]$FlowState
    )

    $scriptPath = Join-Path $PlatformRoot 'probes\Invoke-WindowsMediaSession.ps1'
    if (-not (Test-Path -LiteralPath $scriptPath -PathType Leaf)) {
        throw "Windows media session probe not found: $scriptPath"
    }

    $payload = Get-StepPayload -Step $Step -FlowState $FlowState
    $action = if ($Step.PSObject.Properties.Name -contains 'action' -and $Step.action) { [string]$Step.action } else { 'get' }
    $timeoutMs = if ($Step.PSObject.Properties.Name -contains 'timeoutMs') { [int]$Step.timeoutMs } else { 5000 }
    $intervalMs = if ($Step.PSObject.Properties.Name -contains 'intervalMs') { [int]$Step.intervalMs } else { 500 }
    $label = if ($Step.PSObject.Properties.Name -contains 'name' -and $Step.name) { [string]$Step.name } else { "windows-media-session-$action" }
    $safeLabel = ($label -replace '[^\w.-]+', '-').Trim('-')
    if ([string]::IsNullOrWhiteSpace($safeLabel)) {
        $safeLabel = "windows-media-session-$action"
    }
    $outputFile = Join-Path $ArtifactsDir ("windows-media-session-{0}.json" -f $safeLabel)

    $expectedTitle = if ($payload.Contains('expectedTitle')) { [string]$payload.expectedTitle } else { '' }
    $expectedArtist = if ($payload.Contains('expectedArtist')) { [string]$payload.expectedArtist } else { '' }
    $expectedPlaybackStatus = if ($payload.Contains('expectedPlaybackStatus')) { [string]$payload.expectedPlaybackStatus } else { '' }
    $requireCommandResult = if ($payload.Contains('requireCommandResult')) { [System.Convert]::ToBoolean($payload.requireCommandResult) } else { $action -ne 'get' }

    if ($payload.Contains('bridgeCommand') -and [System.Convert]::ToBoolean($payload.bridgeCommand)) {
        $baseUrl = if ($payload.Contains('bridgeBaseUrl') -and $payload.bridgeBaseUrl) { [string]$payload.bridgeBaseUrl } else { 'http://127.0.0.1:43880' }
        $commandBody = @{ action = $action } | ConvertTo-Json -Compress
        $bridgeResult = Invoke-RestMethod -Method Post -Uri ($baseUrl.TrimEnd('/') + '/command') -ContentType 'application/json' -Body $commandBody
        $bridgeResult | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $outputFile -Encoding UTF8
        if (-not $bridgeResult.success) {
            throw "Windows media bridge command step failed: $($bridgeResult | ConvertTo-Json -Compress -Depth 20)"
        }
        return [ordered]@{
            success = $true
            bridgeCommand = $true
            action = $action
            outputFile = $outputFile
            result = $bridgeResult
        }
    }

    $lastResult = $null
    $deadline = (Get-Date).AddMilliseconds($timeoutMs)
    do {
        $processInfo = New-Object System.Diagnostics.ProcessStartInfo
        $processInfo.FileName = 'powershell.exe'
        $processInfo.Arguments = ('-NoProfile -ExecutionPolicy Bypass -File "{0}" -Action "{1}"' -f $scriptPath, $action)
        $processInfo.UseShellExecute = $false
        $processInfo.RedirectStandardOutput = $true
        $processInfo.RedirectStandardError = $true

        $process = New-Object System.Diagnostics.Process
        $process.StartInfo = $processInfo
        [void]$process.Start()
        $stdout = $process.StandardOutput.ReadToEnd()
        $stderr = $process.StandardError.ReadToEnd()
        $process.WaitForExit()

        try {
            $lastResult = $stdout.Trim() | ConvertFrom-Json -ErrorAction Stop
        }
        catch {
            $lastResult = [pscustomobject]@{
                success = $false
                action = $action
                reason = 'windows-media-session-invalid-json'
                stdout = $stdout
                stderr = $stderr
                exitCode = $process.ExitCode
            }
        }

        $failReasons = @()
        if (-not $lastResult -or $lastResult.success -ne $true) {
            $failReasons += 'probe failed'
        }
        else {
            $current = $lastResult.current
            if (-not $current) {
                $failReasons += 'no current Windows media session'
            }
            if ($requireCommandResult -and $lastResult.commandResult -ne $true) {
                $failReasons += "Windows media session command '$action' did not report success"
            }
            if ($expectedTitle) {
                $actualTitle = ConvertTo-NormalizedMediaText ($current.title)
                $wantedTitle = ConvertTo-NormalizedMediaText $expectedTitle
                if ($actualTitle -ne $wantedTitle) {
                    $failReasons += "title '$($current.title)' did not match '$expectedTitle'"
                }
            }
            if ($expectedArtist) {
                $actualArtist = ConvertTo-NormalizedMediaArtist ($current.artist)
                $wantedArtist = ConvertTo-NormalizedMediaArtist $expectedArtist
                if ($actualArtist -ne $wantedArtist -and -not $actualArtist.Contains($wantedArtist)) {
                    $failReasons += "artist '$($current.artist)' did not match '$expectedArtist'"
                }
            }
            if ($expectedPlaybackStatus) {
                $actualStatus = ConvertTo-NormalizedMediaText ($current.playbackStatus)
                $wantedStatus = ConvertTo-NormalizedMediaText $expectedPlaybackStatus
                if ($actualStatus -ne $wantedStatus) {
                    $failReasons += "playbackStatus '$($current.playbackStatus)' did not match '$expectedPlaybackStatus'"
                }
            }
        }

        $lastResult | Add-Member -NotePropertyName failReasons -NotePropertyValue $failReasons -Force
        $lastResult | Add-Member -NotePropertyName outputFile -NotePropertyValue $outputFile -Force
        $lastResult | Add-Member -NotePropertyName probeScript -NotePropertyValue $scriptPath -Force

        if ($failReasons.Count -eq 0) {
            $lastResult | ConvertTo-Json -Depth 40 | Set-Content -LiteralPath $outputFile -Encoding UTF8
            return $lastResult
        }

        if ((Get-Date) -lt $deadline) {
            Start-Sleep -Milliseconds $intervalMs
        }
    } while ((Get-Date) -lt $deadline)

    if ($lastResult) {
        $lastResult | ConvertTo-Json -Depth 40 | Set-Content -LiteralPath $outputFile -Encoding UTF8
    }
    return $lastResult
}

function Invoke-PlaywrightOnlineAction {
    param(
        [Parameter(Mandatory = $true)] [string]$PlatformRoot,
        [Parameter(Mandatory = $true)] [int]$RemoteDebugPort,
        [Parameter(Mandatory = $true)] [string]$ArtifactsDir,
        [Parameter(Mandatory = $true)] $Step,
        [Parameter(Mandatory = $true)] [hashtable]$FlowState
    )

    $scriptPath = Join-Path $PlatformRoot 'runner\Invoke-PlaywrightOnlineAction.py'
    if (-not (Test-Path -LiteralPath $scriptPath -PathType Leaf)) {
        throw "Playwright action helper not found: $scriptPath"
    }

    $payload = Get-StepPayload -Step $Step -FlowState $FlowState
    if ($Step.PSObject.Properties.Name -contains 'action') {
        $payload['action'] = [string]$Step.action
    }
    if ($Step.PSObject.Properties.Name -contains 'timeoutMs') {
        $payload['timeoutMs'] = [int]$Step.timeoutMs
    }
    if ($Step.PSObject.Properties.Name -contains 'name') {
        $payload['name'] = [string]$Step.name
    }

    $payloadFile = Join-Path $ArtifactsDir ("playwright-action-{0}.json" -f ([Guid]::NewGuid().ToString('N')))
    $payload | ConvertTo-Json -Depth 40 | Set-Content -LiteralPath $payloadFile -Encoding UTF8

    $pythonCandidates = @()
    if ($env:STUDIFY_PLAYWRIGHT_PYTHON) {
        $pythonCandidates += [string]$env:STUDIFY_PLAYWRIGHT_PYTHON
    }
    if ($env:LOCALAPPDATA) {
        $pythonCandidates += (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313\python.exe')
        $pythonCandidates += (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe')
        $pythonCandidates += (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python311\python.exe')
    }
    $pythonCommand = $null
    foreach ($candidate in $pythonCandidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            $pythonCommand = $candidate
            break
        }
    }
    if (-not $pythonCommand) {
        $pythonCommand = (Get-Command python -CommandType Application -ErrorAction Stop).Source
    }

    $processInfo = New-Object System.Diagnostics.ProcessStartInfo
    $processInfo.FileName = $pythonCommand
    $processInfo.Arguments = ('"{0}" --remote-debug-port {1} --payload-file "{2}"' -f $scriptPath, $RemoteDebugPort, $payloadFile)
    $processInfo.UseShellExecute = $false
    $processInfo.RedirectStandardOutput = $true
    $processInfo.RedirectStandardError = $true
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $processInfo
    [void]$process.Start()
    $stdout = $process.StandardOutput.ReadToEnd()
    $stderr = $process.StandardError.ReadToEnd()
    $process.WaitForExit()
    $exitCode = $process.ExitCode
    if ([string]::IsNullOrWhiteSpace($stdout)) {
        $text = $stderr.Trim()
    }
    else {
        $text = $stdout.Trim()
    }
    if ([string]::IsNullOrWhiteSpace($text)) {
        return [pscustomobject]@{
            success = $false
            reason = 'playwright-helper-empty-output'
            exitCode = $exitCode
            python = $pythonCommand
            stderr = $stderr
            payloadFile = $payloadFile
        }
    }

    try {
        $result = $text | ConvertFrom-Json -ErrorAction Stop
    }
    catch {
        return [pscustomobject]@{
            success = $false
            reason = 'playwright-helper-invalid-json'
            exitCode = $exitCode
            python = $pythonCommand
            output = $text
            stderr = $stderr
            payloadFile = $payloadFile
        }
    }

    if ($null -ne $result -and -not ($result.PSObject.Properties.Name -contains 'payloadFile')) {
        $result | Add-Member -NotePropertyName payloadFile -NotePropertyValue $payloadFile -Force
    }
    if ($null -ne $result -and -not ($result.PSObject.Properties.Name -contains 'exitCode')) {
        $result | Add-Member -NotePropertyName exitCode -NotePropertyValue $exitCode -Force
    }
    if ($null -ne $result -and -not ($result.PSObject.Properties.Name -contains 'python')) {
        $result | Add-Member -NotePropertyName python -NotePropertyValue $pythonCommand -Force
    }

    return $result
}
