[CmdletBinding()]
param(
    [string]$ToolsDir = "",
    [string]$ToolManifestPath = "",
    [switch]$Force,
    [switch]$SkipFfmpeg,
    [switch]$SkipDeno,
    [switch]$SkipSldl,
    [switch]$Quiet,
    [switch]$Status
)

if (-not $ToolsDir) {
    $ToolsDir = Join-Path $PSScriptRoot "tools"
}
if (-not $ToolManifestPath) {
    $ToolManifestPath = Join-Path $PSScriptRoot "tools\manifest.json"
}

$ErrorActionPreference = "Stop"

function Write-StudifyLog {
    param([string]$Message, [string]$Level = "INFO")
    if (-not $Quiet) {
        $stamp = (Get-Date).ToString("HH:mm:ss")
        switch ($Level) {
            "WARN"  { Write-Host "[$stamp] [studify-tools] WARN  $Message" -ForegroundColor Yellow }
            "ERROR" { Write-Host "[$stamp] [studify-tools] ERROR $Message" -ForegroundColor Red }
            default { Write-Host "[$stamp] [studify-tools] INFO  $Message" -ForegroundColor Cyan }
        }
    }
}

function Test-VendoredBinary {
    param([string]$Path, [string[]]$ProbeArgs, [string]$Needle)
    if (-not (Test-Path -LiteralPath $Path)) {
        return $false
    }
    $previousErrorActionPreference = $ErrorActionPreference
    try {
        # Windows PowerShell Start-Process fails when an inherited environment
        # contains case-variant Path/PATH entries. Direct invocation avoids that
        # framework bug while still capturing and suppressing probe output.
        $ErrorActionPreference = "Continue"
        $probeOutput = @(& $Path @ProbeArgs 2>&1)
        $probeExitCode = $LASTEXITCODE
        if ($probeExitCode -ne 0) { return $false }
        return (($probeOutput -join "`n") -match [regex]::Escape($Needle))
    } catch {
        return $false
    } finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }
}

function Get-SldlManifest {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        throw "Studify tool manifest not found: $Path"
    }
    try {
        $manifest = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json
    } catch {
        throw "Studify tool manifest is invalid JSON: $Path ($($_.Exception.Message))"
    }
    $sldl = $manifest.tools.sldl
    $required = @("version", "assetName", "url", "archiveSha256", "binaryName", "binarySha256", "versionNeedle")
    foreach ($name in $required) {
        if (-not $sldl -or -not ($sldl.PSObject.Properties.Name -contains $name) -or -not [string]$sldl.$name) {
            throw "Studify tool manifest is missing tools.sldl.$name"
        }
    }
    if ([string]$sldl.archiveSha256 -notmatch '^[0-9A-Fa-f]{64}$') {
        throw "Studify tool manifest has an invalid tools.sldl.archiveSha256"
    }
    if ([string]$sldl.binarySha256 -notmatch '^[0-9A-Fa-f]{64}$') {
        throw "Studify tool manifest has an invalid tools.sldl.binarySha256"
    }
    return $sldl
}

function Get-FfmpegManifest {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        throw "Studify tool manifest not found: $Path"
    }
    try {
        $manifest = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json
    } catch {
        throw "Studify tool manifest is invalid JSON: $Path ($($_.Exception.Message))"
    }
    $ffmpeg = $manifest.tools.ffmpeg
    $required = @(
        "version",
        "assetName",
        "url",
        "binaryName",
        "binarySha256",
        "probeBinaryName",
        "probeBinarySha256",
        "versionNeedle",
        "probeVersionNeedle",
        "requiredEncoder",
        "requiredMuxer"
    )
    foreach ($name in $required) {
        if (-not $ffmpeg -or -not ($ffmpeg.PSObject.Properties.Name -contains $name) -or -not [string]$ffmpeg.$name) {
            throw "Studify tool manifest is missing tools.ffmpeg.$name"
        }
    }
    foreach ($name in @("binarySha256", "probeBinarySha256")) {
        if ([string]$ffmpeg.$name -notmatch '^[0-9A-Fa-f]{64}$') {
            throw "Studify tool manifest has an invalid tools.ffmpeg.$name"
        }
    }
    if ([string]$ffmpeg.requiredEncoder -ne "flac" -or [string]$ffmpeg.requiredMuxer -ne "flac") {
        throw "Studify tool manifest must require the FLAC encoder and muxer"
    }
    return $ffmpeg
}

