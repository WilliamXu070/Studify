param(
    [string]$Profile = 'default',
    [int]$RemoteDebugPort = 9223,
    [string]$SpotifySourcePath = (Join-Path $env:APPDATA 'Spotify'),
    [switch]$Online,
    [switch]$OfflineMode,
    [int]$StartupTimeoutSeconds = 90,
    [int]$DurationSeconds = 0,
    [string]$ArtifactsDir = (Join-Path (Get-Location) 'tests/platform/artifacts/recordings'),
    [string]$FlowOutputName = '',
    [string]$FlowName = 'Manual UI recording',
    [string]$RepoRoot = (Split-Path -Path (Get-Location) -Parent),
    [switch]$NoStopSession
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $RepoRoot -PathType Container)) {
    $RepoRoot = (Resolve-Path -LiteralPath (Split-Path -Path (Get-Location) -Parent)).Path
}

$scriptBasedRepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path
$orchestratorPath = Join-Path $RepoRoot 'tests\\platform\\orchestrator\\Start-TestSession.ps1'
if (-not (Test-Path -LiteralPath $orchestratorPath -PathType Leaf) -and (Test-Path -LiteralPath $scriptBasedRepoRoot -PathType Container)) {
    $scriptOrchestratorPath = Join-Path $scriptBasedRepoRoot 'tests\\platform\\orchestrator\\Start-TestSession.ps1'
    if (Test-Path -LiteralPath $scriptOrchestratorPath -PathType Leaf) {
        $RepoRoot = $scriptBasedRepoRoot
    }
}

$testsRoot = Join-Path $RepoRoot 'tests'
$startSession = Join-Path $testsRoot 'platform\orchestrator\Start-TestSession.ps1'
$stopSession = Join-Path $testsRoot 'platform\orchestrator\Stop-TestSession.ps1'

if (-not (Test-Path -LiteralPath $startSession -PathType Leaf)) {
    throw "Cannot find Start-TestSession at: $startSession"
}
if (-not (Test-Path -LiteralPath $stopSession -PathType Leaf)) {
    throw "Cannot find Stop-TestSession at: $stopSession"
}

if (-not ([System.Management.Automation.PSTypeName]'SpotXLabRecorderClient').Type) {
    Add-Type -AssemblyName System.Net.Http
    Add-Type @"
using System;
using System.Net.WebSockets;
using System.Text;
using System.Threading;

public static class SpotXLabRecorderClient {
    public static string Send(string webSocketUrl, string method, string paramsJson, int timeoutMs = 10000) {
        var start = DateTime.UtcNow;
        var delayMs = 250;
        Exception lastError = null;

        while ((DateTime.UtcNow - start).TotalMilliseconds < timeoutMs) {
            using (var socket = new ClientWebSocket()) {
                try {
                    socket.ConnectAsync(new Uri(webSocketUrl), CancellationToken.None).GetAwaiter().GetResult();

                    var payload = "{\"id\":1,\"method\":\"" + method + "\",\"params\":" + paramsJson + "}";
                    var bytes = Encoding.UTF8.GetBytes(payload);
                    socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None).GetAwaiter().GetResult();

                    var responseBuilder = new StringBuilder();
                    var commandStart = DateTime.UtcNow;
                    do {
                        var buffer = new byte[1024 * 1024];
                        var segment = new ArraySegment<byte>(buffer);
                        var receive = socket.ReceiveAsync(segment, CancellationToken.None).GetAwaiter().GetResult();
                        if (receive.MessageType == WebSocketMessageType.Close) {
                            return "";
                        }

                        responseBuilder.Append(Encoding.UTF8.GetString(buffer, 0, receive.Count));
                        if (receive.EndOfMessage) {
                            var text = responseBuilder.ToString();
                            if (text.IndexOf("\"id\":1", StringComparison.OrdinalIgnoreCase) >= 0) {
                                return text;
                            }
                            responseBuilder.Clear();
                        }
                    } while ((DateTime.UtcNow - commandStart).TotalMilliseconds < timeoutMs);
                }
                catch (Exception ex) {
                    if (!(ex is WebSocketException || ex is TimeoutException)) {
                        throw;
                    }

                    lastError = ex;
                    if ((DateTime.UtcNow - start).TotalMilliseconds >= timeoutMs) {
                        break;
                    }

                    Thread.Sleep(delayMs);
                    delayMs = Math.Min(delayMs * 2, 1000);
                }
            }
        }

        throw new InvalidOperationException("Unable to connect or read from CDP websocket.", lastError);
    }
}
"@
}

