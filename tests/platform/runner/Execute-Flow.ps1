param(
    [Parameter(Mandatory = $true)]
    [string]$FlowPath,
    [string]$SelectorMapPath = (Join-Path (Get-Location) 'tests/platform/maps/spotify-selectors.json'),
    [int]$RemoteDebugPort = 9223,
    [int]$CdpTimeoutMs = 10000,
    [Parameter(Mandatory = $true)]
    [string]$ArtifactsDir
)

$ErrorActionPreference = 'Stop'

if (-not ([System.Management.Automation.PSTypeName]'SpotXLabCdpClient').Type) {
    Add-Type -AssemblyName System.Net.Http
    Add-Type @"
using System;
using System.Net.WebSockets;
using System.Text;
using System.Threading;

public static class SpotXLabCdpClient {
    public static readonly ManualResetEvent ConsoleListenerStop = new ManualResetEvent(false);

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
                    var send = new ArraySegment<byte>(bytes);
                    socket.SendAsync(send, WebSocketMessageType.Text, true, CancellationToken.None).GetAwaiter().GetResult();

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

    public static void ListenConsole(string webSocketUrl, int timeoutMs = 300000) {
        ConsoleListenerStop.Reset();
        using (var socket = new ClientWebSocket()) {
            try {
                socket.ConnectAsync(new Uri(webSocketUrl), CancellationToken.None).GetAwaiter().GetResult();
                var enablePayload = "{\"id\":100,\"method\":\"Runtime.enable\",\"params\":{}}";
                socket.SendAsync(new ArraySegment<byte>(Encoding.UTF8.GetBytes(enablePayload)), WebSocketMessageType.Text, true, CancellationToken.None).GetAwaiter().GetResult();
                var buffer = new byte[1024 * 1024];
                socket.ReceiveAsync(new ArraySegment<byte>(buffer), CancellationToken.None).GetAwaiter().GetResult();
                var start = DateTime.UtcNow;
                var responseBuilder = new StringBuilder();
                while ((DateTime.UtcNow - start).TotalMilliseconds < timeoutMs && socket.State == WebSocketState.Open && !ConsoleListenerStop.WaitOne(0)) {
                    buffer = new byte[1024 * 1024];
                    var segment = new ArraySegment<byte>(buffer);
                    var receiveTask = socket.ReceiveAsync(segment, CancellationToken.None);
                    while (!receiveTask.IsCompleted) {
                        if (ConsoleListenerStop.WaitOne(100)) return;
                    }
                    var result = receiveTask.GetAwaiter().GetResult();
                    if (result.MessageType == WebSocketMessageType.Close) break;
                    responseBuilder.Append(Encoding.UTF8.GetString(buffer, 0, result.Count));
                    if (result.EndOfMessage) {
                        var text = responseBuilder.ToString();
                        responseBuilder.Clear();
                        if (text.Contains("\"method\":\"Runtime.consoleAPICalled\"")) {
                            var valueMatch = System.Text.RegularExpressions.Regex.Match(text, "\"value\":\"((?:[^\"\\\\]|\\\\.)*)\"");
                            if (valueMatch.Success) {
                                var val = valueMatch.Groups[1].Value;
                                val = val.Replace("\\\"", "\"").Replace("\\\\", "\\").Replace("\\n", "\n").Replace("\\t", "\t");
                                Console.WriteLine("[CDP] " + val);
                            }
                        }
                    }
                }
            } catch { }
        }
    }
}
"@
}

function Get-CdpTarget {
    param([int]$Port)

    $targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 5
    $pageTargets = @($targets | Where-Object {
        $_.type -eq 'page' -and $_.webSocketDebuggerUrl
    })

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
            Start-Sleep -Milliseconds 250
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

function Close-CdpSession {
    param($Session)
    return
}

function Invoke-Cdp {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$Method,
        [Parameter(Mandatory = $true)] [string]$ParamsJson,
        [int]$TimeoutMs = 10000
    )

    $maxAttempts = 3
    $attempt = 0

    while ($true) {
        $attempt++
        try {
            $Session.Hooks += [pscustomobject]@{
                direction = 'out'
                method = $Method
                paramsJson = $ParamsJson
                at = (Get-Date).ToString('o')
            }

            $raw = [SpotXLabCdpClient]::Send($Session.WebSocketUrl, $Method, $ParamsJson, $TimeoutMs)
            if (-not $raw) {
                throw "CDP timeout waiting for $Method"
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
        catch {
            if ($attempt -ge $maxAttempts) {
                throw
            }

            $msg = $_.Exception.Message
            if ($msg -notmatch 'Unable to connect|WebSocket|Timeout' -or -not $Session.RemoteDebugPort) {
                throw
            }

            try {
                $Session.WebSocketUrl = Get-CdpTarget -Port $Session.RemoteDebugPort
            }
            catch {
            }

            Start-Sleep -Milliseconds 350
        }
    }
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
        expression  = $Expression
        returnByValue = $true
        awaitPromise = $true
        userGesture  = $true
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

    $params = @{format = 'png'; fromSurface = $true} | ConvertTo-Json -Depth 5 -Compress
    $result = Invoke-Cdp -Session $Session -Method 'Page.captureScreenshot' -ParamsJson $params -TimeoutMs 15000
    if ($result -and $result.data) {
        [System.IO.File]::WriteAllBytes($FilePath, [Convert]::FromBase64String($result.data))
    }
}

function Save-CdpElementScreenshot {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$Selector,
        [Parameter(Mandatory = $true)] [string]$FilePath,
        [int]$Padding = 2,
        [int]$Scale = 1
    )

    $selectorJson = $Selector | ConvertTo-Json -Depth 20 -Compress
    $rect = Invoke-CdpEvaluate -Session $Session -Expression @"
(() => {
  const selector = $selectorJson;
  const node = document.querySelector(selector);
  if (!node || !node.getBoundingClientRect || !node.isConnected) {
    return null;
  }

  const rect = node.getBoundingClientRect();
  if (!rect || rect.width < 2 || rect.height < 2) {
    return null;
  }

  const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1280;
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 720;
  const pad = Number($Padding);
  const left = Math.max(0, Math.floor(rect.left) - pad);
  const top = Math.max(0, Math.floor(rect.top) - pad);
  const width = Math.max(2, Math.ceil(rect.width) + (pad * 2));
  const height = Math.max(2, Math.ceil(rect.height) + (pad * 2));
  return {
    left: left,
    top: top,
    width: Math.min(width, Math.max(2, Math.floor(viewportWidth - left))),
    height: Math.min(height, Math.max(2, Math.floor(viewportHeight - top)))
  };
})();
"@

    if (-not $rect -or ($null -eq $rect.left) -or ($null -eq $rect.top) -or ($null -eq $rect.width) -or ($null -eq $rect.height) -or $rect.width -le 0 -or $rect.height -le 0) {
        return $null
    }

    $left = [Math]::Max(0, [Math]::Floor([double]$rect.left))
    $top = [Math]::Max(0, [Math]::Floor([double]$rect.top))
    $width = [Math]::Max(2, [Math]::Ceiling([double]$rect.width))
    $height = [Math]::Max(2, [Math]::Ceiling([double]$rect.height))

    $params = @{
        format       = 'png'
        fromSurface  = $true
        clip         = @{
            x      = $left
            y      = $top
            width  = $width
            height = $height
            scale  = [Math]::Max(1, [int]$Scale)
        }
        captureBeyondViewport = $true
    } | ConvertTo-Json -Depth 20 -Compress
    $result = Invoke-Cdp -Session $Session -Method 'Page.captureScreenshot' -ParamsJson $params -TimeoutMs 15000
    if ($result -and $result.data) {
        [System.IO.File]::WriteAllBytes($FilePath, [Convert]::FromBase64String($result.data))
        return @{
            file     = $FilePath
            data     = [string]$result.data
            x        = $left
            y        = $top
            width    = $width
            height   = $height
            selector = $Selector
        }
    }

    return $null
}

function Convert-Base64ToBitmap {
    param(
        [Parameter(Mandatory = $true)] [string]$Base64
    )

    Add-Type -AssemblyName System.Drawing -ErrorAction Stop | Out-Null
    $bytes = [Convert]::FromBase64String($Base64)
    $stream = New-Object IO.MemoryStream
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Seek(0, 'Begin') | Out-Null
    $bitmap = New-Object System.Drawing.Bitmap $stream
    return @{ Bitmap = $bitmap; Stream = $stream }
}

function Read-Base64FromImageFile {
    param(
        [Parameter(Mandatory = $true)] [string]$FilePath
    )

    return [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($FilePath))
}

function Resolve-VisualIconReferencePath {
    param(
        [Parameter(Mandatory = $true)] $FlowState,
        [Parameter(Mandatory = $true)] [string]$Reference
    )

    $candidate = if ($FlowState.ContainsKey($Reference) -and $FlowState[$Reference]) {
        [string]$FlowState[$Reference]
    }
    else {
        $Reference
    }

    if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
        throw "Visual icon reference file not found: $candidate"
    }

    return $candidate
}

