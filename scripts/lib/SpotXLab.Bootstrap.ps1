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
$studifyDownloadCacheRoot = Join-Path $workspaceProfile 'studify-download-cache'
$studifyServiceLogDir = Join-Path $workspaceProfile '_services'
$studifyLocalDownloadsPath = if ($LocalMediaRoot) {
    [System.IO.Path]::GetFullPath($LocalMediaRoot)
}
else {
    Join-Path ([Environment]::GetFolderPath('Desktop')) 'Spotify'
}
$studifyLocalMediaPort = 43879
$downloadHandlePort = 8000
$downloadHandleHost = '::1'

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
