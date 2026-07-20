param(
    [string]$Profile = 'default',
    [string]$SeedPath,
    [string]$PlaylistName,
    [switch]$ShowMarkers,
    [switch]$Probe,
    [switch]$NoProbe,
    [switch]$DeepElementPatch,
    [switch]$PatchNetworkData,
    [switch]$NoForceOffline,
    [string]$LocalDownloadsPath = $env:STUDIFY_LOCAL_MEDIA_ROOT,
    [string]$LocalMediaBaseUrl = 'http://127.0.0.1:43879/media',
    [string]$OutputDirectory,
    [switch]$ReplaceLibrary,
    [switch]$SetDefaultPlaylist
)

$ErrorActionPreference = 'Stop'
if (-not $LocalDownloadsPath) {
    $LocalDownloadsPath = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Spotify'
}
$HardcodedLocalDownloadsPath = $LocalDownloadsPath
$HardcodedLocalMediaBaseUrl = $LocalMediaBaseUrl.TrimEnd('/')

function Get-RepoRoot {
    return (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
}

function Get-SeedSlug {
    param([string]$Value)
    $slug = ($Value.ToLowerInvariant() -replace '[^a-z0-9]+', '-').Trim('-')
    if (-not $slug) { return 'playlist' }
    return $slug
}

function Resolve-SeedPath {
    param(
        [string]$RepoRoot,
        [string]$Profile,
        [string]$SeedPath,
        [string]$PlaylistName
    )

    if ($SeedPath) {
        return (Resolve-Path -LiteralPath $SeedPath).Path
    }

    $seedRoot = Join-Path $RepoRoot "labs\spotx-lab\workspace\$Profile\seed-cache"
    if (-not (Test-Path -LiteralPath $seedRoot -PathType Container)) {
        throw "Seed cache folder not found: $seedRoot"
    }

    if ($PlaylistName) {
        $slug = Get-SeedSlug -Value $PlaylistName
        $candidateNames = @(
            "$slug.internal.json",
            "$slug.internal.local-matches.json",
            "$slug.json"
        )
        foreach ($candidateName in $candidateNames) {
            $namedPath = Join-Path $seedRoot $candidateName
            if (Test-Path -LiteralPath $namedPath -PathType Leaf) {
                return (Resolve-Path -LiteralPath $namedPath).Path
            }
        }
    }

    $latest = Get-ChildItem -LiteralPath $seedRoot -Filter '*.json' -File |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1

    if (-not $latest) {
        throw "No seed cache JSON files found under: $seedRoot"
    }

    return $latest.FullName
}

function Convert-SpotifyImageUrl {
    param([string]$Value)

    if (-not $Value) { return $null }
    if ($Value -match '^spotify:image:(.+)$') {
        return "https://i.scdn.co/image/$($Matches[1])"
    }
    return $Value
}

function Normalize-DownloadText {
    param([string]$Value)

    if (-not $Value) { return '' }
    $text = $Value.Normalize([Text.NormalizationForm]::FormD)
    $builder = [System.Text.StringBuilder]::new()
    foreach ($char in $text.ToCharArray()) {
        if ([Globalization.CharUnicodeInfo]::GetUnicodeCategory($char) -ne [Globalization.UnicodeCategory]::NonSpacingMark) {
            [void]$builder.Append($char)
        }
    }

    return (($builder.ToString().ToLowerInvariant() -replace '[^\p{L}\p{Nd}]+', ' ') -replace '\s+', ' ').Trim()
}

function Get-TrackTitleCandidates {
    param([string]$Title)

    $candidates = @()
    foreach ($candidate in @($Title, ($Title -replace '\s*\((feat|ft|with)\..*?\)', ''), ($Title -replace '\s*-\s*(feat|ft|with)\..*$', ''))) {
        $normalized = Normalize-DownloadText -Value $candidate
        if ($normalized -and -not ($candidates -contains $normalized)) {
            $candidates += $normalized
        }
    }
    return $candidates
}

function Get-LocalDownloadIndex {
    param([string]$Path)

    if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
        Write-Warning "Hardcoded local downloads folder not found: $Path"
        return @()
    }

    return @(
        Get-ChildItem -LiteralPath $Path -File |
            Where-Object { $_.Name -notlike '._*' } |
            ForEach-Object {
                [pscustomobject]@{
                    Name = $_.Name
                    Path = $_.FullName
                    NormalizedName = Normalize-DownloadText -Value ([IO.Path]::GetFileNameWithoutExtension($_.Name))
                }
            }
    )
}