function Measure-ImageDistance {
    param(
        [Parameter(Mandatory = $true)] [string]$Base64A,
        [Parameter(Mandatory = $true)] [string]$Base64B
    )

    $first = Convert-Base64ToBitmap -Base64 $Base64A
    $second = Convert-Base64ToBitmap -Base64 $Base64B
    try {
        $bitmapA = $first.Bitmap
        $bitmapB = $second.Bitmap
        $width = [Math]::Min($bitmapA.Width, $bitmapB.Width)
        $height = [Math]::Min($bitmapA.Height, $bitmapB.Height)
        if ($width -le 0 -or $height -le 0) {
            return $null
        }

        $sum = 0.0
        for ($y = 0; $y -lt $height; $y += 1) {
            for ($x = 0; $x -lt $width; $x += 1) {
                $colorA = $bitmapA.GetPixel($x, $y)
                $colorB = $bitmapB.GetPixel($x, $y)
                $dr = $colorA.R - $colorB.R
                $dg = $colorA.G - $colorB.G
                $db = $colorA.B - $colorB.B
                $sum += ($dr * $dr) + ($dg * $dg) + ($db * $db)
            }
        }

        $pixels = $width * $height * 3
        if ($pixels -le 0) {
            return $null
        }

        # RMS of normalized RGB distance (0 = identical, 1 = maximal channel mismatch).
        $rms = [Math]::Sqrt($sum / ($pixels * 65025))
        return [Math]::Round([double]$rms, 6)
    }
    finally {
        $first.Bitmap.Dispose()
        $first.Stream.Dispose()
        $second.Bitmap.Dispose()
        $second.Stream.Dispose()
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
  const playButtons = Array.from(document.querySelectorAll('button, [role="button"]'));
  const candidates = Array.from(document.querySelectorAll('[aria-label*="Play"], [data-testid*="play"], [data-testid*="playlist"]'));
  const active = document.activeElement ? {
    tag: document.activeElement.tagName,
    label: document.activeElement.getAttribute('aria-label'),
    testid: document.activeElement.getAttribute('data-testid')
  } : null;
  return {
    capturedAt: new Date().toISOString(),
    href: location.href,
    title: document.title,
    readyState: document.readyState,
    playerButtons: playButtons.length,
    playlistCandidates: candidates.length,
    activeElement: active,
    bodyTextPreview: String(bodyText).replace(/\s+/g, ' ').trim().slice(0, 2000)
  };
})();
'@

    $snapshot = Invoke-CdpEvaluate -Session $Session -Expression $expression
    $snapshot | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $FilePath -Encoding UTF8
}

function Get-SessionMetadataFromArtifacts {
    param([Parameter(Mandatory = $true)] [string]$ArtifactsDir)

    $sessionPath = Join-Path $ArtifactsDir 'session.json'
    if (-not (Test-Path -LiteralPath $sessionPath -PathType Leaf)) {
        return $null
    }

    try {
        return Get-Content -LiteralPath $sessionPath -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    catch {
        return $null
    }
}

function ConvertTo-SendKeysToken {
    param([Parameter(Mandatory = $true)] [string]$Key)

    switch -Regex ($Key) {
        '^( |Space|Spacebar)$' { return ' ' }
        '^Enter$' { return '{ENTER}' }
        '^Escape$' { return '{ESC}' }
        '^Tab$' { return '{TAB}' }
        '^ArrowLeft$' { return '{LEFT}' }
        '^ArrowRight$' { return '{RIGHT}' }
        '^ArrowUp$' { return '{UP}' }
        '^ArrowDown$' { return '{DOWN}' }
        default {
            if ($Key.Length -eq 1) {
                return $Key
            }
            throw "nativeKeyPress does not know how to send key '$Key'. Add it to ConvertTo-SendKeysToken."
        }
    }
}

function Invoke-NativeKeyPress {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$ArtifactsDir,
        [Parameter(Mandatory = $true)] [string]$Key
    )

    $metadata = Get-SessionMetadataFromArtifacts -ArtifactsDir $ArtifactsDir
    $spotifyPid = if ($metadata -and $metadata.spotifyProcessId) { [int]$metadata.spotifyProcessId } else { 0 }
    if ($spotifyPid -le 0) {
        throw "nativeKeyPress requires session.json with spotifyProcessId in artifacts: $ArtifactsDir"
    }

    Invoke-Cdp -Session $Session -Method 'Page.bringToFront' -ParamsJson '{}' -TimeoutMs 5000 | Out-Null
    Invoke-CdpEvaluate -Session $Session -Expression '(() => { window.focus(); return { success: true, activeTag: document.activeElement && document.activeElement.tagName }; })();' -TimeoutMs 5000 | Out-Null

    $shell = New-Object -ComObject WScript.Shell
    $activated = $false
    for ($attempt = 0; $attempt -lt 10 -and -not $activated; $attempt++) {
        $activated = [bool]$shell.AppActivate($spotifyPid)
        if (-not $activated) {
            Start-Sleep -Milliseconds 200
        }
    }
    if (-not $activated) {
        throw "nativeKeyPress could not activate Spotify process $spotifyPid."
    }

    Add-Type -AssemblyName System.Windows.Forms
    $sendKeysToken = ConvertTo-SendKeysToken -Key $Key
    [System.Windows.Forms.SendKeys]::SendWait($sendKeysToken)
    Start-Sleep -Milliseconds 250

    return @{
        success = $true
        action = 'nativeKeyPress'
        key = $Key
        sendKeysToken = $sendKeysToken
        spotifyProcessId = $spotifyPid
        activated = $activated
    }
}

