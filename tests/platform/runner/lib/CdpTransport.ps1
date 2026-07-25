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

function Start-CdpConsoleListener {
    param([Parameter(Mandatory = $true)] [string]$WebSocketUrl)

    try { [SpotXLabCdpClient]::ConsoleListenerStop.Reset() } catch {}
    $powerShell = [powershell]::Create()
    $null = $powerShell.AddScript({
        param($Url)
        try { [SpotXLabCdpClient]::ListenConsole($Url, 300000) } catch {}
    })
    $null = $powerShell.AddParameter('Url', $WebSocketUrl)
    $asyncResult = $powerShell.BeginInvoke()

    return @{ PowerShell = $powerShell; AsyncResult = $asyncResult }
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
            $containsConnectAuthorizationSecret = (
                $Method -eq 'Runtime.evaluate' -and
                $ParamsJson -match '__studifyConnectRunnerAuthorization' -and
                $ParamsJson -match '(?i)nonce'
            )
            $Session.Hooks += [pscustomobject]@{
                direction = 'out'
                method = $Method
                paramsJson = if ($containsConnectAuthorizationSecret) { '[REDACTED_CONNECT_RUNNER_AUTHORIZATION]' } else { $ParamsJson }
                at = (Get-Date).ToString('o')
            }

            $raw = [SpotXLabCdpClient]::Send($Session.WebSocketUrl, $Method, $ParamsJson, $TimeoutMs)
            if (-not $raw) {
                throw "CDP timeout waiting for $Method"
            }

            $Session.Hooks += [pscustomobject]@{
                direction = 'in'
                raw = if ($containsConnectAuthorizationSecret) { '[REDACTED_CONNECT_RUNNER_AUTHORIZATION_RESULT]' } else { $raw }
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