function Get-CdpTarget {
    param([int]$Port)

    $targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 5
    $pageTargets = @($targets | Where-Object { $_.type -eq 'page' -and $_.webSocketDebuggerUrl })
    $target = @($pageTargets | Where-Object {
        (($_.url -as [string]) -match 'xpui|spotify') -or (($_.title -as [string]) -match 'Spotify')
    } | Select-Object -First 1)[0]

    if (-not $target) {
        $target = @($pageTargets | Select-Object -First 1)[0]
    }

    if (-not $target) {
        throw "No Spotify DevTools page found on localhost:$Port."
    }

    return $target.webSocketDebuggerUrl
}

function Wait-CdpTarget {
    param([int]$Port, [int]$TimeoutSeconds = 90)

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        try {
            return Get-CdpTarget -Port $Port
        }
        catch {
            Start-Sleep -Milliseconds 500
        }
    } while ((Get-Date) -lt $deadline)

    throw "Timed out waiting for Spotify DevTools on localhost:$Port."
}

function New-CdpSession {
    param([string]$WebSocketUrl, [int]$RemoteDebugPort)

    return [pscustomobject]@{
        WebSocketUrl = $WebSocketUrl
        RemoteDebugPort = $RemoteDebugPort
        Hooks = @()
    }
}

function Invoke-Cdp {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$Method,
        [Parameter(Mandatory = $true)] [string]$ParamsJson,
        [int]$TimeoutMs = 10000
    )

    $Session.Hooks += [pscustomobject]@{
        direction = 'out'
        method = $Method
        paramsJson = $ParamsJson
        at = (Get-Date).ToString('o')
    }

    $raw = [SpotXLabRecorderClient]::Send($Session.WebSocketUrl, $Method, $ParamsJson, $TimeoutMs)
    if (-not $raw) {
        throw "CDP timeout waiting for ${Method}"
    }

    $Session.Hooks += [pscustomobject]@{
        direction = 'in'
        raw = $raw
        at = (Get-Date).ToString('o')
    }

    $json = $raw | ConvertFrom-Json
    if ($json.error) {
        throw "CDP error for ${Method}: $($json.error.message)"
    }

    return $json.result
}

function Convert-StepResult {
    param($Raw)

    if ($null -eq $Raw) {
        return $null
    }

    if ($Raw -is [string]) {
        try {
            return $Raw | ConvertFrom-Json -ErrorAction Stop
        }
        catch {
            return $Raw
        }
    }

    return $Raw
}

function Invoke-CdpEvaluate {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$Expression,
        [int]$TimeoutMs = 10000
    )

    $params = @{
        expression = $Expression
        returnByValue = $true
        awaitPromise = $true
        userGesture = $true
    } | ConvertTo-Json -Depth 20 -Compress

    $result = Invoke-Cdp -Session $Session -Method 'Runtime.evaluate' -ParamsJson $params -TimeoutMs $TimeoutMs
    if ($null -eq $result -or -not $result.PSObject.Properties.Name.Contains('result')) {
        return $null
    }

    if ($result.result.objectId) {
        return $null
    }

    return $result.result.value
}

function Save-CdpScreenshot {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$FilePath
    )

    $params = @{ format = 'png'; fromSurface = $true } | ConvertTo-Json -Depth 5 -Compress
    $result = Invoke-Cdp -Session $Session -Method 'Page.captureScreenshot' -ParamsJson $params -TimeoutMs 15000
    if ($result -and $result.data) {
        [System.IO.File]::WriteAllBytes($FilePath, [Convert]::FromBase64String($result.data))
    }
}

function Save-CdpSnapshot {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$FilePath
    )

    $expression = @'
