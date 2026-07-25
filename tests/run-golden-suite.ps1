param(
    [string]$Suite = 'golden-production',
    [string]$Profile = 'default',
    [int]$RemoteDebugPort = 9223,
    [string]$SpotifySourcePath = (Join-Path $env:APPDATA 'Spotify'),
    [int]$StartupTimeoutSeconds = 90,
    [switch]$Attach,
    [switch]$NoStopSession,
    [switch]$ForceRecreate,
    [ValidateSet('PreserveRemote', 'RequireLocal', 'TransferLocal', 'NativeIsolation')]
    [string]$ConnectPolicy = 'PreserveRemote',
    [ValidateSet('None', 'Virtual')]
    [string]$ConnectHarness = 'None',
    [string]$ArtifactsDir = (Join-Path (Get-Location) 'tests/platform/artifacts'),
    [switch]$ContinueOnFailure
)

$ErrorActionPreference = 'Stop'

if ($Attach -and $ForceRecreate) {
    throw '-Attach cannot be combined with -ForceRecreate. Use the full launcher for the clean acceptance gate.'
}

$scriptDir = Split-Path -Path $PSScriptRoot -Parent
$scriptDirLeaf = Split-Path -Leaf -Path $PSScriptRoot
$repoRoot = if ($scriptDirLeaf -eq 'tests') {
    (Split-Path -Path $PSScriptRoot -Parent)
}
else {
    Split-Path -Path (Get-Location).Path -Parent
}
$testsRoot = Join-Path $repoRoot 'tests'
$flowBasePath = Join-Path $testsRoot 'platform\flows'

if ($Suite -eq 'golden-flows') {
    $Suite = 'golden-production'
}

$suitePath = Join-Path $testsRoot "platform\suites\$Suite.json"

if (-not (Test-Path -LiteralPath $suitePath -PathType Leaf)) {
    throw "Suite file not found: $suitePath"
}

function Get-JsonProp {
    param($Object, [string]$Name)
    if ($null -eq $Object) { return $null }
    if ($Object -is [System.Collections.IDictionary]) {
        return $Object[$Name]
    }
    if ($Object -is [System.Collections.Generic.Dictionary[string, object]]) {
        return $Object[$Name]
    }
    if ($Object.PSObject -and ($Object.PSObject.Properties.Name -contains $Name)) {
        return $Object.$Name
    }
    return $null
}

function Test-JsonProp {
    param($Object, [string]$Name)
    if ($null -eq $Object) { return $false }
    if ($Object -is [System.Collections.IDictionary]) {
        return $Object.Contains($Name)
    }
    if ($Object.PSObject -and ($Object.PSObject.Properties.Name -contains $Name)) {
        return $true
    }
    return $false
}

$suiteContent = Get-Content -LiteralPath $suitePath -Raw -Encoding UTF8

$suiteDefinition = $null
try {
    $suiteDefinition = ConvertFrom-Json -InputObject $suiteContent
}
catch {
    Write-Host "ConvertFrom-Json failed for suite file, falling back to JavaScriptSerializer. error=$($_.Exception.Message)"
    try {
        Add-Type -AssemblyName 'System.Web.Extensions' | Out-Null
        $serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
        $serializer.MaxJsonLength = [Int32]::MaxValue
        $suiteDefinition = $serializer.DeserializeObject([string]$suiteContent)
    }
    catch {
        throw "Failed to parse suite JSON at $suitePath. $_"
    }
}

if (-not $suiteDefinition) {
    throw "Suite JSON parse yielded null: $suitePath"
}

$suiteType = $suiteDefinition.GetType().FullName
if ($suiteDefinition -is [System.Collections.IDictionary]) {
    Write-Host "suiteKeys=$(([string[]]($suiteDefinition.Keys | ForEach-Object { [string]$_ })) -join ',')"
}


$suiteId = Get-JsonProp $suiteDefinition 'id'
$suiteName = Get-JsonProp $suiteDefinition 'name'
$suiteFlows = @(Get-JsonProp $suiteDefinition 'flows')
$requiredFlowIds = @(Get-JsonProp $suiteDefinition 'requiredFlowIds')
$flowCount = $suiteFlows.Count
$requiredCount = if ($requiredFlowIds) { @($requiredFlowIds).Count } else { 0 }

