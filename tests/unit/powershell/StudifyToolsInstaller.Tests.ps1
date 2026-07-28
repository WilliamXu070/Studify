$scriptPath = Join-Path $PSScriptRoot '..\..\..\scripts\Install-StudifyTools.ps1'
$manifestPath = Join-Path $PSScriptRoot '..\..\..\scripts\tools\manifest.json'

function New-FakeSldlPackage {
    param(
        [string]$Root,
        [string]$ReportedVersion = '2.6.0.0'
    )
    $sourceDir = Join-Path $Root 'package'
    $archivePath = Join-Path $Root 'sldl-test.zip'
    $binaryPath = Join-Path $sourceDir 'sldl.exe'
    New-Item -ItemType Directory -Path $sourceDir -Force | Out-Null
    $typeName = 'FakeSldl' + [guid]::NewGuid().ToString('N')
    $source = @"
using System;
public class $typeName {
    public static int Main(string[] args) {
        Console.WriteLine("$ReportedVersion");
        return 0;
    }
}
"@
    Add-Type -TypeDefinition $source -OutputAssembly $binaryPath -OutputType ConsoleApplication
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory($sourceDir, $archivePath)
    return @{
        ArchivePath = $archivePath
        ArchiveHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $archivePath).Hash
        BinaryHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $binaryPath).Hash
    }
}

function New-TestToolManifest {
    param(
        [string]$Path,
        $Package,
        [string]$ExpectedVersion = '2.6.0.0',
        [string]$ArchiveHash = ''
    )
    if (-not $ArchiveHash) { $ArchiveHash = $Package.ArchiveHash }
    @{
        schemaVersion = 1
        tools = @{
            sldl = @{
                version = '2.6.0'
                releaseTag = 'v2.6.0'
                repository = 'https://example.invalid/sldl'
                assetName = 'sldl-test.zip'
                url = $Package.ArchivePath
                archiveSha256 = $ArchiveHash
                binaryName = 'sldl.exe'
                binarySha256 = $Package.BinaryHash
                versionArgs = @('--version')
                versionNeedle = $ExpectedVersion
            }
        }
    } | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $Path -Encoding UTF8
}

function New-FakeFfmpegPackage {
    param([string]$Root)
    $sourceDir = Join-Path $Root 'ffmpeg-package'
    $archivePath = Join-Path $Root 'ffmpeg-test.zip'
    $ffmpegPath = Join-Path $sourceDir 'ffmpeg.exe'
    $ffprobePath = Join-Path $sourceDir 'ffprobe.exe'
    New-Item -ItemType Directory -Path $sourceDir -Force | Out-Null
    $typeName = 'FakeFfmpeg' + [guid]::NewGuid().ToString('N')
    $source = @"
using System;
public class $typeName {
    public static int Main(string[] args) {
        Console.WriteLine("ffmpeg version test");
        Console.WriteLine("ffprobe version test");
        Console.WriteLine("A....D flac FLAC encoder");
        Console.WriteLine("E flac raw FLAC muxer");
        return 0;
    }
}
"@
    Add-Type -TypeDefinition $source -OutputAssembly $ffmpegPath -OutputType ConsoleApplication
    Copy-Item -LiteralPath $ffmpegPath -Destination $ffprobePath
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory($sourceDir, $archivePath)
    return @{
        ArchivePath = $archivePath
        FfmpegHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $ffmpegPath).Hash
        FfprobeHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $ffprobePath).Hash
    }
}

function New-TestFfmpegManifest {
    param(
        [string]$Path,
        $Package,
        [string]$ProbeHash = ''
    )
    if (-not $ProbeHash) { $ProbeHash = $Package.FfprobeHash }
    @{
        schemaVersion = 1
        tools = @{
            ffmpeg = @{
                version = 'test'
                assetName = 'ffmpeg-test.zip'
                url = $Package.ArchivePath
                binaryName = 'ffmpeg.exe'
                binarySha256 = $Package.FfmpegHash
                probeBinaryName = 'ffprobe.exe'
                probeBinarySha256 = $ProbeHash
                versionArgs = @('-version')
                versionNeedle = 'ffmpeg version test'
                probeVersionNeedle = 'ffprobe version test'
                requiredEncoder = 'flac'
                requiredMuxer = 'flac'
            }
        }
    } | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $Path -Encoding UTF8
}

