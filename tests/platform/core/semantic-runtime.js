(() => {
  if (window.__studifySemanticRuntime && window.__studifySemanticRuntime.version === '1.0.0') {
    return { success: true, status: 'already-installed', version: window.__studifySemanticRuntime.version };
  }

  const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();

  const visible = (node) => {
    if (!node || !node.getBoundingClientRect) {
      return false;
    }
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) {
      return false;
    }
    const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
    return !(style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0'));
  };

  const all = (selectors) => {
    const seen = new Set();
    const nodes = [];
    for (const selector of selectors) {
      try {
        for (const node of Array.from(document.querySelectorAll(selector))) {
          if (!seen.has(node) && visible(node)) {
            seen.add(node);
            nodes.push(node);
          }
        }
      }
      catch {
      }
    }
    return nodes;
  };

  const labelOf = (node) => {
    if (!node) {
      return '';
    }
    return [
      node.getAttribute && node.getAttribute('aria-label'),
      node.getAttribute && node.getAttribute('title'),
      node.getAttribute && node.getAttribute('data-testid'),
      node.getAttribute && node.getAttribute('data-studify-testid'),
      node.textContent
    ].filter(Boolean).join(' ');
  };

  const scoreByText = (node, text) => {
    const wanted = normalize(text);
    if (!wanted) {
      return 1;
    }
    const label = normalize(labelOf(node));
    if (label === wanted || label === `play ${wanted}`) {
      return 5;
    }
    if (label.includes(`play ${wanted}`)) {
      return 4;
    }
    if (label.includes(wanted)) {
      return 3;
    }
    return 0;
  };

  const choose = (selectors, options = {}) => {
    const nodes = all(selectors);
    if (!nodes.length) {
      return null;
    }
    const text = options.text || options.playlist || '';
    const scored = nodes
      .map((node, index) => ({ node, index, score: scoreByText(node, text) }))
      .filter((entry) => !text || entry.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index);
    if (!scored.length) {
      return null;
    }
    const wantedIndex = Number.isInteger(options.index) ? options.index : 0;
    return (scored[wantedIndex] || scored[0]).node;
  };

  const dispatchMouse = (node, type) => {
    const rect = node.getBoundingClientRect();
    const x = Math.max(1, rect.left + rect.width / 2);
    const y = Math.max(1, rect.top + rect.height / 2);
    node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  };

  const interact = (node, mode) => {
    if (!node) {
      return false;
    }
    node.scrollIntoView({ block: 'center', inline: 'center' });
    if (typeof node.focus === 'function') {
      node.focus();
    }
    if (mode === 'hover') {
      dispatchMouse(node, 'mousemove');
      dispatchMouse(node, 'mouseenter');
      dispatchMouse(node, 'mouseover');
      return true;
    }
    node.click();
    return true;
  };

  const registry = window.__studifyComponentRegistry || { components: {} };
  const registryReady = Boolean(window.__studifyComponentRegistry && window.__studifyComponentRegistry.components);
  const selectorTiers = ['spotify', 'studify', 'spotx', 'fallback'];

  const slotSelectors = (componentName, slotName) => {
    const component = registry.components && registry.components[componentName];
    const slot = component && component[slotName];
    if (!slot) {
      return [];
    }
    return selectorTiers.flatMap((tier) => Array.isArray(slot[tier]) ? slot[tier] : []);
  };

  const selectors = {
    home: slotSelectors('Home', 'root'),
    playlistContainer: slotSelectors('Library', 'playlistItem'),
    playlistRoot: slotSelectors('Playlist', 'root'),
    playlistPlay: slotSelectors('Playlist', 'playButton'),
    trackRows: slotSelectors('TrackRow', 'root'),
    trackPlay: slotSelectors('TrackRow', 'playButton'),
    playPause: slotSelectors('PlayerControls', 'playPause'),
    next: slotSelectors('PlayerControls', 'next'),
    previous: slotSelectors('PlayerControls', 'previous'),
    repeat: slotSelectors('PlayerControls', 'repeat'),
    download: slotSelectors('Playlist', 'downloadButton'),
    downloadState: slotSelectors('DownloadState', 'indicator'),
    nowPlaying: slotSelectors('NowPlaying', 'root')
  };

  const bridgeCall = (name) => {
    const bridge = window.__studifyTestBridge || window.__spotxLabTestBridge || null;
    if (!bridge || typeof bridge[name] !== 'function') {
      return undefined;
    }
    try {
      return bridge[name]();
    }
    catch {
      return undefined;
    }
  };

  const currentTrackFromState = (state) => {
    if (!state) {
      return null;
    }
    if (state.track && (state.track.uri || state.track.id || state.track.name)) {
      return state.track.uri || state.track.id || state.track.name;
    }
    if (state.row && state.row.track && (state.row.track.uri || state.row.track.id || state.row.track.name)) {
      return state.row.track.uri || state.row.track.id || state.row.track.name;
    }
    if (state.mediaUrl) {
      return String(state.mediaUrl);
    }
    return null;
  };

  const probe = () => {
    const state = window.__spotxLabSeededAudioState || {};
    const fixtures = window.__spotxOfflineFixtures || {};
    const studifyConfig = window.__studifyRuntimeConfig || {};
    const modeStore = window.__studifyModeStore || null;
    const offlineRoot = document.getElementById('studify-offline-root');
    const modeToggle = document.querySelector('[data-studify-mode-toggle]');
    const rows = all(selectors.trackRows);
    const downloadNode = choose(selectors.downloadState);
    const repeatNode = choose(selectors.repeat);
    const trackInfo = choose(selectors.nowPlaying);

    return {
      href: location.href,
      title: document.title,
      readyState: document.readyState,
      bodyTextLength: document.body ? String(document.body.innerText || '').trim().length : 0,
      runtimeMode: bridgeCall('getRuntimeMode') || state.runtimeMode || window.__spotxLabRuntimeMode || null,
      studifyRuntimeMode: studifyConfig.mode || null,
      studifyMode: modeStore && typeof modeStore.get === 'function' ? modeStore.get() : null,
      studifyOfflineOverlay: studifyConfig.installOfflineOverlay === true,
      studifyBoundaryInstalled: Boolean(window.__studifyRuntimeBoundary),
      studifyModeStoreInstalled: Boolean(modeStore),
      studifyBridgeInstalled: Boolean(window.__studifyBridge),
      studifyOfflineShellInstalled: Boolean(window.__studifyOfflineShell),
      studifyOfflineShellVisible: Boolean(offlineRoot && !offlineRoot.hidden && visible(offlineRoot)),
      studifyOwnedNodeCount: document.querySelectorAll('[data-studify-owned], [data-studify-mode-toggle], [data-studify-status], [data-studify-track-row]').length,
      studifyModeToggleVisible: Boolean(modeToggle && visible(modeToggle)),
      documentRuntimeMode: document.documentElement ? document.documentElement.getAttribute('data-spotx-lab-runtime-mode') : null,
      offlineHelperInstalled: Boolean(window.__spotxOfflineFixtureInstalled),
      seededAudioInstalled: Boolean(window.__spotxLabSeededAudioState),
      fixtureForceOffline: Boolean(fixtures.forceOffline),
      fixturePatchNetworkData: Boolean(fixtures.patchNetworkData),
      fixtureDeepElementPatch: Boolean(fixtures.deepElementPatch),
      fixtureProbe: Boolean(fixtures.probe),
      isPlaying: bridgeCall('isPlaying') ?? (typeof state.isPlaying === 'boolean' ? state.isPlaying : null),
      currentTrack: bridgeCall('getCurrentTrack') || currentTrackFromState(state) || (trackInfo ? String(trackInfo.textContent || '').trim() : null),
      repeatMode: bridgeCall('getRepeatMode') || state.repeatMode || (repeatNode ? repeatNode.getAttribute('aria-label') : null),
      queueCount: bridgeCall('getQueueSnapshot')?.length ?? rows.length,
      playlistRowCount: bridgeCall('getPlaylistRows')?.length ?? rows.length,
      downloadState: bridgeCall('getDownloadState') || (downloadNode ? (downloadNode.getAttribute('aria-label') || downloadNode.getAttribute('title') || 'present') : null),
      hasOfflineUi: Boolean(choose(selectors.home)),
      hasPlaylistUi: Boolean(choose(selectors.playlistRoot) || rows.length > 0)
    };
  };

  const action = (name, payload = {}) => {
    if (!registryReady) {
      return { success: false, action: name, reason: 'Component registry is not installed', probe: probe() };
    }

    if (name === 'openHome') {
      return { success: Boolean(document.body), action: name, probe: probe() };
    }
    if (name === 'openPlaylist') {
      const existing = probe();
      if (existing.playlistRowCount > 0 && !payload.forceClick) {
        return { success: true, action: name, alreadyOpen: true, probe: existing };
      }
      const node = choose(selectors.playlistContainer, { playlist: payload.playlist, index: payload.index });
      return { success: interact(node, 'click'), action: name, target: node ? labelOf(node).slice(0, 200) : null, probe: probe() };
    }
    if (name === 'playPlaylist') {
      const node = choose(selectors.playlistPlay, { playlist: payload.playlist, index: payload.index });
      return { success: interact(node, 'click'), action: name, target: node ? labelOf(node).slice(0, 200) : null, probe: probe() };
    }
    if (name === 'playTrack') {
      const row = choose(selectors.trackRows, { index: Number.isInteger(payload.index) ? payload.index : 0 });
      const scopedTrackPlaySelectors = selectors.trackPlay.length ? selectors.trackPlay.join(',') : 'button';
      const button = row ? Array.from(row.querySelectorAll(scopedTrackPlaySelectors)).find(visible) : null;
      return { success: interact(button || row, 'click'), action: name, target: row ? labelOf(row).slice(0, 200) : null, probe: probe() };
    }
    if (name === 'pause' || name === 'resume' || name === 'togglePlay') {
      const node = choose(selectors.playPause);
      return { success: interact(node, 'click'), action: name, target: node ? labelOf(node).slice(0, 200) : null, probe: probe() };
    }
    if (name === 'next') {
      const node = choose(selectors.next);
      return { success: interact(node, 'click'), action: name, target: node ? labelOf(node).slice(0, 200) : null, probe: probe() };
    }
    if (name === 'previous') {
      const node = choose(selectors.previous);
      return { success: interact(node, 'click'), action: name, target: node ? labelOf(node).slice(0, 200) : null, probe: probe() };
    }
    if (name === 'toggleRepeat') {
      const node = choose(selectors.repeat);
      return { success: interact(node, 'click'), action: name, target: node ? labelOf(node).slice(0, 200) : null, probe: probe() };
    }
    if (name === 'hoverQueue') {
      const node = choose(selectors.trackRows, { index: Number.isInteger(payload.index) ? payload.index : 0 });
      return { success: interact(node, 'hover'), action: name, target: node ? labelOf(node).slice(0, 200) : null, probe: probe() };
    }
    if (name === 'triggerDownload') {
      const node = choose(selectors.download);
      return { success: interact(node, 'click'), action: name, target: node ? labelOf(node).slice(0, 200) : null, probe: probe() };
    }
    if (name === 'toggleStudifyMode') {
      const node = document.querySelector('[data-studify-mode-toggle]');
      return { success: interact(node, 'click'), action: name, target: node ? labelOf(node).slice(0, 200) : null, probe: probe() };
    }
    return { success: false, action: name, reason: `Unknown semantic action: ${name}`, probe: probe() };
  };

  const assertState = (name, payload = {}) => {
    if (!registryReady && name !== 'onlineRuntimeClean') {
      return { pass: false, assertion: name, expected: 'Component registry is not installed', state: probe() };
    }

    const state = probe();
    let pass = false;
    let expected = '';

    if (name === 'homeLoaded') {
      expected = 'home/root UI exists';
      pass = Boolean(document.body && (state.bodyTextLength > 20 || state.href.includes('xpui.app.spotify.com') || choose(selectors.home)));
    }
    else if (name === 'playlistLoaded') {
      expected = 'playlist rows are visible';
      pass = state.playlistRowCount > 0 || state.hasPlaylistUi;
    }
    else if (name === 'offlineModeClean') {
      expected = 'offline UI is active without online-only error artifacts';
      const body = String(document.body?.innerText || '').toLowerCase();
      pass = Boolean(state.hasOfflineUi || normalize(state.runtimeMode) === 'offline' || body.includes('studify lab'));
    }
    else if (name === 'onlineRuntimeClean') {
      expected = 'online mode has no Studify runtime helper, offline helper, seeded state, or offline patch flags';
      pass = state.studifyBoundaryInstalled !== true &&
        state.studifyModeStoreInstalled !== true &&
        state.studifyBridgeInstalled !== true &&
        state.studifyOfflineShellInstalled !== true &&
        normalize(state.runtimeMode) !== 'offline' &&
        normalize(state.studifyRuntimeMode) !== 'offline' &&
        state.studifyOfflineOverlay !== true &&
        normalize(state.documentRuntimeMode) !== 'offline' &&
        !state.offlineHelperInstalled &&
        !state.seededAudioInstalled &&
        !state.fixtureForceOffline &&
        !state.fixturePatchNetworkData &&
        !state.fixtureDeepElementPatch &&
        !state.fixtureProbe;
    }
    else if (name === 'offlineShellVisible') {
      expected = 'Studify offline shell is visible and owned by Studify DOM';
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyModeStoreInstalled === true &&
        state.studifyBridgeInstalled === true &&
        state.studifyOfflineShellInstalled === true &&
        state.studifyOfflineShellVisible === true &&
        state.studifyOwnedNodeCount > 0 &&
        !state.offlineHelperInstalled &&
        !state.fixturePatchNetworkData &&
        !state.fixtureDeepElementPatch;
    }
    else if (name === 'studifyModeOnlineOnly') {
      expected = 'Studify mode is online and offline shell is hidden without legacy patch globals';
      pass = normalize(state.studifyMode) === 'online' &&
        state.studifyModeStoreInstalled === true &&
        state.studifyBridgeInstalled === true &&
        state.studifyOfflineShellInstalled === true &&
        state.studifyOfflineShellVisible !== true &&
        !state.offlineHelperInstalled &&
        !state.seededAudioInstalled &&
        !state.fixturePatchNetworkData &&
        !state.fixtureDeepElementPatch;
    }
    else if (name === 'studifyUiStateOnly') {
      expected = 'Mode switching affects Studify-owned UI only and leaves legacy offline patch layer absent';
      pass = state.studifyModeStoreInstalled === true &&
        state.studifyBridgeInstalled === true &&
        state.studifyOfflineShellInstalled === true &&
        !state.offlineHelperInstalled &&
        !state.seededAudioInstalled &&
        !state.fixtureForceOffline &&
        !state.fixturePatchNetworkData &&
        !state.fixtureDeepElementPatch;
    }
    else if (name === 'noAutoplay') {
      expected = 'opening playlist does not start playback';
      pass = state.isPlaying === false || state.isPlaying === null;
    }
    else if (name === 'playbackStarted') {
      expected = 'playback is active';
      pass = state.isPlaying === true;
    }
    else if (name === 'playbackPaused') {
      expected = 'playback is paused';
      pass = state.isPlaying === false;
    }
    else if (name === 'queueStable') {
      expected = 'queue count matches supplied count';
      pass = Number(payload.before) === Number(state.queueCount);
    }
    else if (name === 'trackChanged') {
      expected = 'current track differs from supplied track';
      pass = Boolean(payload.before && state.currentTrack && String(payload.before) !== String(state.currentTrack));
    }
    else if (name === 'trackUnchanged') {
      expected = 'current track matches supplied track';
      pass = Boolean(payload.before && state.currentTrack && String(payload.before) === String(state.currentTrack));
    }
    else if (name === 'repeatOne') {
      expected = 'repeat-one mode is active or repeat UI changed';
      pass = ['one', '1'].includes(normalize(state.repeatMode)) || normalize(state.repeatMode).includes('one') || normalize(state.repeatMode).includes('disable repeat');
    }
    else if (name === 'downloadCompleted') {
      expected = 'download state is present/downloaded';
      pass = Boolean(state.downloadState);
    }
    else if (name === 'downloadDidNotAffectPlayback') {
      expected = 'download leaves playback and track stable';
      pass = state.isPlaying === true && (!payload.beforeTrack || String(payload.beforeTrack) === String(state.currentTrack));
    }
    else {
      return { pass: false, assertion: name, expected: `Unknown semantic assertion: ${name}`, state };
    }

    return { pass, assertion: name, expected, state };
  };

  window.__studifySemanticRuntime = {
    version: '1.0.0',
    selectors,
    probe,
    action,
    assert: assertState
  };

  return { success: true, status: 'installed', version: window.__studifySemanticRuntime.version };
})();
