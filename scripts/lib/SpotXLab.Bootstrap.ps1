$spotxLabScriptsRoot = Split-Path -Parent $PSScriptRoot
$repoRoot = Split-Path -Parent $spotxLabScriptsRoot
$labRoot = Join-Path $repoRoot 'labs\spotx-lab'
$workspaceRoot = Join-Path $labRoot 'workspace'
$workspaceProfile = Join-Path $workspaceRoot $Profile
$workspaceSpotify = Join-Path $workspaceProfile 'spotify'
$workspaceLocalAppData = Join-Path $workspaceProfile 'localappdata'
$workspaceLocalSpotify = Join-Path $workspaceLocalAppData 'Spotify'
$workspaceBrowserData = Join-Path $workspaceLocalSpotify 'BrowserUserData'
$readyFlag = Join-Path $workspaceProfile '.spotxlab.ready'
$offlineFixturePath = Join-Path $workspaceProfile 'offline-fixtures.json'
$offlineHelperFingerprintPath = Join-Path $workspaceProfile '.spotxlab.offline-helper.fingerprint'
$studifyProfileStateRoot = Join-Path (Join-Path $labRoot 'state') $Profile
$studifyDownloadCacheRoot = Join-Path $studifyProfileStateRoot 'studify-download-cache'
$legacyStudifyDownloadCacheRoot = Join-Path $workspaceProfile 'studify-download-cache'
if (-not (Test-Path -LiteralPath $studifyDownloadCacheRoot -PathType Container)) {
    New-Item -ItemType Directory -Path $studifyProfileStateRoot -Force | Out-Null
    if (Test-Path -LiteralPath $legacyStudifyDownloadCacheRoot -PathType Container) {
        Copy-Item -LiteralPath $legacyStudifyDownloadCacheRoot -Destination $studifyDownloadCacheRoot -Recurse -Force
    }
    else {
        New-Item -ItemType Directory -Path $studifyDownloadCacheRoot -Force | Out-Null
    }
}
$safeServiceProfile = $Profile -replace '[^A-Za-z0-9_.-]', '_'
$studifyServiceStateRoot = Join-Path $env:LOCALAPPDATA 'Studify\SpotXLab\services'
$studifyServiceStateDir = Join-Path $studifyServiceStateRoot $safeServiceProfile
$studifyServiceLogDir = Join-Path $studifyServiceStateDir 'logs'
$studifyLocalDownloadsPath = if ($LocalMediaRoot) {
    [System.IO.Path]::GetFullPath($LocalMediaRoot)
}
else {
    Join-Path ([Environment]::GetFolderPath('Desktop')) 'Spotify'
}
$studifyLocalMediaPort = 43879
$downloadHandlePort = 8000
$downloadHandleHost = '::1'
$studifySoulseekBinaryPath = [string]$env:STUDIFY_SLDL_BIN
if (-not $studifySoulseekBinaryPath) {
    $bundledSoulseekBinary = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'Downloads\sldl_win-x86_self-contained\sldl.exe'
    if (Test-Path -LiteralPath $bundledSoulseekBinary -PathType Leaf) {
        $studifySoulseekBinaryPath = $bundledSoulseekBinary
    }
}

$moduleNames = @(
    'SpotXLab.Workspace.ps1',
    'SpotXLab.Process.ps1',
    'SpotXLab.RuntimeConfig.ps1',
    'SpotXLab.PatchAdapter.ps1',
    'SpotXLab.Archive.ps1',
    'SpotXLab.HelperInjection.ps1',
    'SpotXLab.Readiness.ps1'
)
foreach ($moduleName in $moduleNames) {
    $modulePath = Join-Path $PSScriptRoot $moduleName
    if (-not (Test-Path -LiteralPath $modulePath -PathType Leaf)) {
        throw "Launcher module not found: $modulePath"
    }
    . $modulePath
}
