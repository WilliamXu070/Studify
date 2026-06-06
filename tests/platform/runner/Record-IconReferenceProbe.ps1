param(
    [string]$Profile = 'default',
    [int]$RemoteDebugPort = 9223,
    [string]$SpotifySourcePath = (Join-Path $env:APPDATA 'Spotify'),
    [switch]$Online,
    [switch]$OfflineMode,
    [switch]$StudifyHelper,
    [ValidateSet('', 'online', 'offline')]
    [string]$StudifyInitialMode = '',
    [int]$StartupTimeoutSeconds = 90,
    [string]$ArtifactsDir = (Join-Path (Get-Location) 'tests/platform/artifacts/icon-reference-probe'),
    [string]$RepoRoot = (Join-Path (Get-Location) ''),
    [switch]$AutoClickPlaybackControls,
    [int]$AutoClickDelayMs = 600,
    [int]$StopAfterSeconds = 0,
    [switch]$NoStopSession
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $RepoRoot -PathType Container)) {
    $RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path
}

$testsRoot = Join-Path $RepoRoot 'tests'
$startSession = Join-Path $testsRoot 'platform\orchestrator\Start-TestSession.ps1'
$stopSession = Join-Path $testsRoot 'platform\orchestrator\Stop-TestSession.ps1'
$probeScript = Join-Path $testsRoot 'platform\core\icon-reference-probe.js'

if (-not (Test-Path -LiteralPath $startSession -PathType Leaf)) {
    throw "Cannot find Start-TestSession at: $startSession"
}
if (-not (Test-Path -LiteralPath $stopSession -PathType Leaf)) {
    throw "Cannot find Stop-TestSession at: $stopSession"
}
if (-not (Test-Path -LiteralPath $probeScript -PathType Leaf)) {
    throw "Cannot find icon probe script at: $probeScript"
}

