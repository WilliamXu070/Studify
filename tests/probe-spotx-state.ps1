param(
    [int]$RemoteDebugPort = 9223,
    [int]$IntervalMs = 500,
    [int]$DurationSeconds = 0,
    [switch]$Deep,
    [string]$ArtifactsDir = (Join-Path (Get-Location) 'tests/platform/artifacts/spotx-state-probes')
)

$ErrorActionPreference = 'Stop'

$runner = Join-Path $PSScriptRoot 'platform\runner\Probe-SpotXState.ps1'
if (-not (Test-Path -LiteralPath $runner -PathType Leaf)) {
    throw "Probe runner not found: $runner"
}

& $runner `
    -RemoteDebugPort $RemoteDebugPort `
    -IntervalMs $IntervalMs `
    -DurationSeconds $DurationSeconds `
    -Deep:$Deep `
    -ArtifactsDir $ArtifactsDir
