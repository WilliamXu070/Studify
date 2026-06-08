[CmdletBinding()]
param(
    [string]$ToolsDir = "",
    [switch]$Force,
    [switch]$SkipFfmpeg,
    [switch]$SkipDeno,
    [switch]$Quiet,
    [switch]$Status
)

if (-not $ToolsDir) {
    $ToolsDir = Join-Path $PSScriptRoot "tools"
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
    $outFile = Join-Path $env:TEMP "studify-tool-probe.out.txt"
    $errFile = Join-Path $env:TEMP "studify-tool-probe.err.txt"
    Remove-Item $outFile, $errFile -ErrorAction SilentlyContinue
    try {
        $proc = Start-Process -FilePath $Path -ArgumentList $ProbeArgs -NoNewWindow -PassThru -Wait `
            -RedirectStandardOutput $outFile `
            -RedirectStandardError $errFile
        if ($proc.ExitCode -ne 0) { return $false }
        $stdout = ""
        if (Test-Path $outFile) {
            $stdout = Get-Content $outFile -Raw -ErrorAction SilentlyContinue
        }
        return ($stdout -match [regex]::Escape($Needle))
    } catch {
        return $false
    } finally {
        Remove-Item $outFile -ErrorAction SilentlyContinue
        Remove-Item $errFile -ErrorAction SilentlyContinue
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
$denoPath   = Join-Path $ToolsDir "deno.exe"

if ($Status) {
    $ffmpegPresent = Test-Path -LiteralPath $ffmpegPath
    $denoPresent   = Test-Path -LiteralPath $denoPath
    $ffmpegSize = if ($ffmpegPresent) { [math]::Round((Get-Item $ffmpegPath).Length / 1MB, 1) } else { 0 }
    $denoSize   = if ($denoPresent)   { [math]::Round((Get-Item $denoPath).Length   / 1MB, 1) } else { 0 }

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

    $verdict = "ACTIVE"
    $exitCode = 0
    if (-not $ffmpegPresent -or -not $denoPresent) {
        $verdict = "MISSING"
        $exitCode = 5
    } elseif ($ffmpegSize -lt 1 -or $denoSize -lt 1) {
        $verdict = "PARTIAL"
        $exitCode = 1
    }

    Write-Host "== Studify tools status ==" -ForegroundColor Cyan
    Write-Host "Tools dir:  $ToolsDir"
    Write-Host ""
    Write-Host "  ffmpeg.exe  $(if ($ffmpegPresent) { "PRESENT  ($ffmpegSize MB)" } else { "MISSING" })"
    Write-Host "  deno.exe    $(if ($denoPresent)   { "PRESENT  ($denoSize MB)"   } else { "MISSING" })"
    Write-Host ""
    Write-Host "First-on-PATH resolution (Tools dir prepended, then system PATH):"
    if ($ffmpegWhich) { Write-Host "  ffmpeg  ->  $ffmpegWhich" } else { Write-Host "  ffmpeg  ->  (not on PATH)" }
    if ($denoWhich)   { Write-Host "  deno    ->  $denoWhich" }   else { Write-Host "  deno    ->  (not on PATH)" }
    Write-Host ""
    Write-Host "Verdict: $verdict" -ForegroundColor $(if ($verdict -eq "ACTIVE") { "Green" } elseif ($verdict -eq "PARTIAL") { "Yellow" } else { "Red" })
    if ($verdict -ne "ACTIVE") {
        Write-Host "Run scripts\Install-StudifyTools.ps1 to download missing tools." -ForegroundColor Yellow
    } else {
        Write-Host "Tools are vendored. StudifyLocalMediaServer will prepend this dir to PATH" -ForegroundColor Green
        Write-Host "for each spotdl subprocess; no global PATH or registry changes are made." -ForegroundColor Green
    }
    exit $exitCode
}

$needFfmpeg = -not $SkipFfmpeg
$needDeno   = -not $SkipDeno

if (-not $Force) {
    $ffmpegOk = $false
    $denoOk   = $false
    if ($needFfmpeg) {
        $ffmpegOk = Test-VendoredBinary -Path $ffmpegPath -ProbeArgs @("-version") -Needle "ffmpeg version"
    }
    if ($needDeno) {
        $denoOk = Test-VendoredBinary -Path $denoPath -ProbeArgs @("--version") -Needle "deno"
    }
    if ((-not $needFfmpeg -or $ffmpegOk) -and (-not $needDeno -or $denoOk)) {
        Write-StudifyLog "All required tools already vendored and verified in $ToolsDir"
        exit 0
    }
}

try {
    if ($needFfmpeg -and ($Force -or -not (Test-Path $ffmpegPath))) {
        $ffmpegUrl = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
        $ffmpegWanted = @("ffmpeg.exe", "ffprobe.exe")
        Download-And-Extract -Url $ffmpegUrl -ZipName "ffmpeg-release-essentials.zip" `
            -Destination $ToolsDir -WantedNames $ffmpegWanted -ToolName "ffmpeg (gyan.dev essentials)"
    }

    if ($needDeno -and ($Force -or -not (Test-Path $denoPath))) {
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
if ($needFfmpeg) { $ffmpegOk = Test-VendoredBinary -Path $ffmpegPath -ProbeArgs @("-version") -Needle "ffmpeg version" }
if ($needDeno)   { $denoOk   = Test-VendoredBinary -Path $denoPath   -ProbeArgs @("--version") -Needle "deno" }

if (($needFfmpeg -and -not $ffmpegOk) -or ($needDeno -and -not $denoOk)) {
    if ($needFfmpeg -and -not $ffmpegOk) {
        Write-StudifyLog "ffmpeg.exe did not respond to -version with 'ffmpeg version' within 5s." "ERROR"
    }
    if ($needDeno -and -not $denoOk) {
        Write-StudifyLog "deno.exe did not respond to --version with 'deno' within 5s." "ERROR"
    }
    exit 1
}

if (Test-Path (Join-Path $ToolsDir "_dl")) {
    Remove-Item (Join-Path $ToolsDir "_dl") -Recurse -Force -ErrorAction SilentlyContinue
}

Write-StudifyLog "Vendored tools ready under $ToolsDir"
if ($needFfmpeg -and (Test-Path $ffmpegPath)) {
    $size = (Get-Item $ffmpegPath).Length
    Write-StudifyLog ("  ffmpeg.exe  ({0:N1} MB)" -f ($size / 1MB))
}
if ($needDeno -and (Test-Path $denoPath)) {
    $size = (Get-Item $denoPath).Length
    Write-StudifyLog ("  deno.exe    ({0:N1} MB)" -f ($size / 1MB))
}
exit 0
