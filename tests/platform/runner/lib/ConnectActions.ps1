function Get-StudifyConnectAdapterJavascript {
    return '(window.__studifyNativeConnectOwnership || window.__studifyConnectOwnership || window.__studifyNativeConnect || null)'
}

function Clear-StudifyVirtualConnectSession {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)] $Session,
        [string]$RunnerSessionId = '',
        [string]$Reason = 'runner-cleanup'
    )

    $payload = @{
        sessionId = [string]$RunnerSessionId
        reason = [string]$Reason
    } | ConvertTo-Json -Compress
    $adapterExpression = Get-StudifyConnectAdapterJavascript
    $expression = @"
(async () => {
  const payload = $payload;
  const adapter = $adapterExpression;
  const provider = window.__studifyVirtualConnectProvider || null;
  const authorization = window.__studifyConnectRunnerAuthorization || null;
  const virtualAuthorized = Boolean(
    authorization &&
    authorization.authorized === true &&
    authorization.runnerGenerated === true &&
    authorization.connectHarness === "Virtual"
  );
  const bootstrapCleanup = payload.reason === "runner-bootstrap";
  const sessionMatches = Boolean(
    authorization &&
    typeof authorization.sessionId === "string" &&
    authorization.sessionId.length > 0 &&
    authorization.sessionId === payload.sessionId
  );
  const cleanupAuthorized = virtualAuthorized && (bootstrapCleanup || sessionMatches);
  let adapterCleared = false;
  let providerCleared = false;
  let failureReason = "";
  try {
    if (cleanupAuthorized && adapter && typeof adapter.clearVirtualProvider === "function") {
      await adapter.clearVirtualProvider(payload);
      adapterCleared = true;
    } else if (cleanupAuthorized && adapter && typeof adapter.stopVirtualConnectSession === "function") {
      await adapter.stopVirtualConnectSession(payload);
      adapterCleared = true;
    }
    if (cleanupAuthorized && provider && typeof provider.destroy === "function") {
      await provider.destroy(payload);
      providerCleared = true;
    } else if (cleanupAuthorized && provider && typeof provider.clear === "function") {
      await provider.clear(payload);
      providerCleared = true;
    }
  } catch (error) {
    failureReason = String(error && error.message || error || "virtual-connect-cleanup-failed");
  }
  if (cleanupAuthorized) {
    try { delete window.__studifyVirtualConnectProvider; } catch (_) { window.__studifyVirtualConnectProvider = null; }
    try { delete window.__studifyConnectRunnerAuthorization; } catch (_) { window.__studifyConnectRunnerAuthorization = null; }
  }
  return JSON.stringify({
    ok: !failureReason,
    adapterCleared,
    providerCleared,
    cleanupAuthorized,
    sessionMatches,
    bootstrapCleanup,
    failureReason: cleanupAuthorized ? failureReason : "virtual-connect-cleanup-session-mismatch"
  });
})()
"@

    $raw = Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs 5000
    if (-not $raw) {
        return [pscustomobject]@{ ok = $false; adapterCleared = $false; providerCleared = $false; failureReason = 'virtual-connect-cleanup-no-response' }
    }
    return $raw | ConvertFrom-Json
}

function Install-StudifyConnectRunnerAuthorization {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)]
        [ValidateSet('PreserveRemote', 'RequireLocal', 'TransferLocal', 'NativeIsolation')]
        [string]$ConnectPolicy,
        [Parameter(Mandatory = $true)]
        [ValidateSet('None', 'Virtual')]
        [string]$ConnectHarness,
        [Parameter(Mandatory = $true)]
        [ValidateNotNullOrEmpty()]
        [string]$RunnerSessionId,
        [Parameter(Mandatory = $true)]
        [ValidateNotNullOrEmpty()]
        [string]$ConnectNonce
    )

    Clear-StudifyVirtualConnectSession -Session $Session -RunnerSessionId $RunnerSessionId -Reason 'runner-bootstrap' | Out-Null

    $authorization = [ordered]@{
        schemaVersion = 1
        authorized = $true
        runnerGenerated = $true
        connectPolicy = [string]$ConnectPolicy
        connectHarness = [string]$ConnectHarness
        sessionId = [string]$RunnerSessionId
        nonce = [string]$ConnectNonce
        installedAt = (Get-Date).ToUniversalTime().ToString('o')
    }
    $authorizationJson = $authorization | ConvertTo-Json -Compress
    $adapterExpression = Get-StudifyConnectAdapterJavascript
    $expression = @"