Write-Host "Suite loaded: id=$suiteId name=$suiteName flowCount=$flowCount"
if ($requiredCount -gt 0) {
    Write-Host "Suite requiredFlowIds=$requiredCount"
}

$suiteFlowIds = @{}
foreach ($flow in $suiteFlows) {
    $sid = Get-JsonProp $flow 'id'
    if ($sid) {
        $suiteFlowIds[$sid] = $true
    }
}

if ($requiredCount -gt 0 -and $requiredFlowIds) {
    foreach ($requiredId in $requiredFlowIds) {
        $expected = [string]$requiredId
        if (-not $suiteFlowIds.ContainsKey($expected)) {
            throw "Required flow '$expected' is listed in requiredFlowIds but missing from suite flows."
        }
    }
}

if ($flowCount -eq 0) {
    throw "Suite file did not include any flows: $suitePath"
}
if (-not (Test-Path -LiteralPath $flowBasePath -PathType Container)) {
    throw "Flow folder not found: $flowBasePath"
}

$runId = Get-Date -Format 'yyyyMMdd_HHmmss'
$runArtifactsRoot = Join-Path $ArtifactsDir "golden-suite-$runId"
New-Item -ItemType Directory -Path $runArtifactsRoot -Force | Out-Null

$results = [System.Collections.Generic.List[pscustomobject]]::new()
$overallPassed = $true
$index = 0