(() => {
  const bodyText = (document.body && document.body.innerText) ? document.body.innerText : '';
  const actions = Array.from(document.querySelectorAll('button, [role="button"], a, input, [data-testid]'));
  return {
    capturedAt: new Date().toISOString(),
    title: document.title,
    readyState: document.readyState,
    interactiveNodes: actions.length,
    bodyTextPreview: String(bodyText).replace(/\s+/g, ' ').trim().slice(0, 2500)
  };
})();
'@

    $snapshot = Invoke-CdpEvaluate -Session $Session -Expression $expression
    $snapshot | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $FilePath -Encoding UTF8
}

function Test-StopShortcut {
    if (-not [Console]::KeyAvailable) {
        return $false
    }

    $key = [Console]::ReadKey($true)
    return ($key.Key -eq 'K') -and (($key.Modifiers -band [ConsoleModifiers]::Control) -ne 0)
}

$runId = Get-Date -Format 'yyyyMMdd_HHmmss'
$artifactsBase = if (Test-Path -LiteralPath $ArtifactsDir -PathType Container) { (Resolve-Path -LiteralPath $ArtifactsDir).Path } else { (Resolve-Path -LiteralPath (Split-Path -Path $ArtifactsDir -Parent)).Path }
$artifactsDir = Join-Path $artifactsBase $runId
New-Item -ItemType Directory -Path $artifactsDir -Force | Out-Null

$sessionFile = Join-Path $artifactsDir 'session.json'
$flowDir = Join-Path $testsRoot 'platform\recordings'

