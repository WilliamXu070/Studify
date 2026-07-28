[CmdletBinding()]
param(
    [ValidatePattern('^[A-Za-z0-9._-]{1,80}$')]
    [string]$Profile = 'soulseek-first-run',
    [switch]$Status
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$entrypoint = Join-Path $repoRoot 'download-handle\scripts\prepare-soulseek.js'
if (-not (Test-Path -LiteralPath $entrypoint -PathType Leaf)) {
    throw "Studify Soulseek preparation entrypoint not found: $entrypoint"
}

$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node) {
    $node = Get-Command node -ErrorAction SilentlyContinue
}
if (-not $node) {
    throw 'Node.js was not found on PATH.'
}

$arguments = @($entrypoint, '--profile', $Profile)
if ($Status) {
    $arguments += '--status'
}
& $node.Source @arguments
exit $LASTEXITCODE