function Test-FileSha256 {
    param([string]$Path, [string]$Expected)
    if (-not (Test-Path -LiteralPath $Path)) { return $false }
    try {
        $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash
        return ([string]::Equals($actual, $Expected, [StringComparison]::OrdinalIgnoreCase))
    } catch {
        return $false
    }
}

function Test-PinnedSldl {
    param([string]$Path, $Manifest)
    if (-not (Test-FileSha256 -Path $Path -Expected ([string]$Manifest.binarySha256))) {
        return $false
    }
    $probeArgs = if ($Manifest.versionArgs) { [string[]]@($Manifest.versionArgs) } else { @("--version") }
    return (Test-VendoredBinary -Path $Path -ProbeArgs $probeArgs -Needle ([string]$Manifest.versionNeedle))
}

function Test-PinnedFfmpeg {
    param([string]$FfmpegPath, [string]$FfprobePath, $Manifest)
    if (-not (Test-FileSha256 -Path $FfmpegPath -Expected ([string]$Manifest.binarySha256))) {
        return $false
    }
    if (-not (Test-FileSha256 -Path $FfprobePath -Expected ([string]$Manifest.probeBinarySha256))) {
        return $false
    }
    $versionArgs = if ($Manifest.versionArgs) { [string[]]@($Manifest.versionArgs) } else { @("-version") }
    if (-not (Test-VendoredBinary -Path $FfmpegPath -ProbeArgs $versionArgs -Needle ([string]$Manifest.versionNeedle))) {
        return $false
    }
    if (-not (Test-VendoredBinary -Path $FfprobePath -ProbeArgs $versionArgs -Needle ([string]$Manifest.probeVersionNeedle))) {
        return $false
    }
    if (-not (Test-VendoredBinary -Path $FfmpegPath -ProbeArgs @("-hide_banner", "-encoders") -Needle ([string]$Manifest.requiredEncoder))) {
        return $false
    }
    return (Test-VendoredBinary -Path $FfmpegPath -ProbeArgs @("-hide_banner", "-muxers") -Needle ([string]$Manifest.requiredMuxer))
}

function Copy-Or-DownloadFile {
    param([string]$Source, [string]$Destination, [string]$ToolName)
    if (Test-Path -LiteralPath $Source) {
        Copy-Item -LiteralPath $Source -Destination $Destination -Force
        return
    }
    Write-StudifyLog "Downloading $ToolName from $Source"
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $Source -OutFile $Destination -UseBasicParsing -TimeoutSec 120
}