function Find-LocalDownloadMatch {
    param(
        [Parameter(Mandatory = $true)]
        $Track,
        [array]$DownloadIndex
    )

    if (-not $Track.title -or -not $DownloadIndex -or $DownloadIndex.Count -le 0) {
        return $null
    }

    foreach ($titleCandidate in Get-TrackTitleCandidates -Title ([string]$Track.title)) {
        $match = $DownloadIndex | Where-Object { $_.NormalizedName -and $_.NormalizedName.Contains($titleCandidate) } | Select-Object -First 1
        if ($match) { return $match }
    }

    return $null
}

function ConvertTo-LocalMediaUrl {
    param([string]$FileName)

    if (-not $FileName) { return $null }
    return "$($HardcodedLocalMediaBaseUrl.TrimEnd('/'))/$([Uri]::EscapeDataString($FileName))"
}

function ConvertTo-StudifyKeyPart {
    param([string]$Value)

    $normalized = Normalize-DownloadText -Value $Value
    if (-not $normalized) { return 'unknown' }
    return ($normalized -replace '\s+', '-').Trim('-')
}

function Get-PlaylistKey {
    param(
        [string]$PlaylistUri,
        [string]$PlaylistName,
        [string]$OwnerName
    )

    if ($PlaylistUri) {
        $match = [regex]::Match($PlaylistUri, 'playlist[:/]([^:?/#]+)', 'IgnoreCase')
        if ($match.Success) {
            return "spotify:playlist:$($match.Groups[1].Value)"
        }
        return $PlaylistUri
    }

    $ownerPart = ConvertTo-StudifyKeyPart -Value $OwnerName
    $namePart = ConvertTo-StudifyKeyPart -Value $PlaylistName
    if ($ownerPart -and $ownerPart -ne 'unknown') {
        return "playlist:$ownerPart/$namePart"
    }
    return "playlist:$namePart"
}

function Get-TrackKey {
    param($Track)

    if ($Track.uri) {
        $match = [regex]::Match([string]$Track.uri, 'track[:/]([^:?/#]+)', 'IgnoreCase')
        if ($match.Success) {
            return "spotify:track:$($match.Groups[1].Value)"
        }
        return [string]$Track.uri
    }

    $artists = ''
    if ($Track.artists) {
        $artists = (@($Track.artists) | Where-Object { $_ } | ForEach-Object {
            if ($_ -is [string]) { $_ } elseif ($_.name) { $_.name } else { [string]$_ }
        }) -join ' '
    }

    $titlePart = ConvertTo-StudifyKeyPart -Value ([string]$Track.title)
    $artistPart = ConvertTo-StudifyKeyPart -Value $artists
    $durationPart = ConvertTo-StudifyKeyPart -Value ([string]$Track.duration)
    return "track:$titlePart/$artistPart/$durationPart"
}

function Convert-DurationToMilliseconds {
    param($Duration)

    if (-not $Duration) { return $null }
    if ($Duration -is [int] -or $Duration -is [long] -or $Duration -is [double]) {
        $number = [double]$Duration
        if ($number -le 0) { return $null }
        if ($number -lt 10000) { return [int][math]::Round($number * 1000) }
        return [int][math]::Round($number)
    }

    $text = [string]$Duration
    if ($text -match '^\d+:\d{2}(:\d{2})?$') {
        $parts = @($text.Split(':') | ForEach-Object { [int]$_ })
        if ($parts.Count -eq 2) {
            return (($parts[0] * 60) + $parts[1]) * 1000
        }
        if ($parts.Count -eq 3) {
            return (($parts[0] * 3600) + ($parts[1] * 60) + $parts[2]) * 1000
        }
    }

    return $null
}