(async () => {
  const authorization = Object.freeze($authorizationJson);
  window.__studifyConnectRunnerAuthorization = authorization;
  const adapter = $adapterExpression;
  let configured = false;
  if (adapter && typeof adapter.configureTestSession === "function") {
    await adapter.configureTestSession(authorization);
    configured = true;
  } else if (adapter && typeof adapter.authorizeTestSession === "function") {
    await adapter.authorizeTestSession(authorization);
    configured = true;
  }
  return JSON.stringify({
    ok: true,
    adapterAvailable: Boolean(adapter),
    configured,
    authorization
  });
})()
"@
    $raw = Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs 5000
    if (-not $raw) {
        throw 'connect-runner-authorization-install-failed'
    }
    $result = $raw | ConvertFrom-Json
    if ($ConnectHarness -eq 'Virtual' -and -not [bool]$result.adapterAvailable) {
        throw 'connect-adapter-unavailable-for-virtual-harness'
    }
    return $result
}

function Get-StudifyConnectRendererState {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)] $Session
    )

    $adapterExpression = Get-StudifyConnectAdapterJavascript
    $expression = @"
(() => {
  const adapter = $adapterExpression;
  const authorization = window.__studifyConnectRunnerAuthorization || null;
  const safeAuthorization = authorization ? {
    schemaVersion: authorization.schemaVersion,
    authorized: authorization.authorized === true,
    runnerGenerated: authorization.runnerGenerated === true,
    connectPolicy: String(authorization.connectPolicy || ""),
    connectHarness: String(authorization.connectHarness || ""),
    sessionId: String(authorization.sessionId || ""),
    installedAt: String(authorization.installedAt || "")
  } : null;
  let state = {};
  let failureReason = "";
  try {
    state = adapter && typeof adapter.getState === "function" ? (adapter.getState() || {}) : {};
  } catch (error) {
    failureReason = String(error && error.message || error || "connect-state-read-failed");
  }
  return JSON.stringify({
    adapterAvailable: Boolean(adapter),
    authorization: safeAuthorization,
    state,
    failureReason
  });
})()
"@
    $raw = Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs 5000
    if (-not $raw) {
        return [pscustomobject]@{ adapterAvailable = $false; authorization = $null; state = $null; failureReason = 'connect-state-no-response' }
    }
    return $raw | ConvertFrom-Json
}

function Invoke-EnsureLocalConnectOwner {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] $Step,
        [Parameter(Mandatory = $true)] [string]$ArtifactsDir
    )

    $strategy = if ($Step.PSObject.Properties.Name -contains 'strategy') { [string]$Step.strategy } else { '' }
    if ($strategy -ne 'transfer-local') {
        throw "ensureLocalConnectOwner failed: unsupported-strategy:$strategy"
    }

    $adapterExpression = Get-StudifyConnectAdapterJavascript
    $expression = @"
(async () => {
  const adapter = $adapterExpression;
  const mode = String(window.__studifyModeStore && window.__studifyModeStore.get() || "");
  if (navigator.onLine === false || mode === "offline") {
    return JSON.stringify({ ok: false, failureReason: "connect-owner-transfer-requires-online" });
  }
  if (!adapter || typeof adapter.ensureLocalOwner !== "function") {
    return JSON.stringify({ ok: false, failureReason: "connect-adapter-unavailable" });
  }
  try {
    if (typeof adapter.refresh === "function") {
      await adapter.refresh();
    }
    const result = await adapter.ensureLocalOwner({ transfer: true });
    const state = typeof adapter.getState === "function" ? (adapter.getState() || {}) : {};
    if (result === false || (result && result.ok === false)) {
      return JSON.stringify({
        ok: false,
        failureReason: String(result && result.failureReason || state.failureReason || "local-connect-owner-unavailable"),
        result,
        state
      });
    }
    return JSON.stringify({ ok: true, result: result || {}, state });
  } catch (error) {
    return JSON.stringify({
      ok: false,
      failureReason: String(error && error.message || error || "local-connect-owner-transfer-failed")
    });
  }
})()
"@
    $raw = Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs 15000
    if (-not $raw) {
        throw 'ensureLocalConnectOwner failed: no-renderer-response'
    }
    $result = $raw | ConvertFrom-Json
    $artifactPath = Join-Path $ArtifactsDir 'ensure-local-connect-owner.json'
    [System.IO.File]::WriteAllText($artifactPath, (($result | ConvertTo-Json -Depth 30) + [Environment]::NewLine), [System.Text.UTF8Encoding]::new($false))
    if (-not [bool]$result.ok) {
        $reason = if ($result.failureReason) { [string]$result.failureReason } else { 'local-connect-owner-unavailable' }
        throw "ensureLocalConnectOwner failed: $reason"
    }
    return $result
}