function Invoke-PlaywrightOnlineAction {
    param(
        [Parameter(Mandatory = $true)] [int]$RemoteDebugPort,
        [Parameter(Mandatory = $true)] [string]$ArtifactsDir,
        [Parameter(Mandatory = $true)] $Step,
        [Parameter(Mandatory = $true)] [hashtable]$FlowState
    )

    $scriptPath = Join-Path $PSScriptRoot 'Invoke-PlaywrightOnlineAction.py'
    if (-not (Test-Path -LiteralPath $scriptPath -PathType Leaf)) {
        throw "Playwright action helper not found: $scriptPath"
    }

    $payload = Get-StepPayload -Step $Step -FlowState $FlowState
    if ($Step.PSObject.Properties.Name -contains 'action') {
        $payload['action'] = [string]$Step.action
    }
    if ($Step.PSObject.Properties.Name -contains 'timeoutMs') {
        $payload['timeoutMs'] = [int]$Step.timeoutMs
    }
    if ($Step.PSObject.Properties.Name -contains 'name') {
        $payload['name'] = [string]$Step.name
    }

    $payloadFile = Join-Path $ArtifactsDir ("playwright-action-{0}.json" -f ([Guid]::NewGuid().ToString('N')))
    $payload | ConvertTo-Json -Depth 40 | Set-Content -LiteralPath $payloadFile -Encoding UTF8

    $pythonCandidates = @()
    if ($env:STUDIFY_PLAYWRIGHT_PYTHON) {
        $pythonCandidates += [string]$env:STUDIFY_PLAYWRIGHT_PYTHON
    }
    if ($env:LOCALAPPDATA) {
        $pythonCandidates += (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313\python.exe')
        $pythonCandidates += (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe')
        $pythonCandidates += (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python311\python.exe')
    }
    $pythonCommand = $null
    foreach ($candidate in $pythonCandidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            $pythonCommand = $candidate
            break
        }
    }
    if (-not $pythonCommand) {
        $pythonCommand = (Get-Command python -CommandType Application -ErrorAction Stop).Source
    }

    $processInfo = New-Object System.Diagnostics.ProcessStartInfo
    $processInfo.FileName = $pythonCommand
    $processInfo.Arguments = ('"{0}" --remote-debug-port {1} --payload-file "{2}"' -f $scriptPath, $RemoteDebugPort, $payloadFile)
    $processInfo.UseShellExecute = $false
    $processInfo.RedirectStandardOutput = $true
    $processInfo.RedirectStandardError = $true
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $processInfo
    [void]$process.Start()
    $stdout = $process.StandardOutput.ReadToEnd()
    $stderr = $process.StandardError.ReadToEnd()
    $process.WaitForExit()
    $exitCode = $process.ExitCode
    if ([string]::IsNullOrWhiteSpace($stdout)) {
        $text = $stderr.Trim()
    }
    else {
        $text = $stdout.Trim()
    }
    if ([string]::IsNullOrWhiteSpace($text)) {
        return [pscustomobject]@{
            success = $false
            reason = 'playwright-helper-empty-output'
            exitCode = $exitCode
            python = $pythonCommand
            stderr = $stderr
            payloadFile = $payloadFile
        }
    }

    try {
        $result = $text | ConvertFrom-Json -ErrorAction Stop
    }
    catch {
        return [pscustomobject]@{
            success = $false
            reason = 'playwright-helper-invalid-json'
            exitCode = $exitCode
            python = $pythonCommand
            output = $text
            stderr = $stderr
            payloadFile = $payloadFile
        }
    }

    if ($null -ne $result -and -not ($result.PSObject.Properties.Name -contains 'payloadFile')) {
        $result | Add-Member -NotePropertyName payloadFile -NotePropertyValue $payloadFile -Force
    }
    if ($null -ne $result -and -not ($result.PSObject.Properties.Name -contains 'exitCode')) {
        $result | Add-Member -NotePropertyName exitCode -NotePropertyValue $exitCode -Force
    }
    if ($null -ne $result -and -not ($result.PSObject.Properties.Name -contains 'python')) {
        $result | Add-Member -NotePropertyName python -NotePropertyValue $pythonCommand -Force
    }

    return $result
}

function Install-SemanticRuntime {
    param([Parameter(Mandatory = $true)] $Session)

    $platformRoot = Split-Path -Path $PSScriptRoot -Parent
    $runtimePath = Join-Path $platformRoot 'core\semantic-runtime.js'
    $registryPath = Join-Path $platformRoot 'core\spotify-component-registry.json'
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

    $runtimeSource = Get-Content -LiteralPath $runtimePath -Raw -Encoding UTF8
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
  return JSON.stringify(window.__studifySemanticRuntime.action($actionJson, $payloadJson));
})();
"@
    $raw = Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs 10000
    return Convert-StepResult -Raw $raw
}

