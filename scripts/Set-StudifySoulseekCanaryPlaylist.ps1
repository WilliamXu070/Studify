[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^spotify:playlist:[A-Za-z0-9]{22}$')]
    [string]$PlaylistUri,
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$PlaylistName,
    [ValidateRange(1, 500)]
    [int]$ExpectedTrackCount = 1,
    [ValidatePattern('^[A-Za-z0-9._-]{1,80}$')]
    [string]$Profile = 'soulseek-first-run',
    [string]$ProfilePath = ''
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$profilePath = if ($ProfilePath) {
    [System.IO.Path]::GetFullPath($ProfilePath)
}
else {
    Join-Path $repoRoot "labs\spotx-lab\profiles\$Profile.json"
}
if (-not (Test-Path -LiteralPath $profilePath -PathType Leaf)) {
    throw "Studify profile not found: $profilePath"
}

$profileData = Get-Content -LiteralPath $profilePath -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $profileData.testAliases) {
    $profileData | Add-Member -NotePropertyName testAliases -NotePropertyValue ([pscustomobject]@{}) -Force
}
$definition = [pscustomobject]@{
    uri = $PlaylistUri
    name = $PlaylistName.Trim()
    cacheKey = $PlaylistUri
    minPlayableRows = $ExpectedTrackCount
    expectedTrackCount = $ExpectedTrackCount
}
$profileData.testAliases | Add-Member -NotePropertyName authorizedCanaryPlaylist -NotePropertyValue $definition -Force
$profileData.liveGate = [pscustomobject]@{
    requiredAlias = 'authorizedCanaryPlaylist'
    blockedUntilConfigured = $false
    reason = ''
}

$temporaryPath = "$profilePath.$([guid]::NewGuid().ToString('N')).tmp"
$backupPath = "$profilePath.$([guid]::NewGuid().ToString('N')).backup"
$replaceCompleted = $false
try {
    $json = $profileData | ConvertTo-Json -Depth 20
    [System.IO.File]::WriteAllText($temporaryPath, "$json`r`n", [System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::Replace($temporaryPath, $profilePath, $backupPath, $true)
    $replaceCompleted = $true
}
finally {
    Remove-Item -LiteralPath $temporaryPath -Force -ErrorAction SilentlyContinue
    if ($replaceCompleted) {
        Remove-Item -LiteralPath $backupPath -Force -ErrorAction SilentlyContinue
    }
    elseif (-not (Test-Path -LiteralPath $profilePath) -and (Test-Path -LiteralPath $backupPath)) {
        [System.IO.File]::Move($backupPath, $profilePath)
    }
}

Write-Output "Configured authorizedCanaryPlaylist for profile '$Profile'."
