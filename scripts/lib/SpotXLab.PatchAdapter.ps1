function Set-SpotXLabPatchOverlay {
    param(
        [Parameter(Mandatory = $true)]
        [string]$BasePatchPath,
        [Parameter(Mandatory = $true)]
        [string]$OverlayPath,
        [Parameter(Mandatory = $true)]
        [string]$OutputPath
    )

    if (-not (Test-Path -LiteralPath $BasePatchPath -PathType Leaf)) {
        throw "[spotx-adapter-incompatible] Upstream patch source is missing: $BasePatchPath"
    }
    if (-not (Test-Path -LiteralPath $OverlayPath -PathType Leaf)) {
        throw "[spotx-adapter-incompatible] Studify patch overlay is missing: $OverlayPath"
    }

    $patches = Get-Content -LiteralPath $BasePatchPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $overlay = Get-Content -LiteralPath $OverlayPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($overlay.schemaVersion -ne 1) {
        throw "[spotx-adapter-incompatible] Unsupported patch overlay schema: $($overlay.schemaVersion)"
    }

    foreach ($operation in @($overlay.operations)) {
        $segments = @($operation.path)
        if ($segments.Count -lt 1) {
            throw "[spotx-adapter-incompatible] Patch overlay operation has no path."
        }

        $target = $patches
        for ($index = 0; $index -lt ($segments.Count - 1); $index++) {
            $property = $target.PSObject.Properties[$segments[$index]]
            if (-not $property) {
                throw "[spotx-adapter-incompatible] Patch overlay path is missing: $($segments -join '.')"
            }
            $target = $property.Value
        }

        $leafName = $segments[-1]
        $leaf = $target.PSObject.Properties[$leafName]
        if (-not $leaf) {
            throw "[spotx-adapter-incompatible] Patch overlay leaf is missing: $($segments -join '.')"
        }
        if ([string]$leaf.Value -ne [string]$operation.expected) {
            throw "[spotx-adapter-incompatible] Patch overlay anchor changed: $($segments -join '.')"
        }
        $leaf.Value = $operation.value
    }

    $outputDirectory = Split-Path -Parent $OutputPath
    if (-not (Test-Path -LiteralPath $outputDirectory -PathType Container)) {
        New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
    }
    $json = $patches | ConvertTo-Json -Depth 100
    [System.IO.File]::WriteAllText($OutputPath, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
}

function Set-SpotXLabRunAnchor {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Content,
        [Parameter(Mandatory = $true)]
        [string]$Anchor,
        [Parameter(Mandatory = $true)]
        [string]$Replacement,
        [Parameter(Mandatory = $true)]
        [string]$Name
    )

    $count = [regex]::Matches($Content, [regex]::Escape($Anchor)).Count
    if ($count -ne 1) {
        throw "[spotx-adapter-incompatible] Expected one '$Name' anchor in upstream run.ps1; found $count."
    }
    return $Content.Replace($Anchor, $Replacement)
}

function New-SpotXLabTemporaryRunner {
    param(
        [Parameter(Mandatory = $true)]
        [string]$UpstreamRunPath,
        [Parameter(Mandatory = $true)]
        [string]$AdapterRoot
    )

    if (-not (Test-Path -LiteralPath $UpstreamRunPath -PathType Leaf)) {
        throw "[spotx-adapter-incompatible] Upstream run.ps1 is missing: $UpstreamRunPath"
    }
    if (-not (Test-Path -LiteralPath $AdapterRoot -PathType Container)) {
        New-Item -ItemType Directory -Path $AdapterRoot -Force | Out-Null
    }

    $content = Get-Content -LiteralPath $UpstreamRunPath -Raw -Encoding UTF8
    $content = $content.Replace(([char]13 + [char]10), [string][char]10)

    $anchor = @'
    [Parameter(HelpMessage = 'Custom local path to patches.json')]
    [Alias('cp')]
    [string]$CustomPatchesPath,
'@
    $replacement = $anchor + @'

    [Parameter(HelpMessage = 'Local upstream SpotX resource root for lab execution.')]
    [string]$LocalResourcesPath,
'@
    $content = Set-SpotXLabRunAnchor -Content $content -Anchor $anchor -Replacement $replacement -Name 'CustomPatchesPath parameter'

    $anchor = @'
    [Parameter(HelpMessage = 'Deprecated, old lyrics are enabled by default')]
    [switch]$old_lyrics
)
'@
    $replacement = @'
    [Parameter(HelpMessage = 'Deprecated, old lyrics are enabled by default')]
    [switch]$old_lyrics,

    [Parameter(HelpMessage = 'Use local assets and skip version lookups that require network access.')]
    [switch]$OfflineMode
)
'@
    $content = Set-SpotXLabRunAnchor -Content $content -Anchor $anchor -Replacement $replacement -Name 'OfflineMode parameter'

    $anchor = '$spotifyDirectory2 = Join-Path $env:LOCALAPPDATA ''Spotify'''
    $replacement = $anchor + @'

