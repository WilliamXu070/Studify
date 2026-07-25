function Invoke-FlowStep {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] $Step,
        [Parameter(Mandatory = $true)] [int]$StepIndex,
        [Parameter(Mandatory = $true)] $SelectorMap,
        [Parameter(Mandatory = $true)] [hashtable]$FlowState,
        [Parameter(Mandatory = $true)] [string]$ArtifactsDir,
        [Parameter(Mandatory = $true)] [int]$RemoteDebugPort,
        [Parameter(Mandatory = $true)] [string]$PlatformRoot
    )

$stepType = if ($step.PSObject.Properties.Name -contains 'type' -and $step.type) {
    [string]$step.type
}
elseif ($step.PSObject.Properties.Name -contains 'action' -and $step.action) {
    'semanticAction'
}
elseif ($step.PSObject.Properties.Name -contains 'assert' -and $step.assert) {
    'semanticAssert'
}
else {
    throw "Flow step requires either 'type', 'action', or 'assert'."
}

$stepResult = [ordered]@{
    type = $stepType
    status = 'ok'
    name = if ($step.PSObject.Properties.Name -contains 'name') { [string]$step.name } else { [string]$stepIndex }
}

switch ($stepType) {
    'hostAction' {
        $actionName = if ($step.PSObject.Properties.Name -contains 'action') { [string]$step.action } else { '' }
        switch ($actionName) {
            'syncOfflineCatalog' {
                $stepResult.result = Invoke-SyncOfflineCatalog -Session $session -Step $step -ArtifactsDir $ArtifactsDir
            }
            'reconcileOfflineCatalogMedia' {
                $stepResult.result = Invoke-ReconcileOfflineCatalogMedia -Session $session -ArtifactsDir $ArtifactsDir
            }
            'prepareOfflinePlaylistOverlap' {
                $stepResult.result = Invoke-PrepareOfflinePlaylistOverlap -Session $session -Step $step -ArtifactsDir $ArtifactsDir
            }
            'ensureLocalConnectOwner' {
                $stepResult.result = Invoke-EnsureLocalConnectOwner -Session $session -Step $step -ArtifactsDir $ArtifactsDir
            }
            default {
                throw "Unknown host action: $actionName"
            }
        }
    }
    'semanticAction' {
        Install-SemanticRuntime -Session $session -PlatformRoot $PlatformRoot | Out-Null
        $actionName = [string]$step.action
        $payload = Get-StepPayload -Step $step -FlowState $flowState
        $result = Invoke-SemanticAction -Session $session -ActionName $actionName -Payload $payload
        $stepResult.result = $result
        if (-not $result -or $result.success -ne $true) {
            $stepResult.status = 'fail'
            $details = try {
                $result | ConvertTo-Json -Depth 20 -Compress
            } catch {
                [string]$result
            }
            throw "Semantic action failed: $actionName. $details"
        }
    }
    'semanticAssert' {
        Install-SemanticRuntime -Session $session -PlatformRoot $PlatformRoot | Out-Null
        $assertName = [string]$step.assert
        $payload = Get-StepPayload -Step $step -FlowState $flowState
        $timeoutMs = if ($step.PSObject.Properties.Name -contains 'timeoutMs') { [int]$step.timeoutMs } else { 10000 }
        $intervalMs = if ($step.PSObject.Properties.Name -contains 'intervalMs') { [int]$step.intervalMs } else { 250 }
        $result = Invoke-SemanticAssert -Session $session -PlatformRoot $PlatformRoot -AssertName $assertName -Payload $payload -TimeoutMs $timeoutMs -IntervalMs $intervalMs
        $stepResult.result = $result
        if (-not $result -or $result.pass -ne $true) {
            $stepResult.status = 'fail'
            $details = try {
                $result | ConvertTo-Json -Depth 20 -Compress
            } catch {
                [string]$result
            }
            throw "Semantic assert failed: $assertName. $details"
        }
    }
    'networkEmulation' {
        $offline = if ($step.PSObject.Properties.Name -contains 'offline') { [bool]$step.offline } else { $true }
        $networkStateParams = [ordered]@{
            offline = $offline
            latency = 0
            downloadThroughput = if ($offline) { 0 } else { -1 }
            uploadThroughput = if ($offline) { 0 } else { -1 }
            connectionType = if ($offline) { 'none' } else { 'wifi' }
        } | ConvertTo-Json -Depth 10 -Compress
        Invoke-Cdp -Session $session -Method 'Network.overrideNetworkState' -ParamsJson $networkStateParams -TimeoutMs 5000 | Out-Null
        Start-Sleep -Milliseconds 250
        $nativeEventExpression = if ($offline) {
            'window.dispatchEvent(new Event("offline")); true'
        } else {
            'window.dispatchEvent(new Event("online")); true'
        }
        Invoke-CdpEvaluate -Session $session -Expression $nativeEventExpression -TimeoutMs 5000 | Out-Null
        $stepResult.result = [ordered]@{
            success = $true
            offline = $offline
            control = 'cdp-renderer-navigator-override-with-native-event'
        }
    }
    'playwrightAction' {
        $result = Invoke-PlaywrightOnlineAction -PlatformRoot $PlatformRoot -RemoteDebugPort $RemoteDebugPort -ArtifactsDir $ArtifactsDir -Step $step -FlowState $flowState
        $stepResult.result = $result
        if (-not $result -or $result.success -ne $true) {
            $stepResult.status = 'fail'
            $details = try {
                $result | ConvertTo-Json -Depth 20 -Compress
            } catch {
                [string]$result
            }
            throw "Playwright action failed: $details"
        }
        try {
            Install-SemanticRuntime -Session $session -PlatformRoot $PlatformRoot | Out-Null
        }
        catch {
        }
    }
    'screenshot' {
        $label = if ($step.PSObject.Properties.Name -contains 'name' -and $step.name) { [string]$step.name } else { [string]$stepIndex }
        $file = Join-Path $ArtifactsDir ("screenshot-{0}.png" -f $label)
        Save-CdpScreenshot -Session $session -FilePath $file
        $stepResult.output = $file
    }
    'visualIcon' {
        $selectors = Get-SelectorCandidates -Step $step -SelectorMap $selectorMap
        if (-not $selectors -or -not $selectors.Count) {
            throw "visualIcon step requires selector/selectorKey in spotify-selectors.json."
        }
        $selector = [string]$selectors[0]
        $label = if ($step.PSObject.Properties.Name -contains 'name' -and $step.name) { [string]$step.name } else { [string]$stepIndex }
        $mode = if ($step.PSObject.Properties.Name -contains 'mode' -and $step.mode) { [string]$step.mode.ToString().ToLowerInvariant() } else { 'assert' }
        $padding = if ($step.PSObject.Properties.Name -contains 'padding' -and $null -ne $step.padding) { [int]$step.padding } else { 2 }
        $scale = if ($step.PSObject.Properties.Name -contains 'scale' -and $null -ne $step.scale) { [int]$step.scale } else { 1 }
        $file = Join-Path $ArtifactsDir ("icon-{0}.png" -f $label)

        if ($mode -eq 'capture') {
            $referenceKey = if ($step.PSObject.Properties.Name -contains 'reference' -and $step.reference) { [string]$step.reference } else { '' }
            if ([string]::IsNullOrWhiteSpace($referenceKey)) {
                throw "visualIcon step in capture mode requires 'reference' key."
            }

            $capture = Save-CdpElementScreenshot -Session $session -Selector $selector -FilePath $file -Padding $padding -Scale $scale
            if (-not $capture -or -not $capture.file) {
                $stepResult.status = 'fail'
                throw "visualIcon capture failed for selector '$selector'"
            }

            $flowState[$referenceKey] = $capture.file
            $stepResult.result = [ordered]@{
                mode = 'capture'
                selector = $selector
                file = $capture.file
                storedAs = $referenceKey
            }
            break
        }

        $expectedState = if ($step.PSObject.Properties.Name -contains 'expectedState' -and $step.expectedState) { [string]$step.expectedState.ToString().ToLowerInvariant() } else { '' }
        $pauseReference = if ($step.PSObject.Properties.Name -contains 'pauseReference' -and $step.pauseReference) { [string]$step.pauseReference } else { '' }
        $playReference = if ($step.PSObject.Properties.Name -contains 'playReference' -and $step.playReference) { [string]$step.playReference } else { '' }
        if ([string]::IsNullOrWhiteSpace($pauseReference) -or [string]::IsNullOrWhiteSpace($playReference)) {
            throw "visualIcon assert mode requires pauseReference and playReference."
        }

        $pauseReferencePath = Resolve-VisualIconReferencePath -FlowState $flowState -Reference $pauseReference
        $playReferencePath = Resolve-VisualIconReferencePath -FlowState $flowState -Reference $playReference
        $current = Save-CdpElementScreenshot -Session $session -Selector $selector -FilePath $file -Padding $padding -Scale $scale
        if (-not $current -or -not $current.data) {
            throw "visualIcon assertion failed to capture element for selector '$selector'"
        }

        $pauseReferenceData = Read-Base64FromImageFile -FilePath $pauseReferencePath
        $playReferenceData = Read-Base64FromImageFile -FilePath $playReferencePath
        $pauseDistance = Measure-ImageDistance -Base64A $current.data -Base64B $pauseReferenceData
        $playDistance = Measure-ImageDistance -Base64A $current.data -Base64B $playReferenceData
        if ($null -eq $pauseDistance -or $null -eq $playDistance) {
            throw "visualIcon step failed to measure image distance."
        }

        $bestState = if ($pauseDistance -le $playDistance) { 'pause' } else { 'play' }
        $bestDistance = if ($bestState -eq 'pause') { $pauseDistance } else { $playDistance }
        $otherDistance = if ($bestState -eq 'pause') { $playDistance } else { $pauseDistance }
        $distanceGap = [Math]::Abs($pauseDistance - $playDistance)
        $maxDistance = if ($step.PSObject.Properties.Name -contains 'maxDistance' -and $null -ne $step.maxDistance) { [double]$step.maxDistance } else { 0.22 }
        $minGap = if ($step.PSObject.Properties.Name -contains 'minGap' -and $null -ne $step.minGap) { [double]$step.minGap } else { 0.02 }

        $stepResult.result = [ordered]@{
            mode = 'assert'
            selector = $selector
            pauseDistance = $pauseDistance
            playDistance = $playDistance
            gap = [Math]::Round($distanceGap, 6)
            bestMatch = $bestState
            selectedDistance = $bestDistance
            otherDistance = $otherDistance
            expectedState = $expectedState
            maxDistance = $maxDistance
            minGap = $minGap
            file = $current.file
            pauseReference = $pauseReference
            playReference = $playReference
        }

        $failReasons = @()
        if (-not [string]::IsNullOrWhiteSpace($expectedState) -and $bestState -ne $expectedState) {
            $failReasons += "best visual icon '$bestState' does not match expected '$expectedState'"
        }
        if ($bestDistance -gt $maxDistance) {
            $failReasons += "best distance $bestDistance exceeds maxDistance $maxDistance"
        }
        if ($distanceGap -lt $minGap) {
            $failReasons += "distance gap $distanceGap is below minGap $minGap"
        }

        if ($failReasons.Count -gt 0) {
            $stepResult.status = 'fail'
            $stepResult.result.failReasons = $failReasons
            throw "Visual icon assertion failed: $($failReasons -join '; ')"
        }
    }
    'snapshot' {
        $label = if ($step.PSObject.Properties.Name -contains 'name' -and $step.name) { [string]$step.name } else { [string]$stepIndex }
        $file = Join-Path $ArtifactsDir ("snapshot-{0}.json" -f $label)
        Save-CdpSnapshot -Session $session -FilePath $file
        $stepResult.output = $file
    }
    'exportStudifyDownloadCache' {
        $outputPath = if ($step.PSObject.Properties.Name -contains 'outputPath' -and $step.outputPath) {
            [string]$step.outputPath
        }
        else {
            'labs/spotx-lab/workspace/default/studify-download-cache.seed.json'
        }
        $requiredPlaylists = if ($step.PSObject.Properties.Name -contains 'requiredPlaylists' -and $step.requiredPlaylists) {
            @($step.requiredPlaylists | ForEach-Object { [string]$_ })
        }
        else {
            @()
        }
        $stepResult.result = Export-StudifyDownloadCache -Session $session -OutputPath $outputPath -RequiredPlaylists $requiredPlaylists
    }
    'click' {
        $selectors = Get-SelectorCandidates -Step $step -SelectorMap $selectorMap
        if (-not $selectors -or -not $selectors.Count) {
            throw "Flow step requires selector list selector/selectorKey in spotify-selectors.json."
        }
        $playlistName = if ($step.PSObject.Properties.Name -contains 'playlistName') { [string]$step.playlistName } else { '' }
        $text = if ($step.PSObject.Properties.Name -contains 'text') { [string]$step.text } else { '' }
        $index = if ($step.PSObject.Properties.Name -contains 'index' -and $null -ne $step.index) { [int]$step.index } else { -1 }
        $result = Invoke-ElementAction -Session $session -Selectors $selectors -Action 'click' -PlaylistName $playlistName -Text $text -Index $index
        if (-not $result -or -not $result.success) {
            $stepResult.status = 'fail'
            $stepResult.result = $result
            if ($result) {
                $details = try {
                    $result | ConvertTo-Json -Depth 20 -Compress
                } catch {
                    [string]$result
                }
                throw "Click action failed: $details"
            }
            throw 'Click action failed: no result from runtime evaluation'
        }
        $stepResult.result = $result
    }
    'realClick' {
        $selectors = Get-SelectorCandidates -Step $step -SelectorMap $selectorMap
        if (-not $selectors -or -not $selectors.Count) {
            throw "Real click step requires selector list selector/selectorKey in spotify-selectors.json."
        }
        $playlistName = if ($step.PSObject.Properties.Name -contains 'playlistName') { [string]$step.playlistName } else { '' }
        $text = if ($step.PSObject.Properties.Name -contains 'text') { [string]$step.text } else { '' }
        $index = if ($step.PSObject.Properties.Name -contains 'index' -and $null -ne $step.index) { [int]$step.index } else { -1 }
        $strictTarget = if ($step.PSObject.Properties.Name -contains 'strictTarget') { [bool]$step.strictTarget } else { $false }
        $result = Invoke-RealElementClick -Session $session -Selectors $selectors -PlaylistName $playlistName -Text $text -Index $index -StrictTarget:$strictTarget
        if (-not $result -or $result.success -ne $true) {
            $stepResult.status = 'fail'
            $stepResult.result = $result
            $details = try {
                $result | ConvertTo-Json -Depth 20 -Compress
            } catch {
                [string]$result
            }
            throw "Real click action failed: $details"
        }
        $stepResult.result = $result
    }
    'realHover' {
        $selectors = Get-SelectorCandidates -Step $step -SelectorMap $selectorMap
        if (-not $selectors -or -not $selectors.Count) {
            throw "Real hover step requires selector list selector/selectorKey in spotify-selectors.json."
        }
        $playlistName = if ($step.PSObject.Properties.Name -contains 'playlistName') { [string]$step.playlistName } else { '' }
        $text = if ($step.PSObject.Properties.Name -contains 'text') { [string]$step.text } else { '' }
        $index = if ($step.PSObject.Properties.Name -contains 'index' -and $null -ne $step.index) { [int]$step.index } else { -1 }
        $strictTarget = if ($step.PSObject.Properties.Name -contains 'strictTarget') { [bool]$step.strictTarget } else { $true }
        $result = Invoke-RealElementHover -Session $session -Selectors $selectors -PlaylistName $playlistName -Text $text -Index $index -StrictTarget:$strictTarget
        if (-not $result -or $result.success -ne $true) {
            $stepResult.status = 'fail'
            $stepResult.result = $result
            $details = try {
                $result | ConvertTo-Json -Depth 20 -Compress
            } catch {
                [string]$result
            }
            throw "Real hover action failed: $details"
        }
        $stepResult.result = $result
    }
    'realDrag' {
        $selectors = Get-SelectorCandidates -Step $step -SelectorMap $selectorMap
        if (-not $selectors -or -not $selectors.Count) {
            throw "Real drag step requires selector list selector/selectorKey in spotify-selectors.json."
        }
        $playlistName = if ($step.PSObject.Properties.Name -contains 'playlistName') { [string]$step.playlistName } else { '' }
        $text = if ($step.PSObject.Properties.Name -contains 'text') { [string]$step.text } else { '' }
        $index = if ($step.PSObject.Properties.Name -contains 'index' -and $null -ne $step.index) { [int]$step.index } else { -1 }
        $deltaX = if ($step.PSObject.Properties.Name -contains 'deltaX' -and $null -ne $step.deltaX) { [double]$step.deltaX } else { 72 }
        $deltaY = if ($step.PSObject.Properties.Name -contains 'deltaY' -and $null -ne $step.deltaY) { [double]$step.deltaY } else { 38 }
        $targetRatio = if ($step.PSObject.Properties.Name -contains 'targetRatio' -and $null -ne $step.targetRatio) { [double]$step.targetRatio } else { -1 }
        $result = Invoke-RealElementDrag -Session $session -Selectors $selectors -PlaylistName $playlistName -Text $text -Index $index -DeltaX $deltaX -DeltaY $deltaY -TargetRatio $targetRatio
        if (-not $result -or $result.success -ne $true) {
            $stepResult.status = 'fail'
            $stepResult.result = $result
            $details = try {
                $result | ConvertTo-Json -Depth 20 -Compress
            } catch {
                [string]$result
            }
            throw "Real drag action failed: $details"
        }
        $stepResult.result = $result
    }
    'keyPress' {
        $key = if ($step.PSObject.Properties.Name -contains 'key' -and $step.key) { [string]$step.key } else { 'Space' }
        $code = if ($step.PSObject.Properties.Name -contains 'code' -and $step.code) { [string]$step.code } else { $key }
        $text = if ($step.PSObject.Properties.Name -contains 'text') { [string]$step.text } else { '' }
        $virtualKey = if ($step.PSObject.Properties.Name -contains 'windowsVirtualKeyCode' -and $null -ne $step.windowsVirtualKeyCode) { [int]$step.windowsVirtualKeyCode } else { 0 }
        if ($key -eq 'Space' -and -not $virtualKey) {
            $virtualKey = 32
            $code = 'Space'
            $text = ' '
        }
        $effectiveKey = if ($key -eq 'Space') { ' ' } else { $key }
        $downParams = @{
            type = 'keyDown'
            key = $effectiveKey
            code = $code
            windowsVirtualKeyCode = $virtualKey
            nativeVirtualKeyCode = $virtualKey
            text = $text
        } | ConvertTo-Json -Depth 10 -Compress
        $upParams = @{
            type = 'keyUp'
            key = $effectiveKey
            code = $code
            windowsVirtualKeyCode = $virtualKey
            nativeVirtualKeyCode = $virtualKey
        } | ConvertTo-Json -Depth 10 -Compress
        Invoke-Cdp -Session $session -Method 'Input.dispatchKeyEvent' -ParamsJson $downParams -TimeoutMs 5000 | Out-Null
        Invoke-Cdp -Session $session -Method 'Input.dispatchKeyEvent' -ParamsJson $upParams -TimeoutMs 5000 | Out-Null
        $stepResult.result = @{ success = $true; action = 'keyPress'; key = $key; code = $code }
    }
    'nativeKeyPress' {
        $key = if ($step.PSObject.Properties.Name -contains 'key' -and $step.key) { [string]$step.key } else { 'Space' }
        $result = Invoke-NativeKeyPress -Session $session -ArtifactsDir $ArtifactsDir -Key $key
        if (-not $result -or $result.success -ne $true) {
            $stepResult.status = 'fail'
            $stepResult.result = $result
            $details = try {
                $result | ConvertTo-Json -Depth 20 -Compress
            } catch {
                [string]$result
            }
            throw "Native key press action failed: $details"
        }
        $stepResult.result = $result
    }
    'windowsMediaSession' {
        $result = Invoke-WindowsMediaSessionStep -PlatformRoot $PlatformRoot -ArtifactsDir $ArtifactsDir -Step $step -FlowState $flowState
        if (-not $result -or $result.success -ne $true -or ($result.failReasons -and @($result.failReasons).Count -gt 0)) {
            $stepResult.status = 'fail'
            $stepResult.result = $result
            $details = try {
                $result | ConvertTo-Json -Depth 20 -Compress
            } catch {
                [string]$result
            }
            throw "Windows media session step failed: $details"
        }
        $stepResult.result = $result
    }
    'hover' {
        $selectors = Get-SelectorCandidates -Step $step -SelectorMap $selectorMap
        if (-not $selectors -or -not $selectors.Count) {
            throw "Hover step requires selector list selector/selectorKey in spotify-selectors.json."
        }
        $playlistName = if ($step.PSObject.Properties.Name -contains 'playlistName') { [string]$step.playlistName } else { '' }
        $text = if ($step.PSObject.Properties.Name -contains 'text') { [string]$step.text } else { '' }
        $index = if ($step.PSObject.Properties.Name -contains 'index' -and $null -ne $step.index) { [int]$step.index } else { -1 }
        $result = Invoke-ElementAction -Session $session -Selectors $selectors -Action 'hover' -PlaylistName $playlistName -Text $text -Index $index
        if (-not $result -or -not $result.success) {
            $stepResult.status = 'fail'
            $stepResult.result = $result
            throw "Hover action failed: $($result.reason)"
        }
        $stepResult.result = $result
        Start-Sleep -Milliseconds 500
    }
    'assert' {
        $condition = if ($step.PSObject.Properties.Name -contains 'condition') { [string]$step.condition } else { '' }
        if (-not $condition) {
            throw "Assert step requires 'condition' field."
        }
        $timeoutMs = if ($step.PSObject.Properties.Name -contains 'timeoutMs') { [int]$step.timeoutMs } else { 10000 }
        $intervalMs = if ($step.PSObject.Properties.Name -contains 'intervalMs') { [int]$step.intervalMs } else { 250 }
        $state = Invoke-FlowCondition -Session $session -Condition $condition -TimeoutMs $timeoutMs -IntervalMs $intervalMs -FlowState $flowState
        $stepResult.result = $state
        if (-not $state -or -not $state.pass) {
            $stepResult.status = 'fail'
            throw "Assert failed: $condition. $(if($state.error){$state.error}else{'condition was false'})"
        }
    }
    'waitFor' {
        $condition = if ($step.PSObject.Properties.Name -contains 'condition') { [string]$step.condition } else { '' }
        if (-not $condition) {
            throw "waitFor step requires 'condition' field."
        }
        $timeoutMs = if ($step.PSObject.Properties.Name -contains 'timeoutMs') { [int]$step.timeoutMs } else { 10000 }
        $intervalMs = if ($step.PSObject.Properties.Name -contains 'intervalMs') { [int]$step.intervalMs } else { 250 }
        $state = Invoke-FlowCondition -Session $session -Condition $condition -TimeoutMs $timeoutMs -IntervalMs $intervalMs -FlowState $flowState
        $stepResult.result = $state
        if (-not $state -or -not $state.pass) {
            $stepResult.status = 'fail'
            throw "waitFor timed out: $condition. $(if($state.error){$state.error}else{'condition was false'})"
        }
    }
    'capture' {
        $name = if ($step.PSObject.Properties.Name -contains 'name' -and $step.name) { [string]$step.name } else { "capture-$stepIndex" }
        $expression = if ($step.PSObject.Properties.Name -contains 'expression' -and $step.expression) { [string]$step.expression } else { '' }
        if (-not $expression) {
            throw "Capture step requires an expression."
        }
        $expression = Resolve-FlowExpression -Expression $expression -Values $flowState
        $captured = Invoke-CdpEvaluate -Session $session -Expression $expression -TimeoutMs 8000
        $flowState[$name] = $captured
        $outputFile = $null
        if ($step.PSObject.Properties.Name -contains 'outputFile' -and $step.outputFile) {
            $outputFile = [string]$step.outputFile
            $resolvedOutputFile = if ([System.IO.Path]::IsPathRooted($outputFile)) {
                [System.IO.Path]::GetFullPath($outputFile)
            }
            else {
                [System.IO.Path]::GetFullPath((Join-Path $ArtifactsDir $outputFile))
            }
            $outputParent = Split-Path -Parent $resolvedOutputFile
            if ($outputParent -and -not (Test-Path -LiteralPath $outputParent -PathType Container)) {
                New-Item -ItemType Directory -Path $outputParent -Force | Out-Null
            }
            $captured | ConvertTo-Json -Depth 80 | Set-Content -LiteralPath $resolvedOutputFile -Encoding UTF8
            $outputFile = $resolvedOutputFile
        }
        $stepResult.result = [ordered]@{
            capturedAs = $name
            value = $captured
            outputFile = $outputFile
        }
    }
    'wait' {
        $delay = if ($step.PSObject.Properties.Name -contains 'milliseconds') { [int]$step.milliseconds } else { 1000 }
        $effectiveDelay = $delay
        Start-Sleep -Milliseconds $effectiveDelay
        $stepResult.durationMs = $delay
        $stepResult.effectiveDurationMs = $effectiveDelay
    }
    default {
        throw "Unknown action type: $($step.type)"
    }
}

    return $stepResult
}
