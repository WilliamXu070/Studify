param(
    [Parameter(Mandatory = $true)]
    [string]$FixturePath,

    [Parameter(Mandatory = $true)]
    [ValidateSet('online', 'offline')]
    [string]$Mode,

    [bool]$ProbeEnabled = $false,
    [bool]$DisableOfflineHome = $false,
    [bool]$DisableOfflinePlaylists = $false,
    [bool]$ResetPlaylistCaptureCache = $false,
    [string]$DownloadCacheRoot = '',
    [string]$LocalMediaRoot = '',
    [ValidateSet('prepared', 'managed')]
    [string]$SoulseekBootstrapMode = 'prepared',
    [ValidateRange(0, 500)]
    [int]$DownloadLimit = 0
)

$ErrorActionPreference = 'Stop'
$MaxFixtureReadBytes = 25MB
$AllowedFixtureFields = @(
    'enabled',
    'forceOffline',
    'showMarkers',
    'probe',
    'playlistName',
    'playlistUri',
    'localDownloadsPath',
    'localMediaBaseUrl',
    'runtimeMode',
    'disableOfflineHome',
    'disableOfflinePlaylists',
    'library'
)

function Read-StudifyJson {
    param([Parameter(Mandatory = $true)][string]$Path)

    $item = Get-Item -LiteralPath $Path
    if ($item.Length -gt $MaxFixtureReadBytes) {
        throw "Studify runtime input exceeds $MaxFixtureReadBytes bytes: $Path"
    }

    $raw = [System.IO.File]::ReadAllText($item.FullName, [System.Text.Encoding]::UTF8)
    if ([string]::IsNullOrWhiteSpace($raw)) {
        return $null
    }

    return $raw | ConvertFrom-Json
}

function Assert-StudifySchemaV3 {
    param(
        [Parameter(Mandatory = $true)][object]$Library,
        [Parameter(Mandatory = $true)][string]$Source
    )

    $valid = $Library.schemaVersion -eq 3 -and
        $null -ne $Library.playlists -and
        $null -ne $Library.songs -and
        $Library.playlists -isnot [System.Array] -and
        $Library.songs -isnot [System.Array]
    if (-not $valid) {
        throw "studify-cache-rebuild-required: '$Source' is not canonical schema v3. Run the backend cache migration or rebuild the cache."
    }

    foreach ($playlistProperty in $Library.playlists.PSObject.Properties) {
        $playlist = $playlistProperty.Value
        if (-not $playlist.uri -or $playlist.tracks -isnot [System.Array]) {
            throw "studify-cache-rebuild-required: '$Source' contains an invalid playlist record."
        }
        foreach ($track in @($playlist.tracks)) {
            if (-not $track.uri) {
                throw "studify-cache-rebuild-required: '$Source' contains a playlist track without a URI."
            }
        }
    }
    foreach ($songProperty in $Library.songs.PSObject.Properties) {
        $song = $songProperty.Value
        if (-not $song.uri -or $null -eq $song.music) {
            throw "studify-cache-rebuild-required: '$Source' contains an invalid song record."
        }
    }
}

$fixture = $null
if (Test-Path -LiteralPath $FixturePath -PathType Leaf) {
    $fixture = Read-StudifyJson -Path $FixturePath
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
$downloadCacheRoot = if ($DownloadCacheRoot) { [System.IO.Path]::GetFullPath($DownloadCacheRoot) } elseif ($parent) { Join-Path $parent 'studify-download-cache' } else { '' }
$downloadAudioRoot = if ($downloadCacheRoot) { Join-Path $downloadCacheRoot 'audio' } else { '' }
$localMediaRoot = if ($LocalMediaRoot) {
    [System.IO.Path]::GetFullPath($LocalMediaRoot)
}
else {
    Join-Path ([Environment]::GetFolderPath('Desktop')) 'Spotify'
}
$canonicalCachePath = if ($downloadCacheRoot) { Join-Path $downloadCacheRoot 'studify-cache.json' } else { $null }
$librarySidecarPath = if ($parent) { Join-Path $parent 'studify-library.json' } else { $null }

if ($properties.Contains('library')) {
    Assert-StudifySchemaV3 -Library $properties['library'] -Source $FixturePath
}

if (-not $ResetPlaylistCaptureCache) {
    $librarySource = @($canonicalCachePath, $librarySidecarPath) |
        Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } |
        Select-Object -First 1
    if ($librarySource) {
        $library = Read-StudifyJson -Path $librarySource
        Assert-StudifySchemaV3 -Library $library -Source $librarySource
        $properties['library'] = $library
    }
}
else {
    $properties.Remove('library')
}

$isOffline = $Mode -eq 'offline'
$enableProbe = [bool]$ProbeEnabled -and $isOffline
$runtimeGeneratedAt = if ($fixture -and $fixture.studifyRuntimeConfig -and $fixture.studifyRuntimeConfig.generatedAt) {
    [string]$fixture.studifyRuntimeConfig.generatedAt
}
else {
    (Get-Date).ToUniversalTime().ToString('o')
}

$properties['enabled'] = $false
$properties['runtimeMode'] = $Mode
$properties['forceOffline'] = $false
$properties['probe'] = $enableProbe
$properties['studifyRuntimeConfig'] = [ordered]@{
    schemaVersion = 3
    mode = $Mode
    generatedAt = $runtimeGeneratedAt
    backendBaseUrl = 'http://127.0.0.1:43879/studify'
    localMediaBaseUrl = 'http://127.0.0.1:43879/media'
    downloadCacheBaseUrl = 'http://127.0.0.1:43879/media-cache'
    windowsMediaBridgeBaseUrl = 'http://127.0.0.1:43880'
    downloadHandleBaseUrl = 'http://[::1]:8000'
    downloadLimit = $DownloadLimit
    soulseekBootstrapMode = $SoulseekBootstrapMode
    downloadCacheRoot = $downloadCacheRoot
    downloadAudioRoot = $downloadAudioRoot
    localMediaRoot = $localMediaRoot
    localFilesRoots = @($localMediaRoot, $downloadAudioRoot) | Where-Object { $_ } | Select-Object -Unique
    offlineCatalogSync = $false
    offlineCatalogIncludeLikedSongs = $true
    offlineCatalogSyncIntervalMs = 900000
    capabilities = [ordered]@{
        nativeSpotifySurfaces = $true
        offlineSignal = $true
        nativeConnectivitySimulation = $true
        nativeLocalFilesPlayback = $true
        nativePlaylistRowEnhancement = $true
        studifyOfflineSurfaces = $false
        offlineShell = $false
        playbackCoordinator = $false
        downloadHandle = $true
        probe = $enableProbe
        disableOfflineHome = [bool]$DisableOfflineHome
        disableOfflinePlaylists = [bool]$DisableOfflinePlaylists
        resetPlaylistCaptureCache = [bool]$ResetPlaylistCaptureCache
    }
}

if ($parent -and -not (Test-Path -LiteralPath $parent -PathType Container)) {
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
}

$json = [pscustomobject]$properties | ConvertTo-Json -Depth 50
[System.IO.File]::WriteAllText($FixturePath, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
