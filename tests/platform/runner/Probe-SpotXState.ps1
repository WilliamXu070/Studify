param(
    [int]$RemoteDebugPort = 9223,
    [int]$IntervalMs = 500,
    [int]$DurationSeconds = 0,
    [switch]$Deep,
    [string]$ArtifactsDir = (Join-Path (Get-Location) 'tests/platform/artifacts/spotx-state-probes')
)

$ErrorActionPreference = 'Stop'

if ($IntervalMs -lt 100) {
    $IntervalMs = 100
}

if (-not ([System.Management.Automation.PSTypeName]'SpotXStateProbeCdpClient').Type) {
    Add-Type -AssemblyName System.Net.Http
    Add-Type @"
using System;
using System.Net.WebSockets;
using System.Text;
using System.Threading;

public static class SpotXStateProbeCdpClient {
    public static string Send(string webSocketUrl, string method, string paramsJson, int timeoutMs = 5000) {
        using (var socket = new ClientWebSocket()) {
            socket.ConnectAsync(new Uri(webSocketUrl), CancellationToken.None).GetAwaiter().GetResult();

            var payload = "{\"id\":1,\"method\":\"" + method + "\",\"params\":" + paramsJson + "}";
            var bytes = Encoding.UTF8.GetBytes(payload);
            socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None).GetAwaiter().GetResult();

            var responseBuilder = new StringBuilder();
            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (DateTime.UtcNow < deadline) {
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
            }
        }

        return "";
    }
}
"@
}

