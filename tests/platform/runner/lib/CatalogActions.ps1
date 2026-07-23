function Invoke-SyncOfflineCatalog {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] $Step,
        [Parameter(Mandatory = $true)] [string]$ArtifactsDir
    )

    $includeLikedSongs = if ($Step.PSObject.Properties.Name -contains 'includeLikedSongs') { [bool]$Step.includeLikedSongs } else { $true }
    $force = if ($Step.PSObject.Properties.Name -contains 'force') { [bool]$Step.force } else { $false }
    $payload = @{ includeLikedSongs = $includeLikedSongs; force = $force } | ConvertTo-Json -Compress
    $expression = @"
(() => {
  const client = window.__studifyBackendClient;
  if (!client || typeof client.syncOfflineCatalog !== 'function') {
    return JSON.stringify({ success: false, reason: 'offline-catalog-client-unavailable' });
  }
  return Promise.resolve(client.syncOfflineCatalog($payload)).then((result) => JSON.stringify({
    success: Boolean(result && result.ok),
    action: 'syncOfflineCatalog',
    result,
    state: typeof client.getOfflineCatalogState === 'function' ? client.getOfflineCatalogState() : null
  }));
})()
"@
    $raw = Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs 180000
    $result = Convert-StepResult -Raw $raw
    $reportPath = Join-Path $ArtifactsDir 'offline-catalog-sync.json'
    $result | ConvertTo-Json -Depth 50 | Set-Content -LiteralPath $reportPath -Encoding UTF8
    if (-not $result -or $result.success -ne $true) {
        throw "Offline catalog synchronization failed: $($result | ConvertTo-Json -Depth 20 -Compress)"
    }
    return $result
}

function Invoke-ReconcileOfflineCatalogMedia {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$ArtifactsDir
    )

    $expression = @"
(() => {
  const client = window.__studifyBackendClient;
  if (!client || typeof client.reconcileDownloadedMedia !== 'function') {
    return JSON.stringify({ success: false, reason: 'download-cache-reconcile-unavailable' });
  }
  return Promise.resolve(client.reconcileDownloadedMedia({})).then(async (result) => {
    const adapter = window.__studifyNativeLocalFiles;
    const localFiles = adapter && typeof adapter.refresh === 'function'
      ? await adapter.refresh({ requestIndex: true, timeoutMs: 15000 })
      : null;
    return JSON.stringify({ success: Boolean(result && result.ok), action: 'reconcileOfflineCatalogMedia', result, localFiles });
  });
})()
"@
    $raw = Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs 120000
    $result = Convert-StepResult -Raw $raw
    $reportPath = Join-Path $ArtifactsDir 'offline-catalog-media-reconcile.json'
    $result | ConvertTo-Json -Depth 50 | Set-Content -LiteralPath $reportPath -Encoding UTF8
    if (-not $result -or $result.success -ne $true) {
        throw "Offline catalog media reconciliation failed: $($result | ConvertTo-Json -Depth 20 -Compress)"
    }
    return $result
}
