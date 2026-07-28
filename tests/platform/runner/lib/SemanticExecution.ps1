function Install-SemanticRuntime {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$PlatformRoot
    )

    $runtimePath = Join-Path $PlatformRoot 'core\semantic-runtime.js'
    $runtimeModuleRoot = Join-Path $PlatformRoot 'core\semantic'
    $registryPath = Join-Path $PlatformRoot 'core\spotify-component-registry.json'
    if (-not (Test-Path -LiteralPath $runtimePath -PathType Leaf)) {
        throw "Semantic runtime not found: $runtimePath"
    }
    if (-not (Test-Path -LiteralPath $registryPath -PathType Leaf)) {
        throw "Component registry not found: $registryPath"
    }

    $registrySource = Get-Content -LiteralPath $registryPath -Raw -Encoding UTF8
    $registryJson = $registrySource | ConvertFrom-Json
    $registryPayload = $registryJson | ConvertTo-Json -Depth 40 -Compress
    $registryExpression = "window.__studifyComponentRegistry = $registryPayload; ({ success: true, registryVersion: window.__studifyComponentRegistry.version });"
    Invoke-CdpEvaluate -Session $Session -Expression $registryExpression -TimeoutMs 10000 | Out-Null

    $runtimeModules = @(Get-ChildItem -LiteralPath $runtimeModuleRoot -Filter '*.js' -File -ErrorAction SilentlyContinue |
        Sort-Object -Property Name |
        Select-Object -ExpandProperty FullName)
    $runtimeModuleSource = (($runtimeModules | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | ForEach-Object {
        Get-Content -LiteralPath $_ -Raw -Encoding UTF8
    }) -join [Environment]::NewLine)
    $runtimeSource = $runtimeModuleSource + [Environment]::NewLine + (Get-Content -LiteralPath $runtimePath -Raw -Encoding UTF8)
    $installed = Invoke-CdpEvaluate -Session $Session -Expression $runtimeSource -TimeoutMs 15000
    $result = Convert-StepResult -Raw $installed
    if (-not $result -or $result.success -ne $true) {
        throw "Failed to install semantic runtime: $installed"
    }
    return $result
}

function Get-StepPayload {
    param(
        [Parameter(Mandatory = $true)] $Step,
        [Parameter(Mandatory = $true)] [hashtable]$FlowState
    )

    $payload = [ordered]@{}
    foreach ($property in $Step.PSObject.Properties) {
        if (@('type', 'action', 'assert', 'name', 'timeoutMs', 'intervalMs') -contains $property.Name) {
            continue
        }

        $value = $property.Value
        if ($value -is [string]) {
            $match = [regex]::Match($value, '^\{\{([^}]+)\}\}$')
            if ($match.Success -and $FlowState.ContainsKey($match.Groups[1].Value)) {
                $value = $FlowState[$match.Groups[1].Value]
            }
        }

        $payload[$property.Name] = $value
    }

    return $payload
}

function Invoke-SemanticAction {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$ActionName,
        [hashtable]$Payload = @{}
    )

    $actionJson = $ActionName | ConvertTo-Json -Compress
    $payloadJson = $Payload | ConvertTo-Json -Depth 20 -Compress
    $expression = @"
(() => {
  if (!window.__studifySemanticRuntime) {
    return JSON.stringify({ success: false, reason: 'Semantic runtime is not installed' });
  }
  return Promise.resolve(window.__studifySemanticRuntime.action($actionJson, $payloadJson))
    .then((result) => JSON.stringify(result));
})();
"@
    $raw = Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs 10000
    return Convert-StepResult -Raw $raw
}

function Invoke-SemanticAssert {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$PlatformRoot,
        [Parameter(Mandatory = $true)] [string]$AssertName,
        [hashtable]$Payload = @{},
        [int]$TimeoutMs = 10000,
        [int]$IntervalMs = 250
    )

    $assertJson = $AssertName | ConvertTo-Json -Compress
    $payloadJson = $Payload | ConvertTo-Json -Depth 20 -Compress
    $expression = @"