function Invoke-TestFfmpegInstaller {
    param(
        [string]$ToolsDir,
        [string]$Manifest,
        [string[]]$ExtraArgs = @()
    )
    $arguments = @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $scriptPath,
        '-ToolsDir', $ToolsDir,
        '-ToolManifestPath', $Manifest,
        '-SkipDeno',
        '-SkipSldl'
    ) + $ExtraArgs
    $output = @(& powershell @arguments 2>&1)
    return @{
        ExitCode = $LASTEXITCODE
        Output = ($output -join "`n")
    }
}

function Invoke-TestInstaller {
    param(
        [string]$ToolsDir,
        [string]$Manifest,
        [string[]]$ExtraArgs = @()
    )
    $arguments = @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $scriptPath,
        '-ToolsDir', $ToolsDir,
        '-ToolManifestPath', $Manifest,
        '-SkipFfmpeg',
        '-SkipDeno'
    ) + $ExtraArgs
    $output = @(& powershell @arguments 2>&1)
    return @{
        ExitCode = $LASTEXITCODE
        Output = ($output -join "`n")
    }
}

Describe 'Studify pinned sldl installer' {
    It 'pins the official stable Windows self-contained v2.6.0 asset and hashes' {
        $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $sldl = $manifest.tools.sldl
        $sldl.version | Should Be '2.6.0'
        $sldl.releaseTag | Should Be 'v2.6.0'
        $sldl.repository | Should Be 'https://github.com/fiso64/sockseek'
        $sldl.architecture | Should Be 'x86'
        $sldl.runtime | Should Be 'self-contained'
        $sldl.assetName | Should Be 'sldl_win-x86_self-contained.zip'
        $sldl.url | Should Be 'https://github.com/fiso64/sockseek/releases/download/v2.6.0/sldl_win-x86_self-contained.zip'
        $sldl.archiveSha256 | Should Be '6E39232C8C22F9B4E5F6A635DAE85FDC405E50BCC56392351001D8964CF29A63'
        $sldl.binarySha256 | Should Be 'F94BFF3D2C757CAE0D0A922694722A274F97BCC963BDE9D9B6501D5F167085B4'
        $sldl.versionNeedle | Should Be '2.6.0.0'
        $ffmpeg = $manifest.tools.ffmpeg
        $ffmpeg.version | Should Be '8.1.1'
        $ffmpeg.binarySha256 | Should Be '228D7A8556258DE907FDB55F36850078EBC7680B84EC30D84EA02E99BEC1D1EB'
        $ffmpeg.probeBinarySha256 | Should Be '0FDE260F5ABD35C9CAFD96F594CC76365A780C1B73A90E35B6A3409EA1DB1BF0'
        $ffmpeg.requiredEncoder | Should Be 'flac'
        $ffmpeg.requiredMuxer | Should Be 'flac'
    }

    It 'installs, verifies status, reuses idempotently, and force-replaces from a local package' {
        $root = Join-Path $TestDrive 'happy'
        $toolsDir = Join-Path $root 'tools'
        $testManifest = Join-Path $root 'manifest.json'
        New-Item -ItemType Directory -Path $root -Force | Out-Null
        $package = New-FakeSldlPackage -Root $root
        New-TestToolManifest -Path $testManifest -Package $package

        $install = Invoke-TestInstaller -ToolsDir $toolsDir -Manifest $testManifest
        $install.ExitCode | Should Be 0
        $installedPath = Join-Path $toolsDir 'sldl.exe'
        $installedPath | Should Exist
        (Get-FileHash -Algorithm SHA256 -LiteralPath $installedPath).Hash | Should Be $package.BinaryHash

        $status = Invoke-TestInstaller -ToolsDir $toolsDir -Manifest $testManifest -ExtraArgs @('-Status')
        $status.ExitCode | Should Be 0
        $status.Output | Should Match 'sldl\.exe\s+VERIFIED'
        $status.Output | Should Match 'Verdict: ACTIVE'

        Remove-Item -LiteralPath $package.ArchivePath -Force
        $second = Invoke-TestInstaller -ToolsDir $toolsDir -Manifest $testManifest
        $second.ExitCode | Should Be 0
        (Get-FileHash -Algorithm SHA256 -LiteralPath $installedPath).Hash | Should Be $package.BinaryHash

        $package = New-FakeSldlPackage -Root (Join-Path $root 'force')
        New-TestToolManifest -Path $testManifest -Package $package
        $forced = Invoke-TestInstaller -ToolsDir $toolsDir -Manifest $testManifest -ExtraArgs @('-Force')
        $forced.ExitCode | Should Be 0
        (Get-FileHash -Algorithm SHA256 -LiteralPath $installedPath).Hash | Should Be $package.BinaryHash
        @(Get-ChildItem -LiteralPath $toolsDir -Recurse -File | Where-Object Name -Match '\.(partial|new|backup)$').Count | Should Be 0
    }

    It 'rejects an archive hash mismatch without installing a binary' {
        $root = Join-Path $TestDrive 'bad-hash'
        $toolsDir = Join-Path $root 'tools'
        $testManifest = Join-Path $root 'manifest.json'
        New-Item -ItemType Directory -Path $root -Force | Out-Null
        $package = New-FakeSldlPackage -Root $root
        New-TestToolManifest -Path $testManifest -Package $package -ArchiveHash ('0' * 64)

        $result = Invoke-TestInstaller -ToolsDir $toolsDir -Manifest $testManifest
        $result.ExitCode | Should Be 1
        $result.Output | Should Match 'archive SHA-256 mismatch'
        (Join-Path $toolsDir 'sldl.exe') | Should Not Exist
        @(Get-ChildItem -LiteralPath $toolsDir -Recurse -File -ErrorAction SilentlyContinue).Count | Should Be 0
    }

    It 'rejects a version mismatch and reports a corrupted installed binary as partial' {
        $root = Join-Path $TestDrive 'bad-version'
        $toolsDir = Join-Path $root 'tools'
        $testManifest = Join-Path $root 'manifest.json'
        New-Item -ItemType Directory -Path $root -Force | Out-Null
        $package = New-FakeSldlPackage -Root $root -ReportedVersion '2.5.0.0'
        New-TestToolManifest -Path $testManifest -Package $package

        $rejected = Invoke-TestInstaller -ToolsDir $toolsDir -Manifest $testManifest
        $rejected.ExitCode | Should Be 1
        $rejected.Output | Should Match 'did not report pinned version'
        (Join-Path $toolsDir 'sldl.exe') | Should Not Exist

        $goodRoot = Join-Path $TestDrive 'corrupt-status'
        $goodTools = Join-Path $goodRoot 'tools'
        $goodManifest = Join-Path $goodRoot 'manifest.json'
        New-Item -ItemType Directory -Path $goodRoot -Force | Out-Null
        $goodPackage = New-FakeSldlPackage -Root $goodRoot
        New-TestToolManifest -Path $goodManifest -Package $goodPackage
        (Invoke-TestInstaller -ToolsDir $goodTools -Manifest $goodManifest).ExitCode | Should Be 0
        Add-Content -LiteralPath (Join-Path $goodTools 'sldl.exe') -Value 'corrupt' -Encoding ASCII

        $status = Invoke-TestInstaller -ToolsDir $goodTools -Manifest $goodManifest -ExtraArgs @('-Status')
        $status.ExitCode | Should Be 1
        $status.Output | Should Match 'INVALID \(hash or version mismatch\)'
        $status.Output | Should Match 'Verdict: PARTIAL'
    }

    It 'allows sldl to be explicitly skipped without requiring a manifest' {
        $toolsDir = Join-Path $TestDrive 'skip'
        $missing = Invoke-TestInstaller -ToolsDir $toolsDir -Manifest $manifestPath -ExtraArgs @('-Status')
        $missing.ExitCode | Should Be 5
        $missing.Output | Should Match 'sldl\.exe\s+MISSING'
        $missing.Output | Should Match 'Verdict: MISSING'

        $arguments = @(
            '-NoProfile',
            '-ExecutionPolicy', 'Bypass',
            '-File', $scriptPath,
            '-ToolsDir', $toolsDir,
            '-ToolManifestPath', (Join-Path $TestDrive 'does-not-exist.json'),
            '-SkipFfmpeg',
            '-SkipDeno',
            '-SkipSldl',
            '-Quiet'
        )
        & powershell @arguments
        $LASTEXITCODE | Should Be 0
        (Join-Path $toolsDir 'sldl.exe') | Should Not Exist
    }
}

