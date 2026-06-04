param(
    [int]$RemoteDebugPort = 9223,
    [string]$Profile = 'default',
    [string]$OutputPath,
    [int]$TimeoutSeconds = 20,
    [int]$MaxElements = 220,
    [switch]$IncludeStorageValues,
    [switch]$NoReactProps,
    [switch]$Print
)

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Net.Http

Add-Type @"
using System;
using System.Net.WebSockets;
using System.Text;
using System.Threading;

public static class SpotXLabUiProbeCdp {
    public static string Eval(string webSocketUrl, string expression) {
        using (var socket = new ClientWebSocket()) {
            socket.ConnectAsync(new Uri(webSocketUrl), CancellationToken.None).GetAwaiter().GetResult();
            var payload = "{\"id\":1,\"method\":\"Runtime.evaluate\",\"params\":{\"expression\":" + JsonString(expression) + ",\"returnByValue\":true,\"awaitPromise\":true}}";
            var bytes = Encoding.UTF8.GetBytes(payload);
            socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None).GetAwaiter().GetResult();

            var buffer = new byte[1024 * 1024];
            var builder = new StringBuilder();
            while (true) {
                var result = socket.ReceiveAsync(new ArraySegment<byte>(buffer), CancellationToken.None).GetAwaiter().GetResult();
                if (result.MessageType == WebSocketMessageType.Close) break;
                builder.Append(Encoding.UTF8.GetString(buffer, 0, result.Count));
                if (result.EndOfMessage) {
                    var text = builder.ToString();
                    if (text.Contains("\"id\":1")) return text;
                    builder.Clear();
                }
            }
        }
        return "";
    }

    private static string JsonString(string value) {
        var builder = new StringBuilder();
        builder.Append('"');
        foreach (var ch in value) {
            switch (ch) {
                case '\\': builder.Append("\\\\"); break;
                case '"': builder.Append("\\\""); break;
                case '\r': builder.Append("\\r"); break;
                case '\n': builder.Append("\\n"); break;
                case '\t': builder.Append("\\t"); break;
                default: builder.Append(ch); break;
            }
        }
        builder.Append('"');
        return builder.ToString();
    }
}
"@