(() => {
  if (!window.__studifySemanticRuntime) {
    return JSON.stringify({ pass: false, assertion: $assertJson, expected: 'Semantic runtime is not installed' });
  }
  return JSON.stringify(window.__studifySemanticRuntime.assert($assertJson, $payloadJson));
})();
"@

    $deadline = (Get-Date).AddMilliseconds($TimeoutMs)
    do {
        $raw = Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs ([Math]::Max(2000, [int]($TimeoutMs * 0.2)))
        $state = Convert-StepResult -Raw $raw
        $passed = $false
        if (($null -ne $state) -and ($state.PSObject.Properties.Name -contains 'pass')) {
            $passed = [System.Convert]::ToBoolean($state.pass)
        }
        if ($passed) {
            return $state
        }
        if ($state -and
            ($state.PSObject.Properties.Name -contains 'terminalFailure') -and
            [System.Convert]::ToBoolean($state.terminalFailure)) {
            return $state
        }
        if ($state -and $state.expected -eq 'Semantic runtime is not installed') {
            try {
                Install-SemanticRuntime -Session $Session -PlatformRoot $PlatformRoot | Out-Null
            }
            catch {
            }
        }
        Start-Sleep -Milliseconds $IntervalMs
    } while ((Get-Date) -lt $deadline)

    if ($state) {
        $state | Add-Member -NotePropertyName timeout -NotePropertyValue "Condition timeout after ${TimeoutMs}ms" -Force
        return $state
    }
    return @{ pass = $false; assertion = $AssertName; expected = "Condition timeout after ${TimeoutMs}ms" }
}

function Add-FlowStepResult {
    param(
        [Parameter(Mandatory = $true)] $Summary,
        [Parameter(Mandatory = $true)] [string]$Type,
        [Parameter(Mandatory = $true)] $Result
    )

    $Summary.steps += [ordered]@{
        type = $Type
        status = 'ok'
        name = $Type
        result = $Result
    }
}

function Export-StudifyDownloadCache {
    param(
        [Parameter(Mandatory = $true)]
        [object]$Session,
        [Parameter(Mandatory = $true)]
        [string]$OutputPath,
        [string[]]$RequiredPlaylists = @()
    )

    $expression = @'
(() => {
  const key = 'studify.playlistDownloadCache.v1';
  const raw = window.localStorage && window.localStorage.getItem(key);
  if (!raw) {
    return { success: false, reason: 'missing-cache', key };
  }
  try {
    const cache = JSON.parse(raw);
    const playlists = cache && cache.playlists ? cache.playlists : {};
    const songs = cache && cache.songs ? cache.songs : {};
    const downloads = cache && cache.downloads ? cache.downloads : {};
    return {
      success: true,
      key,
      cache,
      playlistNames: Object.keys(playlists).map((playlistKey) => String(playlists[playlistKey]?.name || '')),
      playlistCount: Object.keys(playlists).length,
      songCount: Object.keys(songs).length,
      downloadCount: Object.keys(downloads).length
    };
  }
  catch (error) {
    return { success: false, reason: 'parse-failed', message: String(error && error.message || error), key };
  }
})()
'@

    $result = Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs 8000
    if (-not $result -or $result.success -ne $true) {
        $details = try { $result | ConvertTo-Json -Depth 20 -Compress } catch { [string]$result }
        throw "Unable to export Studify download cache. $details"
    }

    $cache = $result.cache
    if (-not $cache -or $cache.schemaVersion -ne 3) {
        throw "Studify download cache export requires schemaVersion 3."
    }

    $names = @($result.playlistNames | ForEach-Object { ([string]$_).Trim().ToLowerInvariant() })
    foreach ($required in @($RequiredPlaylists)) {
        $wanted = ([string]$required).Trim().ToLowerInvariant()
        if ($wanted -and ($names -notcontains $wanted)) {
            throw "Studify download cache export is missing required playlist: $required"
        }
    }

    $resolvedOutput = if ([System.IO.Path]::IsPathRooted($OutputPath)) {
        [System.IO.Path]::GetFullPath($OutputPath)
    }
    else {
        [System.IO.Path]::GetFullPath((Join-Path (Get-Location) $OutputPath))
    }

    $existing = $null
    if (Test-Path -LiteralPath $resolvedOutput -PathType Leaf) {
        $existingRaw = Get-Content -LiteralPath $resolvedOutput -Raw -Encoding UTF8
        if (-not [string]::IsNullOrWhiteSpace($existingRaw)) {
            $existing = $existingRaw | ConvertFrom-Json
        }
    }

    if ($existing -and $existing.PSObject.Properties['localMediaIndex'] -and -not $cache.PSObject.Properties['localMediaIndex']) {
        $cache | Add-Member -NotePropertyName localMediaIndex -NotePropertyValue $existing.localMediaIndex -Force
    }
    if ($existing -and $existing.PSObject.Properties['seed'] -and -not $cache.PSObject.Properties['seed']) {
        $cache | Add-Member -NotePropertyName seed -NotePropertyValue $existing.seed -Force
    }

    $cache | Add-Member -NotePropertyName exportedAt -NotePropertyValue (Get-Date).ToUniversalTime().ToString('o') -Force
    $cache | Add-Member -NotePropertyName updatedAt -NotePropertyValue (Get-Date).ToUniversalTime().ToString('o') -Force

    $outputDir = Split-Path -Parent $resolvedOutput
    if ($outputDir -and -not (Test-Path -LiteralPath $outputDir -PathType Container)) {
        New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
    }

    $cache | ConvertTo-Json -Depth 80 | Set-Content -LiteralPath $resolvedOutput -Encoding UTF8

    return [ordered]@{
        outputPath = $resolvedOutput
        playlistCount = [int]$result.playlistCount
        songCount = [int]$result.songCount
        downloadCount = [int]$result.downloadCount
        playlistNames = @($result.playlistNames)
    }
}