function Invoke-SemanticAssert {
    param(
        [Parameter(Mandatory = $true)] $Session,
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
        if ($state -and $state.expected -eq 'Semantic runtime is not installed') {
            try {
                Install-SemanticRuntime -Session $Session | Out-Null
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
    if (-not $cache -or $cache.schemaVersion -ne 2) {
        throw "Studify download cache export requires schemaVersion 2."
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
    $condition = @'
Boolean(typeof document !== 'undefined' && document.body)
'@

    $state = Invoke-FlowCondition -Session $Session -Condition $condition -TimeoutMs 20000 -IntervalMs 300 -FlowState @{}
    if (-not $state -or -not $state.pass) {
        throw "Flow preflight timeout waiting for app readiness. Runtime mode: $runtimeMode. Condition: $condition"
    }
}

function Get-SelectorCandidates {
    param($Step, [Parameter(Mandatory = $true)] $SelectorMap)

    if ($Step.PSObject.Properties.Name -contains 'selector' -and $Step.selector) {
        return @([string]$Step.selector)
    }

    if ($Step.PSObject.Properties.Name -contains 'selectors' -and $Step.selectors) {
        if ($Step.selectors -is [array]) {
            return @($Step.selectors | ForEach-Object { [string]$_ })
        }
        return @([string]$Step.selectors)
    }

    if ($Step.PSObject.Properties.Name -contains 'selectorKey' -and $Step.selectorKey) {
        $key = [string]$Step.selectorKey
        if (-not $SelectorMap.PSObject.Properties.Name -contains $key) {
            throw "Flow step requires selectorKey mapped in spotify-selectors.json: $key"
        }
        return @($SelectorMap.$key)
    }

    return @()
}

function Resolve-FlowExpression {
    param(
        [Parameter(Mandatory = $true)] [string]$Expression,
        [Parameter(Mandatory = $true)] [hashtable]$Values
    )

    $rendered = $Expression
    foreach ($key in $Values.Keys) {
        $placeholder = "{{" + $key + "}}"
        if ($rendered.Contains($placeholder)) {
            $replacement = if ($Values[$key] -ne $null) {
                $Values[$key] | ConvertTo-Json -Depth 20 -Compress
            }
            else {
                'null'
            }
            $rendered = $rendered.Replace($placeholder, $replacement)
        }
    }
    return $rendered
}

function Invoke-ElementAction {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string[]]$Selectors,
        [Parameter(Mandatory = $true)] [string]$Action,
        [string]$PlaylistName,
        [string]$Text,
        [int]$Index = -1
    )

    $selectorsJson = ($Selectors | ConvertTo-Json -Depth 20 -Compress)
    $playlistNameJson = if ($PlaylistName) { $PlaylistName | ConvertTo-Json -Depth 20 -Compress } else { 'null' }
    $textJson = if ($Text) { $Text | ConvertTo-Json -Depth 20 -Compress } else { 'null' }
    $indexJson = [string]$Index
    $escapedAction = $Action.Replace("'", "\\'")

    $expression = @"
(() => {
  const selectors = $selectorsJson;
  const playlistName = $playlistNameJson;
  const textNeedle = $textJson;
  const requestedIndex = Number('$indexJson') >= 0 ? Number('$indexJson') : -1;
  const action = '$escapedAction';

  const playlistNeedles = [];
  if (playlistName) {
    playlistNeedles.push(String(playlistName).trim().toLowerCase());
  }

  const fallbackSelectors = [
    '[role=\"listitem\"]',
    '[role=\"row\"]',
    '[role=\"button\"]',
    '[role=\"link\"]',
    'a',
    'button',
    '[data-testid]',
    '[data-spotx-lab-seeded-playlist]',
    '[data-spotx-lab-seeded-row]',
    '[data-spotx-lab-seeded-playlist-host]'
  ];

  const visible = (node) => {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
    if (style && (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0')) return false;
    return true;
  };

  const norm = (value) => String(value || '').toLowerCase().replace(/\\s+/g, ' ').trim();

  const scoreNode = (node) => {
    if (!playlistNeedles.length) return 0;
    const aria = norm(node.getAttribute ? node.getAttribute('aria-label') : '');
    const title = norm(node.getAttribute ? node.getAttribute('title') : '');
    const text = norm((node.textContent || '') || '');
    const testid = norm(node.getAttribute ? node.getAttribute('data-testid') : '');
    const href = norm(node.getAttribute ? node.getAttribute('href') : '');
    let best = 0;
    for (const needle of playlistNeedles) {
      const withPlay = ('play ' + needle);
      if (aria === withPlay || title === withPlay || text === withPlay) return 3;
      if (aria === needle || title === needle || text === needle || testid === needle || href === needle) return 2;
      if (aria.includes(withPlay) || title.includes(withPlay) || text.includes(withPlay)) best = Math.max(best, 3);
      if (aria.includes(needle) || title.includes(needle) || text.includes(needle) || testid.includes(needle) || href.includes(needle)) {
        best = Math.max(best, 2);
      }
    }
    return best;
  };

  let candidates = [];
  const seen = new Set();
  for (const selector of selectors) {
    let nodes = [];
    try {
      nodes = Array.from(document.querySelectorAll(selector));
    }
    catch (error) {
      continue;
    }

    for (const node of nodes) {
      if (!node || !node.isConnected || seen.has(node) || !visible(node)) continue;
      seen.add(node);
      candidates.push({
        selector,
        tag: node.tagName,
        testid: node.getAttribute ? node.getAttribute('data-testid') : null,
        aria: node.getAttribute ? node.getAttribute('aria-label') : null,
        title: node.getAttribute ? node.getAttribute('title') : null,
        text: (node.textContent || '').trim().slice(0, 220),
        score: scoreNode(node),
        node
      });
    }
  }

  const addFallbackCandidates = (scopedSelectors) => {
    const fallbackNeedles = [];
    if (playlistName) {
      fallbackNeedles.push(norm(playlistName));
    }
    if (textNeedle) {
      fallbackNeedles.push(norm(textNeedle));
    }

    for (const selector of scopedSelectors) {
      let nodes = [];
      try {
        nodes = Array.from(document.querySelectorAll(selector));
      }
      catch (error) {
        continue;
      }

      for (const node of nodes) {
        if (!node || !node.isConnected || seen.has(node) || !visible(node)) {
          continue;
        }
        const aria = norm(node.getAttribute ? node.getAttribute('aria-label') : '');
        const title = norm(node.getAttribute ? node.getAttribute('title') : '');
        const text = norm((node.textContent || '').trim());
        const testid = norm(node.getAttribute ? node.getAttribute('data-testid') : '');
        const href = norm(node.getAttribute ? node.getAttribute('href') : '');
    const combined = (aria + ' ' + title + ' ' + text + ' ' + testid + ' ' + href);
        let score = 0;

        if (!fallbackNeedles.length) {
          score = 1;
        }
        else {
          for (const needle of fallbackNeedles) {
            if (!needle) {
              continue;
            }
            if (combined === ('play ' + needle)) {
              score = Math.max(score, 4);
            }
            if (combined === needle) {
              score = Math.max(score, 3);
            }
            if (combined.indexOf(('play ' + needle)) >= 0) {
              score = Math.max(score, 3);
            }
            if (combined.indexOf(needle) >= 0) {
              score = Math.max(score, 2);
            }
          }
        }

        if (selector === 'a' || selector === 'button' || selector === '[role=\"button\"]') {
          if (playlistNeedles.length === 0) {
            score += 1;
          }
        }

        seen.add(node);
        candidates.push({
          selector: selector,
          tag: node.tagName,
          testid: testid ? node.getAttribute('data-testid') : null,
          aria: node.getAttribute ? node.getAttribute('aria-label') : null,
          title: node.getAttribute ? node.getAttribute('title') : null,
          text: (node.textContent || '').trim().slice(0, 220),
          node: node,
          score: Math.max(score, scoreNode(node))
        });
      }
    }
  };

  if ((!candidates || !candidates.length) || requestedIndex >= 0 || playlistName || textNeedle) {
    const wanted = norm(playlistName || textNeedle);
    const wantPlay = wanted.indexOf('play') === 0 ? wanted : ('play ' + wanted);
    const shouldAddPlaylistFallback = candidates.length === 0 || playlistName || textNeedle || requestedIndex >= 0;
    if (shouldAddPlaylistFallback) {
      const fallbackWanted = wanted;
      const fallbackOrder = [
        '[aria-label*="' + fallbackWanted + '"]',
        '[title*="' + fallbackWanted + '"]',
        '[data-testid]',
        'a[href]',
        '[data-spotx-lab-seeded-playlist]',
        '[data-spotx-lab-seeded-row]'
      ];

      addFallbackCandidates(fallbackOrder);
      addFallbackCandidates(fallbackSelectors);
      if (fallbackWanted) {
        for (const s of fallbackSelectors.slice()) {
          if (s === '[role=\"button\"]' || s === '[role=\"link\"]') {
            continue;
          }
          addFallbackCandidates([s]);
        }
      }
      if (candidates.length > 0 && wanted) {
        const byText = candidates.filter((item) => String(item.text).toLowerCase().indexOf(wanted) >= 0 || String(item.aria).toLowerCase().indexOf(wanted) >= 0 || String(item.title).toLowerCase().indexOf(wanted) >= 0 || String(item.testid).toLowerCase().indexOf(wanted) >= 0);
        if (byText.length) {
          candidates = byText;
        }
        const byWordBoundary = candidates.filter((item) => {
          const t = (' ' + String(item.text).toLowerCase() + ' ');
          return t.indexOf((' ' + wanted + ' ')) >= 0;
        });
        if (byWordBoundary.length) {
          candidates = byWordBoundary;
        }
      }
    }
  }

  if (!candidates || !candidates.length) {
    return JSON.stringify({ success: false, reason: 'No matching elements found', tried: selectors, fallbackAttempted: true });
  }

  let filtered = candidates.slice();

  if (textNeedle) {
    const wanted = norm(textNeedle);
    const byText = filtered.filter((item) => {
      return norm(item.text).indexOf(wanted) >= 0 || norm(item.aria).indexOf(wanted) >= 0 || norm(item.title).indexOf(wanted) >= 0;
    });
    if (byText.length) {
      filtered = byText;
    }
  }

  if (playlistNeedles.length) {
    const byScore = filtered.filter((entry) => Number(entry.score) > 0).sort((a, b) => b.score - a.score);
    if (byScore.length) {
      filtered = byScore;
    }
    else {
      return JSON.stringify({ success: false, reason: 'No elements matched requested playlist criteria', wanted: playlistNeedles, tried: filtered.length });
    }
  }

  if (requestedIndex >= 0) {
    if (requestedIndex >= filtered.length) {
      return JSON.stringify({ success: false, reason: ('Requested index ' + requestedIndex + ' is out of range'), tried: filtered.length });
    }
    filtered = [filtered[requestedIndex]];
  } else if (filtered.length > 1) {
    filtered = [filtered[0]];
  }

  const target = filtered[0];
  if (!target || !target.node) {
    return JSON.stringify({ success: false, reason: 'Candidate node could not be resolved', tried: filtered.length });
  }

  try {
    const element = target.node;
    if (!element.isConnected) {
      return JSON.stringify({ success: false, reason: 'Target element is detached', selector: target.selector, tag: target.tag, testid: target.testid });
    }

    element.scrollIntoView({ block: 'center', inline: 'center' });
    element.focus();

    if (action === 'hover') {
      const rect = element.getBoundingClientRect();
      const x = rect.width > 0 ? Math.max(1, rect.left + rect.width / 2) : 0;
      const y = rect.height > 0 ? Math.max(1, rect.top + rect.height / 2) : 0;
      const move = new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: x, clientY: y });
      const enter = new MouseEvent('mouseenter', { bubbles: true, cancelable: true, clientX: x, clientY: y });
      const over = new MouseEvent('mouseover', { bubbles: true, cancelable: true, clientX: x, clientY: y });
      element.dispatchEvent(move);
      element.dispatchEvent(enter);
      element.dispatchEvent(over);
      return JSON.stringify({ success: true, action: 'hover', usedSelector: target.selector, tag: target.tag, testid: target.testid, aria: target.aria });
    }

    if (action === 'click') {
      element.click();
      return JSON.stringify({ success: true, action: 'click', usedSelector: target.selector, tag: target.tag, testid: target.testid, aria: target.aria, title: target.title });
    }

    return JSON.stringify({ success: false, reason: ('Unsupported action: ' + action) });
  }
  catch (error) {
    return JSON.stringify({ success: false, reason: String(error), usedSelector: target.selector, action: action });
  }
})();
"@

    $raw = Invoke-CdpEvaluate -Session $Session -Expression $expression
    return Convert-StepResult -Raw $raw
}

function Resolve-RealClickTarget {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string[]]$Selectors,
        [string]$PlaylistName,
        [string]$Text,
        [int]$Index = -1
    )

    $selectorsJson = ($Selectors | ConvertTo-Json -Depth 20 -Compress)
    $wantedJson = if ($PlaylistName) { $PlaylistName | ConvertTo-Json -Depth 20 -Compress } elseif ($Text) { $Text | ConvertTo-Json -Depth 20 -Compress } else { 'null' }
    $indexJson = [string]$Index

    $expression = @"
(() => {
  const selectors = $selectorsJson;
  const wanted = String($wantedJson || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const requestedIndex = Number('$indexJson') >= 0 ? Number('$indexJson') : -1;
  const normalize = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const labelOf = (node) => [
    node.getAttribute && node.getAttribute('aria-label'),
    node.getAttribute && node.getAttribute('title'),
    node.getAttribute && node.getAttribute('data-testid'),
    node.textContent
  ].filter(Boolean).join(' ');
  const visible = (node) => {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
    return !(style && (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0'));
  };
  const score = (node) => {
    if (!wanted) return 1;
    const label = normalize(labelOf(node));
    const href = normalize(node.getAttribute ? node.getAttribute('href') : '');
    if (label === wanted || href === wanted) return 10;
    if (label.includes(wanted) || href.includes(wanted)) return 5;
    return 0;
  };
  const collect = [];
  const seen = new Set();
  const add = (selector) => {
    try {
      Array.from(document.querySelectorAll(selector)).forEach((node) => {
        if (!node || seen.has(node) || !node.isConnected || !visible(node)) return;
        seen.add(node);
        const nodeScore = score(node);
        if (wanted && nodeScore <= 0) return;
        const rect = node.getBoundingClientRect();
        collect.push({
          selector,
          score: nodeScore,
          tag: node.tagName,
          role: node.getAttribute ? node.getAttribute('role') : null,
          testid: node.getAttribute ? node.getAttribute('data-testid') : null,
          aria: node.getAttribute ? node.getAttribute('aria-label') : null,
          text: String(node.textContent || '').trim().slice(0, 220),
          href: node.getAttribute ? String(node.getAttribute('href') || '') : '',
          x: Math.round(rect.left + rect.width / 2),
          y: Math.round(rect.top + rect.height / 2),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        });
      });
    }
    catch (_) {}
  };
  (Array.isArray(selectors) ? selectors : [selectors]).forEach(add);
  if (!collect.length) {
    ['[role="row"]', '[role="listitem"]', '[role="button"]', '[role="link"]', 'a[href]', 'button', '[data-testid]'].forEach(add);
  }
  collect.sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x);
  if (!collect.length) return { success: false, reason: 'No real-click target found', wanted, selectors };
  const target = requestedIndex >= 0 ? collect[requestedIndex] : collect[0];
  if (!target) return { success: false, reason: 'Real-click target index out of range', wanted, count: collect.length };
  return { success: true, target, candidates: collect.slice(0, 10) };
})()
"@

    return Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs 8000
}

function Invoke-RealElementClick {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string[]]$Selectors,
        [string]$PlaylistName,
        [string]$Text,
        [int]$Index = -1
    )

    $resolved = Resolve-RealClickTarget -Session $Session -Selectors $Selectors -PlaylistName $PlaylistName -Text $Text -Index $Index
    if (-not $resolved -or $resolved.success -ne $true -or -not $resolved.target) {
        return $resolved
    }

    $x = [double]$resolved.target.x
    $y = [double]$resolved.target.y
    $moveParams = @{ type = 'mouseMoved'; x = $x; y = $y; button = 'none' } | ConvertTo-Json -Depth 10 -Compress
    $pressParams = @{ type = 'mousePressed'; x = $x; y = $y; button = 'left'; clickCount = 1 } | ConvertTo-Json -Depth 10 -Compress
    $releaseParams = @{ type = 'mouseReleased'; x = $x; y = $y; button = 'left'; clickCount = 1 } | ConvertTo-Json -Depth 10 -Compress

    Invoke-Cdp -Session $Session -Method 'Input.dispatchMouseEvent' -ParamsJson $moveParams -TimeoutMs 5000 | Out-Null
    Invoke-Cdp -Session $Session -Method 'Input.dispatchMouseEvent' -ParamsJson $pressParams -TimeoutMs 5000 | Out-Null
    Start-Sleep -Milliseconds 80
    Invoke-Cdp -Session $Session -Method 'Input.dispatchMouseEvent' -ParamsJson $releaseParams -TimeoutMs 5000 | Out-Null

    return [ordered]@{
        success = $true
        action = 'realClick'
        x = $x
        y = $y
        target = $resolved.target
        candidates = $resolved.candidates
    }
}