foreach ($flow in $suiteFlows) {
    $index++
    $flowName = [string](Get-JsonProp $flow 'id')
    $flowPath = Join-Path $flowBasePath "$flowName.json"

    if (-not (Test-Path -LiteralPath $flowPath -PathType Leaf)) {
        throw "Flow file missing for suite entry '$flowName': $flowPath"
    }

    $expectedSuccess = if (Test-JsonProp $flow 'expectedSuccess') { [bool](Get-JsonProp $flow 'expectedSuccess') } else { $true }
    $isOnline = if (Test-JsonProp $flow 'online') { [bool](Get-JsonProp $flow 'online') } else { $false }
    $useStudifyHelper = if (Test-JsonProp $flow 'studifyHelper') { [bool](Get-JsonProp $flow 'studifyHelper') } else { $isOnline }
    $studifyInitialMode = if (Test-JsonProp $flow 'studifyInitialMode') { [string](Get-JsonProp $flow 'studifyInitialMode') } elseif ($useStudifyHelper -and $isOnline) { 'online' } else { '' }
    $flowConnectPolicy = if (Test-JsonProp $flow 'connectPolicy') { [string](Get-JsonProp $flow 'connectPolicy') } else { $ConnectPolicy }
    $flowConnectHarness = if (Test-JsonProp $flow 'connectHarness') { [string](Get-JsonProp $flow 'connectHarness') } else { $ConnectHarness }
    $artifactsDir = Join-Path $runArtifactsRoot ("{0:D2}-{1}" -f $index, $flowName)
    New-Item -ItemType Directory -Path $artifactsDir -Force | Out-Null

    Write-Host ("[{0}/{1}] Running flow={2} expected={3} online={4} studifyHelper={5} initialMode={6}" -f $index, $flowCount, $flowName, $expectedSuccess, $isOnline, $useStudifyHelper, $studifyInitialMode)

    $actualSuccess = $false
    $errorText = ''
    $attempt = 0
    $requiredSuccessfulRuns = if ($expectedSuccess -and $Attach -and $flowConnectHarness -eq 'Virtual') { 2 } else { 1 }
    $successfulRuns = 0
    $maxAttempts = if ($expectedSuccess) { $requiredSuccessfulRuns + 1 } else { 1 }

    $runArgs = @{
        Flow = $flowName
        Profile = $Profile
        RemoteDebugPort = $RemoteDebugPort
        SpotifySourcePath = $SpotifySourcePath
        StartupTimeoutSeconds = $StartupTimeoutSeconds
        ArtifactsDir = $artifactsDir
        SuiteContext = [string]$suiteId
        ConnectPolicy = $flowConnectPolicy
        ConnectHarness = $flowConnectHarness
    }
    if ($isOnline) {
        $runArgs['Online'] = $true
    }
    else {
        $runArgs['OfflineMode'] = $true
        $runArgs['NoClientOffline'] = $true
    }
    if ($useStudifyHelper) {
        $runArgs['StudifyHelper'] = $true
    }
    if ($studifyInitialMode) {
        $runArgs['StudifyInitialMode'] = $studifyInitialMode
    }
    if ($NoStopSession) {
        $runArgs['NoStopSession'] = $true
    }
    if ($Attach) {
        $runArgs['Attach'] = $true
    }
    if ($ForceRecreate -and $index -eq 1) {
        $runArgs['ForceRecreate'] = $true
    }

    while ($successfulRuns -lt $requiredSuccessfulRuns -and $attempt -lt $maxAttempts) {
        $attempt++
        $runArgs['ArtifactsDir'] = if ($attempt -eq 1) { $artifactsDir } else { Join-Path $artifactsDir "retry-$attempt" }
        try {
            & (Join-Path $testsRoot 'run-platform.ps1') @runArgs
            $successfulRuns++
            $actualSuccess = $successfulRuns -ge $requiredSuccessfulRuns
            $resultStatus = 'passed'
            $errorText = ''
        }
        catch {
            $resultStatus = 'failed'
            $errorText = $_.ToString()
            if ($attempt -lt $maxAttempts -and $successfulRuns -lt $requiredSuccessfulRuns) {
                Write-Host "Retrying transient flow failure: flow=$flowName attempt=$($attempt + 1)/$maxAttempts"
                Start-Sleep -Seconds 2
            }
        }
    }

    $resultMatched = ($actualSuccess -eq $expectedSuccess)
    if (-not $resultMatched) {
        $overallPassed = $false
    }

    $results.Add([pscustomobject]@{
        flow = $flowName
        expectedSuccess = $expectedSuccess
        actualSuccess = $actualSuccess
        status = $resultStatus
        attempts = $attempt
        requiredSuccessfulRuns = $requiredSuccessfulRuns
        successfulRuns = $successfulRuns
        matchedExpectation = $resultMatched
        online = $isOnline
        studifyHelper = $useStudifyHelper
        studifyInitialMode = $studifyInitialMode
        connectPolicy = $flowConnectPolicy
        connectHarness = $flowConnectHarness
        artifacts = $artifactsDir
        error = $errorText
    })

    if (-not $ContinueOnFailure -and -not $resultMatched) {
        break
    }
}

$summary = [ordered]@{
    suite = $suiteId
    name = $suiteName
    startedAt = (Get-Date).ToString('o')
    passed = $overallPassed
    total = $results.Count
    results = $results
}

$resultsOutput = Join-Path $runArtifactsRoot 'suite-results.json'
$summary | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $resultsOutput -Encoding UTF8

$summaryText = @()
$summaryText += "Suite: $suiteId"
$summaryText += "Name: $suiteName"
$summaryText += "RunId: $runId"
$summaryText += "StartedAt: $($summary.startedAt)"
$summaryText += "OverallPassed: $($summary.passed)"
$summaryText += "Total: $($summary.total)"
$summaryText += ''
foreach ($item in $results) {
    $line = "- flow=$($item.flow) expectedSuccess=$($item.expectedSuccess) actualSuccess=$($item.actualSuccess) matched=$($item.matchedExpectation) status=$($item.status)"
    if ($item.error) {
        $line += " error=$($item.error)"
    }
    $summaryText += $line
}

$summaryPath = Join-Path $runArtifactsRoot 'suite-summary.txt'
Set-Content -LiteralPath $summaryPath -Value $summaryText -Encoding UTF8

Write-Host "Suite artifacts: $runArtifactsRoot"
Write-Host "Suite passed: $overallPassed"

if (-not $overallPassed) {
    throw "Golden suite failed. Check suite artifacts at: $runArtifactsRoot"
}
