(function installStudifyNativeLibrarySelectionGuard(global) {
  "use strict";

  const VERSION = "1.2.1";
  if (!global || (global.__studifyNativeLibrarySelectionGuard &&
    global.__studifyNativeLibrarySelectionGuard.version === VERSION)) {
    return;
  }
  if (global.__studifyNativeLibrarySelectionGuard &&
    typeof global.__studifyNativeLibrarySelectionGuard.destroy === "function") {
    try { global.__studifyNativeLibrarySelectionGuard.destroy(); } catch (_) {}
  }

  const doc = global.document;
  const state = {
    status: "ready",
    offline: false,
    transitionSequence: 0,
    capturedAt: 0,
    settleStartedAt: 0,
    settledAt: 0,
    settleDurationMs: 0,
    settleInspectionCount: 0,
    preSelectedFilters: [],
    currentSelectedFilters: [],
    downloadedWasSelected: false,
    autoDownloadedDetected: false,
    restorationAttempts: 0,
    successfulRestorations: 0,
    libraryRefreshAttempts: 0,
    restorationPendingAt: 0,
    userDownloadedSelectionChanged: false,
    nativeOfflineHomeObserved: false,
    offlineSource: "",
    lastOnlineSnapshotAt: 0,
    lastOnlineSelectedFilters: [],
    lastOnlineVisibleUris: [],
    beforeOfflineUris: [],
    afterOfflineUris: [],
    missingAfterOfflineUris: [],
    lastFailureReason: "",
    observer: null,
    renderTimer: 0,
    onlineSnapshotTimer: 0,
    guardMutating: false,
    destroyed: false
  };

  const LIBRARY_SELECTOR = "[role='grid'][aria-label='Your Library'],.main-yourLibraryX-libraryContainer";
  const FILTER_SELECTOR = "[data-encore-id='chip'][aria-label]";
  const DOWNLOADED_SELECTOR = "[data-encore-id='chip'][aria-label='Downloaded' i]";

  function unique(values) {
    return Array.from(new Set((values || []).filter(Boolean)));
  }

  function libraryRoot() {
    if (!doc || typeof doc.querySelector !== "function") return null;
    return doc.querySelector(LIBRARY_SELECTOR);
  }

  function filterNodes() {
    const root = libraryRoot();
    if (!root || typeof root.querySelectorAll !== "function") return [];
    return Array.prototype.slice.call(root.querySelectorAll(FILTER_SELECTOR));
  }

  function filterLabel(node) {
    return String(node && (node.getAttribute("aria-label") || node.textContent) || "").trim();
  }

  function filterSelected(node) {
    if (!node || typeof node.getAttribute !== "function") return false;
    return node.getAttribute("aria-checked") === "true" ||
      node.getAttribute("aria-pressed") === "true" ||
      node.getAttribute("aria-selected") === "true" ||
      node.getAttribute("data-selected") === "true";
  }

  function selectedFilters() {
    return unique(filterNodes().filter(filterSelected).map(filterLabel));
  }

  function downloadedFilter() {
    const root = libraryRoot();
    if (!root || typeof root.querySelector !== "function") return null;
    return root.querySelector(DOWNLOADED_SELECTOR);
  }

  function extractLibraryUri(node) {
    if (!node || typeof node.getAttribute !== "function") return "";
    const identity = [
      node.getAttribute("aria-labelledby"),
      node.getAttribute("aria-describedby"),
      node.getAttribute("id"),
      node.getAttribute("data-uri")
    ].filter(Boolean).join(" ");
    const playlist = identity.match(/spotify:playlist:[A-Za-z0-9]{22}/);
    if (playlist) return playlist[0];
    if (/spotify:collection:tracks/.test(identity)) return "spotify:collection:tracks";
    return "";
  }

  function visibleLibraryUris() {
    const root = libraryRoot();
    if (!root || typeof root.querySelectorAll !== "function") return [];
    const candidates = Array.prototype.slice.call(root.querySelectorAll(
      "[role='row'],[aria-labelledby*='spotify:playlist:'],[aria-labelledby*='spotify:collection:tracks']"
    ));
    return unique(candidates.map(extractLibraryUri));
  }

  function nativeOfflineHomeVisible() {
    if (!doc || typeof doc.querySelectorAll !== "function") return false;
    const candidates = Array.prototype.slice.call(doc.querySelectorAll(
      "main h1,main h2,main [role='heading'],[role='main'] h1,[role='main'] h2,[role='main'] [role='heading'],[data-testid='main-view-container'] h1,[data-testid='main-view-container'] h2"
    ));
    return candidates.some(function offlineHeading(node) {
      if (!/you(?:'|’)?re offline/i.test(String(node && node.textContent || "").trim())) return false;
      if (node.closest && node.closest("[data-studify-owned],[data-studify-test-seeded-fallback='true']")) return false;
      if (typeof node.getBoundingClientRect !== "function") return true;
      const rect = node.getBoundingClientRect();
      return rect && rect.width > 0 && rect.height > 0;
    });
  }

  function clickFilter(node, preferClear) {
    if (!node) return false;
    const root = libraryRoot();
    const clear = preferClear !== false && root && root.querySelector &&
      root.querySelector("[data-encore-id='chipClear'][aria-label='Clear filters']");
    // React Aria's option wrapper ignores HTMLElement.click(), while Spotify's
    // own Clear filters chip exposes a real click handler. Prefer that native
    // control so the Downloaded-only state is actually removed.
    const target = clear || node.closest && node.closest("[role='option']") || node;
    state.guardMutating = true;
    try {
      if (typeof target.click === "function") {
        target.click();
        return true;
      }
      if (typeof target.dispatchEvent === "function" && typeof global.MouseEvent === "function") {
        target.dispatchEvent(new global.MouseEvent("click", { bubbles: true, cancelable: true, view: global }));
        return true;
      }
    }
    catch (error) {
      state.lastFailureReason = error && error.message || String(error);
    }
    finally {
      state.guardMutating = false;
    }
    return false;
  }

  function preserveSelection() {
    if (!state.offline || state.downloadedWasSelected || state.userDownloadedSelectionChanged) return false;
    const node = downloadedFilter();
    if (!node || !filterSelected(node)) {
      state.restorationPendingAt = 0;
      return false;
    }
    const now = Date.now();
    // React can report the old checked state for several mutation callbacks
    // after the native Clear control is clicked. Do not click it twice and
    // accidentally select Downloaded again while that commit is pending.
    if (state.restorationPendingAt && now - state.restorationPendingAt < 750) return false;
    state.autoDownloadedDetected = true;
    state.restorationAttempts += 1;
    state.restorationPendingAt = now;
    if (!clickFilter(node)) {
      state.restorationPendingAt = 0;
      return false;
    }
    state.successfulRestorations += 1;
    return true;
  }

  function snapshotCurrent() {
    state.currentSelectedFilters = selectedFilters();
    if (!state.currentSelectedFilters.some(function downloaded(label) {
      return label.toLowerCase() === "downloaded";
    })) {
      state.restorationPendingAt = 0;
    }
    state.afterOfflineUris = visibleLibraryUris();
    state.missingAfterOfflineUris = state.beforeOfflineUris.filter(function missing(uri) {
      return state.afterOfflineUris.indexOf(uri) < 0;
    });
    state.nativeOfflineHomeObserved = state.nativeOfflineHomeObserved || nativeOfflineHomeVisible();
  }

  function snapshotOnline() {
    if (state.offline || state.destroyed || !libraryRoot()) return false;
    state.lastOnlineSelectedFilters = selectedFilters();
    state.lastOnlineVisibleUris = visibleLibraryUris();
    state.lastOnlineSnapshotAt = Date.now();
    return true;
  }

  function schedulePreservation() {
    if (!state.offline || state.destroyed) return;
    // MutationObserver delivery is not timer-throttled while Spotify replaces
    // Offline Home and the sidebar. Inspect immediately so preservation is
    // independent of the renderer's delayed setTimeout queue.
    preserveSelection();
    snapshotCurrent();
    if (state.renderTimer) return;
    state.renderTimer = global.setTimeout(function preserveAfterRender() {
      state.renderTimer = 0;
      preserveSelection();
      snapshotCurrent();
    }, 800);
  }

  function nodeContains(parent, child) {
    if (!parent || !child) return false;
    if (parent === child) return true;
    try {
      return typeof parent.contains === "function" && parent.contains(child);
    }
    catch (_) {
      return false;
    }
  }

  function mutationTouchesLibrary(mutations) {
    const root = libraryRoot();
    if (!root) return false;
    return Array.prototype.some.call(mutations || [], function relevant(mutation) {
      if (nodeContains(root, mutation && mutation.target)) return true;
      const added = mutation && mutation.addedNodes || [];
      const removed = mutation && mutation.removedNodes || [];
      return Array.prototype.some.call(added, function addedNearLibrary(node) {
        return nodeContains(root, node) || nodeContains(node, root);
      }) || Array.prototype.some.call(removed, function removedNearLibrary(node) {
        return nodeContains(root, node) || nodeContains(node, root);
      });
    });
  }

  function scheduleOnlineSnapshot() {
    if (state.onlineSnapshotTimer || state.offline || state.destroyed) return;
    state.onlineSnapshotTimer = global.setTimeout(function recordOnlineLibrary() {
      state.onlineSnapshotTimer = 0;
      snapshotOnline();
    }, 50);
  }

  function observeLibraryMutation(mutations) {
    if (state.offline) {
      schedulePreservation();
      return;
    }
    if (mutationTouchesLibrary(mutations)) scheduleOnlineSnapshot();
  }

  function installObserver() {
    if (state.observer || !doc || !doc.body || typeof global.MutationObserver !== "function") return;
    state.observer = new global.MutationObserver(observeLibraryMutation);
    state.observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-checked"] });
  }

  function captureBeforeOffline(options) {
    const preferLastOnlineSnapshot = Boolean(
      options && options.preferLastOnlineSnapshot
    );
    const hasOnlineSnapshot = preferLastOnlineSnapshot &&
      state.lastOnlineSnapshotAt > 0;
    const baselineFilters = hasOnlineSnapshot
      ? state.lastOnlineSelectedFilters.slice()
      : selectedFilters();
    const baselineUris = hasOnlineSnapshot
      ? state.lastOnlineVisibleUris.slice()
      : visibleLibraryUris();
    state.offline = true;
    state.transitionSequence = Number(options && options.transitionSequence || state.transitionSequence + 1);
    state.offlineSource = String(options && options.source || "studify-offline-signal");
    state.capturedAt = Date.now();
    state.settleStartedAt = 0;
    state.settledAt = 0;
    state.settleDurationMs = 0;
    state.settleInspectionCount = 0;
    state.status = "captured";
    state.preSelectedFilters = baselineFilters;
    state.currentSelectedFilters = state.preSelectedFilters.slice();
    state.downloadedWasSelected = state.preSelectedFilters.some(function downloaded(label) {
      return label.toLowerCase() === "downloaded";
    });
    state.autoDownloadedDetected = false;
    state.restorationAttempts = 0;
    state.successfulRestorations = 0;
    state.libraryRefreshAttempts = 0;
    state.restorationPendingAt = 0;
    state.userDownloadedSelectionChanged = false;
    state.nativeOfflineHomeObserved = false;
    state.beforeOfflineUris = baselineUris;
    state.afterOfflineUris = state.beforeOfflineUris.slice();
    state.missingAfterOfflineUris = [];
    state.lastFailureReason = "";
    installObserver();
    return getState();
  }

  function settleAfterNativeOffline(options) {
    const expectedSequence = Number(options && options.transitionSequence || state.transitionSequence);
    const timeoutMs = Math.max(0, Number(options && options.timeoutMs != null ? options.timeoutMs : 4500));
    const startedAt = Date.now();
    state.settleStartedAt = startedAt;
    state.status = "settling";

    return new Promise(function settle(resolve) {
      function inspect() {
        state.settleInspectionCount += 1;
        if (state.destroyed || !state.offline || expectedSequence !== state.transitionSequence) {
          resolve(getState());
          return;
        }
        preserveSelection();
        snapshotCurrent();
        const downloadedStillAdded = !state.downloadedWasSelected &&
          !state.userDownloadedSelectionChanged &&
          state.currentSelectedFilters.some(function downloaded(label) { return label.toLowerCase() === "downloaded"; });
        const libraryEntriesRestored = state.missingAfterOfflineUris.length === 0;
        if ((state.nativeOfflineHomeObserved && !downloadedStillAdded && libraryEntriesRestored) || Date.now() - startedAt >= timeoutMs) {
          state.status = downloadedStillAdded || !libraryEntriesRestored ? "degraded" : "preserved";
          state.settledAt = Date.now();
          state.settleDurationMs = Math.max(0, state.settledAt - startedAt);
          if (downloadedStillAdded && !state.lastFailureReason) {
            state.lastFailureReason = "transition-added-downloaded-filter-remained-selected";
          }
          else if (!libraryEntriesRestored && !state.lastFailureReason) {
            state.lastFailureReason = "native-library-entries-remained-filtered";
          }
          try {
            global.dispatchEvent(new CustomEvent("studify:offline-library-preserved", { detail: getState() }));
          } catch (_) {}
          resolve(getState());
          return;
        }
        global.setTimeout(inspect, 50);
      }
      inspect();
    });
  }

  function handleOnline() {
    state.offline = false;
    state.transitionSequence += 1;
    state.offlineSource = "";
    state.status = "online";
    state.currentSelectedFilters = selectedFilters();
    state.afterOfflineUris = visibleLibraryUris();
    state.missingAfterOfflineUris = [];
    state.userDownloadedSelectionChanged = false;
    state.restorationPendingAt = 0;
    if (state.renderTimer) {
      global.clearTimeout(state.renderTimer);
      state.renderTimer = 0;
    }
    installObserver();
    snapshotOnline();
    return getState();
  }

  function handleDocumentClick(event) {
    if (!state.offline || state.guardMutating || !event || !event.target || typeof event.target.closest !== "function") return;
    const chip = event.target.closest(DOWNLOADED_SELECTOR + ",[role='option']");
    if (!chip) return;
    const candidate = chip.matches && chip.matches(DOWNLOADED_SELECTOR)
      ? chip
      : (chip.querySelector && chip.querySelector(DOWNLOADED_SELECTOR));
    if (!candidate) return;
    state.userDownloadedSelectionChanged = true;
  }

  function getState() {
    return {
      version: VERSION,
      status: state.status,
      offline: state.offline,
      transitionSequence: state.transitionSequence,
      capturedAt: state.capturedAt,
      settleStartedAt: state.settleStartedAt,
      settledAt: state.settledAt,
      settleDurationMs: state.settleDurationMs,
      settleInspectionCount: state.settleInspectionCount,
      preSelectedFilters: state.preSelectedFilters.slice(),
      currentSelectedFilters: state.currentSelectedFilters.slice(),
      downloadedWasSelected: state.downloadedWasSelected,
      autoDownloadedDetected: state.autoDownloadedDetected,
      restorationAttempts: state.restorationAttempts,
      successfulRestorations: state.successfulRestorations,
      libraryRefreshAttempts: state.libraryRefreshAttempts,
      userDownloadedSelectionChanged: state.userDownloadedSelectionChanged,
      nativeOfflineHomeObserved: state.nativeOfflineHomeObserved,
      offlineSource: state.offlineSource,
      lastOnlineSnapshotAt: state.lastOnlineSnapshotAt,
      lastOnlineSelectedFilters: state.lastOnlineSelectedFilters.slice(),
      lastOnlineVisibleUris: state.lastOnlineVisibleUris.slice(),
      beforeOfflineUris: state.beforeOfflineUris.slice(),
      afterOfflineUris: state.afterOfflineUris.slice(),
      missingAfterOfflineUris: state.missingAfterOfflineUris.slice(),
      lastFailureReason: state.lastFailureReason
    };
  }

  function destroy() {
    state.destroyed = true;
    if (state.renderTimer) global.clearTimeout(state.renderTimer);
    if (state.onlineSnapshotTimer) {
      global.clearTimeout(state.onlineSnapshotTimer);
    }
    if (state.observer) state.observer.disconnect();
    if (doc && typeof doc.removeEventListener === "function") {
      doc.removeEventListener("click", handleDocumentClick, true);
    }
  }

  if (doc && typeof doc.addEventListener === "function") {
    doc.addEventListener("click", handleDocumentClick, true);
  }

  global.__studifyNativeLibrarySelectionGuard = {
    version: VERSION,
    captureBeforeOffline: captureBeforeOffline,
    settleAfterNativeOffline: settleAfterNativeOffline,
    handleOnline: handleOnline,
    preserveSelection: preserveSelection,
    getState: getState,
    destroy: destroy
  };

  installObserver();
  snapshotOnline();
})(window);