$spotxLocalResourcesPath = $null
if ($LocalResourcesPath) {
    try {
        $spotxLocalResourcesPath = (Resolve-Path -LiteralPath $LocalResourcesPath -ErrorAction Stop).Path
    }
    catch {
        throw "[spotx-adapter-incompatible] LocalResourcesPath is invalid: $LocalResourcesPath"
    }
}
'@
    $content = Set-SpotXLabRunAnchor -Content $content -Anchor $anchor -Replacement $replacement -Name 'Spotify directory initialization'

    $anchor = '# Set language code for script.'
    $replacement = @'
function Get-SpotXLabLanguageScript {
    param([Parameter(Mandatory = $true)][string]$LanguageCode)

    if (-not $spotxLocalResourcesPath) {
        return $null
    }
    $candidate = Join-Path (Join-Path $spotxLocalResourcesPath 'scripts\installer-lang') "$LanguageCode.ps1"
    if (Test-Path -LiteralPath $candidate -PathType Leaf) {
        return $candidate
    }
    return $null
}

# Set language code for script.
'@
    $content = Set-SpotXLabRunAnchor -Content $content -Anchor $anchor -Replacement $replacement -Name 'language setup'

    $anchor = '$lang = CallLang -clg $langCode'
    $replacement = @'
$lang = $null
if ($OfflineMode) {
    $offlineLangScript = Get-SpotXLabLanguageScript -LanguageCode $langCode
    if ($offlineLangScript) {
        . $offlineLangScript
    }
}
if (-not $lang) {
    $lang = CallLang -clg $langCode
}
'@
    $content = Set-SpotXLabRunAnchor -Content $content -Anchor $anchor -Replacement $replacement -Name 'language lookup'

    $content = Set-SpotXLabRunAnchor -Content $content -Anchor 'if (Test-SpotifyVersionRequiresResolution -SpotifyVersion $onlineFull) {' -Replacement 'if (-not $OfflineMode -and (Test-SpotifyVersionRequiresResolution -SpotifyVersion $onlineFull)) {' -Name 'version resolution'

    $anchor = 'function Get-PatchesJson {'
    $replacement = @'
function Get-SpotXLabAsset {
    param(
        [Parameter(Mandatory = $true)]
        [string]$EndPath,
        [int]$MaxRetries = 3,
        [int]$RetrySeconds = 3,
        [string]$OutputPath
    )

    $normalized = $EndPath.TrimStart('/')
    $localFilePath = if ($spotxLocalResourcesPath) {
        Join-Path $spotxLocalResourcesPath $normalized
    }
    if ($localFilePath -and (Test-Path -LiteralPath $localFilePath -PathType Leaf)) {
        Write-Host ("Using local upstream SpotX asset: {0}" -f $localFilePath)
        Write-Host
        if ($OutputPath) {
            Copy-Item -LiteralPath $localFilePath -Destination $OutputPath -Force
            return $null
        }
        return [System.IO.File]::ReadAllText($localFilePath, [System.Text.Encoding]::UTF8)
    }
    return Get -Url (Get-Link -e "/$normalized") -MaxRetries $MaxRetries -RetrySeconds $RetrySeconds -OutputPath $OutputPath
}

