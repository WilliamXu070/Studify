function Stop-LabSpotifyProcesses {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WorkspacePath
    )

    try {
        $resolvedWorkspace = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $WorkspacePath).Path).TrimEnd('\')
    }
    catch {
        return
    }

    $processes = Get-CimInstance Win32_Process -Filter "Name = 'Spotify.exe'" | Where-Object {
        $_.ExecutablePath -and $_.ExecutablePath.StartsWith($resolvedWorkspace, [System.StringComparison]::OrdinalIgnoreCase)
    }

    foreach ($process in @($processes)) {
        Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
    }
}

function Stop-StudifyLabWorkspaceServices {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WorkspacePath,
        [string]$ServiceStatePath = ''
    )

    if (-not $ServiceStatePath) {
        $stateVariable = Get-Variable -Name 'studifyServiceStateDir' -ErrorAction SilentlyContinue
        if ($stateVariable) {
            $ServiceStatePath = [string]$stateVariable.Value
        }
    }

    if ($ServiceStatePath -and (Test-Path -LiteralPath $ServiceStatePath -PathType Container)) {
        foreach ($pidFile in @(Get-ChildItem -LiteralPath $ServiceStatePath -Filter '*.pid' -File -ErrorAction SilentlyContinue)) {
            $serviceProcessId = 0
            [void][int]::TryParse((Get-Content -LiteralPath $pidFile.FullName -Raw -ErrorAction SilentlyContinue).Trim(), [ref]$serviceProcessId)
            if ($serviceProcessId -gt 0) {
                Stop-Process -Id $serviceProcessId -Force -ErrorAction SilentlyContinue
            }
            Remove-Item -LiteralPath $pidFile.FullName -Force -ErrorAction SilentlyContinue
        }
    }

    $legacyServicePath = Join-Path $WorkspacePath '_services'
    if (Test-Path -LiteralPath $legacyServicePath -PathType Container) {
        foreach ($port in @(43879, 8000)) {
            $listeners = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
            foreach ($listener in @($listeners)) {
                if ($listener.OwningProcess -gt 0) {
                    Stop-Process -Id $listener.OwningProcess -Force -ErrorAction SilentlyContinue
                }
            }
        }
    }
    Start-Sleep -Milliseconds 500
}

function Set-SpotXLabPreference {
    param(
        [Parameter(Mandatory = $true)]
        [string]$PrefsPath,
        [Parameter(Mandatory = $true)]
        [string]$Name,
        [Parameter(Mandatory = $true)]
        [string]$Value
    )

    $line = "$Name=$Value"
    if (-not (Test-Path -LiteralPath $PrefsPath -PathType Leaf)) {
        Set-Content -LiteralPath $PrefsPath -Value $line -Encoding UTF8
        return
    }

    $lines = [System.Collections.Generic.List[string]]::new()
    $lines.AddRange([string[]](Get-Content -LiteralPath $PrefsPath -Encoding UTF8))
    $updated = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match ("^{0}=" -f [regex]::Escape($Name))) {
            $lines[$i] = $line
            $updated = $true
        }
    }
    if (-not $updated) {
        $lines.Add($line)
    }
    [System.IO.File]::WriteAllLines($PrefsPath, $lines, [System.Text.UTF8Encoding]::new($false))
}

function Get-SpotXLabPrefsPaths {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SpotifyPath
    )

    $paths = [System.Collections.Generic.List[string]]::new()
    $rootPrefs = Join-Path $SpotifyPath 'prefs'
    $paths.Add($rootPrefs)

    $usersPath = Join-Path $SpotifyPath 'Users'
    if (Test-Path -LiteralPath $usersPath -PathType Container) {
        $userPrefs = Get-ChildItem -LiteralPath $usersPath -Filter 'prefs' -Recurse -File -ErrorAction SilentlyContinue
        foreach ($prefs in @($userPrefs)) {
            if (-not $paths.Contains($prefs.FullName)) {
                $paths.Add($prefs.FullName)
            }
        }
    }

    return @($paths)
}

