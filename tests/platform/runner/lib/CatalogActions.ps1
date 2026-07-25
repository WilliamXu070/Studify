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

function Invoke-PrepareOfflinePlaylistOverlap {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] $Step,
        [Parameter(Mandatory = $true)] [string]$ArtifactsDir
    )

    foreach ($required in @(
        'sourcePlaylistUri',
        'sourcePlaylistName',
        'targetPlaylistUri',
        'targetPlaylistName',
        'sharedTrackUri'
    )) {
        if (-not ($Step.PSObject.Properties.Name -contains $required) -or
            [string]::IsNullOrWhiteSpace([string]$Step.$required)) {
            throw "prepareOfflinePlaylistOverlap requires resolved field '$required'."
        }
    }

    $payload = [ordered]@{
        sourcePlaylistUri = [string]$Step.sourcePlaylistUri
        sourcePlaylistName = [string]$Step.sourcePlaylistName
        targetPlaylistUri = [string]$Step.targetPlaylistUri
        targetPlaylistName = [string]$Step.targetPlaylistName
        sharedTrackUri = [string]$Step.sharedTrackUri
        requireSourceFullyDownloaded = if ($Step.PSObject.Properties.Name -contains 'requireSourceFullyDownloaded') {
            [bool]$Step.requireSourceFullyDownloaded
        } else { $true }
        requireTargetDownloadedPredecessor = if ($Step.PSObject.Properties.Name -contains 'requireTargetDownloadedPredecessor') {
            [bool]$Step.requireTargetDownloadedPredecessor
        } else { $true }
    }
    $payloadJson = $payload | ConvertTo-Json -Depth 10 -Compress
    $expression = @"