function ConvertTo-PropertyMap {
    param($Value)

    $map = [ordered]@{}
    if ($null -eq $Value) {
        return $map
    }

    if ($Value -is [System.Collections.IDictionary]) {
        foreach ($key in $Value.Keys) {
            $map[[string]$key] = $Value[$key]
        }
        return $map
    }

    foreach ($property in $Value.PSObject.Properties) {
        $map[$property.Name] = $property.Value
    }
    return $map
}

function Copy-PropertyMapEntries {
    param(
        [System.Collections.Specialized.OrderedDictionary]$Target,
        $Source
    )

    $sourceMap = ConvertTo-PropertyMap -Value $Source
    foreach ($key in $sourceMap.Keys) {
        $Target[$key] = $sourceMap[$key]
    }
}

function Merge-StudifyLibraryManifest {
    param(
        $Existing,
        $Incoming,
        [bool]$UseIncomingDefault
    )

    if ($null -eq $Existing -or -not $Existing.playlists -or -not $Existing.tracks -or -not $Existing.playlistTracks) {
        return $Incoming
    }

    $mergedPlaylists = ConvertTo-PropertyMap -Value $Existing.playlists
    $mergedTracks = ConvertTo-PropertyMap -Value $Existing.tracks
    $mergedPlaylistTracks = ConvertTo-PropertyMap -Value $Existing.playlistTracks
    $mergedDownloads = ConvertTo-PropertyMap -Value $Existing.downloads
    $mergedArtwork = ConvertTo-PropertyMap -Value $Existing.artwork
    $mergedIndexes = ConvertTo-PropertyMap -Value $Existing.indexes

    Copy-PropertyMapEntries -Target $mergedPlaylists -Source $Incoming.playlists
    Copy-PropertyMapEntries -Target $mergedTracks -Source $Incoming.tracks
    Copy-PropertyMapEntries -Target $mergedPlaylistTracks -Source $Incoming.playlistTracks
    Copy-PropertyMapEntries -Target $mergedDownloads -Source $Incoming.downloads
    Copy-PropertyMapEntries -Target $mergedArtwork -Source $Incoming.artwork

    $incomingDefault = $Incoming.indexes.defaultPlaylistKey
    if ($UseIncomingDefault -or -not $mergedIndexes.Contains('defaultPlaylistKey') -or -not $mergedIndexes['defaultPlaylistKey']) {
        $mergedIndexes['defaultPlaylistKey'] = $incomingDefault
    }

    return [ordered]@{
        schemaVersion = 1
        profile = $Incoming.profile
        playlists = $mergedPlaylists
        tracks = $mergedTracks
        playlistTracks = $mergedPlaylistTracks
        downloads = $mergedDownloads
        artwork = $mergedArtwork
        indexes = $mergedIndexes
    }
}

