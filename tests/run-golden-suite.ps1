param(
    [string]$Suite = 'golden-flows',
    [string]$Profile = 'default',
    [int]$RemoteDebugPort = 9223,
    [string]$SpotifySourcePath = (Join-Path $env:APPDATA 'Spotify'),
    [int]$StartupTimeoutSeconds = 90,
    [switch]$NoStopSession,
    [string]$ArtifactsDir = (Join-Path (Get-Location) 'tests/platform/artifacts'),
    [switch]$ContinueOnFailure
)

$ErrorActionPreference = 'Stop'

$scriptDir = Split-Path -Path $PSScriptRoot -Parent
$scriptDirLeaf = Split-Path -Leaf -Path $PSScriptRoot
$repoRoot = if ($scriptDirLeaf -eq 'tests') {
    (Split-Path -Path $PSScriptRoot -Parent)
}
else {
    Split-Path -Path (Get-Location).Path -Parent
}
$testsRoot = Join-Path $repoRoot 'tests'
$suitePath = Join-Path $testsRoot "platform\suites\$Suite.json"
$flowBasePath = Join-Path $testsRoot 'platform\flows'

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

$suiteContent = Get-Content -LiteralPath $suitePath -Raw -Encoding UTF8
Write-Host "suitePath=$suitePath"
Write-Host "suiteContentType=$($suiteContent.GetType().FullName) Length=$($suiteContent.Length)"
Write-Host "suitePreview=$($suiteContent.Substring(0, [Math]::Min(80, $suiteContent.Length)))"

$suite = $null
try {
    $suite = $suiteContent | ConvertFrom-Json
}
catch {
    Write-Host "ConvertFrom-Json failed for suite file, falling back to JavaScriptSerializer. error=$($_.Exception.Message)"
    try {
        Add-Type -AssemblyName 'System.Web.Extensions' | Out-Null
        $serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
        $serializer.MaxJsonLength = [Int32]::MaxValue
        $suite = $serializer.DeserializeObject([string]$suiteContent)
    }
    catch {
        throw "Failed to parse suite JSON at $suitePath. $_"
    }
}

if (-not $suite) {
    throw "Suite JSON parse yielded null: $suitePath"
}

$suiteType = $suite.GetType().FullName
Write-Host "suiteType=$suiteType"
if ($suite -is [string]) {
    Write-Host "suiteStringLength=$($suite.Length) suiteFirst=$($suite.Substring(0,1))"
}
if ($suite -is [System.Collections.IDictionary]) {
    Write-Host "suiteKeys=$(([string[]]($suite.Keys | ForEach-Object { [string]$_ })) -join ',')"
}


$suiteId = Get-JsonProp $suite 'id'
$suiteName = Get-JsonProp $suite 'name'
$suiteFlows = Get-JsonProp $suite 'flows'
$requiredFlowIds = Get-JsonProp $suite 'requiredFlowIds'
$flowCount = if ($suiteFlows) { $suiteFlows.Count } else { 0 }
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

    $expectedSuccess = if (Get-JsonProp $flow 'expectedSuccess' -ne $null) { [bool](Get-JsonProp $flow 'expectedSuccess') } else { $true }
    $isOnline = if (Get-JsonProp $flow 'online' -ne $null) { [bool](Get-JsonProp $flow 'online') } else { $false }
    $artifactsDir = Join-Path $runArtifactsRoot ("{0:D2}-{1}" -f $index, $flowName)
    New-Item -ItemType Directory -Path $artifactsDir -Force | Out-Null

    Write-Host ("[{0}/{1}] Running flow={2} expected={3} online={4}" -f $index, $flowCount, $flowName, $expectedSuccess, $isOnline)

    $actualSuccess = $true
    $errorText = ''

    $runArgs = @(
        '-Flow', $flowName,
        '-Profile', $Profile,
        '-RemoteDebugPort', [string]$RemoteDebugPort,
        '-SpotifySourcePath', $SpotifySourcePath,
        '-StartupTimeoutSeconds', [string]$StartupTimeoutSeconds,
        '-ArtifactsDir', $artifactsDir
    )
    if ($isOnline) {
        $runArgs += '-Online'
    }
    else {
        $runArgs += '-OfflineMode'
        $runArgs += '-NoClientOffline'
    }
    if ($NoStopSession) {
        $runArgs += '-NoStopSession'
    }

    try {
        & (Join-Path $testsRoot 'run-platform.ps1') @runArgs
        $resultStatus = 'passed'
    }
    catch {
        $actualSuccess = $false
        $resultStatus = 'failed'
        $errorText = $_.ToString()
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
        matchedExpectation = $resultMatched
        online = $isOnline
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