function Enable-SpotXLabClientOffline {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SpotifyPath
    )

    if (-not (Test-Path -LiteralPath $SpotifyPath -PathType Container)) {
        return
    }

    $storagePath = Join-Path $SpotifyPath 'Storage'
    if (-not (Test-Path -LiteralPath $storagePath -PathType Container)) {
        New-Item -ItemType Directory -Path $storagePath -Force | Out-Null
    }

    foreach ($prefsPath in @(Get-SpotXLabPrefsPaths -SpotifyPath $SpotifyPath)) {
        Set-SpotXLabPreference -PrefsPath $prefsPath -Name 'app.offline-mode' -Value 'true'
        Set-SpotXLabPreference -PrefsPath $prefsPath -Name 'network.proxy.mode' -Value '0'
        Set-SpotXLabPreference -PrefsPath $prefsPath -Name 'storage.last-location' -Value ('"{0}"' -f ($storagePath -replace '\\', '\\'))
    }
}

function Disable-SpotXLabClientOffline {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SpotifyPath
    )

    if (-not (Test-Path -LiteralPath $SpotifyPath -PathType Container)) {
        return
    }

    foreach ($prefsPath in @(Get-SpotXLabPrefsPaths -SpotifyPath $SpotifyPath)) {
        Set-SpotXLabPreference -PrefsPath $prefsPath -Name 'app.offline-mode' -Value 'false'
        Set-SpotXLabPreference -PrefsPath $prefsPath -Name 'network.proxy.mode' -Value '0'
    }
}

function Initialize-SpotXLabLocalAppData {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WorkspaceLocalSpotifyPath
    )

    if (Test-Path -LiteralPath $WorkspaceLocalSpotifyPath -PathType Container) {
        return
    }

    $sourceLocalSpotify = Join-Path $env:LOCALAPPDATA 'Spotify'
    if (-not (Test-Path -LiteralPath $sourceLocalSpotify -PathType Container)) {
        return
    }

    $destinationParent = Split-Path -Parent $WorkspaceLocalSpotifyPath
    if (-not (Test-Path -LiteralPath $destinationParent -PathType Container)) {
        New-Item -ItemType Directory -Path $destinationParent -Force | Out-Null
    }

    Write-Host "Seeding lab LocalAppData from: $sourceLocalSpotify"
    Copy-Item -Path $sourceLocalSpotify -Destination $destinationParent -Recurse -Force -ErrorAction SilentlyContinue
}

