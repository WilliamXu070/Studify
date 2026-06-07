param(
    [int]$RemoteDebugPort = 9223,
    [int]$Iterations = 5,
    [int]$Warmup = 1,
    [string]$Profile = 'default',
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$PlaylistName,
    [string]$SpotifySourcePath = "$env:APPDATA\Spotify",
    [string]$OutputDir,
    [switch]$Launch,
    [switch]$Repatch
)

$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
if (-not $OutputDir) {
    $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
    $OutputDir = Join-Path $repoRoot "labs\spotx-lab\workspace\_runs\$Profile\latency-$stamp"
}
New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null

if ($Launch) {
    $launcher = Join-Path $PSScriptRoot 'Invoke-StudifyLab.ps1'
    $args = @(
        '-Action', 'BuildRunProbe',
        '-Profile', $Profile,
        '-Mode', 'Online',
        '-SeedOffline',
        '-PlaylistName', $PlaylistName,
        '-DeepElementPatch',
        '-PatchNetworkData',
        '-SpotifySourcePath', $SpotifySourcePath,
        '-WaitSeconds', '15'
    )
    if ($Repatch) {
        $args += '-Repatch'
    }
    & $launcher @args
}

Add-Type -AssemblyName System.Net.Http

Add-Type @"
using System;
using System.Net.WebSockets;
using System.Text;
using System.Threading;