function Invoke-RealElementDrag {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string[]]$Selectors,
        [string]$PlaylistName,
        [string]$Text,
        [int]$Index = -1,
        [double]$DeltaX = 72,
        [double]$DeltaY = 38
    )

    $selectorsJson = ($Selectors | ConvertTo-Json -Depth 20 -Compress)
    $indexJson = [string]$Index
    $resolved = Invoke-CdpEvaluate -Session $Session -TimeoutMs 8000 -Expression @"
(() => {
  const selectors = $selectorsJson;
  const requestedIndex = Number('$indexJson') >= 0 ? Number('$indexJson') : 0;
  const visible = (node) => {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
    if (style && (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0')) return false;
    return true;
  };
  const collect = [];
  for (const selector of selectors) {
    try {
      Array.from(document.querySelectorAll(selector)).forEach((node) => {
        if (!node || !node.isConnected || !visible(node)) return;
        const rect = node.getBoundingClientRect();
        collect.push({
          selector,
          tag: node.tagName,
          text: String(node.textContent || '').trim().slice(0, 220),
          x: Math.round(rect.left + Math.min(rect.width - 4, Math.max(4, rect.width * 0.35))),
          y: Math.round(rect.top + Math.min(rect.height - 4, Math.max(4, rect.height * 0.5))),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        });
      });
    }
    catch (_) {}
  }
  const target = collect[requestedIndex] || collect[0] || null;
  if (!target) return { success: false, reason: 'No real-drag target found', selectors };
  return { success: true, target, candidates: collect.slice(0, 10) };
})()
"@
    if (-not $resolved -or $resolved.success -ne $true -or -not $resolved.target) {
        return $resolved
    }

    $startX = [double]$resolved.target.x
    $startY = [double]$resolved.target.y
    $midX = $startX + ($DeltaX / 2)
    $midY = $startY + ($DeltaY / 2)
    $endX = $startX + $DeltaX
    $endY = $startY + $DeltaY

    $events = @(
        @{ type = 'mouseMoved'; x = $startX; y = $startY; button = 'none' },
        @{ type = 'mousePressed'; x = $startX; y = $startY; button = 'left'; buttons = 1; clickCount = 1 },
        @{ type = 'mouseMoved'; x = $midX; y = $midY; button = 'left'; buttons = 1 },
        @{ type = 'mouseMoved'; x = $endX; y = $endY; button = 'left'; buttons = 1 },
        @{ type = 'mouseReleased'; x = $endX; y = $endY; button = 'left'; buttons = 0; clickCount = 1 }
    )

    foreach ($event in $events) {
        $params = $event | ConvertTo-Json -Depth 10 -Compress
        Invoke-Cdp -Session $Session -Method 'Input.dispatchMouseEvent' -ParamsJson $params -TimeoutMs 5000 | Out-Null
        Start-Sleep -Milliseconds 40
    }

    return [ordered]@{
        success = $true
        action = 'realDrag'
        startX = $startX
        startY = $startY
        endX = $endX
        endY = $endY
        deltaX = $DeltaX
        deltaY = $DeltaY
        target = $resolved.target
        candidates = $resolved.candidates
    }
}

function Invoke-FlowCondition {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$Condition,
        [int]$TimeoutMs = 10000,
        [int]$IntervalMs = 250,
        [hashtable]$FlowState = @{}
    )

    $conditionJson = Resolve-FlowExpression -Expression $Condition -Values $FlowState | ConvertTo-Json -Depth 20 -Compress
    $expression = @"
(() => {
  const source = $conditionJson;
  try {
    const fn = new Function('return (' + source + ')');
    const value = fn();
    return JSON.stringify({ pass: Boolean(value), value: value });
  }
  catch (error) {
    return JSON.stringify({ pass: false, error: String(error && error.message || error), value: false });
  }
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
        if ($state -and $state.error -and $state.error -notlike 'ReferenceError:*') {
            return $state
        }
        Start-Sleep -Milliseconds $IntervalMs
    } while ((Get-Date) -lt $deadline)

    return @{ pass = $false; value = $false; error = "Condition timeout after ${TimeoutMs}ms" }
}

if (-not (Test-Path -LiteralPath $FlowPath -PathType Leaf)) {
    throw "Flow file not found: $FlowPath"
}

if (-not (Test-Path -LiteralPath $SelectorMapPath -PathType Leaf)) {
    throw "Selector map file not found: $SelectorMapPath"
}

if (-not (Test-Path -LiteralPath $ArtifactsDir -PathType Container)) {
    New-Item -ItemType Directory -Path $ArtifactsDir -Force | Out-Null
}

$flow = Get-Content -LiteralPath $FlowPath -Raw -Encoding UTF8 | ConvertFrom-Json
$selectorMap = Get-Content -LiteralPath $SelectorMapPath -Raw -Encoding UTF8 | ConvertFrom-Json
$webSocketUrl = Wait-CdpTarget -Port $RemoteDebugPort -TimeoutSeconds 90

$session = New-CdpSession -WebSocketUrl $webSocketUrl -RemoteDebugPort $RemoteDebugPort
$flowState = @{}
$summary = [ordered]@{
    flowId = $flow.id
    startedAt = (Get-Date).ToString('o')
    status = 'running'
    steps = @()
}

function Start-CdpConsoleListener {
    param([string]$WebSocketUrl)
    try { [SpotXLabCdpClient]::ConsoleListenerStop.Reset() } catch {}
    $ps = [powershell]::Create()
    $null = $ps.AddScript({
        param($url)
        try { [SpotXLabCdpClient]::ListenConsole($url, 300000) } catch {}
    })
    $null = $ps.AddParameter("url", $WebSocketUrl)
    $asyncResult = $ps.BeginInvoke()
    return @{ PowerShell = $ps; AsyncResult = $asyncResult }
}

try {
    Invoke-Cdp -Session $session -Method 'Runtime.enable' -ParamsJson '{}' | Out-Null
    Invoke-Cdp -Session $session -Method 'Network.enable' -ParamsJson '{}' | Out-Null
    Invoke-Cdp -Session $session -Method 'Log.enable' -ParamsJson '{}' | Out-Null
    Invoke-Cdp -Session $session -Method 'Page.enable' -ParamsJson '{}' | Out-Null
    $consoleListener = Start-CdpConsoleListener -WebSocketUrl $webSocketUrl
    Write-Host "[CDP] Console listener started. logDiag messages will appear below as [CDP] prefixed lines." -ForegroundColor Cyan
    $semanticInstall = Install-SemanticRuntime -Session $session

    $summary.preflightRuntimeMode = if ($flow.metadata -and $flow.metadata.runtimeMode) { [string]$flow.metadata.runtimeMode } else { 'unknown' }
    if ($flow.metadata -and $flow.metadata.runtimeMode) {
        Wait-FlowRuntimeReady -Session $session -RuntimeMode $summary.preflightRuntimeMode
    }
    else {
        Wait-FlowRuntimeReady -Session $session -RuntimeMode 'unknown'
    }

    Add-FlowStepResult -Summary $summary -Type 'runtime-readiness' -Result @{ status = 'ok' }
    Add-FlowStepResult -Summary $summary -Type 'semantic-runtime' -Result $semanticInstall

    $flowStartScreenshot = Join-Path $ArtifactsDir 'flow-start-screenshot.png'
    $flowStartSnapshot = Join-Path $ArtifactsDir 'flow-start-snapshot.json'
    Save-CdpScreenshot -Session $session -FilePath $flowStartScreenshot
    Save-CdpSnapshot -Session $session -FilePath $flowStartSnapshot
    Add-FlowStepResult -Summary $summary -Type 'screenshot-flow-start' -Result @{ file = $flowStartScreenshot }
    Add-FlowStepResult -Summary $summary -Type 'snapshot-flow-start' -Result @{ file = $flowStartSnapshot }

    $stepIndex = 0
    $actionCount = @($flow.actions).Count
    foreach ($step in @($flow.actions)) {
        $stepIndex++
        $stepType = if ($step.PSObject.Properties.Name -contains 'type' -and $step.type) {
            [string]$step.type
        }
        elseif ($step.PSObject.Properties.Name -contains 'action' -and $step.action) {
            'semanticAction'
        }
        elseif ($step.PSObject.Properties.Name -contains 'assert' -and $step.assert) {
            'semanticAssert'
        }
        else {
            throw "Flow step requires either 'type', 'action', or 'assert'."
        }

        $stepResult = [ordered]@{
            type = $stepType
            status = 'ok'
            name = if ($step.PSObject.Properties.Name -contains 'name') { [string]$step.name } else { [string]$stepIndex }
        }

        switch ($stepType) {
            'semanticAction' {
                Install-SemanticRuntime -Session $session | Out-Null
                $actionName = [string]$step.action
                $payload = Get-StepPayload -Step $step -FlowState $flowState
                $result = Invoke-SemanticAction -Session $session -ActionName $actionName -Payload $payload
                $stepResult.result = $result
                if (-not $result -or $result.success -ne $true) {
                    $stepResult.status = 'fail'
                    $details = try {
                        $result | ConvertTo-Json -Depth 20 -Compress
                    } catch {
                        [string]$result
                    }
                    throw "Semantic action failed: $actionName. $details"
                }
            }
            'semanticAssert' {
                Install-SemanticRuntime -Session $session | Out-Null
                $assertName = [string]$step.assert
                $payload = Get-StepPayload -Step $step -FlowState $flowState
                $timeoutMs = if ($step.PSObject.Properties.Name -contains 'timeoutMs') { [int]$step.timeoutMs } else { 10000 }
                $intervalMs = if ($step.PSObject.Properties.Name -contains 'intervalMs') { [int]$step.intervalMs } else { 250 }
                $result = Invoke-SemanticAssert -Session $session -AssertName $assertName -Payload $payload -TimeoutMs $timeoutMs -IntervalMs $intervalMs
                $stepResult.result = $result
                if (-not $result -or $result.pass -ne $true) {
                    $stepResult.status = 'fail'
                    $details = try {
                        $result | ConvertTo-Json -Depth 20 -Compress
                    } catch {
                        [string]$result
                    }
                    throw "Semantic assert failed: $assertName. $details"
                }
            }
            'playwrightAction' {
                $result = Invoke-PlaywrightOnlineAction -RemoteDebugPort $RemoteDebugPort -ArtifactsDir $ArtifactsDir -Step $step -FlowState $flowState
                $stepResult.result = $result
                if (-not $result -or $result.success -ne $true) {
                    $stepResult.status = 'fail'
                    $details = try {
                        $result | ConvertTo-Json -Depth 20 -Compress
                    } catch {
                        [string]$result
                    }
                    throw "Playwright action failed: $details"
                }
                try {
                    Install-SemanticRuntime -Session $session | Out-Null
                }
                catch {
                }
            }
            'screenshot' {
                $label = if ($step.PSObject.Properties.Name -contains 'name' -and $step.name) { [string]$step.name } else { [string]$stepIndex }
                $file = Join-Path $ArtifactsDir ("screenshot-{0}.png" -f $label)
                Save-CdpScreenshot -Session $session -FilePath $file
                $stepResult.output = $file
            }
            'visualIcon' {
                $selectors = Get-SelectorCandidates -Step $step -SelectorMap $selectorMap
                if (-not $selectors -or -not $selectors.Count) {
                    throw "visualIcon step requires selector/selectorKey in spotify-selectors.json."
                }
                $selector = [string]$selectors[0]
                $label = if ($step.PSObject.Properties.Name -contains 'name' -and $step.name) { [string]$step.name } else { [string]$stepIndex }
                $mode = if ($step.PSObject.Properties.Name -contains 'mode' -and $step.mode) { [string]$step.mode.ToString().ToLowerInvariant() } else { 'assert' }
                $padding = if ($step.PSObject.Properties.Name -contains 'padding' -and $null -ne $step.padding) { [int]$step.padding } else { 2 }
                $scale = if ($step.PSObject.Properties.Name -contains 'scale' -and $null -ne $step.scale) { [int]$step.scale } else { 1 }
                $file = Join-Path $ArtifactsDir ("icon-{0}.png" -f $label)

                if ($mode -eq 'capture') {
                    $referenceKey = if ($step.PSObject.Properties.Name -contains 'reference' -and $step.reference) { [string]$step.reference } else { '' }
                    if ([string]::IsNullOrWhiteSpace($referenceKey)) {
                        throw "visualIcon step in capture mode requires 'reference' key."
                    }

                    $capture = Save-CdpElementScreenshot -Session $session -Selector $selector -FilePath $file -Padding $padding -Scale $scale
                    if (-not $capture -or -not $capture.file) {
                        $stepResult.status = 'fail'
                        throw "visualIcon capture failed for selector '$selector'"
                    }

                    $flowState[$referenceKey] = $capture.file
                    $stepResult.result = [ordered]@{
                        mode = 'capture'
                        selector = $selector
                        file = $capture.file
                        storedAs = $referenceKey
                    }
                    break
                }

                $expectedState = if ($step.PSObject.Properties.Name -contains 'expectedState' -and $step.expectedState) { [string]$step.expectedState.ToString().ToLowerInvariant() } else { '' }
                $pauseReference = if ($step.PSObject.Properties.Name -contains 'pauseReference' -and $step.pauseReference) { [string]$step.pauseReference } else { '' }
                $playReference = if ($step.PSObject.Properties.Name -contains 'playReference' -and $step.playReference) { [string]$step.playReference } else { '' }
                if ([string]::IsNullOrWhiteSpace($pauseReference) -or [string]::IsNullOrWhiteSpace($playReference)) {
                    throw "visualIcon assert mode requires pauseReference and playReference."
                }

                $pauseReferencePath = Resolve-VisualIconReferencePath -FlowState $flowState -Reference $pauseReference
                $playReferencePath = Resolve-VisualIconReferencePath -FlowState $flowState -Reference $playReference
                $current = Save-CdpElementScreenshot -Session $session -Selector $selector -FilePath $file -Padding $padding -Scale $scale
                if (-not $current -or -not $current.data) {
                    throw "visualIcon assertion failed to capture element for selector '$selector'"
                }

                $pauseReferenceData = Read-Base64FromImageFile -FilePath $pauseReferencePath
                $playReferenceData = Read-Base64FromImageFile -FilePath $playReferencePath
                $pauseDistance = Measure-ImageDistance -Base64A $current.data -Base64B $pauseReferenceData
                $playDistance = Measure-ImageDistance -Base64A $current.data -Base64B $playReferenceData
                if ($null -eq $pauseDistance -or $null -eq $playDistance) {
                    throw "visualIcon step failed to measure image distance."
                }

                $bestState = if ($pauseDistance -le $playDistance) { 'pause' } else { 'play' }
                $bestDistance = if ($bestState -eq 'pause') { $pauseDistance } else { $playDistance }
                $otherDistance = if ($bestState -eq 'pause') { $playDistance } else { $pauseDistance }
                $distanceGap = [Math]::Abs($pauseDistance - $playDistance)
                $maxDistance = if ($step.PSObject.Properties.Name -contains 'maxDistance' -and $null -ne $step.maxDistance) { [double]$step.maxDistance } else { 0.22 }
                $minGap = if ($step.PSObject.Properties.Name -contains 'minGap' -and $null -ne $step.minGap) { [double]$step.minGap } else { 0.02 }

                $stepResult.result = [ordered]@{
                    mode = 'assert'
                    selector = $selector
                    pauseDistance = $pauseDistance
                    playDistance = $playDistance
                    gap = [Math]::Round($distanceGap, 6)
                    bestMatch = $bestState
                    selectedDistance = $bestDistance
                    otherDistance = $otherDistance
                    expectedState = $expectedState
                    maxDistance = $maxDistance
                    minGap = $minGap
                    file = $current.file
                    pauseReference = $pauseReference
                    playReference = $playReference
                }

                $failReasons = @()
                if (-not [string]::IsNullOrWhiteSpace($expectedState) -and $bestState -ne $expectedState) {
                    $failReasons += "best visual icon '$bestState' does not match expected '$expectedState'"
                }
                if ($bestDistance -gt $maxDistance) {
                    $failReasons += "best distance $bestDistance exceeds maxDistance $maxDistance"
                }
                if ($distanceGap -lt $minGap) {
                    $failReasons += "distance gap $distanceGap is below minGap $minGap"
                }

                if ($failReasons.Count -gt 0) {
                    $stepResult.status = 'fail'
                    $stepResult.result.failReasons = $failReasons
                    throw "Visual icon assertion failed: $($failReasons -join '; ')"
                }
            }
            'snapshot' {
                $label = if ($step.PSObject.Properties.Name -contains 'name' -and $step.name) { [string]$step.name } else { [string]$stepIndex }
                $file = Join-Path $ArtifactsDir ("snapshot-{0}.json" -f $label)
                Save-CdpSnapshot -Session $session -FilePath $file
                $stepResult.output = $file
            }
            'exportStudifyDownloadCache' {
                $outputPath = if ($step.PSObject.Properties.Name -contains 'outputPath' -and $step.outputPath) {
                    [string]$step.outputPath
                }
                else {
                    'labs/spotx-lab/workspace/default/studify-download-cache.seed.json'
                }
                $requiredPlaylists = if ($step.PSObject.Properties.Name -contains 'requiredPlaylists' -and $step.requiredPlaylists) {
                    @($step.requiredPlaylists | ForEach-Object { [string]$_ })
                }
                else {
                    @()
                }
                $stepResult.result = Export-StudifyDownloadCache -Session $session -OutputPath $outputPath -RequiredPlaylists $requiredPlaylists
            }
            'click' {
                $selectors = Get-SelectorCandidates -Step $step -SelectorMap $selectorMap
                if (-not $selectors -or -not $selectors.Count) {
                    throw "Flow step requires selector list selector/selectorKey in spotify-selectors.json."
                }
                $playlistName = if ($step.PSObject.Properties.Name -contains 'playlistName') { [string]$step.playlistName } else { '' }
                $text = if ($step.PSObject.Properties.Name -contains 'text') { [string]$step.text } else { '' }
                $index = if ($step.PSObject.Properties.Name -contains 'index' -and $null -ne $step.index) { [int]$step.index } else { -1 }
                $result = Invoke-ElementAction -Session $session -Selectors $selectors -Action 'click' -PlaylistName $playlistName -Text $text -Index $index
                if (-not $result -or -not $result.success) {
                    $stepResult.status = 'fail'
                    $stepResult.result = $result
                    if ($result) {
                        $details = try {
                            $result | ConvertTo-Json -Depth 20 -Compress
                        } catch {
                            [string]$result
                        }
                        throw "Click action failed: $details"
                    }
                    throw 'Click action failed: no result from runtime evaluation'
                }
                $stepResult.result = $result
            }
            'realClick' {
                $selectors = Get-SelectorCandidates -Step $step -SelectorMap $selectorMap
                if (-not $selectors -or -not $selectors.Count) {
                    throw "Real click step requires selector list selector/selectorKey in spotify-selectors.json."
                }
                $playlistName = if ($step.PSObject.Properties.Name -contains 'playlistName') { [string]$step.playlistName } else { '' }
                $text = if ($step.PSObject.Properties.Name -contains 'text') { [string]$step.text } else { '' }
                $index = if ($step.PSObject.Properties.Name -contains 'index' -and $null -ne $step.index) { [int]$step.index } else { -1 }
                $result = Invoke-RealElementClick -Session $session -Selectors $selectors -PlaylistName $playlistName -Text $text -Index $index
                if (-not $result -or $result.success -ne $true) {
                    $stepResult.status = 'fail'
                    $stepResult.result = $result
                    $details = try {
                        $result | ConvertTo-Json -Depth 20 -Compress
                    } catch {
                        [string]$result
                    }
                    throw "Real click action failed: $details"
                }
                $stepResult.result = $result
            }
            'realDrag' {
                $selectors = Get-SelectorCandidates -Step $step -SelectorMap $selectorMap
                if (-not $selectors -or -not $selectors.Count) {
                    throw "Real drag step requires selector list selector/selectorKey in spotify-selectors.json."
                }
                $playlistName = if ($step.PSObject.Properties.Name -contains 'playlistName') { [string]$step.playlistName } else { '' }
                $text = if ($step.PSObject.Properties.Name -contains 'text') { [string]$step.text } else { '' }
                $index = if ($step.PSObject.Properties.Name -contains 'index' -and $null -ne $step.index) { [int]$step.index } else { -1 }
                $deltaX = if ($step.PSObject.Properties.Name -contains 'deltaX' -and $null -ne $step.deltaX) { [double]$step.deltaX } else { 72 }
                $deltaY = if ($step.PSObject.Properties.Name -contains 'deltaY' -and $null -ne $step.deltaY) { [double]$step.deltaY } else { 38 }
                $result = Invoke-RealElementDrag -Session $session -Selectors $selectors -PlaylistName $playlistName -Text $text -Index $index -DeltaX $deltaX -DeltaY $deltaY
                if (-not $result -or $result.success -ne $true) {
                    $stepResult.status = 'fail'
                    $stepResult.result = $result
                    $details = try {
                        $result | ConvertTo-Json -Depth 20 -Compress
                    } catch {
                        [string]$result
                    }
                    throw "Real drag action failed: $details"
                }
                $stepResult.result = $result
            }
            'keyPress' {
                $key = if ($step.PSObject.Properties.Name -contains 'key' -and $step.key) { [string]$step.key } else { 'Space' }
                $code = if ($step.PSObject.Properties.Name -contains 'code' -and $step.code) { [string]$step.code } else { $key }
                $text = if ($step.PSObject.Properties.Name -contains 'text') { [string]$step.text } else { '' }
                $virtualKey = if ($step.PSObject.Properties.Name -contains 'windowsVirtualKeyCode' -and $null -ne $step.windowsVirtualKeyCode) { [int]$step.windowsVirtualKeyCode } else { 0 }
                if ($key -eq 'Space' -and -not $virtualKey) {
                    $virtualKey = 32
                    $code = 'Space'
                    $text = ' '
                }
                $effectiveKey = if ($key -eq 'Space') { ' ' } else { $key }
                $downParams = @{
                    type = 'keyDown'
                    key = $effectiveKey
                    code = $code
                    windowsVirtualKeyCode = $virtualKey
                    nativeVirtualKeyCode = $virtualKey
                    text = $text
                } | ConvertTo-Json -Depth 10 -Compress
                $upParams = @{
                    type = 'keyUp'
                    key = $effectiveKey
                    code = $code
                    windowsVirtualKeyCode = $virtualKey
                    nativeVirtualKeyCode = $virtualKey
                } | ConvertTo-Json -Depth 10 -Compress
                Invoke-Cdp -Session $session -Method 'Input.dispatchKeyEvent' -ParamsJson $downParams -TimeoutMs 5000 | Out-Null
                Invoke-Cdp -Session $session -Method 'Input.dispatchKeyEvent' -ParamsJson $upParams -TimeoutMs 5000 | Out-Null
                $stepResult.result = @{ success = $true; action = 'keyPress'; key = $key; code = $code }
            }
            'nativeKeyPress' {
                $key = if ($step.PSObject.Properties.Name -contains 'key' -and $step.key) { [string]$step.key } else { 'Space' }
                $result = Invoke-NativeKeyPress -Session $session -ArtifactsDir $ArtifactsDir -Key $key
                if (-not $result -or $result.success -ne $true) {
                    $stepResult.status = 'fail'
                    $stepResult.result = $result
                    $details = try {
                        $result | ConvertTo-Json -Depth 20 -Compress
                    } catch {
                        [string]$result
                    }
                    throw "Native key press action failed: $details"
                }
                $stepResult.result = $result
            }
            'hover' {
                $selectors = Get-SelectorCandidates -Step $step -SelectorMap $selectorMap
                if (-not $selectors -or -not $selectors.Count) {
                    throw "Hover step requires selector list selector/selectorKey in spotify-selectors.json."
                }
                $playlistName = if ($step.PSObject.Properties.Name -contains 'playlistName') { [string]$step.playlistName } else { '' }
                $text = if ($step.PSObject.Properties.Name -contains 'text') { [string]$step.text } else { '' }
                $index = if ($step.PSObject.Properties.Name -contains 'index' -and $null -ne $step.index) { [int]$step.index } else { -1 }
                $result = Invoke-ElementAction -Session $session -Selectors $selectors -Action 'hover' -PlaylistName $playlistName -Text $text -Index $index
                if (-not $result -or -not $result.success) {
                    $stepResult.status = 'fail'
                    $stepResult.result = $result
                    throw "Hover action failed: $($result.reason)"
                }
                $stepResult.result = $result
                Start-Sleep -Milliseconds 500
            }
            'assert' {
                $condition = if ($step.PSObject.Properties.Name -contains 'condition') { [string]$step.condition } else { '' }
                if (-not $condition) {
                    throw "Assert step requires 'condition' field."
                }
                $timeoutMs = if ($step.PSObject.Properties.Name -contains 'timeoutMs') { [int]$step.timeoutMs } else { 10000 }
                $intervalMs = if ($step.PSObject.Properties.Name -contains 'intervalMs') { [int]$step.intervalMs } else { 250 }
                $state = Invoke-FlowCondition -Session $session -Condition $condition -TimeoutMs $timeoutMs -IntervalMs $intervalMs -FlowState $flowState
                $stepResult.result = $state
                if (-not $state -or -not $state.pass) {
                    $stepResult.status = 'fail'
                    throw "Assert failed: $condition. $(if($state.error){$state.error}else{'condition was false'})"
                }
            }
            'waitFor' {
                $condition = if ($step.PSObject.Properties.Name -contains 'condition') { [string]$step.condition } else { '' }
                if (-not $condition) {
                    throw "waitFor step requires 'condition' field."
                }
                $timeoutMs = if ($step.PSObject.Properties.Name -contains 'timeoutMs') { [int]$step.timeoutMs } else { 10000 }
                $intervalMs = if ($step.PSObject.Properties.Name -contains 'intervalMs') { [int]$step.intervalMs } else { 250 }
                $state = Invoke-FlowCondition -Session $session -Condition $condition -TimeoutMs $timeoutMs -IntervalMs $intervalMs -FlowState $flowState
                $stepResult.result = $state
                if (-not $state -or -not $state.pass) {
                    $stepResult.status = 'fail'
                    throw "waitFor timed out: $condition. $(if($state.error){$state.error}else{'condition was false'})"
                }
            }
            'capture' {
                $name = if ($step.PSObject.Properties.Name -contains 'name' -and $step.name) { [string]$step.name } else { "capture-$stepIndex" }
                $expression = if ($step.PSObject.Properties.Name -contains 'expression' -and $step.expression) { [string]$step.expression } else { '' }
                if (-not $expression) {
                    throw "Capture step requires an expression."
                }
                $expression = Resolve-FlowExpression -Expression $expression -Values $flowState
                $captured = Invoke-CdpEvaluate -Session $session -Expression $expression -TimeoutMs 8000
                $flowState[$name] = $captured
                $outputFile = $null
                if ($step.PSObject.Properties.Name -contains 'outputFile' -and $step.outputFile) {
                    $outputFile = [string]$step.outputFile
                    $resolvedOutputFile = if ([System.IO.Path]::IsPathRooted($outputFile)) {
                        [System.IO.Path]::GetFullPath($outputFile)
                    }
                    else {
                        [System.IO.Path]::GetFullPath((Join-Path $ArtifactsDir $outputFile))
                    }
                    $outputParent = Split-Path -Parent $resolvedOutputFile
                    if ($outputParent -and -not (Test-Path -LiteralPath $outputParent -PathType Container)) {
                        New-Item -ItemType Directory -Path $outputParent -Force | Out-Null
                    }
                    $captured | ConvertTo-Json -Depth 80 | Set-Content -LiteralPath $resolvedOutputFile -Encoding UTF8
                    $outputFile = $resolvedOutputFile
                }
                $stepResult.result = [ordered]@{
                    capturedAs = $name
                    value = $captured
                    outputFile = $outputFile
                }
            }
            'wait' {
                $delay = if ($step.PSObject.Properties.Name -contains 'milliseconds') { [int]$step.milliseconds } else { 1000 }
                $effectiveDelay = $delay
                Start-Sleep -Milliseconds $effectiveDelay
                $stepResult.durationMs = $delay
                $stepResult.effectiveDurationMs = $effectiveDelay
            }
            default {
                throw "Unknown action type: $($step.type)"
            }
        }

        if ($stepIndex -lt $actionCount) {
            Start-Sleep -Milliseconds 1000
        }

        $summary.steps += $stepResult
    }

    $flowEndScreenshot = Join-Path $ArtifactsDir 'flow-end-screenshot.png'
    $flowEndSnapshot = Join-Path $ArtifactsDir 'flow-end-snapshot.json'
    Save-CdpScreenshot -Session $session -FilePath $flowEndScreenshot
    Save-CdpSnapshot -Session $session -FilePath $flowEndSnapshot
    Add-FlowStepResult -Summary $summary -Type 'screenshot-flow-end' -Result @{ file = $flowEndScreenshot }
    Add-FlowStepResult -Summary $summary -Type 'snapshot-flow-end' -Result @{ file = $flowEndSnapshot }

    $summary.status = 'passed'
    $summary.completedAt = (Get-Date).ToString('o')
}
catch {
    $summary.status = 'failed'
    $summary.error = $_.ToString()
    $summary.completedAt = (Get-Date).ToString('o')
    throw
}
finally {
    if ($consoleListener -and $consoleListener.PowerShell) {
        try { [SpotXLabCdpClient]::ConsoleListenerStop.Set() } catch {}
        try { $consoleListener.PowerShell.Stop() } catch {}
        try { $consoleListener.PowerShell.Dispose() } catch {}
    }
    $hookFile = Join-Path $ArtifactsDir 'hooks.jsonl'
    $session.Hooks | ForEach-Object {
        $json = $_ | ConvertTo-Json -Depth 20 -Compress
        Add-Content -LiteralPath $hookFile -Value $json -Encoding UTF8
    }

    $summaryFile = Join-Path $ArtifactsDir 'flow-summary.json'
    $summary | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $summaryFile -Encoding UTF8
    Close-CdpSession -Session $session
}

$summary