(async () => {
  const options = $payloadJson;
  const client = window.__studifyBackendClient;
  const adapter = window.__studifyNativeLocalFiles;
  const mode = window.__studifyModeStore && window.__studifyModeStore.get();
  const runtime = window.__studifyEmbeddedFixture && window.__studifyEmbeddedFixture.studifyRuntimeConfig || window.__studifyRuntimeConfig || {};
  const result = {
    success: false,
    action: "prepareOfflinePlaylistOverlap",
    sourcePlaylistUri: options.sourcePlaylistUri,
    targetPlaylistUri: options.targetPlaylistUri,
    sharedTrackUri: options.sharedTrackUri,
    mode,
    navigatorOnline: navigator.onLine !== false,
    catalog: null,
    legacyImport: null,
    download: null,
    localFiles: null,
    prewarm: [],
    failureReason: ""
  };
  const fail = (reason, details) => {
    result.failureReason = reason;
    if (details !== undefined) result.failureDetails = details;
    return JSON.stringify(result);
  };
  if (mode !== "online" || navigator.onLine === false) return fail("preparation-requires-online-mode");
  if (!client || typeof client.syncOfflineCatalog !== "function" || typeof client.startDownload !== "function") {
    return fail("studify-backend-client-unavailable");
  }
  if (!adapter || typeof adapter.refresh !== "function" || typeof adapter.getPlaylistState !== "function") {
    return fail("native-local-files-adapter-unavailable");
  }
  try {
    result.catalog = await client.syncOfflineCatalog({ force: true, includeLikedSongs: true });
    if (!result.catalog || result.catalog.ok !== true || result.catalog.complete !== true) {
      return fail("offline-catalog-sync-incomplete", result.catalog);
    }

    const handleBase = String(client.getDownloadHandleBaseUrl && client.getDownloadHandleBaseUrl() || "").replace(/\/+$/, "");
    if (!handleBase) return fail("download-handle-base-url-unavailable");
    const importResponse = await fetch(handleBase + "/cache/import-legacy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rootPath: runtime.localMediaRoot || "", force: false })
    });
    result.legacyImport = await importResponse.json();
    if (!importResponse.ok || !result.legacyImport || result.legacyImport.ok !== true) {
      return fail("legacy-desktop-import-failed", result.legacyImport);
    }
    await client.fetchAndImportCache();

    const canonicalTrack = (value) => {
      const match = String(value || "").match(/(?:spotify:track:|open\.spotify\.com\/track\/)([A-Za-z0-9]{22})/);
      return match ? "spotify:track:" + match[1] : "";
    };
    const realAudio = (song) => {
      const music = song && song.music || {};
      const provenance = music.provenance || {};
      const marker = [music.local, music.localRoot, provenance.type, provenance.source].join(" ");
      return music.status === "audio" && Boolean(music.local) && Boolean(music.localRoot) &&
        !/studify-test|deterministic-fixture|generated[-_ ]?(audio|fixture)|sample[-_ ]?tone/i.test(marker);
    };
    let cache = client.getDownloadCache();
    let source = cache && cache.playlists && cache.playlists[options.sourcePlaylistUri];
    if (!source || !Array.isArray(source.tracks) || source.tracks.length < 2) {
      return fail("source-playlist-schema-membership-unavailable");
    }
    const sourceUrisBefore = source.tracks.map((entry) => canonicalTrack(entry && (entry.uri || entry.songKey) || entry)).filter(Boolean);
    const sourceAlreadyComplete = sourceUrisBefore.length === source.tracks.length &&
      sourceUrisBefore.every((uri) => realAudio(cache.songs && cache.songs[uri]));
    if (!sourceAlreadyComplete && options.requireSourceFullyDownloaded) {
      result.download = await client.startDownload({
        playlist: {
          uri: options.sourcePlaylistUri,
          canonicalRef: options.sourcePlaylistUri,
          name: options.sourcePlaylistName
        }
      });
      if (!result.download || result.download.ok !== true || result.download.status !== "completed") {
        return fail("source-playlist-production-download-incomplete", result.download);
      }
    } else if (sourceAlreadyComplete) {
      result.download = { ok: true, status: "already-prepared", requestedDownloadCount: 0 };
    } else {
      result.download = {
        ok: true,
        status: "partial-source-accepted",
        requestedDownloadCount: 0,
        reason: "source-playlist-full-download-not-required"
      };
    }

    await client.fetchAndImportCache();
    cache = client.getDownloadCache();
    if (!cache || Number(cache.schemaVersion) !== 3) return fail("schema-v3-cache-unavailable-after-download");
    source = cache.playlists && cache.playlists[options.sourcePlaylistUri];
    const target = cache.playlists && cache.playlists[options.targetPlaylistUri];
    if (!source || !target || !Array.isArray(source.tracks) || !Array.isArray(target.tracks)) {
      return fail("prepared-playlist-membership-unavailable");
    }
    const sourceUris = source.tracks.map((entry) => canonicalTrack(entry && (entry.uri || entry.songKey) || entry)).filter(Boolean);
    const targetUris = target.tracks.map((entry) => canonicalTrack(entry && (entry.uri || entry.songKey) || entry)).filter(Boolean);
    if (sourceUris.length !== source.tracks.length || targetUris.length !== target.tracks.length) {
      return fail("noncanonical-prepared-playlist-membership");
    }
    if (!sourceUris.includes(options.sharedTrackUri) || !targetUris.includes(options.sharedTrackUri)) {
      return fail("configured-shared-track-is-not-in-both-playlists");
    }
    const sourceInvalid = sourceUris.filter((uri) => !realAudio(cache.songs && cache.songs[uri]));
    if (options.requireSourceFullyDownloaded && sourceInvalid.length) {
      return fail("source-playlist-is-not-fully-real-media", { invalidTrackUris: sourceInvalid });
    }
    if (!realAudio(cache.songs && cache.songs[options.sharedTrackUri])) {
      return fail("shared-track-real-media-unavailable", { sharedTrackUri: options.sharedTrackUri });
    }
    const sourcePlayableUris = sourceUris.filter((uri) => realAudio(cache.songs && cache.songs[uri]));
    if (!sourcePlayableUris.length) {
      return fail("source-playlist-has-no-real-media");
    }

    result.localFiles = await adapter.refresh({
      requestIndex: true,
      waitForSourceUris: sourcePlayableUris,
      timeoutMs: 30000
    });
    const sourceState = adapter.getPlaylistState(options.sourcePlaylistUri);
    const targetState = adapter.getPlaylistState(options.targetPlaylistUri);
    if (!sourceState || sourceState.mappedCount !== sourcePlayableUris.length) {
      return fail("source-playlist-local-files-index-incomplete", {
        expected: sourcePlayableUris.length,
        mapped: sourceState && sourceState.mappedCount || 0
      });
    }
    const sourceShared = sourceState.tracks.find((track) => track.sourceUri === options.sharedTrackUri && track.playable);
    const targetShared = targetState && targetState.tracks.find((track) => track.sourceUri === options.sharedTrackUri && track.playable);
    if (!sourceShared || !targetShared || sourceShared.localUri !== targetShared.localUri || sourceShared.path !== targetShared.path) {
      return fail("shared-track-local-files-mapping-mismatch", { sourceShared, targetShared });
    }
    const sharedSong = cache.songs && cache.songs[options.sharedTrackUri];
    const memberships = Array.isArray(sharedSong && sharedSong.playlists)
      ? sharedSong.playlists.map((entry) => String(entry && entry.uri || ""))
      : [];
    if (!memberships.includes(options.sourcePlaylistUri) || !memberships.includes(options.targetPlaylistUri)) {
      return fail("shared-track-schema-memberships-incomplete", { memberships });
    }
    const targetSharedIndex = targetState.tracks.findIndex((track) => track.sourceUri === options.sharedTrackUri);
    let targetPredecessor = null;
    for (let index = targetSharedIndex - 1; index >= 0; index -= 1) {
      if (targetState.tracks[index].playable) {
        targetPredecessor = targetState.tracks[index];
        break;
      }
    }
    if (options.requireTargetDownloadedPredecessor && !targetPredecessor) {
      return fail("target-playlist-downloaded-predecessor-unavailable");
    }

    const playlistApi = window.Spicetify && window.Spicetify.Platform && window.Spicetify.Platform.PlaylistAPI;
    if (!playlistApi || typeof playlistApi.getMetadata !== "function" || typeof playlistApi.getContents !== "function") {
      return fail("spotify-playlist-prewarm-api-unavailable");
    }
    for (const uri of [options.sourcePlaylistUri, options.targetPlaylistUri]) {
      const metadata = await playlistApi.getMetadata(uri);
      const contents = await playlistApi.getContents(uri);
      result.prewarm.push({
        uri,
        metadataLoaded: Boolean(metadata),
        contentsLoaded: Boolean(contents),
        routeAfter: String(window.Spicetify && window.Spicetify.Platform && window.Spicetify.Platform.History &&
          window.Spicetify.Platform.History.location && window.Spicetify.Platform.History.location.pathname || location.pathname || "")
      });
    }
    if (result.prewarm.some((entry) => !entry.metadataLoaded || !entry.contentsLoaded)) {
      return fail("spotify-playlist-prewarm-incomplete", result.prewarm);
    }

    const sourceQueueSourceUris = sourceState.tracks.filter((track) => track.playable).map((track) => track.sourceUri);
    const targetQueueSourceUris = targetState.tracks.filter((track) => track.playable).map((track) => track.sourceUri);
    result.success = true;
    result.sourceTrackCount = sourceUris.length;
    result.sourcePlayableCount = sourceState.mappedCount;
    result.targetTrackCount = targetUris.length;
    result.targetPlayableCount = targetState.mappedCount;
    result.sourceQueueSourceUris = sourceQueueSourceUris;
    result.targetQueueSourceUris = targetQueueSourceUris;
    result.sourceQueueFingerprint = options.sourcePlaylistUri + "|" + sourceQueueSourceUris.join("|");
    result.targetQueueFingerprint = options.targetPlaylistUri + "|" + targetQueueSourceUris.join("|");
    result.targetSharedPosition = targetSharedIndex + 1;
    result.targetPredecessorSourceUri = targetPredecessor && targetPredecessor.sourceUri || "";
    result.shared = {
      sourceTrackUri: options.sharedTrackUri,
      localUri: sourceShared.localUri,
      path: sourceShared.path,
      relativePath: sourceShared.relativePath,
      localRoot: sourceShared.localRoot,
      title: sourceShared.title,
      artists: sourceShared.artists,
      album: sourceShared.album,
      artworkIdentity: sourceShared.artworkIdentity,
      artworkUrl: sourceShared.artworkUrl,
      durationMs: sourceShared.durationMs,
      memberships
    };
    result.routeAfter = String(window.Spicetify && window.Spicetify.Platform && window.Spicetify.Platform.History &&
      window.Spicetify.Platform.History.location && window.Spicetify.Platform.History.location.pathname || location.pathname || "");
    return JSON.stringify(result);
  } catch (error) {
    return fail(error && error.message || String(error));
  }
})()
"@
    $raw = Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs 1800000
    $result = Convert-StepResult -Raw $raw
    $reportPath = Join-Path $ArtifactsDir 'offline-playlist-overlap-preparation.json'
    $result | ConvertTo-Json -Depth 80 | Set-Content -LiteralPath $reportPath -Encoding UTF8
    if (-not $result -or $result.success -ne $true) {
        throw "Offline playlist overlap preparation failed: $($result | ConvertTo-Json -Depth 30 -Compress)"
    }
    return $result
}
