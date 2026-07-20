param(
    [string]$HostName = '127.0.0.1',
    [int]$Port = 43880,
    [switch]$Rebuild
)

$ErrorActionPreference = 'Stop'

$bridgeRoot = Join-Path $PSScriptRoot 'StudifyWindowsMediaBridge'
$sourcePath = Join-Path $bridgeRoot 'Program.cs'
$outputPath = Join-Path $bridgeRoot 'StudifyWindowsMediaBridge.exe'

function Get-StudifyCscPath {
    $candidates = @(
        (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
        (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
    )
    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            return $candidate
        }
    }
    throw 'C# compiler was not found in the .NET Framework install.'
}

function Get-StudifyWindowsWinmdPath {
    $winmd = Get-ChildItem -Path 'C:\Program Files (x86)\Windows Kits\10\UnionMetadata' -Filter 'Windows.winmd' -Recurse -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notmatch '\\Facade\\' } |
        Sort-Object FullName -Descending |
        Select-Object -First 1
    if (-not $winmd) {
        throw 'Windows.winmd was not found; install the Windows SDK or use a machine with WinRT metadata.'
    }
    return $winmd.FullName
}

function Get-StudifyFrameworkReference {
    param([Parameter(Mandatory = $true)][string]$Name)

    $candidates = @(
        (Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\$Name"),
        (Join-Path $env:WINDIR "Microsoft.NET\Framework\v4.0.30319\$Name")
    )
    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            return $candidate
        }
    }
    throw "Required .NET Framework reference not found: $Name"
}

function Build-StudifyWindowsMediaBridge {
    if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
        throw "Bridge source not found: $sourcePath"
    }
    if (-not (Test-Path -LiteralPath $bridgeRoot -PathType Container)) {
        New-Item -ItemType Directory -Path $bridgeRoot -Force | Out-Null
    }

    $csc = Get-StudifyCscPath
    $windowsWinmd = Get-StudifyWindowsWinmdPath
    $systemRuntime = Get-StudifyFrameworkReference -Name 'System.Runtime.dll'
    $interopWindowsRuntime = Get-StudifyFrameworkReference -Name 'System.Runtime.InteropServices.WindowsRuntime.dll'
    $runtimeWindows = Get-StudifyFrameworkReference -Name 'System.Runtime.WindowsRuntime.dll'
    $webExtensions = Get-StudifyFrameworkReference -Name 'System.Web.Extensions.dll'

    $arguments = @(
        '/nologo',
        '/target:exe',
        ('/out:"{0}"' -f $outputPath),
        ('/reference:"{0}"' -f $systemRuntime),
        ('/reference:"{0}"' -f $interopWindowsRuntime),
        ('/reference:"{0}"' -f $runtimeWindows),
        ('/reference:"{0}"' -f $webExtensions),
        ('/reference:"{0}"' -f $windowsWinmd),
        ('"{0}"' -f $sourcePath)
    )

    & $csc @arguments
    if ($LASTEXITCODE -ne 0) {
        throw "Studify Windows media bridge build failed with exit code $LASTEXITCODE."
    }
}

$needsBuild = $Rebuild -or -not (Test-Path -LiteralPath $outputPath -PathType Leaf)
if (-not $needsBuild) {
    $sourceItem = Get-Item -LiteralPath $sourcePath
    $outputItem = Get-Item -LiteralPath $outputPath
    $needsBuild = $sourceItem.LastWriteTimeUtc -gt $outputItem.LastWriteTimeUtc
}
if ($needsBuild) {
    Build-StudifyWindowsMediaBridge
}

& $outputPath --host $HostName --port $Port