function Get-PatchesJson {
'@
    $content = Set-SpotXLabRunAnchor -Content $content -Anchor $anchor -Replacement $replacement -Name 'asset loader'

    $anchor = @'
    # Check version Spotify offline
    $offline = (Get-Item $spotifyExecutable).VersionInfo.FileVersion

    # Version comparison
'@
    $replacement = @'
    # Check version Spotify offline
    $offline = (Get-Item $spotifyExecutable).VersionInfo.FileVersion

    if ($OfflineMode) {
        $online = (Get-SpotifyVersionNumber -SpotifyVersion $offline).ToString()
        $onlineFull = $offline
        $onlineDownloadVersion = $offline
    }

    # Version comparison
'@
    $content = Set-SpotXLabRunAnchor -Content $content -Anchor $anchor -Replacement $replacement -Name 'installed version'

    $content = Set-SpotXLabRunAnchor -Content $content -Anchor 'if ($langCode -eq ''ru'' -and [version]$offline -ge [version]"1.1.92.644") {' -Replacement 'if (!$OfflineMode -and $langCode -eq ''ru'' -and [version]$offline -ge [version]"1.1.92.644") {' -Name 'Russian translation lookup'

    $assetReplacements = @(
        @('Get -Url (Get-Link -e "/js-helper/checkVersion.js")', 'Get-SpotXLabAsset -EndPath "/js-helper/checkVersion.js"', 'checkVersion asset'),
        @('Get -Url (Get-Link -e "/js-helper/sectionBlock.js")', 'Get-SpotXLabAsset -EndPath "/js-helper/sectionBlock.js"', 'sectionBlock asset'),
        @('Get -Url (Get-Link -e "/js-helper/goofyHistory.js")', 'Get-SpotXLabAsset -EndPath "/js-helper/goofyHistory.js"', 'goofyHistory asset'),
        @('Get -Url (Get-Link -e "/css-helper/lyrics-color/rules.css")', 'Get-SpotXLabAsset -EndPath "/css-helper/lyrics-color/rules.css"', 'lyrics rules asset'),
        @('Get -Url (Get-Link -e "/css-helper/lyrics-color/colors.css")', 'Get-SpotXLabAsset -EndPath "/css-helper/lyrics-color/colors.css"', 'lyrics colors asset'),
        @('Get -Url (Get-Link -e "/res/login.spa") -OutputPath $login_spa', 'Get-SpotXLabAsset -EndPath "/res/login.spa" -OutputPath $login_spa', 'login asset')
    )
    foreach ($assetReplacement in $assetReplacements) {
        $content = Set-SpotXLabRunAnchor -Content $content -Anchor $assetReplacement[0] -Replacement $assetReplacement[1] -Name $assetReplacement[2]
    }

    $runnerPath = Join-Path $AdapterRoot 'run.ps1'
    [System.IO.File]::WriteAllText($runnerPath, $content, [System.Text.UTF8Encoding]::new($false))

    $tokens = $null
    $errors = $null
    [System.Management.Automation.Language.Parser]::ParseFile($runnerPath, [ref]$tokens, [ref]$errors) | Out-Null
    if ($errors.Count -gt 0) {
        $messages = ($errors | ForEach-Object { $_.Message }) -join '; '
        throw "[spotx-adapter-incompatible] Adapted run.ps1 does not parse: $messages"
    }
    return $runnerPath
}

