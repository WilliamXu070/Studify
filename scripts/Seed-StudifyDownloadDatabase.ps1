param(
    [string]$Profile = 'default',
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$PlaylistName,
    [Parameter(Mandatory = $true)]
    [string]$MediaRoot,
    [string]$SourceCachePath = '',
    [string]$OutputPath = ''
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$workspaceProfile = Join-Path $repoRoot ("labs\spotx-lab\workspace\{0}" -f $Profile)
if (-not $OutputPath) {
    $OutputPath = Join-Path $workspaceProfile 'studify-download-cache.seed.json'
}

function ConvertTo-StudifyFileUrl {
    param([Parameter(Mandatory = $true)][string]$Path)
    $uri = [System.Uri]::new(([System.IO.Path]::GetFullPath($Path)))
    return $uri.AbsoluteUri
}

function Normalize-StudifyText {
    param([string]$Value)
    if ($null -eq $Value) { return '' }
    $normalized = $Value.Normalize([Text.NormalizationForm]::FormD)
    $builder = [System.Text.StringBuilder]::new()
    foreach ($char in $normalized.ToCharArray()) {
        $category = [Globalization.CharUnicodeInfo]::GetUnicodeCategory($char)
        if ($category -ne [Globalization.UnicodeCategory]::NonSpacingMark) {
            [void]$builder.Append($char)
        }
    }
    return (($builder.ToString().ToLowerInvariant() -replace '[^a-z0-9]+', ' ') -replace '\s+', ' ').Trim()
}

function New-EmptyCache {
    return [ordered]@{
        schemaVersion = 2
        updatedAt = (Get-Date).ToUniversalTime().ToString('o')
        playlists = [ordered]@{}
        songs = [ordered]@{}
        songPlaylists = [ordered]@{}
        downloads = [ordered]@{}
        indexes = [ordered]@{
            playlistAliases = [ordered]@{}
            songAliases = [ordered]@{}
            downloadedSongKeys = @()
        }
        seed = [ordered]@{
            playlistName = $PlaylistName
            mediaRoot = [System.IO.Path]::GetFullPath($MediaRoot)
            generatedAt = (Get-Date).ToUniversalTime().ToString('o')
        }
        localMediaIndex = @()
    }
}

if (-not (Test-Path -LiteralPath $MediaRoot -PathType Container)) {
    throw "Media root not found: $MediaRoot"
}

$cache = New-EmptyCache
if ($SourceCachePath) {
    if (-not (Test-Path -LiteralPath $SourceCachePath -PathType Leaf)) {
        throw "Source cache not found: $SourceCachePath"
    }
    $source = Get-Content -LiteralPath $SourceCachePath -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $source -or $source.schemaVersion -ne 2) {
        throw "Source cache must be Studify download cache schemaVersion 2."
    }
    $cache = $source | ConvertTo-Json -Depth 80 | ConvertFrom-Json
}

$extensions = @('*.mp3', '*.m4a', '*.wav', '*.flac', '*.ogg')
$mediaFiles = foreach ($extension in $extensions) {
    Get-ChildItem -LiteralPath $MediaRoot -Filter $extension -File -Recurse -ErrorAction SilentlyContinue
}

$localMediaIndex = @($mediaFiles | Sort-Object FullName | ForEach-Object {
    $baseName = [System.IO.Path]::GetFileNameWithoutExtension($_.Name)
    [ordered]@{
        fileName = $_.Name
        baseName = $baseName
        normalizedName = Normalize-StudifyText $baseName
        localFilePath = $_.FullName
        localMediaUrl = ConvertTo-StudifyFileUrl $_.FullName
        extension = $_.Extension.ToLowerInvariant()
        lengthBytes = $_.Length
        updatedAt = $_.LastWriteTimeUtc.ToString('o')
    }
})

if ($cache -isnot [System.Collections.IDictionary]) {
    $cache = $cache | ConvertTo-Json -Depth 80 | ConvertFrom-Json
}

$cache | Add-Member -NotePropertyName localMediaIndex -NotePropertyValue $localMediaIndex -Force
$seed = [ordered]@{
    playlistName = $PlaylistName
    mediaRoot = [System.IO.Path]::GetFullPath($MediaRoot)
    generatedAt = (Get-Date).ToUniversalTime().ToString('o')
    mediaFileCount = $localMediaIndex.Count
}
$cache | Add-Member -NotePropertyName seed -NotePropertyValue $seed -Force
$cache | Add-Member -NotePropertyName updatedAt -NotePropertyValue (Get-Date).ToUniversalTime().ToString('o') -Force

$outputDir = Split-Path -Parent $OutputPath
if ($outputDir -and -not (Test-Path -LiteralPath $outputDir -PathType Container)) {
    New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
}

$cache | ConvertTo-Json -Depth 80 | Set-Content -LiteralPath $OutputPath -Encoding UTF8

[pscustomobject]@{
    profile = $Profile
    playlistName = $PlaylistName
    mediaRoot = [System.IO.Path]::GetFullPath($MediaRoot)
    mediaFileCount = $localMediaIndex.Count
    outputPath = $OutputPath
}
