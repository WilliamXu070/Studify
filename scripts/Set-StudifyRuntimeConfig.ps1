param(
    [Parameter(Mandatory = $true)]
    [string]$FixturePath,

    [Parameter(Mandatory = $true)]
    [ValidateSet('online', 'offline')]
    [string]$Mode,

    [bool]$ProbeEnabled = $false,
    [bool]$DisableOfflineHome = $false,
    [bool]$DisableOfflinePlaylists = $false,
    [bool]$ResetPlaylistCaptureCache = $false
)

$ErrorActionPreference = 'Stop'
$MaxFixtureReadBytes = 5MB
$AllowedFixtureFields = @(
    'enabled',
    'forceOffline',
    'showMarkers',
    'probe',
    'deepElementPatch',
    'patchNetworkData',
    'renderSeededPlaylistFallback',
    'playlistName',
    'playlistUri',
    'seedPath',
    'seededAt',
    'builtAt',
    'localDownloadsPath',
    'localMediaBaseUrl',
    'runtimeMode',
    'disableOfflineHome',
    'disableOfflinePlaylists',
    'studifyRuntimeConfig',
    'studifyDownloadCacheSeed'
)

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
    $fixtureItem = Get-Item -LiteralPath $FixturePath
    if ($fixtureItem.Length -le $MaxFixtureReadBytes) {
        $raw = Get-Content -Raw -LiteralPath $FixturePath
    if (-not [string]::IsNullOrWhiteSpace($raw)) {
        $fixture = $raw | ConvertFrom-Json
    }
    }
    else {
        Write-Warning "Ignoring oversized offline fixture ($($fixtureItem.Length) bytes): $FixturePath"
    }
}

$properties = [ordered]@{}
if ($null -ne $fixture) {
    foreach ($property in $fixture.PSObject.Properties) {
        if ($AllowedFixtureFields -contains $property.Name) {
            $properties[$property.Name] = $property.Value
        }
    }
}

$parent = Split-Path -Parent $FixturePath
$sidecarLibraryPath = if ($parent) { Join-Path $parent 'studify-library.json' } else { $null }
$sidecarDownloadSeedPath = if ($parent) { Join-Path $parent 'studify-download-cache.seed.json' } else { $null }
$downloadCacheRoot = if ($parent) { Join-Path $parent 'studify-download-cache' } else { '' }
if ($ResetPlaylistCaptureCache -and $sidecarLibraryPath -and (Test-Path -LiteralPath $sidecarLibraryPath -PathType Leaf)) {
    Remove-Item -LiteralPath $sidecarLibraryPath -Force -ErrorAction SilentlyContinue
}
if (-not $ResetPlaylistCaptureCache -and $sidecarLibraryPath -and (Test-Path -LiteralPath $sidecarLibraryPath -PathType Leaf)) {
    $sidecarLibraryRaw = Get-Content -LiteralPath $sidecarLibraryPath -Raw -Encoding UTF8
    if (-not [string]::IsNullOrWhiteSpace($sidecarLibraryRaw)) {
        $sidecarLibrary = $sidecarLibraryRaw | ConvertFrom-Json
        if ($sidecarLibrary -and $sidecarLibrary.schemaVersion -eq 1 -and $sidecarLibrary.playlists -and $sidecarLibrary.tracks -and $sidecarLibrary.playlistTracks) {
            $properties['library'] = $sidecarLibrary
        }
    }
}
if (-not $ResetPlaylistCaptureCache -and $sidecarDownloadSeedPath -and (Test-Path -LiteralPath $sidecarDownloadSeedPath -PathType Leaf)) {
    $sidecarDownloadSeedRaw = Get-Content -LiteralPath $sidecarDownloadSeedPath -Raw -Encoding UTF8
    if (-not [string]::IsNullOrWhiteSpace($sidecarDownloadSeedRaw)) {
        $sidecarDownloadSeed = $sidecarDownloadSeedRaw | ConvertFrom-Json
        if ($sidecarDownloadSeed -and $sidecarDownloadSeed.schemaVersion -eq 2) {
            $properties['studifyDownloadCacheSeed'] = $sidecarDownloadSeed
        }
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
    backendBaseUrl = 'http://127.0.0.1:43879/studify'
    localMediaBaseUrl = 'http://127.0.0.1:43879/media'
    downloadCacheBaseUrl = 'http://127.0.0.1:43879/media-cache'
    downloadHandleBaseUrl = 'http://[::1]:8000'
    downloadCacheRoot = $downloadCacheRoot
    capabilities = [ordered]@{
        offlineFixture = $false
        networkPatches = $false
        nativeSpotifyPatches = $false
        seededPlayback = $false
        seededUi = $enableSeededUi
        probe = $enableProbe
        deepDomPatch = $false
        downloadMarkers = $false
        downloadHandle = $true
        onlineSignalsPatch = $false
        offlineShell = $isOffline
        disableOfflineHome = [bool]$DisableOfflineHome
        disableOfflinePlaylists = [bool]$DisableOfflinePlaylists
        resetPlaylistCaptureCache = [bool]$ResetPlaylistCaptureCache
    }
}

if ($parent -and -not (Test-Path -LiteralPath $parent -PathType Container)) {
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
}

[pscustomobject]$properties | ConvertTo-Json -Depth 50 | Set-Content -LiteralPath $FixturePath -Encoding UTF8
