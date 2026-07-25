param(
    [Parameter(Mandatory = $true)]
    [string]$FlowPath,
    [string]$SelectorMapPath = (Join-Path (Get-Location) 'tests/platform/maps/spotify-selectors.json'),
    [int]$RemoteDebugPort = 9223,
    [int]$CdpTimeoutMs = 10000,
    [Parameter(Mandatory = $true)]
    [string]$ArtifactsDir,
    [ValidateSet('PreserveRemote', 'RequireLocal', 'TransferLocal', 'NativeIsolation')]
    [string]$ConnectPolicy = 'PreserveRemote',
    [ValidateSet('None', 'Virtual')]
    [string]$ConnectHarness = 'None',
    [string]$RunnerSessionId = ([guid]::NewGuid().ToString('N')),
    [string]$ConnectNonce = ([guid]::NewGuid().ToString('N'))
)

$ErrorActionPreference = 'Stop'
$runnerRoot = $PSScriptRoot
$platformRoot = Split-Path -Path $runnerRoot -Parent
$moduleRoot = Join-Path $runnerRoot 'lib'
@(
    'CdpTransport.ps1',
    'ArtifactCapture.ps1',
    'NativeInput.ps1',
    'SemanticExecution.ps1',
    'ElementInput.ps1',
    'CatalogActions.ps1',
    'ConnectActions.ps1',
    'StepExecution.ps1'
) | ForEach-Object {
    . (Join-Path $moduleRoot $_)
}

if (-not (Test-Path -LiteralPath $FlowPath -PathType Leaf)) {
    throw "Flow file not found: $FlowPath"
}
if (-not (Test-Path -LiteralPath $SelectorMapPath -PathType Leaf)) {
    throw "Selector map file not found: $SelectorMapPath"
}
if (-not (Test-Path -LiteralPath $ArtifactsDir -PathType Container)) {
    New-Item -ItemType Directory -Path $ArtifactsDir -Force | Out-Null
}

$flow = Get-Content -LiteralPath $FlowPath -Raw -Encoding UTF8 | ConvertFrom-Json
$selectorMap = Get-Content -LiteralPath $SelectorMapPath -Raw -Encoding UTF8 | ConvertFrom-Json
$webSocketUrl = Wait-CdpTarget -Port $RemoteDebugPort -TimeoutSeconds 90
$session = New-CdpSession -WebSocketUrl $webSocketUrl -RemoteDebugPort $RemoteDebugPort
$flowState = @{}
$runMetadata = Get-RunMetadataFromArtifacts -ArtifactsDir $ArtifactsDir
$summary = [ordered]@{
    flowId = $flow.id
    startedAt = (Get-Date).ToString('o')
    status = 'running'
    metadata = [ordered]@{
        flowMetadata = $flow.metadata
        launch = $runMetadata
    }
    steps = @()
}
$consoleListener = $null

