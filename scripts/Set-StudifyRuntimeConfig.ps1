param(
    [Parameter(Mandatory = $true)]
    [string]$FixturePath,

    [Parameter(Mandatory = $true)]
    [ValidateSet('online', 'offline')]
    [string]$Mode,

    [bool]$ProbeEnabled = $false
)

$ErrorActionPreference = 'Stop'

function Get-ExistingProp {
    param(
        [object]$Source,
        [string]$Name,
        [object]$DefaultValue
    )

    if ($null -ne $Source -and $Source.PSObject.Properties[$Name]) {
        return $Source.PSObject.Properties[$Name].Value
    }

    return $DefaultValue
}

$fixture = $null
if (Test-Path -LiteralPath $FixturePath -PathType Leaf) {
    $raw = Get-Content -Raw -LiteralPath $FixturePath
    if (-not [string]::IsNullOrWhiteSpace($raw)) {
        $fixture = $raw | ConvertFrom-Json
    }
}

$properties = [ordered]@{}
if ($null -ne $fixture) {
    foreach ($property in $fixture.PSObject.Properties) {
        $properties[$property.Name] = $property.Value
    }
}

$isOffline = $Mode -eq 'offline'
$enableProbe = [bool]$ProbeEnabled -and $isOffline
$enableSeededUi = $isOffline

$properties['enabled'] = $false
$properties['runtimeMode'] = $Mode
$properties['forceOffline'] = $false
$properties['probe'] = $enableProbe
$properties['deepElementPatch'] = $false
$properties['patchNetworkData'] = $false
$properties['renderSeededPlaylistFallback'] = $enableSeededUi
$properties['studifyRuntimeConfig'] = [ordered]@{
    schemaVersion = 1
    mode = $Mode
    generatedAt = (Get-Date).ToUniversalTime().ToString('o')
    capabilities = [ordered]@{
        offlineFixture = $false
        networkPatches = $false
        nativeSpotifyPatches = $false
        seededPlayback = $false
        seededUi = $enableSeededUi
        probe = $enableProbe
        deepDomPatch = $false
        downloadMarkers = $false
        onlineSignalsPatch = $false
        offlineShell = $isOffline
    }
}

$parent = Split-Path -Parent $FixturePath
if ($parent -and -not (Test-Path -LiteralPath $parent -PathType Container)) {
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
}

[pscustomobject]$properties | ConvertTo-Json -Depth 50 | Set-Content -LiteralPath $FixturePath -Encoding UTF8