if (-not ([System.Management.Automation.PSTypeName]'StudifyIconReferenceCdpClient').Type) {
    Add-Type -AssemblyName System.Net.Http
    Add-Type @"
using System;
using System.Net.WebSockets;
using System.Text;
using System.Threading;

public static class StudifyIconReferenceCdpClient {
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

function Invoke-Cdp {
    param(
        [Parameter(Mandatory = $true)] [string]$WebSocketUrl,
        [Parameter(Mandatory = $true)] [string]$Method,
        [Parameter(Mandatory = $true)] [string]$ParamsJson,
        [int]$TimeoutMs = 10000
    )

    $raw = [StudifyIconReferenceCdpClient]::Send($WebSocketUrl, $Method, $ParamsJson, $TimeoutMs)
    if (-not $raw) {
        throw "CDP timeout waiting for ${Method}"
    }

    $json = $raw | ConvertFrom-Json
    if ($json.error) {
        throw "CDP error for ${Method}: $($json.error.message)"
    }

    return $json.result
}

function Invoke-CdpEvaluate {
    param(
        [Parameter(Mandatory = $true)] [string]$WebSocketUrl,
        [Parameter(Mandatory = $true)] [string]$Expression,
        [int]$TimeoutMs = 10000
    )

    $params = @{
        expression = $Expression
        returnByValue = $true
        awaitPromise = $true
        userGesture = $true
    } | ConvertTo-Json -Depth 20 -Compress

    $result = Invoke-Cdp -WebSocketUrl $WebSocketUrl -Method 'Runtime.evaluate' -ParamsJson $params -TimeoutMs $TimeoutMs
    if ($result.exceptionDetails) {
        $message = $result.exceptionDetails.text
        if ($result.exceptionDetails.exception.description) {
            $message = $result.exceptionDetails.exception.description
        }
        throw "Runtime.evaluate failed: $message"
    }

    return $result.result.value
}

function Invoke-CdpScreenshot {
    param(
        [Parameter(Mandatory = $true)] [string]$WebSocketUrl,
        [Parameter(Mandatory = $true)] [string]$OutputPath
    )

    $params = @{ format = 'png'; fromSurface = $true } | ConvertTo-Json -Depth 5 -Compress
    $result = Invoke-Cdp -WebSocketUrl $WebSocketUrl -Method 'Page.captureScreenshot' -ParamsJson $params -TimeoutMs 15000
    if (-not $result.data) {
        return $false
    }
    [System.IO.File]::WriteAllBytes($OutputPath, [Convert]::FromBase64String($result.data))
    return $true
}

New-Item -ItemType Directory -Force -Path $ArtifactsDir | Out-Null

$sessionPath = Join-Path $ArtifactsDir 'session.json'
$startArgs = @{
    Profile = $Profile
    SpotifySourcePath = $SpotifySourcePath
    RemoteDebugPort = $RemoteDebugPort
    StartupTimeoutSeconds = $StartupTimeoutSeconds
    OutputPath = $sessionPath
    RepoRoot = $RepoRoot
}
if ($Online) { $startArgs.Online = $true }
if ($OfflineMode) { $startArgs.OfflineMode = $true }
if ($StudifyHelper) { $startArgs.StudifyHelper = $true }
if ($StudifyInitialMode) { $startArgs.StudifyInitialMode = $StudifyInitialMode }

Write-Host "Starting SpotX lab session for icon reference probe..."
$session = & $startSession @startArgs
$webSocketUrl = Wait-CdpTarget -Port $RemoteDebugPort -TimeoutSeconds $StartupTimeoutSeconds

Invoke-Cdp -WebSocketUrl $webSocketUrl -Method 'Page.enable' -ParamsJson '{}' | Out-Null
Invoke-Cdp -WebSocketUrl $webSocketUrl -Method 'Runtime.enable' -ParamsJson '{}' | Out-Null

$probeSource = Get-Content -LiteralPath $probeScript -Raw
$installResult = Invoke-CdpEvaluate -WebSocketUrl $webSocketUrl -Expression $probeSource -TimeoutMs 15000

Write-Host "Icon probe active. Version=$($installResult.version)"
Write-Host "Click any Spotify icon or image you want to reference. Press Ctrl+K inside Spotify to stop and export."

if ($AutoClickPlaybackControls) {
    $autoClickExpression = @'
(async () => {
  const visible = (node) => {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    const style = window.getComputedStyle(node);
    return rect.width > 2 && rect.height > 2 && style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  };
  const candidates = Array.from(document.querySelectorAll([
    '[data-testid="control-button-playpause"]',
    '[data-testid="play-button"]',
    'button[aria-label*="Play"]',
    'button[aria-label*="Pause"]'
  ].join(','))).filter(visible);
  const ranked = candidates
    .map((node) => ({ node, rect: node.getBoundingClientRect(), label: node.getAttribute('aria-label') || node.getAttribute('data-testid') || '' }))
    .sort((a, b) => (b.rect.y - a.rect.y) || (Math.abs((a.rect.x + a.rect.width / 2) - window.innerWidth / 2) - Math.abs((b.rect.x + b.rect.width / 2) - window.innerWidth / 2)));
  const target = ranked[0] && ranked[0].node;
  if (!target) return { success: false, reason: 'no visible playback play/pause button found' };
  target.click();
  await new Promise((resolve) => setTimeout(resolve, 250));
  target.click();
  return {
    success: true,
    clickedLabel: target.getAttribute('aria-label') || target.getAttribute('data-testid') || '',
    recordCount: window.__studifyIconReferenceProbe ? window.__studifyIconReferenceProbe.records.length : -1
  };
})()
'@
    $autoClickResult = Invoke-CdpEvaluate -WebSocketUrl $webSocketUrl -Expression $autoClickExpression -TimeoutMs 10000
    Write-Host "Auto-click playback controls: $($autoClickResult | ConvertTo-Json -Compress)"
    Start-Sleep -Milliseconds $AutoClickDelayMs
}

$stopDeadline = if ($StopAfterSeconds -gt 0) { (Get-Date).AddSeconds($StopAfterSeconds) } else { $null }
while ($true) {
    $statusExpression = "JSON.stringify(window.__studifyIconReferenceProbe ? window.__studifyIconReferenceProbe.status() : { success:false, shouldStop:false, error:'probe missing' })"
    $statusRaw = Invoke-CdpEvaluate -WebSocketUrl $webSocketUrl -Expression $statusExpression -TimeoutMs 5000
    $status = $statusRaw | ConvertFrom-Json
    if ($status.shouldStop) {
        Write-Host "Stop shortcut received from Spotify: Ctrl+K."
        break
    }
    if ($stopDeadline -and (Get-Date) -ge $stopDeadline) {
        Write-Host "StopAfterSeconds reached; exporting probe records."
        break
    }
    Start-Sleep -Milliseconds 250
}

$exportExpression = "JSON.stringify(window.__studifyIconReferenceProbe ? window.__studifyIconReferenceProbe.export() : { success:false, error:'probe missing' })"
$exportRaw = Invoke-CdpEvaluate -WebSocketUrl $webSocketUrl -Expression $exportExpression -TimeoutMs 15000
$export = $exportRaw | ConvertFrom-Json

$timestamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$jsonPath = Join-Path $ArtifactsDir "icon-reference-records-$timestamp.json"
$jsonlPath = Join-Path $ArtifactsDir "icon-reference-records-$timestamp.jsonl"
$summaryPath = Join-Path $ArtifactsDir "icon-reference-summary-$timestamp.json"
$screenshotPath = Join-Path $ArtifactsDir "icon-reference-final-$timestamp.png"

$export | ConvertTo-Json -Depth 80 | Set-Content -LiteralPath $jsonPath -Encoding UTF8

if ($export.records) {
    foreach ($record in @($export.records)) {
        $record | ConvertTo-Json -Depth 80 -Compress | Add-Content -LiteralPath $jsonlPath -Encoding UTF8
    }
}
else {
    '' | Set-Content -LiteralPath $jsonlPath -Encoding UTF8
}

$screenshotCaptured = Invoke-CdpScreenshot -WebSocketUrl $webSocketUrl -OutputPath $screenshotPath

$summary = [ordered]@{
    profile = $Profile
    remoteDebugPort = $RemoteDebugPort
    startedAt = $session.startedAt
    completedAt = (Get-Date).ToString('o')
    probeVersion = $export.version
    recordCount = [int]$export.count
    recordsFile = $jsonPath
    recordsJsonl = $jsonlPath
    summaryFile = $summaryPath
    screenshotFile = if ($screenshotCaptured) { $screenshotPath } else { $null }
}
$summary | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $summaryPath -Encoding UTF8

Invoke-CdpEvaluate -WebSocketUrl $webSocketUrl -Expression "window.__studifyIconReferenceProbe && window.__studifyIconReferenceProbe.stop()" -TimeoutMs 5000 | Out-Null

if (-not $NoStopSession) {
    & $stopSession -SessionPath $sessionPath -RepoRoot $RepoRoot | Out-Null
}

Write-Host ''
Write-Host 'Icon reference probe complete.'
Write-Host "Captured records: $($summary.recordCount)"
Write-Host "Records: $jsonPath"
Write-Host "JSONL: $jsonlPath"
Write-Host "Summary: $summaryPath"
if ($screenshotCaptured) {
    Write-Host "Screenshot: $screenshotPath"
}

[pscustomobject]$summary
