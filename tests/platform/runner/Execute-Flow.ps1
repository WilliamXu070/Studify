param(
    [Parameter(Mandatory = $true)]
    [string]$FlowPath,
    [string]$SelectorMapPath = (Join-Path (Get-Location) 'tests/platform/maps/spotify-selectors.json'),
    [int]$RemoteDebugPort = 9223,
    [int]$CdpTimeoutMs = 10000,
    [Parameter(Mandatory = $true)]
    [string]$ArtifactsDir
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
    $semanticInstall = Install-SemanticRuntime -Session $session -PlatformRoot $platformRoot

    $summary.preflightRuntimeMode = if ($flow.metadata -and $flow.metadata.runtimeMode) { [string]$flow.metadata.runtimeMode } else { 'unknown' }
    Wait-FlowRuntimeReady -Session $session -RuntimeMode $summary.preflightRuntimeMode
    Add-FlowStepResult -Summary $summary -Type 'runtime-readiness' -Result @{ status = 'ok' }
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
    $hookFile = Join-Path $ArtifactsDir 'hooks.jsonl'
    $session.Hooks | ForEach-Object {
        Add-Content -LiteralPath $hookFile -Value ($_ | ConvertTo-Json -Depth 20 -Compress) -Encoding UTF8
    }
    $summaryFile = Join-Path $ArtifactsDir 'flow-summary.json'
    $summary | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $summaryFile -Encoding UTF8
    Close-CdpSession -Session $session
}

$summary