Describe 'Studify pinned FFmpeg suite installer' {
    It 'installs and verifies FFmpeg and ffprobe as one pinned FLAC-capable pair' {
        $root = Join-Path $TestDrive 'ffmpeg-happy'
        $toolsDir = Join-Path $root 'tools'
        $testManifest = Join-Path $root 'manifest.json'
        New-Item -ItemType Directory -Path $root -Force | Out-Null
        $package = New-FakeFfmpegPackage -Root $root
        New-TestFfmpegManifest -Path $testManifest -Package $package

        $install = Invoke-TestFfmpegInstaller -ToolsDir $toolsDir -Manifest $testManifest
        $install.ExitCode | Should Be 0
        (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $toolsDir 'ffmpeg.exe')).Hash | Should Be $package.FfmpegHash
        (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $toolsDir 'ffprobe.exe')).Hash | Should Be $package.FfprobeHash

        $status = Invoke-TestFfmpegInstaller -ToolsDir $toolsDir -Manifest $testManifest -ExtraArgs @('-Status')
        $status.ExitCode | Should Be 0
        $status.Output | Should Match 'ffmpeg\.exe\s+VERIFIED'
        $status.Output | Should Match 'ffprobe\.exe\s+VERIFIED'
        $status.Output | Should Match 'Verdict: ACTIVE'
        @(Get-ChildItem -LiteralPath $toolsDir -Recurse -File | Where-Object Name -Match '\.(partial|new|backup)$').Count | Should Be 0
    }

    It 'rejects a mismatched pair without replacing an existing verified suite' {
        $root = Join-Path $TestDrive 'ffmpeg-rollback'
        $toolsDir = Join-Path $root 'tools'
        $testManifest = Join-Path $root 'manifest.json'
        New-Item -ItemType Directory -Path $root -Force | Out-Null
        $package = New-FakeFfmpegPackage -Root $root
        New-TestFfmpegManifest -Path $testManifest -Package $package
        (Invoke-TestFfmpegInstaller -ToolsDir $toolsDir -Manifest $testManifest).ExitCode | Should Be 0
        $beforeFfmpeg = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $toolsDir 'ffmpeg.exe')).Hash
        $beforeFfprobe = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $toolsDir 'ffprobe.exe')).Hash

        New-TestFfmpegManifest -Path $testManifest -Package $package -ProbeHash ('0' * 64)
        $rejected = Invoke-TestFfmpegInstaller -ToolsDir $toolsDir -Manifest $testManifest -ExtraArgs @('-Force')
        $rejected.ExitCode | Should Be 1
        $rejected.Output | Should Match 'failed pinned hash'
        (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $toolsDir 'ffmpeg.exe')).Hash | Should Be $beforeFfmpeg
        (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $toolsDir 'ffprobe.exe')).Hash | Should Be $beforeFfprobe
        @(Get-ChildItem -LiteralPath $toolsDir -Recurse -File | Where-Object Name -Match '\.(partial|new|backup)$').Count | Should Be 0
    }
}