function Install-PinnedSldl {
    param($Manifest, [string]$Destination)
    $dlDir = Join-Path $Destination "_dl"
    New-Item -ItemType Directory -Path $dlDir -Force | Out-Null
    $installId = [guid]::NewGuid().ToString("N")
    $archivePath = Join-Path $dlDir ("{0}.{1}.partial" -f [string]$Manifest.assetName, $installId)
    $stagingDir = Join-Path $dlDir "sldl-$installId"
    $candidatePath = Join-Path $Destination ("{0}.{1}.new" -f [string]$Manifest.binaryName, $installId)
    $targetPath = Join-Path $Destination ([string]$Manifest.binaryName)
    $backupPath = Join-Path $Destination ("{0}.{1}.backup" -f [string]$Manifest.binaryName, $installId)
    $hadExisting = Test-Path -LiteralPath $targetPath
    $committed = $false

    try {
        Copy-Or-DownloadFile -Source ([string]$Manifest.url) -Destination $archivePath -ToolName "sldl $($Manifest.version)"
        $archiveHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $archivePath).Hash
        if (-not [string]::Equals($archiveHash, [string]$Manifest.archiveSha256, [StringComparison]::OrdinalIgnoreCase)) {
            throw "sldl archive SHA-256 mismatch (expected $($Manifest.archiveSha256), got $archiveHash)"
        }

        New-Item -ItemType Directory -Path $stagingDir -Force | Out-Null
        Expand-ZipToTools -ZipPath $archivePath -Destination $stagingDir -WantedNames @([string]$Manifest.binaryName)
        $stagedBinary = Join-Path $stagingDir ([string]$Manifest.binaryName)
        if (-not (Test-Path -LiteralPath $stagedBinary)) {
            throw "sldl archive did not contain $($Manifest.binaryName)"
        }
        if (-not (Test-FileSha256 -Path $stagedBinary -Expected ([string]$Manifest.binarySha256))) {
            $binaryHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $stagedBinary).Hash
            throw "sldl executable SHA-256 mismatch (expected $($Manifest.binarySha256), got $binaryHash)"
        }
        if (-not (Test-PinnedSldl -Path $stagedBinary -Manifest $Manifest)) {
            throw "sldl candidate did not report pinned version $($Manifest.versionNeedle)"
        }

        Move-Item -LiteralPath $stagedBinary -Destination $candidatePath -Force
        if ($hadExisting) {
            [System.IO.File]::Replace($candidatePath, $targetPath, $backupPath, $true)
        } else {
            [System.IO.File]::Move($candidatePath, $targetPath)
        }
        if (-not (Test-PinnedSldl -Path $targetPath -Manifest $Manifest)) {
            throw "Installed sldl executable failed final hash/version verification"
        }
        $committed = $true
    } catch {
        if (-not $committed) {
            if ($hadExisting -and (Test-Path -LiteralPath $backupPath)) {
                if (Test-Path -LiteralPath $targetPath) {
                    [System.IO.File]::Replace($backupPath, $targetPath, $null, $true)
                } else {
                    [System.IO.File]::Move($backupPath, $targetPath)
                }
            } elseif (-not $hadExisting -and (Test-Path -LiteralPath $targetPath)) {
                Remove-Item -LiteralPath $targetPath -Force -ErrorAction SilentlyContinue
            }
        }
        throw
    } finally {
        Remove-Item -LiteralPath $archivePath -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $stagingDir -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $candidatePath -Force -ErrorAction SilentlyContinue
        if ($committed) {
            Remove-Item -LiteralPath $backupPath -Force -ErrorAction SilentlyContinue
        }
    }
}

