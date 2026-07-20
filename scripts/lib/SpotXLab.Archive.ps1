function Repair-SpotXLabArchivePathSeparators {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SpotifyPath
    )

    Add-Type -AssemblyName System.IO.Compression.FileSystem

    $archivePath = Join-Path (Join-Path $SpotifyPath 'Apps') 'xpui.spa'
    if (-not (Test-Path -LiteralPath $archivePath -PathType Leaf)) {
        throw "Patched xpui.spa not found: $archivePath"
    }

    $archive = $null
    $createdCount = 0
    try {
        $archive = [System.IO.Compression.ZipFile]::Open($archivePath, 'Update')
        $backslashEntries = @($archive.Entries | Where-Object { $_.FullName.Contains('\') })
        foreach ($entry in $backslashEntries) {
            $slashName = $entry.FullName -replace '\\', '/'
            if (-not $archive.GetEntry($slashName)) {
                $newEntry = $archive.CreateEntry($slashName, [System.IO.Compression.CompressionLevel]::Optimal)
                $sourceStream = $entry.Open()
                try {
                    $targetStream = $newEntry.Open()
                    try {
                        $sourceStream.CopyTo($targetStream)
                    }
                    finally {
                        $targetStream.Dispose()
                    }
                }
                finally {
                    $sourceStream.Dispose()
                }
                $createdCount++
            }
            $entry.Delete()
        }
    }
    finally {
        if ($archive) {
            $archive.Dispose()
        }
    }

    if ($createdCount -gt 0) {
        Write-Host "Normalized $createdCount xpui.spa archive entries to forward-slash paths."
    }
}

function Assert-SpotXLabArchiveIntegrity {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SpotifyPath,
        [bool]$RequireStudifyHelper = $false
    )

    Add-Type -AssemblyName System.IO.Compression.FileSystem

    $archivePath = Join-Path (Join-Path $SpotifyPath 'Apps') 'xpui.spa'
    if (-not (Test-Path -LiteralPath $archivePath -PathType Leaf)) {
        throw "Patched xpui.spa not found: $archivePath"
    }

    $archive = $null
    try {
        $archive = [System.IO.Compression.ZipFile]::OpenRead($archivePath)
        $backslashEntries = @($archive.Entries | Where-Object { $_.FullName.Contains('\') })
        if ($backslashEntries.Count -gt 0) {
            throw "xpui.spa contains $($backslashEntries.Count) browser-incompatible backslash paths."
        }

        $indexEntry = $archive.GetEntry('index.html')
        if (-not $indexEntry) {
            throw "xpui.spa is missing index.html."
        }

        $stream = $indexEntry.Open()
        $reader = [System.IO.StreamReader]::new($stream)
        try {
            $indexContent = $reader.ReadToEnd()
        }
        finally {
            $reader.Dispose()
            $stream.Dispose()
        }

        $missing = [System.Collections.Generic.List[string]]::new()
        $references = [regex]::Matches($indexContent, '(?:src|href)=["''](?<path>[^"'']+)["'']')
        foreach ($reference in $references) {
            $path = $reference.Groups['path'].Value
            if ([string]::IsNullOrWhiteSpace($path) -or $path.StartsWith('#') -or $path.StartsWith('//') -or $path -match '^[a-zA-Z][a-zA-Z0-9+.-]*:') {
                continue
            }
            $normalized = (($path -split '[?#]', 2)[0]).TrimStart('/').Replace('\', '/')
            if ($normalized -and -not $archive.GetEntry($normalized) -and -not $missing.Contains($normalized)) {
                $missing.Add($normalized)
            }
        }
        if ($missing.Count -gt 0) {
            throw "xpui.spa index.html references missing assets: $($missing -join ', ')"
        }

        $helperEntry = $archive.GetEntry('spotx-helper/offlineFixture.js')
        if ($RequireStudifyHelper -and -not $helperEntry) {
            throw "xpui.spa is missing the Studify helper entry."
        }
        if ($RequireStudifyHelper -and $indexContent -notmatch '/spotx-helper/offlineFixture\.js') {
            throw "xpui.spa index.html does not reference the Studify helper."
        }
    }
    finally {
        if ($archive) {
            $archive.Dispose()
        }
    }
}