try {
    Invoke-Cdp -Session $session -Method 'Runtime.enable' -ParamsJson '{}' | Out-Null
    Invoke-Cdp -Session $session -Method 'Network.enable' -ParamsJson '{}' | Out-Null
    Invoke-Cdp -Session $session -Method 'Log.enable' -ParamsJson '{}' | Out-Null
    Invoke-Cdp -Session $session -Method 'Page.enable' -ParamsJson '{}' | Out-Null
    $consoleListener = Start-CdpConsoleListener -WebSocketUrl $webSocketUrl
    Write-Host '[CDP] Console listener started. logDiag messages will appear below as [CDP] prefixed lines.' -ForegroundColor Cyan
    $summary.preflightRuntimeMode = if ($flow.metadata -and $flow.metadata.runtimeMode) { [string]$flow.metadata.runtimeMode } else { 'unknown' }
    Wait-FlowRuntimeReady -Session $session -RuntimeMode $summary.preflightRuntimeMode
    $connectAuthorization = Install-StudifyConnectRunnerAuthorization `
        -Session $session `
        -ConnectPolicy $ConnectPolicy `
        -ConnectHarness $ConnectHarness `
        -RunnerSessionId $RunnerSessionId `
        -ConnectNonce $ConnectNonce
    $connectAuthorizationSummary = [ordered]@{
        ok = [bool]$connectAuthorization.ok
        adapterAvailable = [bool]$connectAuthorization.adapterAvailable
        configured = [bool]$connectAuthorization.configured
        authorization = [ordered]@{
            schemaVersion = 1
            authorized = $true
            runnerGenerated = $true
            connectPolicy = [string]$ConnectPolicy
            connectHarness = [string]$ConnectHarness
            sessionId = [string]$RunnerSessionId
        }
    }
    $semanticInstall = Install-SemanticRuntime -Session $session -PlatformRoot $platformRoot
    Add-FlowStepResult -Summary $summary -Type 'runtime-readiness' -Result @{ status = 'ok' }
    Add-FlowStepResult -Summary $summary -Type 'connect-runner-authorization' -Result $connectAuthorizationSummary
    Add-FlowStepResult -Summary $summary -Type 'semantic-runtime' -Result $semanticInstall

    $flowStartScreenshot = Join-Path $ArtifactsDir 'flow-start-screenshot.png'
    $flowStartSnapshot = Join-Path $ArtifactsDir 'flow-start-snapshot.json'
    Save-CdpScreenshot -Session $session -FilePath $flowStartScreenshot
    Save-CdpSnapshot -Session $session -FilePath $flowStartSnapshot
    Add-FlowStepResult -Summary $summary -Type 'screenshot-flow-start' -Result @{ file = $flowStartScreenshot }
    Add-FlowStepResult -Summary $summary -Type 'snapshot-flow-start' -Result @{ file = $flowStartSnapshot }

    $stepIndex = 0
    $actionCount = @($flow.actions).Count
    foreach ($step in @($flow.actions)) {
        $stepIndex++
        $stepResult = Invoke-FlowStep -Session $session -Step $step -StepIndex $stepIndex -SelectorMap $selectorMap -FlowState $flowState -ArtifactsDir $ArtifactsDir -RemoteDebugPort $RemoteDebugPort -PlatformRoot $platformRoot
        if ($stepIndex -lt $actionCount) {
            Start-Sleep -Milliseconds 1000
        }
        $summary.steps += $stepResult
    }

    $flowEndScreenshot = Join-Path $ArtifactsDir 'flow-end-screenshot.png'
    $flowEndSnapshot = Join-Path $ArtifactsDir 'flow-end-snapshot.json'
    Save-CdpScreenshot -Session $session -FilePath $flowEndScreenshot
    Save-CdpSnapshot -Session $session -FilePath $flowEndSnapshot
    Add-FlowStepResult -Summary $summary -Type 'screenshot-flow-end' -Result @{ file = $flowEndScreenshot }
    Add-FlowStepResult -Summary $summary -Type 'snapshot-flow-end' -Result @{ file = $flowEndSnapshot }
    $summary.status = 'passed'
    $summary.completedAt = (Get-Date).ToString('o')
}
catch {
    $summary.status = 'failed'
    $summary.error = $_.ToString()
    $summary.completedAt = (Get-Date).ToString('o')
    try {
        Save-CdpScreenshot -Session $session -FilePath (Join-Path $ArtifactsDir 'failure-screenshot.png') | Out-Null
        Save-CdpSnapshot -Session $session -FilePath (Join-Path $ArtifactsDir 'failure-snapshot.json')
    }
    catch {
        $summary.artifactCaptureError = $_.ToString()
    }
    throw
}
finally {
    if ($consoleListener -and $consoleListener.PowerShell) {
        try { [SpotXLabCdpClient]::ConsoleListenerStop.Set() } catch {}
        try { $consoleListener.PowerShell.Stop() } catch {}
        try { $consoleListener.PowerShell.Dispose() } catch {}
    }
    try {
        $connectState = Get-StudifyConnectRendererState -Session $session
        $connectivityExpression = @'
(() => JSON.stringify({
  reports: Array.isArray(window.__studifyConnectivityReports) ? window.__studifyConnectivityReports : [],
  offlineRowPerformanceSamples: Array.isArray(window.__studifyOfflineRowPerformanceSamples) ? window.__studifyOfflineRowPerformanceSamples : [],
  fallback: {
    mode: String(window.__studifyModeStore && window.__studifyModeStore.get() || ""),
    navigatorOnline: navigator.onLine !== false,
    route: String(location.href || ""),
    helperFingerprint: String(window.__studifyHelperFingerprint || ""),
    signal: window.__studifyOfflineSignal && window.__studifyOfflineSignal.getState ? window.__studifyOfflineSignal.getState() : {},
    localFiles: window.__studifyNativeLocalFiles && window.__studifyNativeLocalFiles.getState ? window.__studifyNativeLocalFiles.getState() : {},
    connect: (() => {
      const adapter = window.__studifyNativeConnectOwnership || window.__studifyConnectOwnership || window.__studifyNativeConnect || null;
      try { return adapter && typeof adapter.getState === "function" ? (adapter.getState() || {}) : {}; }
      catch (error) { return { failureReason: String(error && error.message || error || "connect-state-read-failed") }; }
    })(),
    studifyOwnedReplacementSurfaceCount: document.querySelectorAll("#studify-offline-root,[data-studify-offline-root],[data-studify-offline-shell='true'],[data-studify-seeded-playlist],[data-studify-track-row='true'],[data-studify-native-playlist-rows='true'],[data-studify-native-bottom-player='true'],[data-studify-native-right-panel='true']").length,
    studifyNativeEnhancedRowCount: document.querySelectorAll("[data-studify-native-local-row='true']").length
  }
}))()
'@
        $connectivityRaw = Invoke-CdpEvaluate -Session $session -Expression $connectivityExpression -TimeoutMs 5000
        $rendererConnectivity = if ($connectivityRaw) { $connectivityRaw | ConvertFrom-Json } else { $null }
        $connectivityArtifact = [ordered]@{
            schemaVersion = 1
            capturedAt = (Get-Date).ToUniversalTime().ToString('o')
            flowId = $flow.id
            sessionMode = if ($runMetadata -and $runMetadata.sessionMode) { [string]$runMetadata.sessionMode } else { 'launched' }
            profile = if ($runMetadata -and $runMetadata.profile) { [string]$runMetadata.profile } else { '' }
            spotifyVersion = if ($runMetadata -and $runMetadata.spotifyVersion) { [string]$runMetadata.spotifyVersion } else { '' }
            helperFingerprint = if ($runMetadata -and $runMetadata.helperFingerprint) { [string]$runMetadata.helperFingerprint } elseif ($rendererConnectivity) { [string]$rendererConnectivity.fallback.helperFingerprint } else { '' }
            connectPolicy = [string]$ConnectPolicy
            connectHarness = [string]$ConnectHarness
            runnerSessionId = [string]$RunnerSessionId
            connect = $connectState
            reports = if ($rendererConnectivity) { @($rendererConnectivity.reports) } else { @() }
            fallback = if ($rendererConnectivity) { $rendererConnectivity.fallback } else { $null }
        }
        [System.IO.File]::WriteAllText((Join-Path $ArtifactsDir 'connectivity-report.json'), (([pscustomobject]$connectivityArtifact | ConvertTo-Json -Depth 40) + [Environment]::NewLine), [System.Text.UTF8Encoding]::new($false))
        $localFilesArtifact = [ordered]@{
            schemaVersion = 1
            capturedAt = (Get-Date).ToUniversalTime().ToString('o')
            flowId = $flow.id
            sessionMode = if ($runMetadata -and $runMetadata.sessionMode) { [string]$runMetadata.sessionMode } else { 'launched' }
            profile = if ($runMetadata -and $runMetadata.profile) { [string]$runMetadata.profile } else { '' }
            spotifyVersion = if ($runMetadata -and $runMetadata.spotifyVersion) { [string]$runMetadata.spotifyVersion } else { '' }
            helperFingerprint = if ($runMetadata -and $runMetadata.helperFingerprint) { [string]$runMetadata.helperFingerprint } elseif ($rendererConnectivity) { [string]$rendererConnectivity.fallback.helperFingerprint } else { '' }
            route = if ($rendererConnectivity) { [string]$rendererConnectivity.fallback.route } else { '' }
            localFiles = if ($rendererConnectivity) { $rendererConnectivity.fallback.localFiles } else { $null }
            studifyOwnedReplacementSurfaceCount = if ($rendererConnectivity) { [int]$rendererConnectivity.fallback.studifyOwnedReplacementSurfaceCount } else { 0 }
            studifyNativeEnhancedRowCount = if ($rendererConnectivity) { [int]$rendererConnectivity.fallback.studifyNativeEnhancedRowCount } else { 0 }
        }
        [System.IO.File]::WriteAllText((Join-Path $ArtifactsDir 'native-local-files-report.json'), (([pscustomobject]$localFilesArtifact | ConvertTo-Json -Depth 40) + [Environment]::NewLine), [System.Text.UTF8Encoding]::new($false))
        $performanceSamples = @()
        if ($rendererConnectivity) {
            $performanceSamples = @($rendererConnectivity.offlineRowPerformanceSamples)
        }
        $performanceLatencies = @($performanceSamples | ForEach-Object {
            if ($null -ne $_.classificationLatencyMs) {
                [double]$_.classificationLatencyMs
            }
            elseif ($_.performance -and $null -ne $_.performance.classificationP95Ms) {
                [double]$_.performance.classificationP95Ms
            }
            elseif ($_.performance -and $null -ne $_.performance.classificationLatencyMs) {
                [double]$_.performance.classificationLatencyMs
            }
        } | Sort-Object)
        $percentile = {
            param([double]$Fraction)
            if ($performanceLatencies.Count -eq 0) { return $null }
            $index = [Math]::Min($performanceLatencies.Count - 1, [Math]::Max(0, [Math]::Ceiling($performanceLatencies.Count * $Fraction) - 1))
            return $performanceLatencies[$index]
        }
        $offlineRowPerformanceArtifact = [ordered]@{
            schemaVersion = 1
            capturedAt = (Get-Date).ToUniversalTime().ToString('o')
            flowId = $flow.id
            sampleCount = $performanceSamples.Count
            medianClassificationLatencyMs = & $percentile 0.5
            p95ClassificationLatencyMs = & $percentile 0.95
            maximumClassificationLatencyMs = if ($performanceLatencies.Count) { $performanceLatencies[-1] } else { $null }
            samples = $performanceSamples
        }
        [System.IO.File]::WriteAllText((Join-Path $ArtifactsDir 'offline-row-performance.json'), (([pscustomobject]$offlineRowPerformanceArtifact | ConvertTo-Json -Depth 40) + [Environment]::NewLine), [System.Text.UTF8Encoding]::new($false))
        $connectArtifact = [ordered]@{
            schemaVersion = 1
            capturedAt = (Get-Date).ToUniversalTime().ToString('o')
            flowId = $flow.id
            sessionMode = if ($runMetadata -and $runMetadata.sessionMode) { [string]$runMetadata.sessionMode } else { 'launched' }
            profile = if ($runMetadata -and $runMetadata.profile) { [string]$runMetadata.profile } else { '' }
            spotifyVersion = if ($runMetadata -and $runMetadata.spotifyVersion) { [string]$runMetadata.spotifyVersion } else { '' }
            helperFingerprint = if ($runMetadata -and $runMetadata.helperFingerprint) { [string]$runMetadata.helperFingerprint } elseif ($rendererConnectivity) { [string]$rendererConnectivity.fallback.helperFingerprint } else { '' }
            connectPolicy = [string]$ConnectPolicy
            connectHarness = [string]$ConnectHarness
            runnerSessionId = [string]$RunnerSessionId
            connect = $connectState
        }
        [System.IO.File]::WriteAllText((Join-Path $ArtifactsDir 'connect-report.json'), (([pscustomobject]$connectArtifact | ConvertTo-Json -Depth 40) + [Environment]::NewLine), [System.Text.UTF8Encoding]::new($false))
    }
    catch {
        $summary.connectivityReportError = $_.ToString()
    }
    try {
        $summary.connectCleanup = Clear-StudifyVirtualConnectSession `
            -Session $session `
            -RunnerSessionId $RunnerSessionId `
            -Reason 'runner-finally'
    }
    catch {
        $summary.connectCleanupError = $_.ToString()
    }
    $hookFile = Join-Path $ArtifactsDir 'hooks.jsonl'
    $session.Hooks | ForEach-Object {
        Add-Content -LiteralPath $hookFile -Value ($_ | ConvertTo-Json -Depth 20 -Compress) -Encoding UTF8
    }
    $summaryFile = Join-Path $ArtifactsDir 'flow-summary.json'
    $summary | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $summaryFile -Encoding UTF8
    Close-CdpSession -Session $session
}

$summary