function Install-PinnedFfmpeg {
    param($Manifest, [string]$Destination)
    $dlDir = Join-Path $Destination "_dl"
    New-Item -ItemType Directory -Path $dlDir -Force | Out-Null
    $installId = [guid]::NewGuid().ToString("N")
    $archivePath = Join-Path $dlDir ("{0}.{1}.partial" -f [string]$Manifest.assetName, $installId)
    $stagingDir = Join-Path $dlDir "ffmpeg-$installId"
    $ffmpegTarget = Join-Path $Destination ([string]$Manifest.binaryName)
    $ffprobeTarget = Join-Path $Destination ([string]$Manifest.probeBinaryName)
    $ffmpegCandidate = Join-Path $Destination ("{0}.{1}.new" -f [string]$Manifest.binaryName, $installId)
    $ffprobeCandidate = Join-Path $Destination ("{0}.{1}.new" -f [string]$Manifest.probeBinaryName, $installId)
    $ffmpegBackup = Join-Path $Destination ("{0}.{1}.backup" -f [string]$Manifest.binaryName, $installId)
    $ffprobeBackup = Join-Path $Destination ("{0}.{1}.backup" -f [string]$Manifest.probeBinaryName, $installId)
    $hadFfmpeg = Test-Path -LiteralPath $ffmpegTarget
    $hadFfprobe = Test-Path -LiteralPath $ffprobeTarget
    $ffmpegTouched = $false
    $ffprobeTouched = $false
    $committed = $false

    try {
        Copy-Or-DownloadFile -Source ([string]$Manifest.url) -Destination $archivePath -ToolName "FFmpeg $($Manifest.version)"
        New-Item -ItemType Directory -Path $stagingDir -Force | Out-Null
        Expand-ZipToTools -ZipPath $archivePath -Destination $stagingDir -WantedNames @(
            [string]$Manifest.binaryName,
            [string]$Manifest.probeBinaryName
        )
        $stagedFfmpeg = Join-Path $stagingDir ([string]$Manifest.binaryName)
        $stagedFfprobe = Join-Path $stagingDir ([string]$Manifest.probeBinaryName)
        if (-not (Test-PinnedFfmpeg -FfmpegPath $stagedFfmpeg -FfprobePath $stagedFfprobe -Manifest $Manifest)) {
            throw "FFmpeg candidate failed pinned hash, version, or FLAC capability verification"
        }

        Move-Item -LiteralPath $stagedFfmpeg -Destination $ffmpegCandidate -Force
        Move-Item -LiteralPath $stagedFfprobe -Destination $ffprobeCandidate -Force
        if ($hadFfmpeg) {
            Move-Item -LiteralPath $ffmpegTarget -Destination $ffmpegBackup -Force
            $ffmpegTouched = $true
        } else {
            $ffmpegTouched = $true
        }
        if ($hadFfprobe) {
            Move-Item -LiteralPath $ffprobeTarget -Destination $ffprobeBackup -Force
            $ffprobeTouched = $true
        } else {
            $ffprobeTouched = $true
        }
        Move-Item -LiteralPath $ffmpegCandidate -Destination $ffmpegTarget
        Move-Item -LiteralPath $ffprobeCandidate -Destination $ffprobeTarget
        if (-not (Test-PinnedFfmpeg -FfmpegPath $ffmpegTarget -FfprobePath $ffprobeTarget -Manifest $Manifest)) {
            throw "Installed FFmpeg suite failed final verification"
        }
        $committed = $true
    } catch {
        if (-not $committed) {
            if ($ffmpegTouched) {
                Remove-Item -LiteralPath $ffmpegTarget -Force -ErrorAction SilentlyContinue
                if ($hadFfmpeg -and (Test-Path -LiteralPath $ffmpegBackup)) {
                    Move-Item -LiteralPath $ffmpegBackup -Destination $ffmpegTarget -Force
                }
            }
            if ($ffprobeTouched) {
                Remove-Item -LiteralPath $ffprobeTarget -Force -ErrorAction SilentlyContinue
                if ($hadFfprobe -and (Test-Path -LiteralPath $ffprobeBackup)) {
                    Move-Item -LiteralPath $ffprobeBackup -Destination $ffprobeTarget -Force
                }
            }
        }
        throw
    } finally {
        Remove-Item -LiteralPath $archivePath -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $stagingDir -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $ffmpegCandidate -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $ffprobeCandidate -Force -ErrorAction SilentlyContinue
        if ($committed) {
            Remove-Item -LiteralPath $ffmpegBackup -Force -ErrorAction SilentlyContinue
            Remove-Item -LiteralPath $ffprobeBackup -Force -ErrorAction SilentlyContinue
        }
    }
}

function Expand-ZipToTools {
    param([string]$ZipPath, [string]$Destination, [string[]]$WantedNames)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        foreach ($entry in $zip.Entries) {
            $leaf = Split-Path -Path $entry.FullName -Leaf
            if (-not $leaf) { continue }
            if ($WantedNames -notcontains $leaf) { continue }
            $target = Join-Path $Destination $leaf
            [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)
        }
    } finally {
        $zip.Dispose()
    }
}