function Get-RepoRoot {
    return (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
}

function Get-DefaultOutputPath {
    param([string]$ProfileName)

    $repoRoot = Get-RepoRoot
    $probeDir = Join-Path $repoRoot "labs\spotx-lab\workspace\$ProfileName\ui-state-probes"
    if (-not (Test-Path -LiteralPath $probeDir -PathType Container)) {
        New-Item -ItemType Directory -Path $probeDir -Force | Out-Null
    }

    $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
    return Join-Path $probeDir "ui-state-$stamp.json"
}

function Get-CdpTarget {
    param([int]$Port)

    $targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 5
    $target = @($targets | Where-Object {
        $_.type -eq 'page' -and $_.webSocketDebuggerUrl
    } | Select-Object -First 1)[0]

    if (-not $target) {
        throw "No Spotify DevTools page found on localhost:$Port."
    }

    return $target
}

function Wait-CdpTarget {
    param(
        [int]$Port,
        [int]$Timeout
    )

    $deadline = (Get-Date).AddSeconds($Timeout)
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

function Invoke-CdpJson {
    param(
        [string]$WebSocketUrl,
        [string]$Expression
    )

    $raw = [SpotXLabUiProbeCdp]::Eval($WebSocketUrl, $Expression)
    if (-not $raw) {
        throw "No response returned from Spotify DevTools."
    }

    $response = $raw | ConvertFrom-Json
    if ($response.exceptionDetails) {
        $description = $null
        if ($response.exceptionDetails.exception -and $response.exceptionDetails.exception.description) {
            $description = $response.exceptionDetails.exception.description
        }
        if (-not $description) {
            $description = $response.exceptionDetails.text
        }
        throw $description
    }

    $value = $response.result.result.value
    if (-not $value) {
        return $response
    }

    return $value | ConvertFrom-Json
}

if ($MaxElements -lt 20) {
    $MaxElements = 20
}

$includeReactProps = -not $NoReactProps
$includeReactLiteral = if ($includeReactProps) { 'true' } else { 'false' }
$includeStorageLiteral = if ($IncludeStorageValues) { 'true' } else { 'false' }

$expression = @'
(() => {
  const config = {
    maxElements: __MAX_ELEMENTS__,
    includeReactProps: __INCLUDE_REACT_PROPS__,
    includeStorageValues: __INCLUDE_STORAGE_VALUES__
  };
  const now = new Date().toISOString();
  const seenElements = new WeakSet();

  function cleanText(value, limit = 260) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit);
  }

  function asBoolAttr(element, name) {
    if (!element || !element.hasAttribute(name)) return null;
    const value = element.getAttribute(name);
    return value === "" ? true : value;
  }

  function attr(element, name) {
    return element && element.getAttribute ? element.getAttribute(name) : null;
  }

  function rectOf(element) {
    const rect = element.getBoundingClientRect();
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      visible: rect.width > 0 && rect.height > 0 && rect.bottom >= 0 && rect.right >= 0 && rect.top <= innerHeight && rect.left <= innerWidth
    };
  }

  function selectorOf(element) {
    if (!element || element.nodeType !== 1) return "";
    const parts = [];
    let cursor = element;
    for (let depth = 0; cursor && cursor.nodeType === 1 && depth < 5; depth += 1, cursor = cursor.parentElement) {
      let part = cursor.tagName.toLowerCase();
      const testid = attr(cursor, "data-testid");
      const id = cursor.id;
      if (id) {
        part += "#" + CSS.escape(id);
        parts.unshift(part);
        break;
      }
      if (testid) {
        part += "[data-testid='" + String(testid).replace(/'/g, "\\'") + "']";
      } else {
        const role = attr(cursor, "role");
        if (role) part += "[role='" + String(role).replace(/'/g, "\\'") + "']";
        const siblings = cursor.parentElement ? Array.from(cursor.parentElement.children).filter((item) => item.tagName === cursor.tagName) : [];
        if (siblings.length > 1) part += ":nth-of-type(" + (siblings.indexOf(cursor) + 1) + ")";
      }
      parts.unshift(part);
    }
    return parts.join(" > ");
  }

  function getReactFiber(element) {
    if (!element) return null;
    const key = Object.keys(element).find((name) => name.startsWith("__reactFiber$") || name.startsWith("__reactInternalInstance$"));
    return key ? element[key] : null;
  }

  function summarizeValue(value, depth = 0) {
    if (value == null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      return value;
    }
    if (typeof value === "function") {
      return "[function]";
    }
    if (depth > 1) {
      if (Array.isArray(value)) return "[array:" + value.length + "]";
      return "[object:" + Object.keys(value).slice(0, 12).join(",") + "]";
    }
    if (Array.isArray(value)) {
      return value.slice(0, 6).map((item) => summarizeValue(item, depth + 1));
    }
    if (typeof value === "object") {
      const out = {};
      for (const key of Object.keys(value).slice(0, 28)) {
        if (/children|ref|owner|store|alternate|stateNode/i.test(key)) continue;
        try {
          out[key] = summarizeValue(value[key], depth + 1);
        } catch (_) {
          out[key] = "[unreadable]";
        }
      }
      return out;
    }
    return String(value);
  }

  function interestingProps(props) {
    if (!props || typeof props !== "object") return null;
    const names = Object.keys(props);
    const wanted = names.filter((key) => (
      /uri|href|id|name|title|artist|album|track|episode|context/i.test(key) ||
      /play|avail|offline|download|disabled|locked|selected|active|state|status|restriction/i.test(key)
    ));
    const out = { propKeys: names.slice(0, 80) };
    for (const key of wanted.slice(0, 40)) {
      try {
        out[key] = summarizeValue(props[key]);
      } catch (_) {
        out[key] = "[unreadable]";
      }
    }
    return out;
  }

  function reactTrail(element) {
    if (!config.includeReactProps) return [];
    const trail = [];
    let fiber = getReactFiber(element);
    for (let depth = 0; fiber && depth < 10; depth += 1, fiber = fiber.return) {
      const type = typeof fiber.type === "string"
        ? fiber.type
        : ((fiber.type && (fiber.type.displayName || fiber.type.name)) || (fiber.elementType && (fiber.elementType.displayName || fiber.elementType.name)) || "");
      const memoized = interestingProps(fiber.memoizedProps);
      const pending = fiber.pendingProps !== fiber.memoizedProps ? interestingProps(fiber.pendingProps) : null;
      if (type || memoized || pending) {
        trail.push({
          depth,
          type,
          key: fiber.key || null,
          memoizedProps: memoized,
          pendingProps: pending
        });
      }
    }
    return trail;
  }

  function elementState(element, category) {
    const style = getComputedStyle(element);
    return {
      category,
      selector: selectorOf(element),
      tag: element.tagName.toLowerCase(),
      text: cleanText(element.innerText || element.textContent || ""),
      role: attr(element, "role"),
      testid: attr(element, "data-testid"),
      encoreId: attr(element, "data-encore-id"),
      ariaLabel: attr(element, "aria-label"),
      title: attr(element, "title"),
      href: attr(element, "href"),
      uri: attr(element, "data-uri") || attr(element, "data-spotx-lab-uri"),
      disabled: Boolean(element.disabled),
      ariaDisabled: attr(element, "aria-disabled"),
      dataDisabled: attr(element, "data-disabled"),
      ariaSelected: attr(element, "aria-selected"),
      ariaChecked: attr(element, "aria-checked"),
      tabIndex: element.tabIndex,
      spotxPlayable: attr(element, "data-spotx-lab-playable"),
      spotxOfflineRow: attr(element, "data-spotx-lab-offline-row"),
      nativeDisabled: asBoolAttr(element, "disabled"),
      classes: String(element.className || "").slice(0, 260),
      rect: rectOf(element),
      style: {
        display: style.display,
        visibility: style.visibility,
        opacity: style.opacity,
        pointerEvents: style.pointerEvents,
        cursor: style.cursor,
        color: style.color,
        backgroundColor: style.backgroundColor
      },
      react: reactTrail(element)
    };
  }

  function collect(selector, category, limit) {
    const out = [];
    try {
      for (const element of document.querySelectorAll(selector)) {
        if (seenElements.has(element)) continue;
        seenElements.add(element);
        out.push(elementState(element, category));
        if (out.length >= limit || out.length >= config.maxElements) break;
      }
    } catch (error) {
      out.push({ category, error: String(error && error.message || error), selector });
    }
    return out;
  }

  function collectStorage(storage, label) {
    const out = [];
    if (!storage) return out;
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      let value = "";
      try {
        value = storage.getItem(key) || "";
      } catch (_) {}
      const item = { area: label, key, length: value.length };
      if (config.includeStorageValues || /spotx|offline|download|playback|player|playlist|track/i.test(key)) {
        item.valuePreview = value.slice(0, config.includeStorageValues ? 4000 : 500);
      }
      out.push(item);
    }
    return out;
  }

  function collectGlobalSignals() {
    const out = [];
    for (const key of Object.keys(window).filter((name) => /spotify|spotx|offline|download|player|webpack|redux|state/i.test(name)).slice(0, 120)) {
      try {
        const value = window[key];
        const item = { key, type: typeof value };
        if (value && typeof value === "object") item.objectKeys = Object.keys(value).slice(0, 60);
        if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") item.value = value;
        out.push(item);
      } catch (error) {
        out.push({ key, error: String(error && error.message || error) });
      }
    }
    return out;
  }

  function collectPlayerRibbon() {
    const selectors = [
      "[data-testid='now-playing-widget']",
      "[data-testid='context-item-info-title']",
      "[data-testid='context-item-link']",
      "[data-testid='player-controls']",
      "[data-testid='control-button-playpause']",
      "[data-testid='playback-progressbar']",
      "[data-testid='volume-bar']",
      "[data-spotx-lab-bottom-ribbon]",
      "[data-spotx-lab-side-panel]",
      "footer",
      "[aria-label*='Now playing']",
      "[aria-label*='Pause']",
      "[aria-label*='Play']"
    ];
    const elements = [];
    for (const selector of selectors) {
      try {
        document.querySelectorAll(selector).forEach((element) => {
          if (elements.length < 80 && !elements.includes(element)) elements.push(element);
        });
      } catch (_) {}
    }
    return elements.map((element) => elementState(element, "playerRibbon"));
  }

  function collectSelectionState() {
    const selectedRows = collect(
      "[aria-selected='true'], [data-spotx-lab-selected], [data-testid='tracklist-row'][aria-selected='true'], [role='row'][aria-selected='true']",
      "selected",
      80
    );
    const active = document.activeElement ? elementState(document.activeElement, "activeElement") : null;
    return {
      selectedSeededTrack: window.__spotxLabSelectedSeededTrack || null,
      htmlSelectedUri: document.documentElement.getAttribute("data-spotx-lab-selected-uri"),
      htmlSelectedTitle: document.documentElement.getAttribute("data-spotx-lab-selected-title"),
      selectedRows,
      activeElement: active,
      selectionText: cleanText(String(window.getSelection && window.getSelection() || ""), 500)
    };
  }

  const snapshot = {
    meta: {
      capturedAt: now,
      href: location.href,
      title: document.title,
      readyState: document.readyState,
      online: navigator.onLine,
      userAgent: navigator.userAgent,
      viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },
      activeElement: document.activeElement ? elementState(document.activeElement, "activeElement") : null
    },
    spotx: {
      fixtures: window.__spotxOfflineFixtures || null,
      report: window.__spotxOfflineFixtureReport || null,
      helperInstalled: Boolean(window.__spotxOfflineFixtureInstalled),
      rowClickInterceptorInstalled: Boolean(window.__spotxLabRowClickInterceptorInstalled)
    },
    dom: {
      bodyTextPreview: cleanText(document.body && document.body.innerText || "", 1800),
      rows: collect("[data-testid='tracklist-row'], [role='row'], [data-encore-id='listRow']", "row", 160),
      buttons: collect("button, [role='button'], [data-testid*='play'], [aria-label*='Play'], [aria-label*='Download']", "button", 160),
      links: collect("a[href*='/track/'], a[href*='/playlist/'], a[href*='/album/'], a[href*='/artist/']", "link", 140),
      stateful: collect("[disabled], [aria-disabled], [data-disabled], [aria-selected], [aria-checked], [data-spotx-lab-playable], [data-spotx-lab-offline-row]", "stateful", 180),
      panels: collect("[role='dialog'], [data-testid*='now-playing'], [data-testid*='offline'], [data-testid*='download'], main, aside, nav", "panel", 80),
      playerRibbon: collectPlayerRibbon(),
      selection: collectSelectionState()
    },
    storage: {
      localStorage: collectStorage(window.localStorage, "localStorage"),
      sessionStorage: collectStorage(window.sessionStorage, "sessionStorage")
    },
    globals: collectGlobalSignals()
  };

  return JSON.stringify(snapshot);
})()
'@