function Remove-SpotXLabRuntimeCachePath {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WorkspaceLocalSpotifyPath,
        [Parameter(Mandatory = $true)]
        [string]$RelativePath
    )

    if (-not (Test-Path -LiteralPath $WorkspaceLocalSpotifyPath -PathType Container)) {
        return
    }

    $root = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $WorkspaceLocalSpotifyPath).Path).TrimEnd('\')
    $target = [System.IO.Path]::GetFullPath((Join-Path $root $RelativePath))
    if (-not $target.StartsWith($root + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to remove cache path outside lab Spotify profile: $target"
    }
    if (Test-Path -LiteralPath $target -PathType Container) {
        Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Clear-SpotXLabRuntimeCaches {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WorkspaceLocalSpotifyPath,
        [bool]$PreserveBrowserUserData = $false
    )

    $cachePaths = @(
        'Data',
        'BrowserMetrics',
        'Default\Cache',
        'Default\Code Cache',
        'Default\GPUCache',
        'Default\Service Worker\CacheStorage',
        'Default\Service Worker\ScriptCache',
        'GrShaderCache',
        'ShaderCache'
    )
    if (-not $PreserveBrowserUserData) {
        $cachePaths += 'BrowserUserData'
    }

    foreach ($cachePath in $cachePaths) {
        Remove-SpotXLabRuntimeCachePath -WorkspaceLocalSpotifyPath $WorkspaceLocalSpotifyPath -RelativePath $cachePath
    }
}

function Initialize-SpotXLabWorkspace {
    param(
        [Parameter(Mandatory = $true)]
        [string]$RepoRoot,
        [Parameter(Mandatory = $true)]
        [string]$LabRoot,
        [Parameter(Mandatory = $true)]
        [string]$Profile,
        [Parameter(Mandatory = $true)]
        [string]$SpotifySourcePath,
        [Parameter(Mandatory = $true)]
        [string]$WorkspaceRoot,
        [bool]$ForceRecreate = $false
    )

    $profilePath = Join-Path $LabRoot "profiles\\$Profile.json"
    if (-not (Test-Path -LiteralPath $profilePath -PathType Leaf)) {
        throw "Profile not found: $profilePath"
    }
    if (-not (Test-Path -LiteralPath $SpotifySourcePath -PathType Container)) {
        throw "Spotify source path does not exist: $SpotifySourcePath"
    }

    $profileData = Get-Content -LiteralPath $profilePath -Raw -Encoding UTF8 | ConvertFrom-Json
    $instanceRoot = Join-Path $WorkspaceRoot $Profile
    $instanceSpotify = Join-Path $instanceRoot 'spotify'
    $instanceLocalAppData = Join-Path $instanceRoot 'localappdata'
    $instanceLocalSpotify = Join-Path $instanceLocalAppData 'Spotify'
    $instanceBrowserData = Join-Path $instanceLocalSpotify 'BrowserUserData'
    $fixturePath = Join-Path $instanceRoot 'offline-fixtures.json'

    if ($ForceRecreate -and (Test-Path -LiteralPath $instanceRoot -PathType Container)) {
        $resolvedWorkspaceRoot = [System.IO.Path]::GetFullPath($WorkspaceRoot).TrimEnd('\')
        $resolvedInstanceRoot = [System.IO.Path]::GetFullPath($instanceRoot).TrimEnd('\')
        if (-not $resolvedInstanceRoot.StartsWith($resolvedWorkspaceRoot + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "Refusing to recreate workspace outside lab root: $resolvedInstanceRoot"
        }
        Stop-LabSpotifyProcesses -WorkspacePath $instanceSpotify
        Stop-StudifyLabWorkspaceServices -WorkspacePath $resolvedInstanceRoot
        $legacyServicePath = Join-Path $resolvedInstanceRoot '_services'
        if (Test-Path -LiteralPath $legacyServicePath -PathType Container) {
            foreach ($workspaceItem in @(Get-ChildItem -LiteralPath $resolvedInstanceRoot -Force -ErrorAction SilentlyContinue)) {
                if ($workspaceItem.FullName.Equals($legacyServicePath, [System.StringComparison]::OrdinalIgnoreCase)) {
                    continue
                }
                Remove-Item -LiteralPath $workspaceItem.FullName -Recurse -Force
            }
            try {
                Remove-Item -LiteralPath $legacyServicePath -Recurse -Force -ErrorAction Stop
            }
            catch {
                Write-Warning "Preserving locked legacy service logs during workspace recreation: $legacyServicePath"
            }
        }
        else {
            Remove-Item -LiteralPath $resolvedInstanceRoot -Recurse -Force
        }
    }

    if (-not (Test-Path -LiteralPath $instanceRoot -PathType Container)) {
        New-Item -ItemType Directory -Path $instanceRoot -Force | Out-Null
    }
    if (-not (Test-Path -LiteralPath $instanceSpotify -PathType Container)) {
        New-Item -ItemType Directory -Path $instanceSpotify -Force | Out-Null
        Copy-Item -Path (Join-Path $SpotifySourcePath '*') -Destination $instanceSpotify -Recurse -Force
    }
    if (-not (Test-Path -LiteralPath $fixturePath -PathType Leaf)) {
        $defaultFixture = Join-Path $LabRoot 'fixtures\\offline-fixtures.default.json'
        if (Test-Path -LiteralPath $defaultFixture -PathType Leaf) {
            Copy-Item -LiteralPath $defaultFixture -Destination $fixturePath -Force
        }
        else {
            [System.IO.File]::WriteAllText($fixturePath, '{"enabled":false,"tracks":[]}' + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
        }
    }

    return [pscustomobject]@{
        ProfileData        = $profileData
        ProfilePath        = $profilePath
        WorkspaceRoot      = $WorkspaceRoot
        WorkspaceProfile   = $instanceRoot
        SpotifyPath        = $instanceSpotify
        LocalAppDataPath   = $instanceLocalAppData
        LocalSpotifyPath   = $instanceLocalSpotify
        BrowserDataPath    = $instanceBrowserData
        FixturePath        = $fixturePath
        ReadyFlagPath      = (Join-Path $instanceRoot '.spotxlab.ready')
        PatchPath          = (Join-Path $instanceRoot 'patches\\patches.json')
        AdapterRoot        = (Join-Path $instanceRoot 'spotx-adapter')
    }
}