function Download-And-Extract {
    param(
        [string]$Url,
        [string]$ZipName,
        [string]$Destination,
        [string[]]$WantedNames,
        [string]$ToolName
    )
    $dlDir = Join-Path $ToolsDir "_dl"
    if (-not (Test-Path $dlDir)) {
        New-Item -ItemType Directory -Path $dlDir -Force | Out-Null
    }
    $zipPath = Join-Path $dlDir $ZipName
    if ($Force -or -not (Test-Path $zipPath)) {
        Write-StudifyLog "Downloading $ToolName from $Url"
        try {
            [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
            Invoke-WebRequest -Uri $Url -OutFile $zipPath -UseBasicParsing -TimeoutSec 120
        } catch {
            if (Test-Path $zipPath) { Remove-Item $zipPath -Force -ErrorAction SilentlyContinue }
            throw "Failed to download ${ToolName}: $($_.Exception.Message)"
        }
    } else {
        Write-StudifyLog "Reusing cached $ToolName archive at $zipPath"
    }
    Write-StudifyLog "Extracting $ToolName binaries to $Destination"
    Expand-ZipToTools -ZipPath $zipPath -Destination $Destination -WantedNames $WantedNames
    Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
}

if (-not (Test-Path $ToolsDir)) {
    New-Item -ItemType Directory -Path $ToolsDir -Force | Out-Null
}

$ffmpegPath = Join-Path $ToolsDir "ffmpeg.exe"
$ffprobePath = Join-Path $ToolsDir "ffprobe.exe"
$denoPath   = Join-Path $ToolsDir "deno.exe"
$sldlPath   = Join-Path $ToolsDir "sldl.exe"
$needFfmpeg = -not $SkipFfmpeg
$needDeno   = -not $SkipDeno
$needSldl   = -not $SkipSldl
$sldlManifest = $null
$ffmpegManifest = $null

if ($needFfmpeg) {
    try {
        $ffmpegManifest = Get-FfmpegManifest -Path $ToolManifestPath
    } catch {
        Write-StudifyLog $_.Exception.Message "ERROR"
        exit 1
    }
}
if ($needSldl) {
    try {
        $sldlManifest = Get-SldlManifest -Path $ToolManifestPath
    } catch {
        Write-StudifyLog $_.Exception.Message "ERROR"
        exit 1
    }
}

if ($Status) {
    $ffmpegPresent = Test-Path -LiteralPath $ffmpegPath
    $ffprobePresent = Test-Path -LiteralPath $ffprobePath
    $denoPresent   = Test-Path -LiteralPath $denoPath
    $sldlPresent   = Test-Path -LiteralPath $sldlPath
    $ffmpegSize = if ($ffmpegPresent) { [math]::Round((Get-Item $ffmpegPath).Length / 1MB, 1) } else { 0 }
    $ffprobeSize = if ($ffprobePresent) { [math]::Round((Get-Item $ffprobePath).Length / 1MB, 1) } else { 0 }
    $denoSize   = if ($denoPresent)   { [math]::Round((Get-Item $denoPath).Length   / 1MB, 1) } else { 0 }
    $sldlSize   = if ($sldlPresent)   { [math]::Round((Get-Item $sldlPath).Length   / 1MB, 1) } else { 0 }
    $sldlValid  = if ($needSldl -and $sldlPresent) { Test-PinnedSldl -Path $sldlPath -Manifest $sldlManifest } else { $false }
    $ffmpegValid = if ($needFfmpeg -and $ffmpegPresent -and $ffprobePresent) {
        Test-PinnedFfmpeg -FfmpegPath $ffmpegPath -FfprobePath $ffprobePath -Manifest $ffmpegManifest
    } else { $false }

    function Resolve-FirstOnPath {
        param([string]$Name, [string[]]$SearchPaths)
        foreach ($p in $SearchPaths) {
            $candidate = Join-Path $p $Name
            if (Test-Path -LiteralPath $candidate) { return $candidate }
        }
        return ""
    }

    $searchDirs = @($ToolsDir) + ($env:PATH -split [IO.Path]::PathSeparator)
    $ffmpegWhich = Resolve-FirstOnPath -Name "ffmpeg.exe" -SearchPaths $searchDirs
    if (-not $ffmpegWhich) { $ffmpegWhich = Resolve-FirstOnPath -Name "ffmpeg" -SearchPaths $searchDirs }
    $denoWhich   = Resolve-FirstOnPath -Name "deno.exe"   -SearchPaths $searchDirs
    if (-not $denoWhich)   { $denoWhich   = Resolve-FirstOnPath -Name "deno"     -SearchPaths $searchDirs }
    $sldlWhich   = Resolve-FirstOnPath -Name "sldl.exe"   -SearchPaths $searchDirs
    if (-not $sldlWhich)   { $sldlWhich   = Resolve-FirstOnPath -Name "sldl"     -SearchPaths $searchDirs }

    $verdict = "ACTIVE"
    $exitCode = 0
    $requiredMissing = ($needFfmpeg -and -not $ffmpegPresent -and -not $ffprobePresent) -or
        ($needDeno -and -not $denoPresent) -or
        ($needSldl -and -not $sldlPresent)
    $requiredPartial = ($needFfmpeg -and ($ffmpegPresent -or $ffprobePresent) -and (
            -not $ffmpegPresent -or -not $ffprobePresent -or
            -not $ffmpegValid
        )) -or
        ($needDeno -and $denoPresent -and $denoSize -lt 1) -or
        ($needSldl -and $sldlPresent -and -not $sldlValid)
    if ($requiredMissing) {
        $verdict = "MISSING"
        $exitCode = 5
    } elseif ($requiredPartial) {
        $verdict = "PARTIAL"
        $exitCode = 1
    }

    Write-Host "== Studify tools status ==" -ForegroundColor Cyan
    Write-Host "Tools dir:  $ToolsDir"
    Write-Host ""
    Write-Host "  ffmpeg.exe  $(if (-not $needFfmpeg) { "SKIPPED" } elseif (-not $ffmpegPresent) { "MISSING" } elseif ($ffmpegValid) { "VERIFIED ($ffmpegSize MB, v$($ffmpegManifest.version))" } else { "INVALID (hash, version, or FLAC capability mismatch)" })"
    Write-Host "  ffprobe.exe $(if (-not $needFfmpeg) { "SKIPPED" } elseif (-not $ffprobePresent) { "MISSING" } elseif ($ffmpegValid) { "VERIFIED ($ffprobeSize MB, v$($ffmpegManifest.version))" } else { "INVALID (suite verification failed)" })"
    Write-Host "  deno.exe    $(if (-not $needDeno) { "SKIPPED" } elseif ($denoPresent) { "PRESENT  ($denoSize MB)" } else { "MISSING" })"
    Write-Host "  sldl.exe    $(if (-not $needSldl) { "SKIPPED" } elseif (-not $sldlPresent) { "MISSING" } elseif ($sldlValid) { "VERIFIED ($sldlSize MB, v$($sldlManifest.version))" } else { "INVALID (hash or version mismatch)" })"
    Write-Host ""
    Write-Host "First-on-PATH resolution (Tools dir prepended, then system PATH):"
    if ($ffmpegWhich) { Write-Host "  ffmpeg  ->  $ffmpegWhich" } else { Write-Host "  ffmpeg  ->  (not on PATH)" }
    if ($denoWhich)   { Write-Host "  deno    ->  $denoWhich" }   else { Write-Host "  deno    ->  (not on PATH)" }
    if ($sldlWhich)   { Write-Host "  sldl    ->  $sldlWhich" }   else { Write-Host "  sldl    ->  (not on PATH)" }
    Write-Host ""
    Write-Host "Verdict: $verdict" -ForegroundColor $(if ($verdict -eq "ACTIVE") { "Green" } elseif ($verdict -eq "PARTIAL") { "Yellow" } else { "Red" })
    if ($verdict -ne "ACTIVE") {
        Write-Host "Run scripts\Install-StudifyTools.ps1 to download missing tools." -ForegroundColor Yellow
    } else {
        Write-Host "Required tools are vendored and verified under this directory." -ForegroundColor Green
        Write-Host "No global PATH or registry changes are made." -ForegroundColor Green
    }
    exit $exitCode
}

$ffmpegOk = -not $needFfmpeg
$denoOk   = -not $needDeno
$sldlOk   = -not $needSldl
if ($needFfmpeg) {
    $ffmpegOk = Test-PinnedFfmpeg -FfmpegPath $ffmpegPath -FfprobePath $ffprobePath -Manifest $ffmpegManifest
}
if ($needDeno) {
    $denoOk = Test-VendoredBinary -Path $denoPath -ProbeArgs @("--version") -Needle "deno"
}
if ($needSldl) {
    $sldlOk = Test-PinnedSldl -Path $sldlPath -Manifest $sldlManifest
}

if (-not $Force) {
    if ((-not $needFfmpeg -or $ffmpegOk) -and (-not $needDeno -or $denoOk)) {
        if (-not $needSldl -or $sldlOk) {
            Write-StudifyLog "All required tools already vendored and verified in $ToolsDir"
            exit 0
        }
    }
}

try {
    if ($needFfmpeg -and ($Force -or -not $ffmpegOk)) {
        Install-PinnedFfmpeg -Manifest $ffmpegManifest -Destination $ToolsDir
    }

    if ($needDeno -and ($Force -or -not $denoOk)) {
        $denoApiUrl = "https://api.github.com/repos/denoland/deno/releases/latest"
        $denoWanted = @("deno.exe")
        $dlDir = Join-Path $ToolsDir "_dl"
        $zipName = "deno-x86_64-pc-windows-msvc.zip"
        $zipPath = Join-Path $dlDir $zipName
        if ($Force -or -not (Test-Path $zipPath)) {
            Write-StudifyLog "Resolving latest deno release from $denoApiUrl"
            [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
            $release = Invoke-RestMethod -Uri $denoApiUrl -TimeoutSec 30
            $asset = $release.assets | Where-Object { $_.name -eq $zipName } | Select-Object -First 1
            if (-not $asset) {
                throw "Could not find $zipName in latest deno release assets."
            }
            Write-StudifyLog "Downloading deno $($release.tag_name) from $($asset.browser_download_url)"
            Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zipPath -UseBasicParsing -TimeoutSec 120
        } else {
            Write-StudifyLog "Reusing cached deno archive at $zipPath"
        }
        Write-StudifyLog "Extracting deno.exe to $ToolsDir"
        Expand-ZipToTools -ZipPath $zipPath -Destination $ToolsDir -WantedNames $denoWanted
        Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
    }

    if ($needSldl -and ($Force -or -not $sldlOk)) {
        Install-PinnedSldl -Manifest $sldlManifest -Destination $ToolsDir
    }
} catch {
    Write-StudifyLog $_.Exception.Message "ERROR"
    $dlDir = Join-Path $ToolsDir "_dl"
    if (Test-Path $dlDir) {
        Get-ChildItem -Path $dlDir -Filter "*.zip" -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
    }
    exit 1
}

$ffmpegOk = $true
$denoOk   = $true
$sldlOk   = $true
if ($needFfmpeg) { $ffmpegOk = Test-PinnedFfmpeg -FfmpegPath $ffmpegPath -FfprobePath $ffprobePath -Manifest $ffmpegManifest }
if ($needDeno)   { $denoOk   = Test-VendoredBinary -Path $denoPath   -ProbeArgs @("--version") -Needle "deno" }
if ($needSldl)   { $sldlOk   = Test-PinnedSldl -Path $sldlPath -Manifest $sldlManifest }

if (($needFfmpeg -and -not $ffmpegOk) -or ($needDeno -and -not $denoOk) -or ($needSldl -and -not $sldlOk)) {
    if ($needFfmpeg -and -not $ffmpegOk) {
        Write-StudifyLog "FFmpeg/ffprobe did not match the pinned hashes, versions, and FLAC capability contract." "ERROR"
    }
    if ($needDeno -and -not $denoOk) {
        Write-StudifyLog "deno.exe did not respond to --version with 'deno' within 5s." "ERROR"
    }
    if ($needSldl -and -not $sldlOk) {
        Write-StudifyLog "sldl.exe did not match the pinned SHA-256 and version $($sldlManifest.versionNeedle)." "ERROR"
    }
    exit 1
}

if (Test-Path (Join-Path $ToolsDir "_dl")) {
    Remove-Item (Join-Path $ToolsDir "_dl") -Recurse -Force -ErrorAction SilentlyContinue
}

Write-StudifyLog "Vendored tools ready under $ToolsDir"
if ($needFfmpeg -and (Test-Path $ffmpegPath)) {
    $size = (Get-Item $ffmpegPath).Length
    $probeSize = if (Test-Path $ffprobePath) { (Get-Item $ffprobePath).Length } else { 0 }
    Write-StudifyLog ("  ffmpeg.exe  ({0:N1} MB, v{1})" -f ($size / 1MB), $ffmpegManifest.version)
    Write-StudifyLog ("  ffprobe.exe ({0:N1} MB, v{1})" -f ($probeSize / 1MB), $ffmpegManifest.version)
}
if ($needDeno -and (Test-Path $denoPath)) {
    $size = (Get-Item $denoPath).Length
    Write-StudifyLog ("  deno.exe    ({0:N1} MB)" -f ($size / 1MB))
}
if ($needSldl -and (Test-Path $sldlPath)) {
    $size = (Get-Item $sldlPath).Length
    Write-StudifyLog ("  sldl.exe    ({0:N1} MB, v{1})" -f ($size / 1MB), $sldlManifest.version)
}
exit 0