function New-StudifyLibraryManifest {
    param(
        [string]$Profile,
        [string]$PlaylistName,
        [string]$PlaylistUri,
        [string]$SeedPath,
        $Seed,
        [array]$Tracks
    )

    $ownerName = ''
    foreach ($candidate in @($Seed.ownerName, $Seed.owner, $Seed.raw.owner.display_name, $Seed.raw.owner.name)) {
        if ($candidate) {
            if ($candidate -is [string]) { $ownerName = $candidate }
            elseif ($candidate.display_name) { $ownerName = $candidate.display_name }
            elseif ($candidate.name) { $ownerName = $candidate.name }
            if ($ownerName) { break }
        }
    }

    $playlistKey = Get-PlaylistKey -PlaylistUri $PlaylistUri -PlaylistName $PlaylistName -OwnerName $ownerName
    $trackMap = [ordered]@{}
    $downloadMap = [ordered]@{}
    $playlistTrackRows = @()
    $position = 0

    foreach ($track in @($Tracks)) {
        $position += 1
        $trackKey = Get-TrackKey -Track $track
        $durationMs = Convert-DurationToMilliseconds -Duration $track.duration
        $artists = @()
        if ($track.artists) {
            $artists = @($track.artists | Where-Object { $_ } | ForEach-Object {
                if ($_ -is [string]) { $_ } elseif ($_.name) { $_.name } else { [string]$_ }
            })
        }

        if (-not $trackMap.Contains($trackKey)) {
            $trackMap[$trackKey] = [ordered]@{
                key = $trackKey
                uri = $track.uri
                title = $track.title
                artists = $artists
                album = $track.album
                duration = $track.duration
                durationMs = $durationMs
                imageUrl = $track.imageUrl
                imageCandidates = @($track.imageCandidates | Where-Object { $_ } | Select-Object -Unique)
                explicit = [bool]$track.explicit
                sourceRefs = @(
                    [ordered]@{
                        source = 'seed-cache'
                        seedPath = $SeedPath
                        playlistKey = $playlistKey
                    }
                )
            }
        }

        $available = [bool]$track.localDownloadAvailable
        $downloadMap[$trackKey] = [ordered]@{
            trackKey = $trackKey
            available = $available
            localPath = $track.localDownloadPath
            localFileName = $track.localDownloadFile
            localMediaUrl = $track.localDownloadUrl
            fileSize = $null
            modifiedAt = $null
            matchMethod = if ($available) { 'title-filename' } else { 'none' }
            matchScore = if ($available) { 1.0 } else { 0.0 }
            unavailableReason = if ($available) { $null } else { $track.unavailableReason }
        }

        $playlistTrackRows += [ordered]@{
            playlistKey = $playlistKey
            trackKey = $trackKey
            position = $position
            addedAt = $null
            availableOffline = $available
            unavailableReason = if ($available) { $null } else { $track.unavailableReason }
        }
    }

    $availableCount = @($playlistTrackRows | Where-Object { $_.availableOffline }).Count
    $unavailableCount = @($playlistTrackRows | Where-Object { -not $_.availableOffline }).Count
    $downloadStatus = if ($availableCount -le 0) {
        'none'
    }
    elseif ($unavailableCount -le 0) {
        'complete'
    }
    else {
        'partial'
    }

    $playlists = [ordered]@{}
    $playlists[$playlistKey] = [ordered]@{
        key = $playlistKey
        uri = $PlaylistUri
        name = $PlaylistName
        ownerName = $ownerName
        ownerType = ''
        imageUrl = $null
        imageCandidates = @()
        source = 'seed-cache'
        trackCount = $playlistTrackRows.Count
        downloadStatus = $downloadStatus
        availableTrackCount = $availableCount
        unavailableTrackCount = $unavailableCount
    }

    $playlistTracks = [ordered]@{}
    $playlistTracks[$playlistKey] = $playlistTrackRows

    return [ordered]@{
        schemaVersion = 1
        profile = [ordered]@{
            name = $Profile
            builtAt = (Get-Date).ToUniversalTime().ToString('o')
            localDownloadsPath = $HardcodedLocalDownloadsPath
            localMediaBaseUrl = $HardcodedLocalMediaBaseUrl
        }
        playlists = $playlists
        tracks = $trackMap
        playlistTracks = $playlistTracks
        downloads = $downloadMap
        artwork = [ordered]@{}
        indexes = [ordered]@{
            defaultPlaylistKey = $playlistKey
        }
    }
}

function Get-SeedImage {
    param($Track)

    $imageCollections = @(
        $Track.images,
        $Track.album.images,
        $Track.raw.album.images,
        $Track.raw.images,
        $Track.cover.images
    )

    foreach ($images in $imageCollections) {
        if (-not $images) { continue }
        $items = @($images)
        $candidates = @()
        foreach ($label in @('standard', 'large', 'small')) {
            foreach ($item in @($items | Where-Object { $_.label -eq $label })) {
                $url = if ($item -is [string]) { $item } else { $item.url }
                if ($url -and -not ($candidates -contains $url)) {
                    $candidates += $url
                }
            }
        }
        foreach ($item in $items) {
            $url = if ($item -is [string]) { $item } else { $item.url }
            if ($url -and -not ($candidates -contains $url)) {
                $candidates += $url
            }
        }

        if ($candidates.Count -gt 0) {
            $renderCandidates = @()
            foreach ($candidate in $candidates) {
                $rawCandidate = [string]$candidate
                if ($rawCandidate -and -not ($renderCandidates -contains $rawCandidate)) {
                    $renderCandidates += $rawCandidate
                }
                $convertedCandidate = Convert-SpotifyImageUrl -Value $rawCandidate
                if ($convertedCandidate -and -not ($renderCandidates -contains $convertedCandidate)) {
                    $renderCandidates += $convertedCandidate
                }
            }
            if ($renderCandidates.Count -gt 0) {
                return [pscustomobject]@{
                    uri = $candidates[0]
                    url = $renderCandidates[0]
                    candidates = $renderCandidates
                }
            }
        }
    }

    foreach ($propertyName in @('imageUrl', 'image', 'coverUrl', 'artworkUrl', 'thumbnailUrl')) {
        if ($Track.PSObject.Properties.Name -contains $propertyName -and $Track.$propertyName) {
            $url = [string]$Track.$propertyName
            $renderCandidates = @($url)
            $convertedCandidate = Convert-SpotifyImageUrl -Value $url
            if ($convertedCandidate -and -not ($renderCandidates -contains $convertedCandidate)) {
                $renderCandidates += $convertedCandidate
            }
            return [pscustomobject]@{
                uri = $url
                url = $renderCandidates[0]
                candidates = $renderCandidates
            }
        }
    }

    return $null
}