$expression = $expression.Replace('__MAX_ELEMENTS__', [string]$MaxElements)
$expression = $expression.Replace('__INCLUDE_REACT_PROPS__', $includeReactLiteral)
$expression = $expression.Replace('__INCLUDE_STORAGE_VALUES__', $includeStorageLiteral)

$target = Wait-CdpTarget -Port $RemoteDebugPort -Timeout $TimeoutSeconds
$snapshot = Invoke-CdpJson -WebSocketUrl $target.webSocketDebuggerUrl -Expression $expression

if (-not $OutputPath) {
    $OutputPath = Get-DefaultOutputPath -ProfileName $Profile
}

$outputDir = Split-Path -Parent $OutputPath
if ($outputDir -and -not (Test-Path -LiteralPath $outputDir -PathType Container)) {
    New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
}

$json = $snapshot | ConvertTo-Json -Depth 80
[System.IO.File]::WriteAllText($OutputPath, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))

Write-Host "Wrote UI state probe:"
Write-Host "  $OutputPath"
Write-Host "Captured:"
Write-Host "  Route: $($snapshot.meta.href)"
Write-Host "  Rows: $(@($snapshot.dom.rows).Count)"
Write-Host "  Buttons: $(@($snapshot.dom.buttons).Count)"
Write-Host "  Stateful elements: $(@($snapshot.dom.stateful).Count)"
Write-Host "  SpotX helper installed: $($snapshot.spotx.helperInstalled)"

if ($Print) {
    $json
}
