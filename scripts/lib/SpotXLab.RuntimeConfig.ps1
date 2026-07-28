function Set-SpotXLabFixtureProbeMode {
    param(
        [Parameter(Mandatory = $true)]
        [string]$FixturePath,
        [Parameter(Mandatory = $true)]
        [bool]$Enabled
    )

    $fixtureDir = Split-Path -Parent $FixturePath
    if (-not (Test-Path -LiteralPath $fixtureDir -PathType Container)) {
        New-Item -ItemType Directory -Path $fixtureDir -Force | Out-Null
    }

    if (Test-Path -LiteralPath $FixturePath -PathType Leaf) {
        $fixture = Get-Content -LiteralPath $FixturePath -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    else {
        $fixture = [pscustomobject]@{
            enabled = $false
            forceOffline = $true
            showMarkers = $false
            tracks = @()
        }
    }

    $properties = [ordered]@{}
    foreach ($property in $fixture.PSObject.Properties) {
        if ($property.Name -ne 'probe') {
            $properties[$property.Name] = $property.Value
        }
    }
    $properties['probe'] = $Enabled

    $json = ([pscustomobject]$properties) | ConvertTo-Json -Depth 20
    [System.IO.File]::WriteAllText($FixturePath, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
}

function Set-SpotXLabRuntimeConfiguration {
    param(
        [Parameter(Mandatory = $true)]
        [string]$FixturePath,
        [Parameter(Mandatory = $true)]
        [ValidateSet('online', 'offline')]
        [string]$Mode,
        [Parameter(Mandatory = $true)]
        [string]$ScriptsRoot,
        [bool]$ProbeEnabled = $false,
        [bool]$DisableOfflineHome = $false,
        [bool]$DisableOfflinePlaylists = $false,
        [bool]$ResetPlaylistCaptureCache = $false,
        [string]$DownloadCacheRoot = '',
        [string]$LocalMediaRoot = '',
        [ValidateSet('prepared', 'managed')]
        [string]$SoulseekBootstrapMode = 'prepared',
        [ValidateRange(0, 500)]
        [int]$DownloadLimit = 0
    )

    Set-SpotXLabFixtureProbeMode -FixturePath $FixturePath -Enabled $ProbeEnabled
    Write-Host ("Offline fixture probe mode: " + ($(if ($ProbeEnabled) { 'enabled' } else { 'disabled' })))

    $runtimeConfigScript = Join-Path $ScriptsRoot 'Set-StudifyRuntimeConfig.ps1'
    if (-not (Test-Path -LiteralPath $runtimeConfigScript -PathType Leaf)) {
        return
    }

    & $runtimeConfigScript -FixturePath $FixturePath -Mode $Mode -ProbeEnabled $ProbeEnabled -DisableOfflineHome:$DisableOfflineHome -DisableOfflinePlaylists:$DisableOfflinePlaylists -ResetPlaylistCaptureCache:$ResetPlaylistCaptureCache -DownloadCacheRoot $DownloadCacheRoot -LocalMediaRoot $LocalMediaRoot -SoulseekBootstrapMode $SoulseekBootstrapMode -DownloadLimit $DownloadLimit

    Write-Host "Studify runtime config: $Mode"
    if ($ResetPlaylistCaptureCache) {
        Write-Host "Studify playlist capture cache reset requested for this launch."
    }
}