function Convert-SeedTrack {
    param(
        [Parameter(Mandatory = $true)]
        $Track,
        [string]$SourcePlaylist,
        [array]$DownloadIndex
    )

    if (-not $Track.uri -and -not $Track.title) {
        return $null
    }

    $artists = @()
    if ($Track.artists) {
        $artists = @($Track.artists | Where-Object { $_ })
    }

    $downloadMatch = Find-LocalDownloadMatch -Track $Track -DownloadIndex $DownloadIndex
    $isDownloaded = [bool]$downloadMatch

    $converted = [ordered]@{
        downloadState = if ($isDownloaded) { 'downloaded' } else { 'unavailable' }
        localDownloadAvailable = $isDownloaded
        sourcePlaylist = $SourcePlaylist
    }
    if ($downloadMatch) {
        $converted.localDownloadFile = $downloadMatch.Name
        $converted.localDownloadPath = $downloadMatch.Path
        $converted.localDownloadUrl = ConvertTo-LocalMediaUrl -FileName $downloadMatch.Name
    }
    else {
        $converted.unavailableReason = "Not found in hardcoded local downloads folder: $HardcodedLocalDownloadsPath"
    }

    if ($Track.title) { $converted.title = $Track.title }
    if ($artists.Count -gt 0) { $converted.artists = $artists }
    if ($Track.album) { $converted.album = $Track.album }
    if (-not $Track.album -and $Track.raw -and $Track.raw.album -and $Track.raw.album.name) { $converted.album = $Track.raw.album.name }
    if ($Track.uri) { $converted.uri = $Track.uri }
    if ($Track.contextUri) { $converted.contextUri = $Track.contextUri }
    if ($Track.duration) { $converted.duration = $Track.duration }
    if (-not $Track.duration -and $Track.raw -and $Track.raw.duration -and $Track.raw.duration.milliseconds) {
        $duration = [TimeSpan]::FromMilliseconds([double]$Track.raw.duration.milliseconds)
        $converted.duration = if ($duration.Hours -gt 0) {
            '{0}:{1:00}:{2:00}' -f $duration.Hours, $duration.Minutes, $duration.Seconds
        }
        else {
            '{0}:{1:00}' -f [int]$duration.Minutes, $duration.Seconds
        }
    }

    $image = Get-SeedImage -Track $Track
    if ($image) {
        $converted.imageUri = $image.uri
        $converted.imageUrl = $image.url
        $converted.imageCandidates = @($image.candidates | Where-Object { $_ } | Select-Object -Unique)
    }

    return [pscustomobject]$converted
}

if ($Probe -and $NoProbe) {
    throw "Pass only one of -Probe or -NoProbe."
}

$repoRoot = Get-RepoRoot
$resolvedSeedPath = Resolve-SeedPath -RepoRoot $repoRoot -Profile $Profile -SeedPath $SeedPath -PlaylistName $PlaylistName
$seed = Get-Content -LiteralPath $resolvedSeedPath -Raw -Encoding UTF8 | ConvertFrom-Json
$downloadIndex = Get-LocalDownloadIndex -Path $HardcodedLocalDownloadsPath