function Wait-FlowRuntimeReady {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [string]$RuntimeMode
    )

    $runtimeMode = if ($RuntimeMode) { [string]$RuntimeMode } else { 'unknown' }
    $condition = if ($runtimeMode -eq 'online') {
@'
(() => {
  if (typeof document === 'undefined' || !document.body || document.readyState === 'loading') return false;
  const bodyText = String(document.body.innerText || '').replace(/\s+/g, ' ').trim();
  if (/something went wrong/i.test(bodyText) && /reload page/i.test(bodyText)) return false;
  const root = document.querySelector('#main, [data-testid="root"], [data-testid="global-nav-bar"], [data-testid="now-playing-bar"], .Root, main');
  const interactive = document.querySelectorAll('button, [role="button"], a, [role="link"], input').length;
  const spicetifyReady = typeof window.Spicetify === 'object' || typeof window.__SPOTIFY_DESKTOP === 'object';
  const visible = (node) => {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
    return !style || (style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0');
  };
  const shellVisible = Boolean(
    visible(document.querySelector('[data-testid="Root__nav-bar"], [data-testid="left-sidebar"], #Desktop_LeftSidebar_Id')) ||
    visible(document.querySelector('[data-testid="now-playing-bar"], .Root__now-playing-bar, footer')) ||
    visible(document.querySelector('[data-testid="global-nav-bar"], header')) ||
    visible(document.querySelector('[data-testid="tracklist-row"], [role="row"][aria-rowindex]'))
  );
  return Boolean(root && interactive >= 3 && bodyText.length >= 20 && spicetifyReady && shellVisible);
})()
'@
    }
    else {
@'
Boolean(typeof document !== 'undefined' && document.body && document.readyState !== 'loading')
'@
    }

    $state = Invoke-FlowCondition -Session $Session -Condition $condition -TimeoutMs 20000 -IntervalMs 300 -FlowState @{}
    if ((!$state -or -not $state.pass) -and $runtimeMode -eq 'online') {
        Invoke-Cdp -Session $Session -Method 'Page.reload' -ParamsJson '{"ignoreCache":false}' -TimeoutMs 10000 | Out-Null
        Start-Sleep -Milliseconds 750
        $state = Invoke-FlowCondition -Session $Session -Condition $condition -TimeoutMs 45000 -IntervalMs 300 -FlowState @{}
    }
    if (-not $state -or -not $state.pass) {
        throw "Flow preflight timeout waiting for app readiness. Runtime mode: $runtimeMode. Condition: $condition"
    }

    if ($runtimeMode -eq 'online') {
        Start-Sleep -Milliseconds 1500
        $state = Invoke-FlowCondition -Session $Session -Condition $condition -TimeoutMs 15000 -IntervalMs 300 -FlowState @{}
        if (-not $state -or -not $state.pass) {
            throw "Flow preflight lost app readiness during the stability window. Runtime mode: $runtimeMode."
        }
    }
}