Write-Host "Starting SpotX lab session for recording..."
& $startSession `
    -Profile $Profile `
    -SpotifySourcePath $SpotifySourcePath `
    -RemoteDebugPort $RemoteDebugPort `
    -StartupTimeoutSeconds $StartupTimeoutSeconds `
    -Online:$Online `
    -OfflineMode:$OfflineMode `
    -Probe `
    -OutputPath $sessionFile `
    -RepoRoot $RepoRoot

$session = Get-Content -LiteralPath $sessionFile -Raw -Encoding UTF8 | ConvertFrom-Json
$webSocketUrl = Wait-CdpTarget -Port $RemoteDebugPort -TimeoutSeconds $StartupTimeoutSeconds
$cdpSession = New-CdpSession -WebSocketUrl $webSocketUrl -RemoteDebugPort $RemoteDebugPort

try {
    Invoke-Cdp -Session $cdpSession -Method 'Runtime.enable' -ParamsJson '{}' | Out-Null
    Invoke-Cdp -Session $cdpSession -Method 'Network.enable' -ParamsJson '{}' | Out-Null
    Invoke-Cdp -Session $cdpSession -Method 'Log.enable' -ParamsJson '{}' | Out-Null
    Invoke-Cdp -Session $cdpSession -Method 'Page.enable' -ParamsJson '{}' | Out-Null

    Save-CdpScreenshot -Session $cdpSession -FilePath (Join-Path $artifactsDir 'screenshot-before.png')
    Save-CdpSnapshot -Session $cdpSession -FilePath (Join-Path $artifactsDir 'snapshot-before.json')

    $installExpression = @'
(() => {
  if (window.__spotxLabRecordListener && window.__spotxLabRecordListener.active) {
    return { status: 'already-running', sessionId: window.__spotxLabRecordListener.sessionId };
  }

  const MAX_EVENTS = 3000;
  const events = [];
  const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();

  const collectSelectors = (target) => {
    const selectors = [];
    const push = (value) => {
      if (!value) {
        return;
      }
      const next = String(value).trim();
      if (!next) {
        return;
      }
      if (selectors.indexOf(next) < 0) {
        selectors.push(next);
      }
    };

    if (target.id) {
      push('#' + target.id);
    }

    const testId = target.getAttribute ? target.getAttribute('data-testid') : '';
    const ariaLabel = target.getAttribute ? target.getAttribute('aria-label') : '';
    const role = target.getAttribute ? target.getAttribute('role') : '';

    if (testId) {
      push('[data-testid="' + testId.replace(/"/g, '\\"') + '"]');
    }
    if (ariaLabel) {
      push('[aria-label="' + ariaLabel.replace(/"/g, '\\"') + '"]');
    }
    if (role) {
      push('[role="' + role.replace(/"/g, '\\"') + '"]');
    }

    const seededTrack = target.getAttribute ? target.getAttribute('data-spotx-lab-seeded-track') : '';
    if (seededTrack) {
      push('[data-spotx-lab-seeded-track="' + seededTrack.replace(/"/g, '\\"') + '"]');
    }

    if (!selectors.length && target.tagName) {
      const className = String(target.className || '').trim();
      const classes = className.split(/\s+/).filter(Boolean);
      if (classes.length) {
        push('.' + classes[0]);
      }
      push(target.tagName.toLowerCase());
    }

    return selectors.slice(0, 6);
  };

  const shouldRecord = (target) => {
    if (!target || !(target instanceof Element)) {
      return false;
    }
    if (target.tagName === 'HTML' || target.tagName === 'BODY') {
      return false;
    }
    if (target.closest && target.closest('.Toastify, [data-spotx-lab-ignore], [aria-hidden="true"]')) {
      return false;
    }
    return true;
  };

  const pushEvent = (event) => {
    const target = event.target;
    if (!shouldRecord(target)) {
      return;
    }

    events.unshift({
      type: event.type,
      ts: Date.now(),
      selectorCandidates: collectSelectors(target),
      tagName: target.tagName || '',
      role: target.getAttribute ? (target.getAttribute('role') || '') : '',
      ariaLabel: target.getAttribute ? (target.getAttribute('aria-label') || '') : '',
      testId: target.getAttribute ? (target.getAttribute('data-testid') || '') : '',
      text: normalize((target.textContent || target.value || '').slice(0, 180)),
      key: event.key || ''
    });

    if (events.length > MAX_EVENTS) {
      events.pop();
    }
  };

  const listeners = {
    click: (event) => { if (event.isTrusted) { pushEvent(event); } },
    dblclick: (event) => { if (event.isTrusted) { pushEvent(event); } },
    keydown: (event) => { if (event.isTrusted) { pushEvent(event); } },
    input: (event) => { if (event.isTrusted) { pushEvent(event); } },
    change: (event) => { if (event.isTrusted) { pushEvent(event); } }
  };

  Object.keys(listeners).forEach((name) => {
    document.addEventListener(name, listeners[name], true);
  });

  const recorder = {
    active: true,
    startedAt: Date.now(),
    sessionId: Math.random().toString(16).slice(2),
    stop: () => {
      if (!recorder.active) {
        return;
      }
      Object.keys(listeners).forEach((name) => {
        document.removeEventListener(name, listeners[name], true);
      });
      recorder.active = false;
    },
    getEvents: () => events
  };

  window.__spotxLabRecordListener = recorder;
  return { status: 'ok', sessionId: recorder.sessionId, startedAt: recorder.startedAt };
})();
'@

    $installed = Invoke-CdpEvaluate -Session $cdpSession -Expression $installExpression -TimeoutMs 30000
    Write-Host "Recorder active. SessionId=$($installed.sessionId)"

    if ($DurationSeconds -gt 0) {
        $deadline = (Get-Date).AddSeconds($DurationSeconds)
        Write-Host "Recording for up to $DurationSeconds seconds. Interact now. Press Ctrl+K to stop sooner."
        while ((Get-Date) -lt $deadline) {
            if (Test-StopShortcut) {
                Write-Host "Stop shortcut received: Ctrl+K."
                break
            }
            Start-Sleep -Milliseconds 150
        }
    }
    else {
        Write-Host 'Recording active. Interact with Spotify, then press Ctrl+K to stop.'
        while (-not (Test-StopShortcut)) {
            Start-Sleep -Milliseconds 150
        }
        Write-Host 'Stop shortcut received: Ctrl+K.'
    }

    $stopAndFetch = @'
(() => {
  if (window.__spotxLabRecordListener && typeof window.__spotxLabRecordListener.stop === 'function') {
    window.__spotxLabRecordListener.stop();
  }
  return window.__spotxLabRecordListener ? window.__spotxLabRecordListener.getEvents() : [];
})();
'@

    $rawEvents = Invoke-CdpEvaluate -Session $cdpSession -Expression $stopAndFetch -TimeoutMs 10000
    $events = Convert-StepResult -Raw $rawEvents
    if (-not $events) {
        $events = @()
    }
    elseif ($events -is [string]) {
        try {
            $events = $events | ConvertFrom-Json -ErrorAction Stop
        }
        catch {
            $events = @()
        }
    }

    if ($events -isnot [System.Collections.IEnumerable] -or $events -is [string]) {
        $events = @($events)
    }

    $events = @($events | Where-Object { $_ } | Sort-Object { [long]$_.ts })

    Save-CdpScreenshot -Session $cdpSession -FilePath (Join-Path $artifactsDir 'screenshot-after.png')
    Save-CdpSnapshot -Session $cdpSession -FilePath (Join-Path $artifactsDir 'snapshot-after.json')

    $eventsFile = Join-Path $artifactsDir 'recording-events.json'
    $events | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $eventsFile -Encoding UTF8

    $hooksFile = Join-Path $artifactsDir 'hooks.jsonl'
    $cdpSession.Hooks | ForEach-Object {
        $_ | ConvertTo-Json -Depth 20 -Compress | Out-File -FilePath $hooksFile -Append -Encoding utf8
    }

    $generatedActions = New-Object System.Collections.Generic.List[psobject]
    $previousTs = $null
    $index = 0
    foreach ($event in $events) {
        if ($event.type -ne 'click' -and $event.type -ne 'double-click') {
            continue
        }

        $selectors = @()
        if ($event.PSObject.Properties.Name -contains 'selectorCandidates') {
            if ($event.selectorCandidates -is [array]) {
                $selectors = @($event.selectorCandidates)
            }
            elseif ($event.selectorCandidates) {
                $selectors = @([string]$event.selectorCandidates)
            }
        }

        if (-not $selectors.Count) {
            continue
        }

        $index++
        $selector = [string]$selectors[0]

        if ($previousTs -ne $null -and $event.ts -is [long] -and $event.ts -gt $previousTs) {
            $gap = [int]($event.ts - $previousTs)
            if ($gap -ge 500) {
                $generatedActions.Add([ordered]@{ type = 'wait'; milliseconds = [Math]::Min(2000, $gap); name = "wait-before-click-$index" })
            }
        }

        $name = if ($event.text) {
            "click $($event.text -replace '[^A-Za-z0-9 _.-]+', '')"
        }
        else {
            "click-$index"
        }
        if (-not $name) {
            $name = "click-$index"
        }

        $generatedActions.Add([ordered]@{
            type = 'click'
            name = $name
            selector = $selector
        })

        $previousTs = [long]$event.ts
    }

    if (-not (Test-Path -LiteralPath $flowDir -PathType Container)) {
        New-Item -ItemType Directory -Path $flowDir -Force | Out-Null
    }

    if (-not $FlowOutputName) {
        $FlowOutputName = "recorded-$runId"
    }

    if (-not $FlowOutputName.ToLower().EndsWith('.json')) {
        $FlowOutputName = "$FlowOutputName.json"
    }

    $flowPath = Join-Path $flowDir $FlowOutputName
    $flowId = [IO.Path]::GetFileNameWithoutExtension($FlowOutputName)

    $generatedFlow = [ordered]@{
        id = $flowId
        description = $FlowName
        generatedAt = (Get-Date).ToString('o')
        metadata = [ordered]@{
            profile = $Profile
            runtimeMode = if ($Online) { 'online' } else { 'offline' }
            artifacts = $artifactsDir
            eventsRecorded = $events.Count
            generatedActions = $generatedActions.Count
            recorderSessionId = if ($installed.sessionId) { $installed.sessionId } else { '' }
        }
        actions = $generatedActions
        expected = @{ outcome = 'Manual recording replay flow' }
    }

    $generatedFlow | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $flowPath -Encoding UTF8

    $summary = [ordered]@{
        flow = $flowPath
        events = $events.Count
        generatedActions = $generatedActions.Count
        artifacts = $artifactsDir
        eventsFile = $eventsFile
    }

    $summaryFile = Join-Path $artifactsDir 'recording-summary.json'
    $summary | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $summaryFile -Encoding UTF8

    Write-Host ''
    Write-Host "Recording complete"
    Write-Host "Captured events: $($events.Count)"
    Write-Host "Generated flow: $flowPath"
    Write-Host "Summary: $summaryFile"
}
finally {
    if (-not $NoStopSession -and $session.spotifyProcessId) {
        & $stopSession -WorkspacePath (Split-Path -Path $session.workspaceProfile -Parent) -ProcessId $session.spotifyProcessId
    }
}