$sourcePlaylist = $PlaylistName
if (-not $sourcePlaylist) {
    $sourcePlaylist = $seed.playlistName
}
if (-not $sourcePlaylist) {
    $sourcePlaylist = [System.IO.Path]::GetFileNameWithoutExtension($resolvedSeedPath)
}

$tracks = @()
foreach ($track in @($seed.tracks)) {
    $converted = Convert-SeedTrack -Track $track -SourcePlaylist $sourcePlaylist -DownloadIndex $downloadIndex
    if ($converted) {
        $tracks += $converted
    }
}

if ($tracks.Count -le 0) {
    throw "Seed has no usable tracks: $resolvedSeedPath"
}

$library = New-StudifyLibraryManifest -Profile $Profile -PlaylistName $sourcePlaylist -PlaylistUri $seed.playlistUri -SeedPath $resolvedSeedPath -Seed $seed -Tracks $tracks

$fixture = [ordered]@{
    enabled = $true
    forceOffline = -not $NoForceOffline
    showMarkers = [bool]$ShowMarkers
    probe = [bool]$Probe -and -not $NoProbe
    deepElementPatch = [bool]$DeepElementPatch
    patchNetworkData = [bool]$PatchNetworkData
    renderSeededPlaylistFallback = $true
    playlistName = $sourcePlaylist
    playlistUri = $seed.playlistUri
    seedPath = $resolvedSeedPath
    seededAt = $seed.capturedAt
    builtAt = (Get-Date).ToUniversalTime().ToString('o')
    localDownloadsPath = $HardcodedLocalDownloadsPath
    localMediaBaseUrl = $HardcodedLocalMediaBaseUrl
}

$fixtureDir = if ($OutputDirectory) {
    if (-not (Test-Path -LiteralPath $OutputDirectory -PathType Container)) {
        New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
    }
    (Resolve-Path -LiteralPath $OutputDirectory).Path
}
else {
    Join-Path $repoRoot "labs\spotx-lab\workspace\$Profile"
}

$fixturePath = Join-Path $fixtureDir 'offline-fixtures.json'
if (-not (Test-Path -LiteralPath $fixtureDir -PathType Container)) {
    New-Item -ItemType Directory -Path $fixtureDir -Force | Out-Null
}

$libraryPath = Join-Path $fixtureDir 'studify-library.json'
$existingLibrary = $null
if (-not $ReplaceLibrary -and (Test-Path -LiteralPath $libraryPath -PathType Leaf)) {
    $existingLibraryRaw = Get-Content -LiteralPath $libraryPath -Raw -Encoding UTF8
    if (-not [string]::IsNullOrWhiteSpace($existingLibraryRaw)) {
        $existingLibrary = $existingLibraryRaw | ConvertFrom-Json
    }
}

if ($existingLibrary) {
    $library = Merge-StudifyLibraryManifest -Existing $existingLibrary -Incoming $library -UseIncomingDefault ([bool]$SetDefaultPlaylist)
    $fixture['library'] = $library
}

$libraryJson = $library | ConvertTo-Json -Depth 30
[System.IO.File]::WriteAllText($libraryPath, $libraryJson + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))

$json = $fixture | ConvertTo-Json -Depth 20
[System.IO.File]::WriteAllText($fixturePath, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))

Write-Host "Built offline fixture from seed:"
Write-Host "  Seed   : $resolvedSeedPath"
Write-Host "  Fixture: $fixturePath"
Write-Host "  Library: $libraryPath"
Write-Host "  Downloads: $HardcodedLocalDownloadsPath"
Write-Host "  Media URL: $HardcodedLocalMediaBaseUrl"
Write-Host "Tracks marked downloaded: $($tracks.Count)"
$availableCount = @($tracks | Where-Object { $_.localDownloadAvailable }).Count
$unavailableCount = @($tracks | Where-Object { -not $_.localDownloadAvailable }).Count
Write-Host "Local download matches: $availableCount"
Write-Host "Unavailable from local downloads: $unavailableCount"
$tracks | Select-Object -First 12 title, uri, album, downloadState, localDownloadFile | Format-Table -AutoSize
Write-Host ""
Write-Host "Offline launch:"
Write-Host "  .\scripts\Start-SpotXLab-OneClick.bat $Profile `"%APPDATA%\Spotify`" offline noprobe"
