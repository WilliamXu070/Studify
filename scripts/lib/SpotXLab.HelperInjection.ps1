function Update-SpotXLabOfflineHelper {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SpotifyPath,
        [Parameter(Mandatory = $true)]
        [string]$FixturePath,
        [Parameter(Mandatory = $true)]
        [string]$LabRoot,
        [Parameter(Mandatory = $true)]
        [string]$WorkspaceProfilePath,
        [bool]$SkipIfUnchanged = $false,
        [bool]$DisableOfflineHelper = $false
    )

    $templatePath = Join-Path $LabRoot 'helpers\js-helper\offlineFixture.js'
    $offlineFixtureModulePaths = @(
        (Join-Path $LabRoot 'helpers\js-helper\spotxOfflineFixture\bootstrap.js')
    )
    $studifyModulePaths = @(
        (Join-Path $LabRoot 'helpers\js-helper\studify\offlineSignal.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\modeStore.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\networkMonitor.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\backendClient.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\playlistIconCache.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\bridge.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\reactPatch.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\downloadInterceptor.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\playlistScrollCapture.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\playback\playbackQueue.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\playback\playbackStore.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\playback\playbackSelectors.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\playback\webAudioTransport.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\playback\playbackController.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\core\lifecycle.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\core\routingState.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\components\nativeSurfaceAdapters.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\playback\playbackCoordinator.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\media\mediaBridge.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\core\domReadiness.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\components\nativeBottomPlayerAdapter.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offline\components\nativePlaylistRowsAdapter.js'),
        (Join-Path $LabRoot 'helpers\js-helper\studify\offlineShell.js')
    )
    $archivePath = Join-Path (Join-Path $SpotifyPath 'Apps') 'xpui.spa'

    function Get-OfflineHelperFingerprint {
        param([string]$TemplatePath, [string]$FixturePath, [string[]]$StudifyModulePaths)

        $templateHash = if (Test-Path -LiteralPath $TemplatePath -PathType Leaf) {
            (Get-FileHash -LiteralPath $TemplatePath -Algorithm SHA256).Hash
        } else {
            ''
        }

        $fixtureHash = if (Test-Path -LiteralPath $FixturePath -PathType Leaf) {
            (Get-FileHash -LiteralPath $FixturePath -Algorithm SHA256).Hash
        } else {
            ''
        }

        $offlineFixtureModuleHash = (($offlineFixtureModulePaths | ForEach-Object {
            if (Test-Path -LiteralPath $_ -PathType Leaf) {
                (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash
            } else {
                'missing'
            }
        }) -join ',')

        $studifyModuleHash = (($StudifyModulePaths | ForEach-Object {
            if (Test-Path -LiteralPath $_ -PathType Leaf) {
                (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash
            } else {
                'missing'
            }
        }) -join ',')

        return ($templateHash + '|' + $offlineFixtureModuleHash + '|' + $studifyModuleHash + '|' + $fixtureHash + '|disable=' + $DisableOfflineHelper + '|v16')
    }

    $fingerprint = Get-OfflineHelperFingerprint -TemplatePath $templatePath -FixturePath $FixturePath -StudifyModulePaths $studifyModulePaths
    if ($SkipIfUnchanged -and (Test-Path -LiteralPath $offlineHelperFingerprintPath -PathType Leaf)) {
        try {
            $previous = Get-Content -LiteralPath $offlineHelperFingerprintPath -Raw -Encoding UTF8
            if (($previous -replace '\\r','').Trim() -eq $fingerprint) {
                return
            }
        }
        catch {
        }
    }

    if (-not (Test-Path -LiteralPath $templatePath -PathType Leaf)) {
        throw "Offline helper template not found: $templatePath"
    }
    if (-not (Test-Path -LiteralPath $archivePath -PathType Leaf)) {
        throw "Patched xpui.spa not found: $archivePath"
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem

    function Repair-SpotXLabSpicetifyWrapperReactGuard {
        param(
            [Parameter(Mandatory = $true)]
            [string]$ArchivePath
        )

        $archive = $null
        try {
            $archive = [System.IO.Compression.ZipFile]::Open($ArchivePath, 'Update')
            $entryNames = @('helper/spicetifyWrapper.js', 'helper\spicetifyWrapper.js')
            foreach ($entryNameToRepair in $entryNames) {
                $entries = @($archive.Entries | Where-Object { $_.FullName -eq $entryNameToRepair })
                if ($entries.Count -eq 0) {
                    continue
                }

                $stream = $entries[0].Open()
                $reader = [System.IO.StreamReader]::new($stream)
                $content = $reader.ReadToEnd()
                $reader.Dispose()
                $stream.Dispose()

                if ($content -match 'Spicetify\._renderNavLinks = \(list, isTouchScreenUi\) => \{\r?\n\tif \(!Spicetify\.React \|\| typeof Spicetify\.React\.useReducer !== "function"\) return null;\r?\n\tconst \[, refresh\] = Spicetify\.React\.useReducer') {
                    continue
                }

                $renderPattern = 'Spicetify\._renderNavLinks = \(list, isTouchScreenUi\) => \{\r?\n(?:\treturn null;\r?\n|\tif \(!Spicetify\.React \|\| typeof Spicetify\.React\.useReducer !== "function"\) return null;\r?\n)*\tconst \[, refresh\] = Spicetify\.React\.useReducer'
                $renderReplacement = "Spicetify._renderNavLinks = (list, isTouchScreenUi) => {`n`tif (!Spicetify.React || typeof Spicetify.React.useReducer !== `"function`") return null;`n`tconst [, refresh] = Spicetify.React.useReducer"
                $patched = [regex]::Replace($content, $renderPattern, $renderReplacement, 1)
                if ($patched -eq $content) {
                    continue
                }

                foreach ($entryToDelete in $entries) {
                    $entryToDelete.Delete()
                }
                $newEntry = $archive.CreateEntry($entryNameToRepair)
                $newStream = $newEntry.Open()
                $writer = [System.IO.StreamWriter]::new($newStream, [System.Text.UTF8Encoding]::new($false))
                $writer.Write($patched)
                $writer.Dispose()
                $newStream.Dispose()
            }
        }
        finally {
            if ($archive) {
                $archive.Dispose()
            }
        }
    }

    Repair-SpotXLabSpicetifyWrapperReactGuard -ArchivePath $archivePath

    $entryName = 'spotx-helper/offlineFixture.js'
    $scriptVersion = if ($fingerprint.Length -gt 16) { $fingerprint.Substring(0, 16) } else { $fingerprint }
    $scriptTag = '<script defer="defer" src="/spotx-helper/offlineFixture.js?v=' + $scriptVersion + '"></script>'

    function Update-SpotXLabIndexHelperReference {
        param(
            [Parameter(Mandatory = $true)]
            [System.IO.Compression.ZipArchive]$Archive,
            [Parameter(Mandatory = $true)]
            [bool]$Enabled
        )

        $indexEntry = $Archive.GetEntry('index.html')
        if (-not $indexEntry) {
            return
        }

        $stream = $indexEntry.Open()
        $reader = [System.IO.StreamReader]::new($stream)
        $indexContent = $reader.ReadToEnd()
        $reader.Dispose()
        $stream.Dispose()

        $indexContent = [regex]::Replace($indexContent, '<script\s+defer="defer"\s+src="/spotx-helper/offlineFixture\.js(?:\?[^"]*)?"></script>', '')

        if ($Enabled) {
            $scriptTagIndex = $indexContent.IndexOf('<script')
            $headTagIndex = $indexContent.IndexOf('</head>')
            if ($scriptTagIndex -ge 0) {
                $indexContent = $indexContent.Insert($scriptTagIndex, $scriptTag)
            }
            elseif ($headTagIndex -ge 0) {
                $indexContent = $indexContent.Insert($headTagIndex, $scriptTag)
            }
        }

        $indexEntry.Delete()
        $newIndexEntry = $Archive.CreateEntry('index.html').Open()
        $writer = [System.IO.StreamWriter]::new($newIndexEntry, [System.Text.UTF8Encoding]::new($false))
        $writer.Write($indexContent)
        $writer.Dispose()
        $newIndexEntry.Dispose()
    }

    if ($DisableOfflineHelper) {
        $archive = $null
        try {
            $archive = [System.IO.Compression.ZipFile]::Open($archivePath, 'Update')
            $entry = $archive.GetEntry($entryName)
            if ($entry) {
                $entry.Delete()
            }
            Update-SpotXLabIndexHelperReference -Archive $archive -Enabled:$false
        }
        finally {
            if ($archive) {
                $archive.Dispose()
            }
        }

        $extractHelperPath = Join-Path $WorkspaceProfilePath 'xpui-extract\spotx-helper\offlineFixture.js'
        if (Test-Path -LiteralPath $extractHelperPath -PathType Leaf) {
            Remove-Item -LiteralPath $extractHelperPath -Force
        }

        Set-Content -LiteralPath $offlineHelperFingerprintPath -Value $fingerprint -Encoding UTF8
        return
    }

    $fixtureJson = '{"enabled":false,"tracks":[]}'
    if (Test-Path -LiteralPath $FixturePath -PathType Leaf) {
        $fixtureJson = Get-Content -LiteralPath $FixturePath -Raw -Encoding UTF8 | ConvertFrom-Json | ConvertTo-Json -Depth 20 -Compress
    }

    $template = Get-Content -LiteralPath $templatePath -Raw -Encoding UTF8
    $helper = $template.Replace('/* SPOTX_OFFLINE_FIXTURES_JSON */ {"enabled":false,"tracks":[]}', $fixtureJson)
    $offlineFixtureModuleSource = (($offlineFixtureModulePaths | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | ForEach-Object {
        Get-Content -LiteralPath $_ -Raw -Encoding UTF8
    }) -join [Environment]::NewLine)
    $availableStudifyModules = @($studifyModulePaths | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf })
    if ($availableStudifyModules.Count -eq $studifyModulePaths.Count) {
        $moduleSource = (($studifyModulePaths | ForEach-Object {
            Get-Content -LiteralPath $_ -Raw -Encoding UTF8
        }) -join [Environment]::NewLine)
        $helper = "window.__studifyEmbeddedFixture = $fixtureJson;" + [Environment]::NewLine + $offlineFixtureModuleSource + [Environment]::NewLine + $helper + [Environment]::NewLine + $moduleSource
    }
    else {
        $helper = $offlineFixtureModuleSource + [Environment]::NewLine + $helper
    }

    $archive = $null
    try {
        $archive = [System.IO.Compression.ZipFile]::Open($archivePath, 'Update')
        $entry = $archive.GetEntry($entryName)
        if ($entry) {
            $entry.Delete()
        }
        $stream = $archive.CreateEntry($entryName).Open()
        $writer = [System.IO.StreamWriter]::new($stream, [System.Text.UTF8Encoding]::new($false))
        $writer.Write($helper)
        $writer.Dispose()
        $stream.Dispose()
        Update-SpotXLabIndexHelperReference -Archive $archive -Enabled:$true
    }
    finally {
        if ($archive) {
            $archive.Dispose()
        }
    }

    $extractHelperPath = Join-Path $WorkspaceProfilePath 'xpui-extract\spotx-helper\offlineFixture.js'
    $extractHelperDir = Split-Path -Parent $extractHelperPath
    if (Test-Path -LiteralPath $extractHelperDir -PathType Container) {
        [System.IO.File]::WriteAllText($extractHelperPath, $helper, [System.Text.UTF8Encoding]::new($false))
    }

    Set-Content -LiteralPath $offlineHelperFingerprintPath -Value $fingerprint -Encoding UTF8
}