function Get-CdpTarget {
    param([int]$Port)

    $targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 3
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

function Invoke-Cdp {
    param(
        [Parameter(Mandatory = $true)] [string]$WebSocketUrl,
        [Parameter(Mandatory = $true)] [string]$Method,
        [Parameter(Mandatory = $true)] [string]$ParamsJson,
        [int]$TimeoutMs = 5000
    )

    $raw = [SpotXStateProbeCdpClient]::Send($WebSocketUrl, $Method, $ParamsJson, $TimeoutMs)
    if (-not $raw) {
        throw "CDP timeout waiting for $Method"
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
        [int]$TimeoutMs = 5000
    )

    $params = @{
        expression = $Expression
        returnByValue = $true
        awaitPromise = $true
        userGesture = $false
    } | ConvertTo-Json -Depth 20 -Compress

    $result = Invoke-Cdp -WebSocketUrl $WebSocketUrl -Method 'Runtime.evaluate' -ParamsJson $params -TimeoutMs $TimeoutMs
    if ($result -and $result.result -and ($null -ne $result.result.value)) {
        return [string]$result.result.value
    }
    return ''
}

function Save-CdpScreenshot {
    param(
        [Parameter(Mandatory = $true)] [string]$WebSocketUrl,
        [Parameter(Mandatory = $true)] [string]$FilePath
    )

    $params = @{ format = 'png'; fromSurface = $true } | ConvertTo-Json -Depth 5 -Compress
    $result = Invoke-Cdp -WebSocketUrl $WebSocketUrl -Method 'Page.captureScreenshot' -ParamsJson $params -TimeoutMs 10000
    if ($result -and $result.data) {
        [System.IO.File]::WriteAllBytes($FilePath, [Convert]::FromBase64String($result.data))
    }
}

function Test-StopShortcut {
    try {
        if (-not [Console]::KeyAvailable) {
            return $false
        }

        $key = [Console]::ReadKey($true)
        return ($key.Key -eq 'K') -and (($key.Modifiers -band [ConsoleModifiers]::Control) -ne 0)
    }
    catch [System.InvalidOperationException] {
        return $false
    }
}

function Get-UniqueValues {
    param(
        [object[]]$Samples,
        [string]$Path
    )

    $values = New-Object System.Collections.Generic.List[string]
    foreach ($sample in $Samples) {
        $cursor = $sample
        foreach ($part in $Path.Split('.')) {
            if ($null -eq $cursor -or -not ($cursor.PSObject.Properties.Name -contains $part)) {
                $cursor = $null
                break
            }
            $cursor = $cursor.$part
        }
        if ($null -ne $cursor) {
            $value = [string]$cursor
            if ($values -notcontains $value) {
                $values.Add($value)
            }
        }
    }
    return @($values.ToArray())
}

function Get-Transitions {
    param(
        [object[]]$Samples,
        [string[]]$Paths
    )

    $transitions = New-Object System.Collections.Generic.List[object]
    $previous = @{}
    foreach ($sample in $Samples) {
        foreach ($path in $Paths) {
            $cursor = $sample
            foreach ($part in $path.Split('.')) {
                if ($null -eq $cursor -or -not ($cursor.PSObject.Properties.Name -contains $part)) {
                    $cursor = $null
                    break
                }
                $cursor = $cursor.$part
            }
            $value = if ($null -eq $cursor) { '<null>' } else { [string]$cursor }
            if ($previous.ContainsKey($path) -and $previous[$path] -ne $value) {
                $transitions.Add([ordered]@{
                    at = $sample.capturedAt
                    path = $path
                    from = $previous[$path]
                    to = $value
                })
            }
            $previous[$path] = $value
        }
    }
    return @($transitions.ToArray())
}

$probeExpression = @'
(() => {
  const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const attr = (node, name) => node && node.getAttribute ? node.getAttribute(name) : null;
  const objectTag = (value) => Object.prototype.toString.call(value).replace(/^\[object\s+|\]$/g, '');
  const looksInterestingKey = (key) => /offline|download|available|availability|local|cache|playable|disabled|uri|uid|id|track|playlist|context|state|status|reason|error|enabled|mode|on[A-Z]|click|press|select|activate/i.test(String(key || ''));
  const summarizeValue = (value, depth = 0) => {
    try {
      if (value == null) return value;
      const type = typeof value;
      if (type === 'string') return value.length > 180 ? value.slice(0, 180) + '...' : value;
      if (type === 'number' || type === 'boolean') return value;
      if (type === 'function') return {
        type: 'function',
        name: value.name || '',
        sourcePreview: String(value).replace(/\s+/g, ' ').slice(0, 220)
      };
      if (depth >= 2) return { type: objectTag(value) };
      if (Array.isArray(value)) {
        return {
          type: 'array',
          length: value.length,
          sample: value.slice(0, 5).map((item) => summarizeValue(item, depth + 1))
        };
      }
      if (type === 'object') {
        const keys = Object.keys(value).slice(0, 80);
        const interesting = keys.filter(looksInterestingKey).slice(0, 35);
        const result = {
          type: objectTag(value),
          keys: keys.slice(0, 35),
          interestingKeys: interesting
        };
        if (interesting.length) {
          result.interestingValues = {};
          interesting.forEach((key) => {
            try {
              result.interestingValues[key] = summarizeValue(value[key], depth + 1);
            } catch (error) {
              result.interestingValues[key] = 'error:' + String(error && error.message || error);
            }
          });
        }
        return result;
      }
      return String(value);
    } catch (error) {
      return 'error:' + String(error && error.message || error);
    }
  };
  const getReactFiber = (node) => {
    if (!node) return null;
    const keys = Object.keys(node);
    const direct = keys.find((key) => key.indexOf('__reactFiber$') === 0 || key.indexOf('__reactInternalInstance$') === 0);
    if (direct) return node[direct];
    const props = keys.find((key) => key.indexOf('__reactProps$') === 0);
    if (props && node[props] && node[props].children) return { memoizedProps: node[props], tag: 'react-props-only' };
    return null;
  };
  const getReactProps = (node) => {
    if (!node) return null;
    const key = Object.keys(node).find((name) => name.indexOf('__reactProps$') === 0);
    return key ? node[key] : null;
  };
  const fiberName = (fiber) => {
    const type = fiber && (fiber.elementType || fiber.type);
    if (!type) return '';
    if (typeof type === 'string') return type;
    return type.displayName || type.name || (type.render && (type.render.displayName || type.render.name)) || objectTag(type);
  };
  const summarizeFiber = (fiber, depthLimit = 8) => {
    const chain = [];
    let cursor = fiber;
    let depth = 0;
    while (cursor && depth < depthLimit) {
      const props = cursor.memoizedProps || cursor.pendingProps || null;
      const state = cursor.memoizedState || null;
      chain.push({
        depth,
        tag: cursor.tag,
        key: cursor.key || null,
        name: fiberName(cursor),
        props: summarizeValue(props, 0),
        state: summarizeValue(state, 0)
      });
      cursor = cursor.return;
      depth += 1;
    }
    return chain;
  };
  const describeNode = (node) => {
    if (!node) return null;
    const fiber = getReactFiber(node);
    return {
      tag: node.tagName,
      testid: attr(node, 'data-testid'),
      role: attr(node, 'role'),
      aria: attr(node, 'aria-label'),
      title: attr(node, 'title'),
      href: attr(node, 'href'),
      className: String(node.className || '').slice(0, 160),
      text: normalize(node.textContent).slice(0, 180),
      reactProps: summarizeValue(getReactProps(node), 0),
      fiberChain: summarizeFiber(fiber)
    };
  };
  const closestInterestingAncestor = (node) => {
    if (!node || !node.closest) return node;
    return node.closest('[role="row"], [data-testid*="track" i], [data-testid*="playlist" i], [data-testid*="download" i], button, [role="button"], a, [aria-label*="Download" i], [aria-label*="offline" i]') || node;
  };
  const installEventProbe = () => {
    if (window.__spotxStateProbeEventRecorder && window.__spotxStateProbeEventRecorder.version === '1.0.0') {
      return;
    }
    const events = [];
    const record = (event) => {
      if (!event || !event.isTrusted || !event.target) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      events.unshift({
        capturedAt: new Date().toISOString(),
        type: event.type,
        target: describeNode(target),
        closest: describeNode(closestInterestingAncestor(target)),
        path: event.composedPath ? event.composedPath().filter((node) => node instanceof Element).slice(0, 8).map((node) => describeNode(node)) : []
      });
      while (events.length > 80) events.pop();
    };
    ['click', 'pointerdown', 'pointerup', 'keydown', 'input', 'change'].forEach((name) => {
      document.addEventListener(name, record, true);
    });
    window.__spotxStateProbeEventRecorder = {
      version: '1.0.0',
      events,
      getEvents: () => events
    };
  };
  installEventProbe();
  const visible = (node) => {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
    return !(style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0'));
  };
  const labels = Array.from(document.querySelectorAll('button,[role="button"],a,[aria-label],[title],[data-testid]'))
    .map((node) => ({
      tag: node.tagName,
      testid: attr(node, 'data-testid'),
      role: attr(node, 'role'),
      aria: attr(node, 'aria-label'),
      title: attr(node, 'title'),
      text: normalize(node.textContent).slice(0, 140),
      visible: visible(node)
    }));
  const offlineLabels = labels.filter((item) => /offline|download|downloaded|internet|connection|unavailable|sync|cache/i.test([item.testid, item.role, item.aria, item.title, item.text].filter(Boolean).join(' ')));
  const modeToggle = document.querySelector('[data-studify-mode-toggle]');
  const modeToggleStyle = modeToggle && window.getComputedStyle ? window.getComputedStyle(modeToggle) : null;
  const doc = document.documentElement;
  const fixture = window.__spotxOfflineFixtures || {};
  const seeded = window.__spotxLabSeededAudioState || {};
  const modeStore = window.__studifyModeStore || null;
  const bridge = window.__studifyBridge || null;
  const downloadedLikeSelectors = [
    '[aria-label*="Downloaded" i]',
    '[aria-label*="downloaded" i]',
    '[aria-label*="Download" i]',
    '[title*="Downloaded" i]',
    '[title*="downloaded" i]',
    '[data-testid*="download" i]',
    '[data-spotx-lab-offline-row="true"]',
    '[data-spotx-lab-playable="true"]',
    '[data-spotx-lab-seeded-row="true"]'
  ];
  const downloadedLike = [];
  downloadedLikeSelectors.forEach((selector) => {
    try {
      document.querySelectorAll(selector).forEach((node) => {
        if (downloadedLike.length < 80) {
          const closest = closestInterestingAncestor(node);
          downloadedLike.push({
            selector,
            visible: visible(node),
            node: describeNode(node),
            closest: closest && closest !== node ? describeNode(closest) : null
          });
        }
      });
    } catch (_) {}
  });
  const greenVisibleNodes = Array.from(document.querySelectorAll('svg,path,button,[role="button"],span,div')).filter((node) => {
    if (!visible(node)) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
    const color = style ? String(style.color || '') : '';
    const fill = style ? String(style.fill || '') : '';
    return /30,\s*215,\s*96|29,\s*185,\s*84|#1ed760|rgb\(30,\s*215,\s*96\)/i.test(color + ' ' + fill);
  }).slice(0, 80).map((node) => ({
    tag: node.tagName,
    testid: attr(node, 'data-testid'),
    aria: attr(node, 'aria-label'),
    title: attr(node, 'title'),
    text: normalize(node.textContent).slice(0, 80)
  }));
  const globalKeys = Object.keys(window).filter((key) => /offline|spotx|studify|download|network|connect/i.test(key)).slice(0, 180);
  const scanWebpackModules = () => {
    const requireFn = window.__studifyWebpackRequire || window.__spotxWebpackRequire || null;
    const cache = requireFn && requireFn.c;
    if (!cache) return { available: false, matches: [] };
    const matches = [];
    Object.keys(cache).slice(0, 12000).some((id) => {
      try {
        const exp = cache[id] && cache[id].exports;
        const summary = summarizeValue(exp, 0);
        const serialized = JSON.stringify(summary || {});
        if (/offline|download|available|cache|local/i.test(serialized)) {
          matches.push({ id, summary });
        }
      } catch (_) {}
      return matches.length >= 80;
    });
    return { available: true, matches };
  };
  const safeGlobalValue = (key) => {
    try {
      const value = window[key];
      if (value == null) return null;
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
      if (typeof value === 'object') {
        return {
          type: Object.prototype.toString.call(value),
          keys: Object.keys(value).slice(0, 25)
        };
      }
      return typeof value;
    } catch (error) {
      return 'error:' + String(error && error.message || error);
    }
  };
  const globals = {};
  [
    '__spotxLabRuntimeMode',
    '__spotifyOfflineMode',
    '__spotxNativeOfflineMode',
    '__spotxOfflineFixtureInstalled',
    '__spotxLabRuntimeBoundary',
    '__studifyRuntimeBoundary'
  ].forEach((key) => {
    globals[key] = safeGlobalValue(key);
  });
  return JSON.stringify({
    capturedAt: new Date().toISOString(),
    href: location.href,
    title: document.title,
    readyState: document.readyState,
    navigator: {
      onLine: navigator.onLine
    },
    documentAttrs: {
      studifyMode: attr(doc, 'data-studify-mode'),
      studifyNetworkOffline: attr(doc, 'data-studify-network-offline'),
      studifyOfflineLocked: attr(doc, 'data-studify-offline-locked'),
      studifyOfflineLockReason: attr(doc, 'data-studify-offline-lock-reason'),
      spotxRuntimeMode: attr(doc, 'data-spotx-lab-runtime-mode'),
      studifyRuntimeMode: attr(doc, 'data-studify-runtime-mode'),
      spotifyOfflineMode: attr(doc, 'data-spotify-offline-mode')
    },
    studify: {
      modeStoreInstalled: Boolean(modeStore),
      bridgeInstalled: Boolean(bridge),
      mode: modeStore && typeof modeStore.get === 'function' ? modeStore.get() : null,
      isOnlineLocked: modeStore && typeof modeStore.isOnlineLocked === 'function' ? modeStore.isOnlineLocked() : null,
      lockReason: modeStore && typeof modeStore.getLockReason === 'function' ? modeStore.getLockReason() : null,
      reactPatchMounted: Boolean(window.__studifyReactPatch && window.__studifyReactPatch.isMounted && window.__studifyReactPatch.isMounted())
    },
    modeToggle: modeToggle ? {
      visible: visible(modeToggle),
      mode: attr(modeToggle, 'data-studify-mode'),
      onlineLocked: attr(modeToggle, 'data-studify-online-locked'),
      fallback: attr(modeToggle, 'data-studify-fallback'),
      react: attr(modeToggle, 'data-studify-react'),
      aria: attr(modeToggle, 'aria-label'),
      title: attr(modeToggle, 'title'),
      backgroundColor: modeToggleStyle ? modeToggleStyle.backgroundColor : '',
      color: modeToggleStyle ? modeToggleStyle.color : '',
      htmlPreview: String(modeToggle.innerHTML || '').slice(0, 220)
    } : null,
    spotx: {
      runtimeMode: window.__spotxLabRuntimeMode || null,
      spotifyOfflineMode: window.__spotifyOfflineMode === true,
      spotxNativeOfflineMode: window.__spotxNativeOfflineMode === true,
      offlineFixtureInstalled: Boolean(window.__spotxOfflineFixtureInstalled),
      seededAudioInstalled: Boolean(window.__spotxLabSeededAudioState),
      seededRuntimeMode: seeded.runtimeMode || null,
      fixture: {
        enabled: fixture.enabled === true,
        runtimeMode: fixture.runtimeMode || null,
        forceOffline: fixture.forceOffline === true,
        patchNetworkData: fixture.patchNetworkData === true,
        deepElementPatch: fixture.deepElementPatch === true,
        probe: fixture.probe === true
      }
    },
    uiSignals: {
      offlineLabelCount: offlineLabels.length,
      downloadedLikeCount: downloadedLike.length,
      greenVisibleCount: greenVisibleNodes.length,
      bodyMentionsOffline: /offline|downloaded|no internet|connection/i.test(document.body ? document.body.innerText || '' : '')
    },
    offlineLabels: offlineLabels.slice(0, 40),
    downloadedLike: downloadedLike.slice(0, 40),
    greenVisibleNodes: greenVisibleNodes.slice(0, 30),
    recentUiEvents: window.__spotxStateProbeEventRecorder && window.__spotxStateProbeEventRecorder.getEvents ? window.__spotxStateProbeEventRecorder.getEvents().slice(0, 20) : [],
    selectedOrHoveredRows: Array.from(document.querySelectorAll('[aria-selected="true"], [data-testid*="track" i], [role="row"]')).filter(visible).slice(0, 25).map((node) => describeNode(node)),
    webpackProbe: scanWebpackModules(),
    globalKeys,
    globals
  });
})();
'@

$deepProbeExpression = @'
(() => {
  const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const attr = (node, name) => node && node.getAttribute ? node.getAttribute(name) : null;
  const objectTag = (value) => Object.prototype.toString.call(value).replace(/^\[object\s+|\]$/g, '');
  const looksInterestingKey = (key) => /offline|download|available|availability|local|cache|playable|disabled|uri|uid|id|track|playlist|context|state|status|reason|error|enabled|mode|online|network|connection|connect|transport|on[A-Z]|click|press|select|activate/i.test(String(key || ''));
  const safeText = (value, max = 180) => {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return text.length > max ? text.slice(0, max) + '...' : text;
  };
  const summarizeValue = (value, depth = 0) => {
    try {
      if (value == null) return value;
      const type = typeof value;
      if (type === 'string') return safeText(value);
      if (type === 'number' || type === 'boolean') return value;
      if (type === 'function') return {
        type: 'function',
        name: value.name || '',
        sourcePreview: safeText(String(value), 260)
      };
      if (depth >= 2) return { type: objectTag(value) };
      if (Array.isArray(value)) return {
        type: 'array',
        length: value.length,
        sample: value.slice(0, 5).map((item) => summarizeValue(item, depth + 1))
      };
      if (type === 'object') {
        const keys = Object.keys(value).slice(0, 100);
        const interesting = keys.filter(looksInterestingKey).slice(0, 45);
        const result = { type: objectTag(value), keys: keys.slice(0, 45), interestingKeys: interesting };
        if (interesting.length) {
          result.interestingValues = {};
          interesting.forEach((key) => {
            try { result.interestingValues[key] = summarizeValue(value[key], depth + 1); }
            catch (error) { result.interestingValues[key] = 'error:' + String(error && error.message || error); }
          });
        }
        return result;
      }
      return safeText(value);
    } catch (error) {
      return 'error:' + String(error && error.message || error);
    }
  };
  const getReactFiber = (node) => {
    if (!node) return null;
    const key = Object.keys(node).find((name) => name.indexOf('__reactFiber$') === 0 || name.indexOf('__reactInternalInstance$') === 0);
    return key ? node[key] : null;
  };
  const getReactProps = (node) => {
    if (!node) return null;
    const key = Object.keys(node).find((name) => name.indexOf('__reactProps$') === 0);
    return key ? node[key] : null;
  };
  const fiberName = (fiber) => {
    const type = fiber && (fiber.elementType || fiber.type);
    if (!type) return '';
    if (typeof type === 'string') return type;
    return type.displayName || type.name || (type.render && (type.render.displayName || type.render.name)) || objectTag(type);
  };
  const summarizeFiber = (fiber, depthLimit = 10) => {
    const chain = [];
    let cursor = fiber;
    let depth = 0;
    while (cursor && depth < depthLimit) {
      const props = cursor.memoizedProps || cursor.pendingProps || null;
      chain.push({
        depth,
        tag: cursor.tag,
        key: cursor.key || null,
        name: fiberName(cursor),
        props: summarizeValue(props, 0),
        state: summarizeValue(cursor.memoizedState || null, 0)
      });
      cursor = cursor.return;
      depth += 1;
    }
    return chain;
  };
  const visible = (node) => {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
    return !(style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0'));
  };
  const closestInterestingAncestor = (node) => {
    if (!node || !node.closest) return node;
    return node.closest('[role="row"], [data-testid*="track" i], [data-testid*="playlist" i], [data-testid*="download" i], button, [role="button"], a, [aria-label*="Download" i], [aria-label*="offline" i], [aria-label*="connection" i], [aria-label*="internet" i]') || node;
  };
  const describeNode = (node) => {
    if (!node) return null;
    const rect = node.getBoundingClientRect ? node.getBoundingClientRect() : null;
    return {
      tag: node.tagName,
      testid: attr(node, 'data-testid'),
      role: attr(node, 'role'),
      aria: attr(node, 'aria-label'),
      title: attr(node, 'title'),
      href: attr(node, 'href'),
      className: safeText(node.className || '', 180),
      text: safeText(node.textContent || '', 220),
      visible: visible(node),
      rect: rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null,
      reactProps: summarizeValue(getReactProps(node), 0),
      fiberChain: summarizeFiber(getReactFiber(node))
    };
  };
  const installEventProbe = () => {
    if (window.__spotxDeepOfflineProbe && window.__spotxDeepOfflineProbe.version === '1.0.0') return;
    const events = [];
    const record = (event) => {
      if (!event || !event.isTrusted || !event.target) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const path = event.composedPath ? event.composedPath().filter((node) => node instanceof Element).slice(0, 10).map(describeNode) : [];
      events.unshift({
        capturedAt: new Date().toISOString(),
        type: event.type,
        key: event.key || null,
        target: describeNode(target),
        closest: describeNode(closestInterestingAncestor(target)),
        path
      });
      while (events.length > 120) events.pop();
    };
    ['click', 'pointerdown', 'pointerup', 'keydown', 'input', 'change', 'offline', 'online'].forEach((name) => {
      window.addEventListener(name, record, true);
      document.addEventListener(name, record, true);
    });
    window.__spotxDeepOfflineProbe = { version: '1.0.0', events, getEvents: () => events };
  };
  installEventProbe();
  const modeToggle = document.querySelector('[data-studify-mode-toggle]');
  const modeToggleStyle = modeToggle && window.getComputedStyle ? window.getComputedStyle(modeToggle) : null;
  const doc = document.documentElement;
  const modeStore = window.__studifyModeStore || null;
  const bridge = window.__studifyBridge || null;
  const fixture = window.__spotxOfflineFixtures || {};
  const seeded = window.__spotxLabSeededAudioState || {};
  const labels = Array.from(document.querySelectorAll('button,[role="button"],a,[aria-label],[title],[data-testid]')).map((node) => ({
    tag: node.tagName,
    testid: attr(node, 'data-testid'),
    role: attr(node, 'role'),
    aria: attr(node, 'aria-label'),
    title: attr(node, 'title'),
    text: safeText(node.textContent, 160),
    visible: visible(node)
  }));
  const offlineLabels = labels.filter((item) => /offline|download|downloaded|internet|connection|unavailable|sync|cache|local file|waiting|reconnect/i.test([item.testid, item.role, item.aria, item.title, item.text].filter(Boolean).join(' ')));
  const downloadedLike = [];
  [
    '[aria-label*="Downloaded" i]',
    '[aria-label*="downloaded" i]',
    '[aria-label*="Download" i]',
    '[title*="Downloaded" i]',
    '[title*="downloaded" i]',
    '[data-testid*="download" i]',
    '[data-testid*="offline" i]',
    '[data-spotx-lab-offline-row="true"]',
    '[data-spotx-lab-playable="true"]',
    '[data-spotx-lab-seeded-row="true"]'
  ].forEach((selector) => {
    try {
      document.querySelectorAll(selector).forEach((node) => {
        if (downloadedLike.length < 90) downloadedLike.push({ selector, node: describeNode(node), closest: describeNode(closestInterestingAncestor(node)) });
      });
    } catch (_) {}
  });
  const greenVisibleNodes = Array.from(document.querySelectorAll('svg,path,button,[role="button"],span,div')).filter((node) => {
    if (!visible(node)) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
    const joined = [style && style.color, style && style.fill, style && style.backgroundColor].join(' ');
    return /30,\s*215,\s*96|29,\s*185,\s*84|#1ed760|rgb\(30,\s*215,\s*96\)/i.test(joined);
  }).slice(0, 90).map((node) => describeNode(closestInterestingAncestor(node)));
  const safeGlobalValue = (key) => {
    try {
      const value = window[key];
      if (value == null) return null;
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
      if (typeof value === 'function') return { type: 'function', name: value.name || '', sourcePreview: safeText(String(value), 260) };
      return { type: objectTag(value), keys: Object.keys(value).slice(0, 40), summary: summarizeValue(value, 0) };
    } catch (error) {
      return 'error:' + String(error && error.message || error);
    }
  };
  const globalKeys = Object.keys(window).filter((key) => /offline|spotx|studify|download|network|connect|transport|player|remote|event|state/i.test(key)).slice(0, 240);
  const globals = {};
  globalKeys.slice(0, 80).forEach((key) => { globals[key] = safeGlobalValue(key); });
  const scanWebpackModules = () => {
    const requireFn = window.__studifyWebpackRequire || window.__spotxWebpackRequire || null;
    const cache = requireFn && requireFn.c;
    const factories = requireFn && requireFn.m;
    const matches = [];
    const inspect = (id, exp, source) => {
      try {
        const summary = summarizeValue(exp, 0);
        const serialized = JSON.stringify(summary || {}) + ' ' + safeText(source || '', 600);
        if (/offline|download|available|availability|cache|local|network|connection|connectivity|transport|playable/i.test(serialized)) {
          matches.push({ id, summary, sourcePreview: safeText(source || '', 500) });
        }
      } catch (_) {}
    };
    if (cache) {
      Object.keys(cache).some((id) => {
        const source = factories && factories[id] ? String(factories[id]) : '';
        inspect(id, cache[id] && cache[id].exports, source);
        return matches.length >= 100;
      });
    }
    return { available: Boolean(cache), count: matches.length, matches };
  };
  const bodyText = document.body ? document.body.innerText || '' : '';
  return JSON.stringify({
    capturedAt: new Date().toISOString(),
    href: location.href,
    title: document.title,
    readyState: document.readyState,
    navigator: { onLine: navigator.onLine, connection: summarizeValue(navigator.connection || navigator.mozConnection || navigator.webkitConnection || null, 0) },
    documentAttrs: {
      studifyMode: attr(doc, 'data-studify-mode'),
      studifyNetworkOffline: attr(doc, 'data-studify-network-offline'),
      studifyOfflineLocked: attr(doc, 'data-studify-offline-locked'),
      studifyOfflineLockReason: attr(doc, 'data-studify-offline-lock-reason'),
      spotxRuntimeMode: attr(doc, 'data-spotx-lab-runtime-mode'),
      studifyRuntimeMode: attr(doc, 'data-studify-runtime-mode'),
      spotifyOfflineMode: attr(doc, 'data-spotify-offline-mode')
    },
    studify: {
      modeStoreInstalled: Boolean(modeStore),
      bridgeInstalled: Boolean(bridge),
      bridgeVersion: bridge && bridge.version || null,
      reactPatchVersion: window.__studifyReactPatch && window.__studifyReactPatch.version || null,
      mode: modeStore && typeof modeStore.get === 'function' ? modeStore.get() : null,
      isOnlineLocked: modeStore && typeof modeStore.isOnlineLocked === 'function' ? modeStore.isOnlineLocked() : null,
      lockReason: modeStore && typeof modeStore.getLockReason === 'function' ? modeStore.getLockReason() : null,
      reactPatchMounted: Boolean(window.__studifyReactPatch && window.__studifyReactPatch.isMounted && window.__studifyReactPatch.isMounted())
    },
    modeToggle: modeToggle ? {
      visible: visible(modeToggle),
      mode: attr(modeToggle, 'data-studify-mode'),
      onlineLocked: attr(modeToggle, 'data-studify-online-locked'),
      fallback: attr(modeToggle, 'data-studify-fallback'),
      react: attr(modeToggle, 'data-studify-react'),
      aria: attr(modeToggle, 'aria-label'),
      title: attr(modeToggle, 'title'),
      backgroundColor: modeToggleStyle ? modeToggleStyle.backgroundColor : '',
      color: modeToggleStyle ? modeToggleStyle.color : '',
      node: describeNode(modeToggle)
    } : null,
    spotx: {
      runtimeMode: window.__spotxLabRuntimeMode || null,
      spotifyOfflineMode: window.__spotifyOfflineMode === true,
      spotxNativeOfflineMode: window.__spotxNativeOfflineMode === true,
      offlineFixtureInstalled: Boolean(window.__spotxOfflineFixtureInstalled),
      seededAudioInstalled: Boolean(window.__spotxLabSeededAudioState),
      seededRuntimeMode: seeded.runtimeMode || null,
      fixture: {
        enabled: fixture.enabled === true,
        runtimeMode: fixture.runtimeMode || null,
        forceOffline: fixture.forceOffline === true,
        patchNetworkData: fixture.patchNetworkData === true,
        deepElementPatch: fixture.deepElementPatch === true,
        probe: fixture.probe === true
      }
    },
    uiSignals: {
      offlineLabelCount: offlineLabels.length,
      downloadedLikeCount: downloadedLike.length,
      greenVisibleCount: greenVisibleNodes.length,
      bodyMentionsOffline: /offline|downloaded|no internet|connection|unavailable|reconnect/i.test(bodyText)
    },
    offlineLabels: offlineLabels.slice(0, 60),
    downloadedLike: downloadedLike.slice(0, 50),
    greenVisibleNodes: greenVisibleNodes.slice(0, 40),
    recentUiEvents: window.__spotxDeepOfflineProbe && window.__spotxDeepOfflineProbe.getEvents ? window.__spotxDeepOfflineProbe.getEvents().slice(0, 40) : [],
    selectedOrHoveredRows: Array.from(document.querySelectorAll('[aria-selected="true"], [data-testid*="track" i], [role="row"]')).filter(visible).slice(0, 35).map(describeNode),
    webpackProbe: scanWebpackModules(),
    globalKeys,
    globals
  });
})();
'@

$runId = Get-Date -Format 'yyyyMMdd_HHmmss'
if (-not (Test-Path -LiteralPath $ArtifactsDir -PathType Container)) {
    New-Item -ItemType Directory -Path $ArtifactsDir -Force | Out-Null
}
$runDir = Join-Path (Resolve-Path -LiteralPath $ArtifactsDir).Path $runId
New-Item -ItemType Directory -Path $runDir -Force | Out-Null

$samplesFile = Join-Path $runDir 'spotx-state-samples.jsonl'
$summaryFile = Join-Path $runDir 'spotx-state-summary.json'
$screenshotFile = Join-Path $runDir 'spotx-state-final-screenshot.png'

$webSocketUrl = Get-CdpTarget -Port $RemoteDebugPort
Invoke-Cdp -WebSocketUrl $webSocketUrl -Method 'Runtime.enable' -ParamsJson '{}' | Out-Null
Invoke-Cdp -WebSocketUrl $webSocketUrl -Method 'Page.enable' -ParamsJson '{}' | Out-Null

Write-Host "SpotX state probe active."
Write-Host "Artifacts: $runDir"
Write-Host "Navigate Spotify and toggle internet. Press Ctrl+K to stop."

$samples = New-Object System.Collections.Generic.List[object]
$deadline = if ($DurationSeconds -gt 0) { (Get-Date).AddSeconds($DurationSeconds) } else { $null }

try {
    while ($true) {
        if ($deadline -and (Get-Date) -ge $deadline) {
            break
        }
        if (Test-StopShortcut) {
            Write-Host "Stop shortcut received: Ctrl+K."
            break
        }

        try {
            $webSocketUrl = Get-CdpTarget -Port $RemoteDebugPort
            $expression = if ($Deep) { $deepProbeExpression } else { $probeExpression }
            $raw = Invoke-CdpEvaluate -WebSocketUrl $webSocketUrl -Expression $expression -TimeoutMs 5000
            if ($raw) {
                $sample = $raw | ConvertFrom-Json
                $samples.Add($sample)
                Add-Content -LiteralPath $samplesFile -Value ($sample | ConvertTo-Json -Depth 40 -Compress) -Encoding UTF8
                $mode = if ($sample.studify.mode) { $sample.studify.mode } else { '<none>' }
                $toggle = if ($sample.modeToggle -and $sample.modeToggle.mode) { $sample.modeToggle.mode } else { '<none>' }
                $lock = if ($sample.studify.lockReason) { $sample.studify.lockReason } else { '-' }
                Write-Host ("[{0}] navOnline={1} studify={2} toggle={3} lock={4} uiDownloaded={5} offlineLabels={6}" -f `
                    (Get-Date -Format 'HH:mm:ss.fff'),
                    $sample.navigator.onLine,
                    $mode,
                    $toggle,
                    $lock,
                    $sample.uiSignals.downloadedLikeCount,
                    $sample.uiSignals.offlineLabelCount)
            }
        }
        catch {
            Add-Content -LiteralPath $samplesFile -Value (@{ capturedAt = (Get-Date).ToString('o'); error = $_.Exception.Message } | ConvertTo-Json -Compress) -Encoding UTF8
            Write-Warning $_.Exception.Message
        }

        Start-Sleep -Milliseconds $IntervalMs
    }
}
finally {
    try {
        $webSocketUrl = Get-CdpTarget -Port $RemoteDebugPort
        Save-CdpScreenshot -WebSocketUrl $webSocketUrl -FilePath $screenshotFile
    }
    catch {
    }
}

$sampleArray = @($samples.ToArray())
$paths = @(
    'navigator.onLine',
    'studify.mode',
    'studify.isOnlineLocked',
    'studify.lockReason',
    'modeToggle.mode',
    'modeToggle.onlineLocked',
    'modeToggle.backgroundColor',
    'spotx.runtimeMode',
    'spotx.spotifyOfflineMode',
    'spotx.spotxNativeOfflineMode',
    'spotx.fixture.runtimeMode',
    'spotx.fixture.forceOffline',
    'documentAttrs.spotxRuntimeMode',
    'documentAttrs.studifyMode',
    'documentAttrs.studifyOfflineLockReason',
    'uiSignals.downloadedLikeCount',
    'uiSignals.offlineLabelCount',
    'webpackProbe.available'
)

$summary = [ordered]@{
    runId = $runId
    startedAt = if ($sampleArray.Count) { $sampleArray[0].capturedAt } else { $null }
    completedAt = (Get-Date).ToString('o')
    sampleCount = $sampleArray.Count
    intervalMs = $IntervalMs
    deep = [bool]$Deep
    artifactsDir = $runDir
    samplesFile = $samplesFile
    screenshotFile = if (Test-Path -LiteralPath $screenshotFile -PathType Leaf) { $screenshotFile } else { $null }
    valuesSeen = [ordered]@{}
    transitions = Get-Transitions -Samples $sampleArray -Paths $paths
}

foreach ($path in $paths) {
    $summary.valuesSeen[$path] = Get-UniqueValues -Samples $sampleArray -Path $path
}

$summary | ConvertTo-Json -Depth 50 | Set-Content -LiteralPath $summaryFile -Encoding UTF8

Write-Host ''
Write-Host "Probe complete."
Write-Host "Samples: $samplesFile"
Write-Host "Summary: $summaryFile"
if (Test-Path -LiteralPath $screenshotFile -PathType Leaf) {
    Write-Host "Screenshot: $screenshotFile"
}

$summary