public static class StudifyLatencyCdp {
    public static string Eval(string webSocketUrl, string expression) {
        using (var socket = new ClientWebSocket()) {
            socket.ConnectAsync(new Uri(webSocketUrl), CancellationToken.None).GetAwaiter().GetResult();
            var payload = "{\"id\":1,\"method\":\"Runtime.evaluate\",\"params\":{\"expression\":" + JsonString(expression) + ",\"returnByValue\":true,\"awaitPromise\":true,\"userGesture\":true}}";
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

function Invoke-StudifyLatencyEval {
    param([string]$Expression)

    $targets = Invoke-RestMethod -Uri "http://127.0.0.1:$RemoteDebugPort/json/list"
    $target = @($targets | Where-Object {
        $_.type -eq 'page' -and $_.webSocketDebuggerUrl
    } | Select-Object -First 1)[0]

    if (-not $target) {
        throw "No Spotify DevTools page found on localhost:$RemoteDebugPort."
    }

    $raw = [StudifyLatencyCdp]::Eval($target.webSocketDebuggerUrl, $Expression)
    $response = $raw | ConvertFrom-Json
    $value = $response.result.result.value
    if (-not $value) {
        throw "Latency harness returned no value. Raw response: $raw"
    }
    $parsed = $value | ConvertFrom-Json
    if (-not $parsed) {
        throw "Latency harness returned JSON null/empty. Raw value: $value. Raw response: $raw"
    }
    if ($parsed.error) {
        throw "Latency harness failed in page: $($parsed.error)`n$($parsed.stack)"
    }
    return $parsed
}

$harness = @"
(async () => {
  try {
  const iterations = $Iterations;
  const warmup = $Warmup;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const state = () => window.__spotxLabSeededAudioState || {};
  const currentTime = () => window.__spotxLabSeededAudio ? window.__spotxLabSeededAudio.currentTime : 0;
  const duration = () => window.__spotxLabSeededAudio ? window.__spotxLabSeededAudio.duration : 0;
  const audioContext = () => state().audioContext || null;
  const audioPipeline = () => {
    const context = audioContext();
    const baseLatencyMs = context && typeof context.baseLatency === "number" ? context.baseLatency * 1000 : 0;
    const outputLatencyMs = context && typeof context.outputLatency === "number" ? context.outputLatency * 1000 : null;
    const estimatedOutputLatencyMs = Number.isFinite(outputLatencyMs) ? outputLatencyMs : baseLatencyMs;
    return {
      contextState: context ? context.state : "",
      baseLatencyMs,
      outputLatencyMs,
      estimatedOutputLatencyMs,
      latencyHint: state().audioContextLatencyHint,
      latencyApplied: state().audioContextLatencyApplied,
      outputMuted: Boolean(state().outputMuted),
    };
  };
  const footerButton = () => document.querySelector("[data-testid='control-button-playpause']");
  const footerLabel = () => footerButton() ? footerButton().getAttribute("aria-label") : "";
  const controls = () => window.__studifyPlaybackControls || null;
  const audioMetrics = () => {
    const api = controls();
    if (api && api.metrics) return api.metrics();
    const s = state();
    return s.metrics || {};
  };
  const rows = () => Array.from(document.querySelectorAll("[data-spotx-lab-seeded-row]"))
    .filter((row) => row.getAttribute("data-spotx-lab-available") !== "false");
  const selectedRow = () => document.querySelector("[data-spotx-lab-seeded-row][data-spotx-lab-selected='true']");
  const progressBar = () => document.querySelector("[data-testid='playback-progressbar']");

  function pointer(type, target, clientX) {
    target.dispatchEvent(new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      clientX: clientX || 0,
      clientY: 0,
    }));
  }

  function busyWaitUntil(targetTimeMs) {
    while (performance.now() < targetTimeMs) {}
  }

  async function waitFor(label, predicate, timeoutMs = 5000) {
    const start = performance.now();
    let frames = 0;
    while (performance.now() - start < timeoutMs) {
      frames += 1;
      if (predicate()) {
        return { ok: true, label, ms: performance.now() - start, frames };
      }
      await frame();
    }
    return { ok: false, label, ms: performance.now() - start, frames };
  }

  function percentile(values, q) {
    const sorted = values.filter((value) => Number.isFinite(value)).slice().sort((a, b) => a - b);
    if (!sorted.length) return null;
    const index = (sorted.length - 1) * q;
    const lo = Math.floor(index);
    const hi = Math.ceil(index);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (index - lo);
  }

  function summarize(metricRows) {
    const groups = {};
    for (const row of metricRows) {
      for (const key of Object.keys(row)) {
        if (!key.endsWith("Ms") || !Number.isFinite(row[key])) continue;
        const name = row.name + "." + key;
        groups[name] = groups[name] || [];
        groups[name].push(row[key]);
      }
    }
    return Object.fromEntries(Object.entries(groups).map(([name, values]) => [name, {
      count: values.length,
      min: Math.min(...values),
      p50: percentile(values, 0.5),
      p95: percentile(values, 0.95),
      max: Math.max(...values),
      avg: values.reduce((sum, value) => sum + value, 0) / values.length,
    }]));
  }

  function metricDelta(before, after, key) {
    const value = (after && Number(after[key]) || 0) - (before && Number(before[key]) || 0);
    return Number.isFinite(value) ? value : 0;
  }

  function cacheMetricDelta(before, after) {
    return {
      cacheHitsDelta: metricDelta(before, after, "cacheHits"),
      cacheMissesDelta: metricDelta(before, after, "cacheMisses"),
      promiseHitsDelta: metricDelta(before, after, "promiseHits"),
      fetchesDelta: metricDelta(before, after, "fetches"),
      decodesDelta: metricDelta(before, after, "decodes"),
      fetchMsDelta: metricDelta(before, after, "fetchMs"),
      decodeMsDelta: metricDelta(before, after, "decodeMs"),
      evictionsDelta: metricDelta(before, after, "evictions"),
      decodedMB: after && Number(after.decodedMB) || 0,
      bufferCount: after && Number(after.bufferCount) || 0,
      pendingBuffers: after && Number(after.pendingBuffers) || 0,
    };
  }

  async function ensureReady() {
    if (rows().length <= 1 && window.__spotxLabRenderSeededPlaylistFallbackView) {
      const fixtures = window.__spotxOfflineFixtures || {};
      const stateObject = state();
      stateObject.activeOfflinePlaylist = {
        name: fixtures.playlistName || "Seeded playlist",
        uri: fixtures.playlistUri || "",
        source: "latency-harness",
      };
      stateObject.lastRenderedOfflineRoute = "";
      window.__spotxLabRenderSeededPlaylistFallbackView();
    }
    await waitFor("seeded rows", () => rows().length > 1, 8000);
    const availableRows = rows();
    if (availableRows.length < 2) {
      throw new Error("Need at least two available seeded rows to measure latency.");
    }
    if (!state().track || !state().isPlaying) {
      availableRows[0].click();
      await waitFor("initial playback", () => Boolean(state().isPlaying && state().source), 8000);
    }
  }

  async function ensurePlaying() {
    if (state().isPlaying && state().source) return;
    if (controls() && controls().resumeNow) {
      controls().resumeNow();
    } else {
      const button = footerButton();
      if (button) pointer("pointerdown", button, 0);
    }
    await waitFor("resume", () => Boolean(state().isPlaying && state().source), 5000);
  }

  async function ensurePaused() {
    if (!state().isPlaying && !state().source) return;
    if (controls() && controls().pauseNow) {
      controls().pauseNow();
    } else {
      const button = footerButton();
      if (button) pointer("pointerdown", button, 0);
    }
    await waitFor("pause", () => !state().isPlaying && !state().source, 5000);
  }

  async function measurePause(iteration) {
    await ensurePlaying();
    const button = footerButton();
    const pipeline = audioPipeline();
    const t0 = performance.now();
    pointer("pointerdown", button, 0);
    const stateWait = await waitFor("pause state", () => !state().isPlaying && !state().source, 3000);
    const footerWait = await waitFor("pause footer", () => footerLabel() === "Play", 3000);
    return {
      name: "pausePointerDown",
      iteration,
      ok: stateWait.ok && footerWait.ok,
      stateMs: stateWait.ms,
      footerMs: footerWait.ms,
      estimatedAudibleSilenceMs: stateWait.ms + pipeline.estimatedOutputLatencyMs,
      totalMs: performance.now() - t0,
      audioPipeline: pipeline,
      footer: footerLabel(),
    };
  }

  async function measureResume(iteration) {
    await ensurePaused();
    const button = footerButton();
    const pipeline = audioPipeline();
    const t0 = performance.now();
    pointer("pointerdown", button, 0);
    const stateWait = await waitFor("resume state", () => Boolean(state().isPlaying && state().source), 3000);
    const footerWait = await waitFor("resume footer", () => footerLabel() === "Pause", 3000);
    return {
      name: "resumePointerDown",
      iteration,
      ok: stateWait.ok && footerWait.ok,
      stateMs: stateWait.ms,
      footerMs: footerWait.ms,
      estimatedAudibleStartMs: stateWait.ms + pipeline.estimatedOutputLatencyMs,
      totalMs: performance.now() - t0,
      audioPipeline: pipeline,
      footer: footerLabel(),
    };
  }

  async function measureDirectPause(iteration) {
    await ensurePlaying();
    const api = controls();
    const pipeline = audioPipeline();
    const beforeMetrics = audioMetrics();
    const t0 = performance.now();
    if (api && api.pauseNow) api.pauseNow();
    const stateWait = await waitFor("direct pause state", () => !state().isPlaying && !state().source, 3000);
    const footerWait = await waitFor("direct pause footer", () => footerLabel() === "Play", 3000);
    const afterMetrics = audioMetrics();
    return Object.assign({
      name: "directPauseNow",
      iteration,
      ok: Boolean(api && api.pauseNow) && stateWait.ok && footerWait.ok,
      stateMs: stateWait.ms,
      footerMs: footerWait.ms,
      estimatedAudibleSilenceMs: stateWait.ms + pipeline.estimatedOutputLatencyMs,
      totalMs: performance.now() - t0,
      audioPipeline: pipeline,
      footer: footerLabel(),
    }, cacheMetricDelta(beforeMetrics, afterMetrics));
  }

  async function measureDirectResume(iteration) {
    await ensurePaused();
    const api = controls();
    const pipeline = audioPipeline();
    const beforeMetrics = audioMetrics();
    const t0 = performance.now();
    if (api && api.resumeNow) api.resumeNow();
    const stateWait = await waitFor("direct resume state", () => Boolean(state().isPlaying && state().source), 3000);
    const footerWait = await waitFor("direct resume footer", () => footerLabel() === "Pause", 3000);
    const afterMetrics = audioMetrics();
    return Object.assign({
      name: "directResumeNow",
      iteration,
      ok: Boolean(api && api.resumeNow) && stateWait.ok && footerWait.ok,
      stateMs: stateWait.ms,
      footerMs: footerWait.ms,
      estimatedAudibleStartMs: stateWait.ms + pipeline.estimatedOutputLatencyMs,
      totalMs: performance.now() - t0,
      audioPipeline: pipeline,
      footer: footerLabel(),
    }, cacheMetricDelta(beforeMetrics, afterMetrics));
  }

  async function measureRapidPauseResume(iteration) {
    await ensurePlaying();
    const button = footerButton();
    const pipeline = audioPipeline();
    const beforeMetrics = audioMetrics();
    const t0 = performance.now();
    pointer("pointerdown", button, 0);
    busyWaitUntil(t0 + 8);
    const secondAt = performance.now();
    pointer("pointerdown", button, 0);
    const parsedAt = performance.now();
    const immediateMetrics = audioMetrics();
    const stateWait = await waitFor("rapid pause resume final playing", () => Boolean(state().desiredPlaying && state().isPlaying && state().source), 3000);
    const footerWait = await waitFor("rapid pause resume footer", () => footerLabel() === "Pause", 3000);
    const afterMetrics = audioMetrics();
    const commandDelta = metricDelta(beforeMetrics, afterMetrics, "playbackCommands");
    return Object.assign({
      name: "rapidPauseResume8ms",
      iteration,
      ok: commandDelta >= 2 && stateWait.ok && footerWait.ok,
      commandGapMs: secondAt - t0,
      secondCommandParseMs: parsedAt - secondAt,
      immediateCommandDelta: metricDelta(beforeMetrics, immediateMetrics, "playbackCommands"),
      finalStateMs: stateWait.ms,
      secondToFinalStateMs: performance.now() - secondAt,
      footerMs: footerWait.ms,
      estimatedAudibleFinalMs: stateWait.ms + pipeline.estimatedOutputLatencyMs,
      totalMs: performance.now() - t0,
      audioPipeline: pipeline,
      footer: footerLabel(),
      commandDelta,
    }, cacheMetricDelta(beforeMetrics, afterMetrics));
  }

  async function measureRapidResumePause(iteration) {
    await ensurePaused();
    const button = footerButton();
    const pipeline = audioPipeline();
    const beforeMetrics = audioMetrics();
    const t0 = performance.now();
    pointer("pointerdown", button, 0);
    busyWaitUntil(t0 + 8);
    const secondAt = performance.now();
    pointer("pointerdown", button, 0);
    const parsedAt = performance.now();
    const immediateMetrics = audioMetrics();
    const stateWait = await waitFor("rapid resume pause final paused", () => !state().desiredPlaying && !state().isPlaying && !state().source, 3000);
    const footerWait = await waitFor("rapid resume pause footer", () => footerLabel() === "Play", 3000);
    const afterMetrics = audioMetrics();
    const commandDelta = metricDelta(beforeMetrics, afterMetrics, "playbackCommands");
    return Object.assign({
      name: "rapidResumePause8ms",
      iteration,
      ok: commandDelta >= 2 && stateWait.ok && footerWait.ok,
      commandGapMs: secondAt - t0,
      secondCommandParseMs: parsedAt - secondAt,
      immediateCommandDelta: metricDelta(beforeMetrics, immediateMetrics, "playbackCommands"),
      finalStateMs: stateWait.ms,
      secondToFinalStateMs: performance.now() - secondAt,
      footerMs: footerWait.ms,
      estimatedAudibleFinalMs: stateWait.ms + pipeline.estimatedOutputLatencyMs,
      totalMs: performance.now() - t0,
      audioPipeline: pipeline,
      footer: footerLabel(),
      commandDelta,
    }, cacheMetricDelta(beforeMetrics, afterMetrics));
  }

  async function measureSeek(iteration) {
    await ensurePlaying();
    const bar = progressBar();
    const durationSeconds = duration();
    if (!bar || !durationSeconds) {
      return { name: "seekDrag", iteration, ok: false, error: "missing progress bar or duration" };
    }
    const rect = bar.getBoundingClientRect();
    const startX = rect.left + rect.width * 0.25;
    const targetX = rect.left + rect.width * 0.72;
    const targetSeconds = durationSeconds * 0.72;
    const pipeline = audioPipeline();
    const t0 = performance.now();
    pointer("pointerdown", bar, startX);
    const downWait = await waitFor("seek paused preview", () => !state().isPlaying && !state().source, 1500);
    pointer("pointermove", bar, targetX);
    const previewWait = await waitFor("seek preview offset", () => Math.abs((state().offset || 0) - targetSeconds) < Math.max(1, durationSeconds * 0.03), 1500);
    const releaseAt = performance.now();
    pointer("pointerup", bar, targetX);
    const resumeWait = await waitFor("seek resumed", () => Boolean(state().isPlaying && state().source), 3000);
    const audioPositionWait = await waitFor("seek audio position", () => Math.abs(currentTime() - targetSeconds) < Math.max(1.5, durationSeconds * 0.04), 3000);
    return {
      name: "seekDrag",
      iteration,
      ok: downWait.ok && previewWait.ok && resumeWait.ok && audioPositionWait.ok,
      pointerDownPauseMs: downWait.ms,
      estimatedAudibleMuteMs: downWait.ms + pipeline.estimatedOutputLatencyMs,
      previewMs: previewWait.ms,
      releaseToResumeMs: resumeWait.ms,
      releaseToAudioPositionMs: audioPositionWait.ms,
      releaseToEstimatedAudibleSeekMs: resumeWait.ms + pipeline.estimatedOutputLatencyMs,
      totalToEstimatedAudibleSeekMs: releaseAt - t0 + resumeWait.ms + pipeline.estimatedOutputLatencyMs,
      totalMs: performance.now() - t0,
      releaseMs: releaseAt - t0,
      audioPipeline: pipeline,
      targetSeconds,
      currentSeconds: currentTime(),
    };
  }

  async function measureSongClick(iteration) {
    const availableRows = rows();
    const current = selectedRow();
    const candidates = availableRows.filter((row) => row !== current);
    const row = candidates[iteration % candidates.length] || availableRows[0];
    const uri = row.getAttribute("data-uri") || row.getAttribute("data-spotx-lab-seeded-index");
    const title = row.getAttribute("data-spotx-lab-title") || "";
    const pipeline = audioPipeline();
    const beforeMetrics = audioMetrics();
    const t0 = performance.now();
    row.click();
    const selectionWait = await waitFor("song selected", () => selectedRow() === row, 2000);
    const stateTrackWait = await waitFor("song state track", () => state().row === row || (state().track && state().track.uri === uri), 3000);
    const playingWait = await waitFor("song playing", () => Boolean(state().isPlaying && state().source), 8000);
    const footerTitleWait = await waitFor("bottom ribbon title", () => {
      const node = document.querySelector("[data-spotx-lab-bottom-title]");
      return node && node.textContent === title;
    }, 3000);
    const afterMetrics = audioMetrics();
    return Object.assign({
      name: "songClick",
      iteration,
      ok: selectionWait.ok && stateTrackWait.ok && playingWait.ok,
      selectionMs: selectionWait.ms,
      stateTrackMs: stateTrackWait.ms,
      playingMs: playingWait.ms,
      estimatedAudibleStartMs: playingWait.ms + pipeline.estimatedOutputLatencyMs,
      footerTitleMs: footerTitleWait.ms,
      totalMs: performance.now() - t0,
      audioPipeline: pipeline,
      title,
      uri,
    }, cacheMetricDelta(beforeMetrics, afterMetrics));
  }

  await ensureReady();
  const allRows = [];
  const totalIterations = Math.max(1, iterations + warmup);
  for (let i = 0; i < totalIterations; i += 1) {
    const warm = i < warmup;
    const iteration = i - warmup + 1;
    const batch = [
      await measureDirectPause(iteration),
      await measureDirectResume(iteration),
      await measureRapidPauseResume(iteration),
      await measureRapidResumePause(iteration),
      await measurePause(iteration),
      await measureResume(iteration),
      await measureSeek(iteration),
      await measureSongClick(iteration),
    ];
    for (const item of batch) {
      item.warmup = warm;
      allRows.push(item);
    }
    await sleep(120);
  }
  const samples = allRows.filter((row) => !row.warmup);
  return JSON.stringify({
    capturedAt: new Date().toISOString(),
    href: location.href,
    playlistName: "$($PlaylistName -replace '"', '\"')",
    iterations,
    warmup,
    environment: {
      userAgent: navigator.userAgent,
      rows: rows().length,
      selectedTitle: selectedRow() ? selectedRow().getAttribute("data-spotx-lab-title") : "",
      audioPipeline: audioPipeline(),
      audioMetrics: audioMetrics(),
    },
    samples,
    warmupSamples: allRows.filter((row) => row.warmup),
    summary: summarize(samples),
  });
  } catch (error) {
    return JSON.stringify({
      error: error && error.message || String(error),
      stack: error && error.stack || "",
      capturedAt: new Date().toISOString(),
    });
  }
})()
"@

$result = Invoke-StudifyLatencyEval -Expression $harness
$jsonPath = Join-Path $OutputDir 'latency-results.json'
$summaryPath = Join-Path $OutputDir 'latency-summary.md'

$result | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $jsonPath -Encoding UTF8

$lines = New-Object System.Collections.Generic.List[string]
$lines.Add("# Studify Lab Latency")
$lines.Add("")
$lines.Add("- Captured: $($result.capturedAt)")
$lines.Add("- Playlist: $($result.playlistName)")
$lines.Add("- Iterations: $($result.iterations) plus $($result.warmup) warmup")
$lines.Add("- Rows: $($result.environment.rows)")
$lines.Add("- Audio context state: $($result.environment.audioPipeline.contextState)")
$lines.Add("- Requested latency hint: $($result.environment.audioPipeline.latencyHint)")
$lines.Add("- Applied latency mode: $($result.environment.audioPipeline.latencyApplied)")
$lines.Add("- Web Audio base latency: $("{0:N1}" -f $result.environment.audioPipeline.baseLatencyMs) ms")
if ($null -ne $result.environment.audioPipeline.outputLatencyMs) {
    $lines.Add("- Web Audio output latency: $("{0:N1}" -f $result.environment.audioPipeline.outputLatencyMs) ms")
}
else {
    $lines.Add("- Web Audio output latency: unavailable; audible estimates use base latency only")
}
$lines.Add("- Decoded buffer count: $($result.environment.audioMetrics.bufferCount)")
$lines.Add("- Decoded cache size: $("{0:N1}" -f $result.environment.audioMetrics.decodedMB) MB")
$lines.Add("- Decoded cache budget: $($result.environment.audioMetrics.maxDecodedBuffers) buffers / $("{0:N0}" -f $result.environment.audioMetrics.maxDecodedMB) MB")
$lines.Add("- Pending decode/fetch jobs: $($result.environment.audioMetrics.pendingBuffers)")
$lines.Add("- Gain gate calls: mute=$($result.environment.audioMetrics.gainMuteCalls), unmute=$($result.environment.audioMetrics.gainUnmuteCalls)")
$lines.Add("")
$lines.Add("Estimated audible metrics add Web Audio output latency to the internal state transition. A physical loopback or microphone test is required for a true speaker-to-ear measurement.")
$lines.Add("")
$lines.Add("| Metric | Count | Avg ms | P50 ms | P95 ms | Max ms |")
$lines.Add("| --- | ---: | ---: | ---: | ---: | ---: |")

$summary = $result.summary.PSObject.Properties | Sort-Object Name
foreach ($metric in $summary) {
    $value = $metric.Value
    $lines.Add((
        "| {0} | {1} | {2:N1} | {3:N1} | {4:N1} | {5:N1} |" -f
        $metric.Name,
        $value.count,
        $value.avg,
        $value.p50,
        $value.p95,
        $value.max
    ))
}

$lines.Add("")
$lines.Add("Raw samples are in `latency-results.json`.")
$lines | Set-Content -LiteralPath $summaryPath -Encoding UTF8

Write-Host "Studify latency metrics complete."
Write-Host "  Summary: $summaryPath"
Write-Host "  JSON   : $jsonPath"
Write-Host ""
Get-Content -LiteralPath $summaryPath