function Convert-SpotXLabUnpackedXpuiToArchive {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SpotifyPath
    )

    $appsPath = Join-Path $SpotifyPath 'Apps'
    $archivePath = Join-Path $appsPath 'xpui.spa'
    $unpackedPath = Join-Path $appsPath 'xpui'
    $indexPath = Join-Path $unpackedPath 'index.html'
    if (Test-Path -LiteralPath $archivePath -PathType Leaf) {
        return
    }
    if (-not (Test-Path -LiteralPath $unpackedPath -PathType Container)) {
        throw "[spotx-adapter-incompatible] Spotify source has neither Apps/xpui.spa nor an unpacked Apps/xpui directory."
    }
    if (-not (Test-Path -LiteralPath $indexPath -PathType Leaf)) {
        throw "[spotx-adapter-incompatible] Unpacked Spotify XPUI is missing index.html: $unpackedPath"
    }

    $resolvedApps = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $appsPath).Path).TrimEnd('\')
    $resolvedUnpacked = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $unpackedPath).Path).TrimEnd('\')
    if (-not $resolvedUnpacked.StartsWith($resolvedApps + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "[spotx-adapter-incompatible] Refusing to archive XPUI outside the generated Spotify workspace: $resolvedUnpacked"
    }

    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $tempArchivePath = "$archivePath.building"
    if (Test-Path -LiteralPath $tempArchivePath -PathType Leaf) {
        Remove-Item -LiteralPath $tempArchivePath -Force
    }

    $stream = [System.IO.File]::Open($tempArchivePath, [System.IO.FileMode]::CreateNew)
    try {
        $archive = [System.IO.Compression.ZipArchive]::new($stream, [System.IO.Compression.ZipArchiveMode]::Create, $false)
        try {
            foreach ($file in @(Get-ChildItem -LiteralPath $resolvedUnpacked -File -Recurse)) {
                $relativePath = $file.FullName.Substring($resolvedUnpacked.Length + 1).Replace('\', '/')
                $entry = $archive.CreateEntry($relativePath, [System.IO.Compression.CompressionLevel]::Optimal)
                $source = $file.OpenRead()
                try {
                    $target = $entry.Open()
                    try {
                        $source.CopyTo($target)
                    }
                    finally {
                        $target.Dispose()
                    }
                }
                finally {
                    $source.Dispose()
                }
            }
        }
        finally {
            $archive.Dispose()
        }
    }
    finally {
        $stream.Dispose()
    }

    Move-Item -LiteralPath $tempArchivePath -Destination $archivePath -Force
    Remove-Item -LiteralPath $resolvedUnpacked -Recurse -Force
    Write-Host "Normalized unpacked Spotify XPUI into a temporary workspace archive."
}

function Test-SpotXLabArchiveAlreadyPatched {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SpotifyPath
    )

    $archivePath = Join-Path (Join-Path $SpotifyPath 'Apps') 'xpui.spa'
    if (-not (Test-Path -LiteralPath $archivePath -PathType Leaf)) {
        return $false
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [System.IO.Compression.ZipFile]::OpenRead($archivePath)
    try {
        $indexEntry = $archive.GetEntry('index.html')
        $helperEntry = $archive.GetEntry('spotx-helper/checkVersion.js')
        if (-not $indexEntry -or -not $helperEntry) {
            return $false
        }
        $reader = [System.IO.StreamReader]::new($indexEntry.Open())
        try {
            return $reader.ReadToEnd() -match '/spotx-helper/checkVersion\.js'
        }
        finally {
            $reader.Dispose()
        }
    }
    finally {
        $archive.Dispose()
    }
}

function Invoke-SpotXLabPatchAdapter {
    param(
        [Parameter(Mandatory = $true)]
        [string]$RepoRoot,
        [Parameter(Mandatory = $true)]
        [string]$LabRoot,
        [Parameter(Mandatory = $true)]
        [pscustomobject]$Workspace,
        [bool]$OfflineMode = $false
    )

    Convert-SpotXLabUnpackedXpuiToArchive -SpotifyPath $Workspace.SpotifyPath

    $basePatchPath = Join-Path $RepoRoot 'patches\patches.json'
    $overlayPath = Join-Path $LabRoot 'patches\studify.overlay.json'
    Set-SpotXLabPatchOverlay -BasePatchPath $basePatchPath -OverlayPath $overlayPath -OutputPath $Workspace.PatchPath

    $runnerPath = New-SpotXLabTemporaryRunner -UpstreamRunPath (Join-Path $RepoRoot 'run.ps1') -AdapterRoot $Workspace.AdapterRoot

    if (Test-SpotXLabArchiveAlreadyPatched -SpotifyPath $Workspace.SpotifyPath) {
        Write-Host 'Spotify source already contains a SpotX helper; skipping the redundant upstream patch pass.'
        Write-Host 'The temporary runner anchors and patch overlay were still validated for upstream compatibility.'
        return
    }

    $runArgs = @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $runnerPath,
        '-SpotifyPath', $Workspace.SpotifyPath,
        '-CustomPatchesPath', $Workspace.PatchPath,
        '-LocalResourcesPath', $RepoRoot
    )
    if ($OfflineMode) {
        $runArgs += '-OfflineMode'
    }
    foreach ($extraArg in @($Workspace.ProfileData.extraArgs)) {
        $runArgs += [string]$extraArg
    }

    Write-Host "Running temporary SpotX adapter: $runnerPath"
    $process = Start-Process -FilePath (Get-PowerShellExe) -ArgumentList $runArgs -Wait -PassThru -WindowStyle Normal
    if ($process.ExitCode -ne 0) {
        throw "Temporary SpotX runner failed with exit code $($process.ExitCode)."
    }
}
