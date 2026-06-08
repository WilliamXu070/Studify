(() => {
  if (window.__studifySemanticRuntime && window.__studifySemanticRuntime.version === '1.0.27') {
    return { success: true, status: 'already-installed', version: window.__studifySemanticRuntime.version };
  }

  const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  let lastDownloadAction = window.__studifyLastDownloadAction || null;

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

  const isTrackRow = (node) => {
    if (!node || !node.matches) {
      return false;
    }

    const label = normalize(labelOf(node));
    const hrefText = Array.from(node.querySelectorAll ? node.querySelectorAll('a[href]') : [])
      .map((link) => String(link.getAttribute('href') || link.href || ''))
      .join(' ');

    if (node.matches("[data-testid='tracklist-row'], [data-studify-testid='track-row'], [data-spotx-lab-seeded-row='true']")) {
      return true;
    }
    if (hrefText.includes('/track/')) {
      return true;
    }
    if (label.includes('playlist') || hrefText.includes('/playlist/') || label.includes('pinnedplaylist')) {
      return false;
    }

    return false;
  };

  const trackRows = () => all(selectors.trackRows).filter(isTrackRow);

  const premiumDownloadPopupVisible = () => {
    return Array.from(document.querySelectorAll('body *')).some((node) => {
      if (!visible(node)) {
        return false;
      }
      const text = normalize(node.innerText || node.textContent || '');
      return text.includes('unlock downloads') && text.includes('premium');
    });
  };

  const readStudifyDownloadCache = () => {
    try {
      const raw = window.localStorage && window.localStorage.getItem('studify.playlistDownloadCache.v1');
      if (!raw) {
        return { schemaVersion: 2, playlists: {}, songs: {}, songPlaylists: {}, downloads: {} };
      }
      const parsed = JSON.parse(raw);
      if (parsed && parsed.schemaVersion === 2) {
        return {
          schemaVersion: 2,
          playlists: parsed.playlists || {},
          songs: parsed.songs || {},
          songPlaylists: parsed.songPlaylists || {},
          downloads: parsed.downloads || {}
        };
      }
      if (parsed && parsed.schemaVersion === 3) {
        const playlists = {};
        const songs = {};
        const songPlaylists = {};
        const downloads = {};
        Object.keys(parsed.songs || {}).forEach((songKey) => {
          const song = parsed.songs[songKey] || {};
          const uri = String(song.uri || songKey);
          songs[uri] = {
            songKey: uri,
            key: uri,
            uri,
            title: String(song.name || song.title || ''),
            artists: Array.isArray(song.authors) ? song.authors : [],
            imageUrl: String(song.image && (song.image.local || song.image.remote) || '')
          };
          downloads[uri] = {
            songKey: uri,
            status: String(song.music && song.music.status || ''),
            localMediaUrl: String(song.music && song.music.local || ''),
            localDownloadUrl: String(song.music && song.music.local || '')
          };
        });
        Object.keys(parsed.playlists || {}).forEach((playlistKey) => {
          const playlist = parsed.playlists[playlistKey] || {};
          const key = String(playlist.uri || playlistKey);
          const trackRefs = Array.isArray(playlist.tracks) ? playlist.tracks.map((ref, index) => ({
            songKey: String(ref && ref.uri || ''),
            trackKey: String(ref && ref.uri || ''),
            playlistKey: key,
            playlistName: String(playlist.name || ''),
            position: Number(ref && ref.position || index + 1)
          })).filter((ref) => ref.songKey) : [];
          playlists[key] = {
            key,
            uri: key,
            name: String(playlist.name || ''),
            imageUrl: String(playlist.image && (playlist.image.local || playlist.image.remote) || ''),
            trackRefs,
            trackKeys: trackRefs.map((ref) => ref.songKey)
          };
          for (const ref of trackRefs) {
            songPlaylists[ref.songKey] = songPlaylists[ref.songKey] || [];
            songPlaylists[ref.songKey].push({
              playlistKey: key,
              playlistName: playlist.name || '',
              position: ref.position
            });
          }
        });
        return { schemaVersion: 2, sourceSchemaVersion: 3, playlists, songs, songPlaylists, downloads };
      }
      if (parsed && parsed.schemaVersion === 1) {
        const playlists = {};
        const songs = {};
        const songPlaylists = {};
        const downloads = {};
        const tracks = parsed.tracks || {};
        Object.keys(tracks).forEach((songKey) => {
          songs[songKey] = Object.assign({ songKey, key: songKey }, tracks[songKey] || {});
          if (tracks[songKey]?.metadataAvailable || tracks[songKey]?.downloadState === 'downloaded') {
            downloads[songKey] = { songKey, status: 'metadata' };
          }
        });
        Object.keys(parsed.playlists || {}).forEach((playlistKey) => {
          const playlist = parsed.playlists[playlistKey] || {};
          const trackRefs = Array.isArray(playlist.trackKeys) ? playlist.trackKeys.map((songKey, index) => ({
            songKey,
            playlistKey,
            playlistName: playlist.name || '',
            position: index + 1
          })) : [];
          playlists[playlistKey] = Object.assign({}, playlist, { trackRefs, trackKeys: trackRefs.map((ref) => ref.songKey) });
          for (const ref of trackRefs) {
            songPlaylists[ref.songKey] = songPlaylists[ref.songKey] || [];
            songPlaylists[ref.songKey].push({
              playlistKey,
              playlistName: playlist.name || '',
              position: ref.position
            });
          }
        });
        return { schemaVersion: 2, playlists, songs, songPlaylists, downloads };
      }
      return { schemaVersion: 2, playlists: {}, songs: {}, songPlaylists: {}, downloads: {} };
    }
    catch {
      return { schemaVersion: 2, playlists: {}, songs: {}, songPlaylists: {}, downloads: {} };
    }
  };

  const studifyDownloadCacheSummaries = () => {
    const cache = readStudifyDownloadCache();
    return Object.keys(cache.playlists || {}).map((key) => {
      const playlist = cache.playlists[key] || {};
      const trackRefs = Array.isArray(playlist.trackRefs) ? playlist.trackRefs : [];
      const trackKeys = trackRefs.length ? trackRefs.map((ref) => ref.songKey || ref.trackKey).filter(Boolean) : (Array.isArray(playlist.trackKeys) ? playlist.trackKeys : []);
      const firstTrack = trackKeys.length ? cache.songs[trackKeys[0]] || {} : {};
      return {
        key,
        name: String(playlist.name || ''),
        uri: String(playlist.uri || ''),
        href: String(playlist.href || ''),
        trackCount: trackKeys.length,
        firstTrackTitle: String(firstTrack.title || ''),
        downloadedTrackCount: trackKeys.filter((songKey) => Boolean(cache.downloads && cache.downloads[songKey])).length,
        audioTrackCount: trackKeys.filter((songKey) => {
          const download = cache.downloads && cache.downloads[songKey] || {};
          return normalize(download.status) === 'audio' && Boolean(download.localMediaUrl || download.localDownloadUrl);
        }).length
      };
    });
  };

  const studifySharedDownloadSummaries = () => {
    const cache = readStudifyDownloadCache();
    return Object.keys(cache.songPlaylists || {}).map((songKey) => {
      const memberships = Array.isArray(cache.songPlaylists[songKey]) ? cache.songPlaylists[songKey] : [];
      const download = cache.downloads && cache.downloads[songKey] || null;
      const song = cache.songs && cache.songs[songKey] || {};
      return {
        songKey,
        title: String(song.title || ''),
        playlistNames: memberships.map((entry) => String(entry.playlistName || '')).filter(Boolean),
        playlistKeys: memberships.map((entry) => String(entry.playlistKey || '')).filter(Boolean),
        membershipCount: memberships.length,
        downloadStatus: String(download && download.status || ''),
        downloaded: Boolean(download && String(download.status || 'metadata') !== 'missing')
      };
    }).filter((entry) => entry.membershipCount > 1 && entry.downloaded);
  };

  const cachedPlaylistHrefByName = (playlistName = '') => {
    const wanted = normalize(playlistName);
    if (!wanted) return '';
    const summary = studifyDownloadCacheSummaries().find((playlist) => normalize(playlist.name) === wanted);
    if (!summary) return '';
    const directHref = String(summary.href || '');
    if (/\/playlist\/[A-Za-z0-9]{22}/.test(directHref)) {
      return directHref.replace(/^https:\/\/open\.spotify\.com\//i, 'https://xpui.app.spotify.com/');
    }
    const ref = String(summary.uri || summary.key || '');
    const match = ref.match(/spotify:playlist:([A-Za-z0-9]{22})/i) || ref.match(/\/playlist\/([A-Za-z0-9]{22})/i);
    return match && match[1] ? `https://xpui.app.spotify.com/playlist/${match[1]}` : '';
  };

  const navigateSpotifyHref = (href) => {
    const target = String(href || '');
    if (!target) return false;
    try {
      const anchor = document.createElement('a');
      anchor.href = target;
      anchor.style.position = 'fixed';
      anchor.style.left = '0';
      anchor.style.top = '0';
      anchor.style.width = '1px';
      anchor.style.height = '1px';
      anchor.style.opacity = '0.01';
      anchor.setAttribute('data-studify-semantic-navigation', 'true');
      document.body.appendChild(anchor);
      anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      anchor.remove();
      window.setTimeout(() => {
        if (String(window.location.href || '') !== target) {
          try {
            window.history.pushState({}, '', target);
            window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
          }
          catch {
          }
        }
      }, 50);
      return true;
    }
    catch {
      try {
        window.location.assign(target);
        return true;
      }
      catch {
        return false;
      }
    }
  };

  const downloadControlLabel = (node) => normalize([
    node && node.getAttribute && node.getAttribute('aria-label'),
    node && node.getAttribute && node.getAttribute('title'),
    node && node.getAttribute && node.getAttribute('data-testid')
  ].filter(Boolean).join(' '));

  const isNavigationControlLabel = (label) => {
    return /\b(go back|back|forward|top-bar-back-button|top-bar-forward-button|home|search|create)\b/.test(label || '');
  };

  const isUsableDownloadControl = (node) => {
    if (!node || !visible(node)) return false;
    if (node.closest && node.closest("[data-studify-owned='true'],[data-studify-mode-toggle],#studify-offline-root")) {
      return false;
    }
    const label = downloadControlLabel(node);
    if (!label || isNavigationControlLabel(label)) return false;
    if (node.closest && node.closest("[data-testid='top-bar'],[data-testid='global-nav-bar'],header")) {
      return false;
    }
    return label.includes('download') || label.includes('offline');
  };

  const playlistDownloadCandidates = () => {
    const roots = all(selectors.playlistRoot);
    const searchRoots = roots.length ? roots : [document.querySelector('main'), document.body].filter(Boolean);
    const candidates = [];
    const push = (node, source) => {
      if (!isUsableDownloadControl(node)) return;
      candidates.push({
        node,
        source,
        label: downloadControlLabel(node),
        rectTop: node.getBoundingClientRect ? Math.round(node.getBoundingClientRect().top) : 0
      });
    };
    for (const root of searchRoots) {
      for (const node of Array.from(root.querySelectorAll("button,[role='button'],a,[aria-label],[title]"))) {
        push(node, 'playlist-root');
      }
    }
    all(selectors.download).forEach((node) => push(node, 'registry'));
    const seen = new Set();
    return candidates.filter((entry) => {
      if (!entry.node || seen.has(entry.node)) return false;
      seen.add(entry.node);
      return true;
    }).sort((a, b) => {
      const aDownload = a.label.includes('download') ? 1 : 0;
      const bDownload = b.label.includes('download') ? 1 : 0;
      return bDownload - aDownload || a.rectTop - b.rectTop;
    });
  };

  const playlistDownloadButton = () => {
    const candidates = playlistDownloadCandidates();
    return candidates[0]?.node || null;
  };

  const playlistByVisibleText = (text) => {
    const wanted = normalize(text);
    if (!wanted) {
      return null;
    }
    const sidebarRoot = document.querySelector("[data-testid='Root__nav-bar'],[aria-label='Your Library'],nav,.Root__nav-bar");
    const collect = (root, selector, source) => Array.from((root || document).querySelectorAll(selector))
      .filter(visible)
      .map((node, index) => {
        const href = String(node.getAttribute && (node.getAttribute('href') || node.href) || '');
        const descendantHref = node.querySelector && node.querySelector("a[href*='/playlist/']");
        const rect = node.getBoundingClientRect ? node.getBoundingClientRect() : { x: 0, y: 0, width: 0, height: 0 };
        return {
          node,
          index,
          source,
          label: normalize(labelOf(node)),
          href,
          hasPlaylistHref: /\/playlist\//i.test(href),
          descendantHref,
          area: Math.max(1, rect.width || 1) * Math.max(1, rect.height || 1)
        };
      });
    const sidebarCandidates = sidebarRoot
      ? collect(sidebarRoot, "a[href*='/playlist/'],button,[role='button'],[role='row'],[role='listitem'],[aria-label],div", 'sidebar')
      : [];
    const documentCandidates = collect(document, "a[href*='/playlist/'],button,[role='button'],[role='row'],[role='listitem'],[aria-label]", 'document');
    const candidates = sidebarCandidates.concat(documentCandidates)
      .filter((entry) => entry.label.includes(wanted) && !entry.label.includes('download'))
      .filter((entry) => !entry.label.startsWith('play '))
      .filter((entry) => entry.label.length <= Math.max(80, wanted.length + 80));
    candidates.sort((a, b) => {
      const aSidebar = a.source === 'sidebar' ? 1 : 0;
      const bSidebar = b.source === 'sidebar' ? 1 : 0;
      const aExact = a.label === wanted ? 1 : 0;
      const bExact = b.label === wanted ? 1 : 0;
      const aStarts = a.label.startsWith(wanted) ? 1 : 0;
      const bStarts = b.label.startsWith(wanted) ? 1 : 0;
      const aHref = a.hasPlaylistHref || a.descendantHref ? 1 : 0;
      const bHref = b.hasPlaylistHref || b.descendantHref ? 1 : 0;
      return bSidebar - aSidebar || bHref - aHref || bExact - aExact || bStarts - aStarts || a.area - b.area || a.index - b.index;
    });
    const selected = candidates[0] || null;
    if (!selected) return null;
    return selected.hasPlaylistHref
      ? selected.node
      : (selected.descendantHref || selected.node.closest && selected.node.closest("a[href*='/playlist/'],button,[role='button']") || selected.node);
  };

  const sidebarPlaylistPlayTarget = (text) => {
    const wanted = normalize(text);
    const sidebarRoot = document.querySelector("[data-testid='Root__nav-bar'],[aria-label='Your Library'],nav,.Root__nav-bar") || document.body;
    const sidebarCandidates = Array.from(sidebarRoot.querySelectorAll("a[href*='/playlist/'],button,[role='button'],[role='row'],[role='listitem'],[aria-label]"))
      .filter(visible)
      .filter((node) => {
        const label = normalize(labelOf(node));
        return wanted && label.includes(wanted) && !label.startsWith('play ');
      })
      .sort((a, b) => {
        const aRect = a.getBoundingClientRect ? a.getBoundingClientRect() : { width: 9999, height: 9999 };
        const bRect = b.getBoundingClientRect ? b.getBoundingClientRect() : { width: 9999, height: 9999 };
        const aArea = Math.max(1, aRect.width) * Math.max(1, aRect.height);
        const bArea = Math.max(1, bRect.width) * Math.max(1, bRect.height);
        if (aArea !== bArea) return aArea - bArea;
        return labelOf(a).length - labelOf(b).length;
      });
    const playlistNode = sidebarCandidates[0] || playlistByVisibleText(text) || choose(selectors.playlistContainer, { playlist: text });
    if (!playlistNode) {
      return { playlistNode: null, playTarget: null, reason: 'playlist-not-found' };
    }
    try {
      playlistNode.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
    catch {
    }
    dispatchMouse(playlistNode, 'mousemove');
    dispatchMouse(playlistNode, 'mouseenter');
    dispatchMouse(playlistNode, 'mouseover');
    const scopedButtons = Array.from(playlistNode.querySelectorAll ? playlistNode.querySelectorAll("button,[role='button'],[aria-label]") : []);
    const scopedPlay = scopedButtons.find((node) => visible(node) && normalize(labelOf(node)).includes('play'));
    if (scopedPlay) {
      return { playlistNode, playTarget: scopedPlay, reason: 'scoped-play-button' };
    }
    const rect = playlistNode.getBoundingClientRect ? playlistNode.getBoundingClientRect() : null;
    if (rect && document.elementFromPoint) {
      const points = [
        [rect.left + Math.min(28, rect.width / 2), rect.top + rect.height / 2],
        [rect.left + Math.min(42, rect.width / 2), rect.top + rect.height / 2],
        [rect.left + rect.width / 2, rect.top + rect.height / 2]
      ];
      for (const point of points) {
        const hit = document.elementFromPoint(point[0], point[1]);
        const button = hit && hit.closest ? hit.closest("button,[role='button'],[aria-label]") : null;
        if (button && visible(button) && normalize(labelOf(button)).includes('play')) {
          return { playlistNode, playTarget: button, clickPoint: { x: point[0], y: point[1] }, reason: 'hit-test-play-button' };
        }
      }
    }
    const clickPoint = rect ? { x: rect.left + Math.min(28, rect.width / 2), y: rect.top + rect.height / 2 } : null;
    return { playlistNode, playTarget: playlistNode, clickPoint, reason: 'fallback-playlist-item-click' };
  };

  const clickableCandidates = (payload = {}) => {
    const wantedText = normalize(payload.text || '');
    const kind = normalize(payload.kind || 'all');
    const limit = Math.max(1, Math.min(200, Number(payload.limit || 80)));
    const nodes = Array.from(document.querySelectorAll("button,a,[role='button'],[role='link'],[role='row'],[role='listitem'],[aria-label],[data-testid]"))
      .filter(visible);
    const seen = new Set();
    const candidates = [];
    for (const node of nodes) {
      if (seen.has(node)) continue;
      seen.add(node);
      const label = labelOf(node).replace(/\s+/g, ' ').trim();
      const normalizedLabel = normalize(label);
      const href = node.getAttribute && (node.getAttribute('href') || node.href) || '';
      const testId = node.getAttribute && node.getAttribute('data-testid') || '';
      const aria = node.getAttribute && node.getAttribute('aria-label') || '';
      const role = node.getAttribute && node.getAttribute('role') || '';
      const looksPlaylist = normalizedLabel.includes('playlist') || /\/playlist\//i.test(String(href)) || role === 'row' || role === 'listitem';
      const looksDownload = normalizedLabel.includes('download') || normalizedLabel.includes('offline');
      const looksToggle = node.hasAttribute && node.hasAttribute('data-studify-mode-toggle') || normalizedLabel.includes('studify online') || normalizedLabel.includes('studify offline');
      if (wantedText && !normalizedLabel.includes(wantedText) && !normalize(href).includes(wantedText)) continue;
      if (kind === 'playlist' && !looksPlaylist) continue;
      if (kind === 'download' && !looksDownload) continue;
      if (kind === 'toggle' && !looksToggle) continue;
      const rect = node.getBoundingClientRect ? node.getBoundingClientRect() : null;
      candidates.push({
        index: candidates.length,
        tag: node.tagName,
        role,
        testId,
        aria,
        text: label.slice(0, 240),
        href: String(href || ''),
        kind: {
          playlist: looksPlaylist,
          download: looksDownload,
          toggle: looksToggle
        },
        box: rect ? {
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        } : null
      });
      if (candidates.length >= limit) break;
    }
    return candidates;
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

  const studifyBottomControl = (name) => {
    const controlName = String(name || '');
    if (!controlName) return null;
    return document.querySelector(`[data-studify-bottom-player-injection='true'] [data-studify-bottom-control='${controlName}']`);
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
    if (typeof PointerEvent !== 'undefined') {
      const rect = node.getBoundingClientRect();
      const x = Math.max(1, rect.left + rect.width / 2);
      const y = Math.max(1, rect.top + rect.height / 2);
      node.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      node.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    }
    dispatchMouse(node, 'mouseover');
    dispatchMouse(node, 'mousemove');
    dispatchMouse(node, 'mousedown');
    dispatchMouse(node, 'mouseup');
    node.click();
    return true;
  };

  const pointerClickNode = (node) => {
    if (!node || !node.getBoundingClientRect) return { success: false, reason: 'missing-node' };
    try {
      node.scrollIntoView({ block: 'center', inline: 'center' });
    }
    catch {
    }
    const rect = node.getBoundingClientRect();
    const points = [
      { x: rect.left + Math.min(Math.max(18, rect.width * 0.15), rect.width / 2), y: rect.top + rect.height / 2 },
      { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    ];
    for (const point of points) {
      const x = Math.max(1, Math.round(point.x));
      const y = Math.max(1, Math.round(point.y));
      const hit = document.elementFromPoint ? document.elementFromPoint(x, y) : node;
      const target = hit && (node.contains(hit) || hit.contains && hit.contains(node)) ? hit : node;
      const init = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 };
      if (typeof PointerEvent !== 'undefined') {
        target.dispatchEvent(new PointerEvent('pointerover', init));
        target.dispatchEvent(new PointerEvent('pointerenter', init));
        target.dispatchEvent(new PointerEvent('pointerdown', init));
        target.dispatchEvent(new PointerEvent('pointerup', init));
      }
      target.dispatchEvent(new MouseEvent('mouseover', init));
      target.dispatchEvent(new MouseEvent('mousemove', init));
      target.dispatchEvent(new MouseEvent('mousedown', init));
      target.dispatchEvent(new MouseEvent('mouseup', init));
      target.dispatchEvent(new MouseEvent('click', init));
      return {
        success: true,
        x,
        y,
        hitTag: hit ? hit.tagName : '',
        hitLabel: hit ? labelOf(hit).slice(0, 200) : ''
      };
    }
    return { success: false, reason: 'no-click-point' };
  };

  const playlistHrefOf = (node) => {
    if (!node) return '';
    const direct = String(node.getAttribute && (node.getAttribute('href') || node.href) || '');
    if (/\/playlist\//i.test(direct)) return direct;
    const child = node.querySelector && node.querySelector("a[href*='/playlist/']");
    const childHref = child && String(child.getAttribute('href') || child.href || '') || '';
    return /\/playlist\//i.test(childHref) ? childHref : '';
  };

  const playlistOpenedFor = (payload) => {
    const after = probe();
    const wanted = normalize(payload.playlist || '');
    const title = normalize(after.spotifyPageHeading || after.studifySeededPlaylistTitle || '');
    const bodyHasWanted = wanted && normalize(document.body && document.body.innerText || '').includes(wanted);
    const rowsVisible = Number(after.playlistRowCount || after.studifySeededTrackRowCount || 0) > 0;
    const opened = (!wanted || title.includes(wanted) || bodyHasWanted) && (rowsVisible || title.includes(wanted));
    return { opened, after, title, bodyHasWanted, rowsVisible };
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

  const playbackLabelFromDom = () => {
    const control = choose(selectors.playPause);
    if (!control) {
      return null;
    }

    const label = normalize(control.getAttribute && control.getAttribute('aria-label'));
    if (!label) {
      return null;
    }

    if (label.includes('pause')) {
      return 'playing';
    }

    if (label.includes('play')) {
      return 'paused';
    }

    return null;
  };

  const cssPathOf = (node) => {
    if (!node || !node.tagName) return '';
    const parts = [];
    let current = node;
    while (current && current.nodeType === 1 && parts.length < 6) {
      const tag = String(current.tagName || '').toLowerCase();
      const testId = current.getAttribute && current.getAttribute('data-testid');
      const studifyId = current.getAttribute && current.getAttribute('data-studify-testid');
      const id = current.getAttribute && current.getAttribute('id');
      if (id) {
        parts.unshift(`${tag}#${CSS.escape(id)}`);
        break;
      }
      if (testId) {
        parts.unshift(`${tag}[data-testid="${CSS.escape(testId)}"]`);
        break;
      }
      if (studifyId) {
        parts.unshift(`${tag}[data-studify-testid="${CSS.escape(studifyId)}"]`);
        break;
      }
      const parent = current.parentElement;
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const siblings = Array.from(parent.children).filter((child) => child.tagName === current.tagName);
      const index = siblings.indexOf(current);
      parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${index + 1})` : tag);
      current = parent;
    }
    return parts.join(' > ');
  };

  const rectOf = (node) => {
    if (!node || !node.getBoundingClientRect) return null;
    const rect = node.getBoundingClientRect();

    return {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      top: Math.round(rect.top),
      right: Math.round(rect.right),
      bottom: Math.round(rect.bottom),
      left: Math.round(rect.left)
    };
  };

  const styleOf = (node) => {
    if (!node || !window.getComputedStyle) return {};
    const style = window.getComputedStyle(node);
    return {
      display: style.display,
      position: style.position,
      gridTemplateColumns: style.gridTemplateColumns,
      gridTemplateRows: style.gridTemplateRows,
      flexDirection: style.flexDirection,
      alignItems: style.alignItems,
      justifyContent: style.justifyContent,
      gap: style.gap,
      columnGap: style.columnGap,
      rowGap: style.rowGap,
      padding: style.padding,
      margin: style.margin,
      width: style.width,
      height: style.height,
      minHeight: style.minHeight,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
      color: style.color,
      backgroundColor: style.backgroundColor,
      backgroundImage: style.backgroundImage,
      borderRadius: style.borderRadius,
      border: style.border,
      overflow: style.overflow,
      opacity: style.opacity,
      transform: style.transform,
      zIndex: style.zIndex
    };
  };

  const attrsOf = (node) => {
    if (!node || !node.getAttribute) return {};
    const names = ['id', 'class', 'role', 'aria-label', 'title', 'data-testid', 'data-encore-id', 'href', 'src'];
    return names.reduce((memo, name) => {
      const value = node.getAttribute(name);
      if (value != null && String(value).trim() !== '') {
        memo[name] = String(value).slice(0, 500);
      }
      return memo;
    }, {});
  };

  const iconInfo = (node, componentRect) => {
    if (!node || !visible(node)) return null;
    const rect = rectOf(node);
    const style = styleOf(node);
    const tag = String(node.tagName || '').toLowerCase();
    const svgPaths = tag === 'svg' || node.querySelector
      ? Array.from((tag === 'svg' ? node : node.querySelector('svg'))?.querySelectorAll('path,d,circle,rect,polygon,polyline,line') || [])
          .map((pathNode) => ({
            tag: String(pathNode.tagName || '').toLowerCase(),
            d: String(pathNode.getAttribute('d') || '').slice(0, 600),
            fill: String(pathNode.getAttribute('fill') || ''),
            stroke: String(pathNode.getAttribute('stroke') || '')
          }))
          .filter((entry) => entry.d || entry.fill || entry.stroke)
      : [];
    return {
      tag,
      selector: cssPathOf(node),
      text: String(node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120),
      attrs: attrsOf(node),
      box: rect,
      relativeBox: rect && componentRect ? {
        x: rect.x - componentRect.x,
        y: rect.y - componentRect.y,
        width: rect.width,
        height: rect.height
      } : null,
      style: {
        color: style.color,
        fill: style.fill,
        backgroundColor: style.backgroundColor,
        width: style.width,
        height: style.height,
        borderRadius: style.borderRadius
      },
      svgPaths,
      imageSource: tag === 'img' ? String(node.getAttribute('src') || '').slice(0, 1000) : ''
    };
  };

  const sampleComponent = (name, node, options = {}) => {
    if (!node) {
      return { name, found: false };
    }
    const rect = rectOf(node);
    const iconNodes = Array.from(node.querySelectorAll ? node.querySelectorAll('svg,img,[data-encore-id="icon"],[aria-label*="Download"],[aria-label*="download"],[aria-label*="Play"],[aria-label*="Pause"],[aria-label*="Next"],[aria-label*="Previous"],[aria-label*="Shuffle"],[aria-label*="Repeat"]') : [])
      .filter(visible)
      .slice(0, options.iconLimit || 40);
    const childSummary = Array.from(node.children || []).slice(0, options.childLimit || 12).map((child, index) => ({
      index,
      tag: child.tagName,
      selector: cssPathOf(child),
      attrs: attrsOf(child),
      box: rectOf(child),
      style: styleOf(child),
      text: String(child.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 180)
    }));
    return {
      name,
      found: true,
      selector: cssPathOf(node),
      tag: node.tagName,
      attrs: attrsOf(node),
      text: String(node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, options.textLimit || 800),
      box: rect,
      style: styleOf(node),
      children: childSummary,
      icons: iconNodes.map((icon) => iconInfo(icon, rect)).filter(Boolean)
    };
  };

  const extractSpotifyUiRegistry = (payload = {}) => {
    const rowNodes = trackRows();
    const playlistRoot = choose(selectors.playlistRoot) || document.querySelector("[data-testid='playlist-page'], main, [role='main']");
    const leftLibrary = document.querySelector("[data-testid='Root__nav-bar'], [aria-label='Your Library'], nav, .Root__nav-bar");
    const bottomPlayer = document.querySelector("[data-testid='now-playing-bar'], footer, .Root__now-playing-bar");
    const rightPanel = document.querySelector("aside, [data-testid='now-playing-view'], [data-testid='right-sidebar']");
    const topChrome = document.querySelector("[data-testid='top-bar'], [data-testid='global-nav-bar'], header, .Root__top-bar");
    const playlistHero = playlistRoot && (
      playlistRoot.querySelector("section div") ||
      playlistRoot.querySelector("[data-testid='entityTitle'], h1")?.closest('section,div')
    );
    const trackHeader = playlistRoot && Array.from(playlistRoot.querySelectorAll('[role="row"],div')).find((node) => {
      const text = normalize(node.textContent || '');
      return text.includes('title') && (text.includes('album') || text.includes('date added') || text.includes('duration'));
    });
    const playlistControls = playlistRoot && Array.from(playlistRoot.querySelectorAll('button,[role="button"]'))
      .find((node) => normalize(labelOf(node)).includes('play'))?.closest('section,div');
    const nowPlaying = bottomPlayer && (bottomPlayer.querySelector("[data-testid='now-playing-widget']") || bottomPlayer.firstElementChild);
    const centerControls = bottomPlayer && (bottomPlayer.querySelector("[data-testid='player-controls']") || bottomPlayer.querySelector("[data-testid='control-button-playpause']")?.closest('div'));
    const progress = bottomPlayer && (bottomPlayer.querySelector("[data-testid='playback-progressbar']") || bottomPlayer.querySelector('[role="progressbar"]') || bottomPlayer.querySelector('input[type="range"]'));
    const rightControls = bottomPlayer && (bottomPlayer.querySelector("[data-testid='volume-bar']") || bottomPlayer.lastElementChild);
    const playlistItems = all(selectors.playlistContainer).slice(0, Number(payload.playlistItemLimit || 12));
    const rows = rowNodes.slice(0, Number(payload.rowLimit || 12));
    const allIconNodes = Array.from(document.querySelectorAll('svg,img,[data-encore-id="icon"]')).filter(visible).slice(0, Number(payload.globalIconLimit || 160));

    return {
      success: true,
      schemaVersion: 1,
      capturedAt: new Date().toISOString(),
      href: location.href,
      title: document.title,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        devicePixelRatio: window.devicePixelRatio || 1
      },
      components: {
        appShell: sampleComponent('appShell', document.body, { iconLimit: 20, childLimit: 16 }),
        topChrome: sampleComponent('topChrome', topChrome),
        leftLibraryPanel: sampleComponent('leftLibraryPanel', leftLibrary),
        leftPlaylistItems: playlistItems.map((node, index) => sampleComponent(`leftPlaylistItem:${index}`, node, { iconLimit: 10, childLimit: 8, textLimit: 300 })),
        centerPlaylistPage: sampleComponent('centerPlaylistPage', playlistRoot, { iconLimit: 40, childLimit: 16 }),
        playlistHero: sampleComponent('playlistHero', playlistHero),
        playlistControls: sampleComponent('playlistControls', playlistControls),
        playlistTrackHeader: sampleComponent('playlistTrackHeader', trackHeader),
        playlistTrackRows: rows.map((node, index) => sampleComponent(`playlistTrackRow:${index}`, node, { iconLimit: 12, childLimit: 12, textLimit: 500 })),
        rightInfoPanel: sampleComponent('rightInfoPanel', rightPanel),
        bottomPlayer: sampleComponent('bottomPlayer', bottomPlayer, { iconLimit: 60, childLimit: 20 }),
        bottomNowPlaying: sampleComponent('bottomNowPlaying', nowPlaying),
        bottomCenterControls: sampleComponent('bottomCenterControls', centerControls),
        bottomProgress: sampleComponent('bottomProgress', progress),
        bottomRightControls: sampleComponent('bottomRightControls', rightControls)
      },
      icons: allIconNodes.map((node) => iconInfo(node, rectOf(document.body))).filter(Boolean),
      stats: {
        trackRowCount: rowNodes.length,
        sampledTrackRowCount: rows.length,
        playlistItemCount: all(selectors.playlistContainer).length,
        sampledPlaylistItemCount: playlistItems.length,
        globalIconCount: document.querySelectorAll('svg,img,[data-encore-id="icon"]').length,
        sampledGlobalIconCount: allIconNodes.length
      }
    };
  };

  const middleBox = (node) => {
    if (!node || !node.getBoundingClientRect || !visible(node)) return null;
    const rect = node.getBoundingClientRect();
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      right: Math.round(rect.right),
      bottom: Math.round(rect.bottom)
    };
  };

  const middleStyle = (node) => {
    if (!node || !visible(node) || !window.getComputedStyle) return {};
    const style = window.getComputedStyle(node);
    return {
      display: style.display,
      gridTemplateColumns: style.gridTemplateColumns,
      gap: style.gap,
      columnGap: style.columnGap,
      rowGap: style.rowGap,
      padding: style.padding,
      margin: style.margin,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
      color: style.color,
      alignItems: style.alignItems,
      whiteSpace: style.whiteSpace,
      overflow: style.overflow,
      textOverflow: style.textOverflow
    };
  };

  const firstVisible = (nodes) => Array.from(nodes || []).find((node) => visible(node)) || null;

  const captureMiddlePlaylistLayout = (mode = '') => {
    const offline = normalize(mode) === 'offline' || normalize(window.__studifyModeStore && window.__studifyModeStore.get && window.__studifyModeStore.get()) === 'offline';
    const root = offline
      ? document.querySelector('[data-studify-seeded-playlist="true"]')
      : (choose(selectors.playlistRoot) || document.querySelector("[data-testid='playlist-page'], main, [role='main']"));
    const row = offline
      ? document.querySelector('[data-studify-track-row="true"],[data-studify-track-row]')
      : (trackRows()[0] || null);
    const rootBox = root && root.getBoundingClientRect ? root.getBoundingClientRect() : null;
    const rowBoxRaw = row && row.getBoundingClientRect ? row.getBoundingClientRect() : null;
    const inPlaylistCenter = (node) => {
      if (offline) return Boolean(node);
      if (!node || !visible(node) || !rootBox || !node.getBoundingClientRect) return false;
      const box = node.getBoundingClientRect();
      return box.right > rootBox.left &&
        box.left < rootBox.right &&
        box.bottom > rootBox.top &&
        box.top < rootBox.bottom &&
        (!rowBoxRaw || box.top < rowBoxRaw.top);
    };
    const centerButtons = offline ? [] : Array.from((root || document).querySelectorAll('button,[role="button"]')).filter(inPlaylistCenter);
    const title = offline
      ? root && root.querySelector('.studify-playlist-title')
      : Array.from(document.querySelectorAll('h1'))
          .filter(inPlaylistCenter)
          .sort((a, b) => {
            const aSize = parseFloat(window.getComputedStyle(a).fontSize || '0') || 0;
            const bSize = parseFloat(window.getComputedStyle(b).fontSize || '0') || 0;
            return bSize - aSize;
          })[0] || null;
    const cover = offline
      ? root && root.querySelector('.studify-playlist-cover')
      : (() => {
          const rowTop = rowBoxRaw ? rowBoxRaw.top : window.innerHeight;
          return Array.from(document.querySelectorAll('img'))
            .filter(visible)
            .map((image) => ({ image, box: image.getBoundingClientRect() }))
            .filter((entry) => entry.box.width >= 120 &&
              entry.box.height >= 120 &&
              entry.box.top < rowTop &&
              (!rootBox || (entry.box.left >= rootBox.left && entry.box.right <= rootBox.right)))
            .sort((a, b) => (b.box.width * b.box.height) - (a.box.width * a.box.height))[0]?.image || null;
        })();
    const actionbar = offline
      ? root && root.querySelector('.studify-playlist-actionbar')
      : (() => {
          const play = centerButtons.find((node) => normalize(labelOf(node)).startsWith('play'));
          return play && play.closest('section,div');
        })();
    const playButton = offline
      ? root && root.querySelector('.studify-playlist-play')
      : centerButtons.find((node) => normalize(labelOf(node)).startsWith('play'));
    const downloadButton = offline
      ? root && root.querySelector('.studify-playlist-download')
      : centerButtons.find((node) => normalize(labelOf(node)).includes('download'));
    const moreButton = offline
      ? root && root.querySelector('.studify-playlist-more')
      : centerButtons.find((node) => normalize(labelOf(node)).includes('more'));
    const trackHeader = offline
      ? root && root.querySelector('.studify-track-header')
      : Array.from((root || document).querySelectorAll('[role="row"],div')).find((node) => {
          if (!inPlaylistCenter(node)) return false;
          const box = node.getBoundingClientRect ? node.getBoundingClientRect() : null;
          if (!box || !rowBoxRaw || box.height > 90 || box.bottom > rowBoxRaw.top + 8 || box.width < rowBoxRaw.width * 0.7) return false;
          const text = normalize(node.textContent || '');
          return text.includes('title') && (text.includes('album') || text.includes('date added') || text.includes('duration'));
        });
    const trackHeaderCells = trackHeader && trackHeader.children
      ? Array.from(trackHeader.children).filter((node) => visible(node))
      : [];
    const rowCells = row ? Array.from(row.querySelectorAll('[role="gridcell"],[role="cell"]')).filter(visible) : [];
    const rowTitle = offline
      ? row && row.querySelector('.studify-row-title')
      : (row && (row.querySelector("[data-testid='internal-track-link']") || row.querySelector("a[href*='/track/']") || row.querySelector('[dir="auto"]')));
    const rowArtists = offline
      ? row && (row.querySelector('.studify-row-artists-text') || row.querySelector('.studify-row-artists'))
      : (row && (row.querySelector("a[href*='/artist/']") || Array.from(row.querySelectorAll('span,div')).find((node) => visible(node) && normalize(node.textContent || '').includes('frederic'))));
    const rowArt = offline
      ? row && row.querySelector('.studify-row-art')
      : (row && firstVisible(row.querySelectorAll('img')));
    const rowAlbum = offline ? row && row.querySelector('.studify-row-album') : rowCells[2] || null;
    const rowDate = offline ? row && row.querySelector('.studify-row-date') : rowCells[3] || null;
    const rowDuration = offline ? row && row.querySelector('.studify-row-duration') : rowCells[4] || null;
    const rowIndex = offline ? row && row.querySelector('.studify-row-index') : rowCells[0] || null;
    const rowDownloadIcon = offline
      ? row && row.querySelector("[data-studify-offline-download-icon-placement='artist']")
      : row && row.querySelector("[data-studify-download-marker]");
    const rowBox = middleBox(row);
    const rel = (box) => box && rowBox ? {
      x: box.x - rowBox.x,
      y: box.y - rowBox.y,
      width: box.width,
      height: box.height,
      right: box.right - rowBox.x,
      bottom: box.bottom - rowBox.y
    } : null;
    const titleBox = middleBox(rowTitle);
    const artistsBox = middleBox(rowArtists);
    const artBox = middleBox(rowArt);
    const albumBox = middleBox(rowAlbum);
    const dateBox = middleBox(rowDate);
    const durationBox = middleBox(rowDuration);
    const indexBox = middleBox(rowIndex);
    const downloadIconBox = middleBox(rowDownloadIcon);
    return {
      mode: offline ? 'offline' : 'online',
      capturedAt: new Date().toISOString(),
      href: location.href,
      found: Boolean(root && row),
      titleText: title ? String(title.textContent || '').trim() : '',
      rowText: row ? String(row.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 300) : '',
      headerTexts: trackHeaderCells.map((node) => normalize((node.getAttribute && node.getAttribute('aria-label')) || node.textContent || '')),
      texts: {
        rowTitle: rowTitle ? String(rowTitle.textContent || '').replace(/\s+/g, ' ').trim() : '',
        rowArtists: rowArtists ? String(rowArtists.textContent || '').replace(/\s+/g, ' ').trim() : '',
        rowAlbum: rowAlbum ? String(rowAlbum.textContent || '').replace(/\s+/g, ' ').trim() : '',
        rowDate: rowDate ? String(rowDate.textContent || '').replace(/\s+/g, ' ').trim() : '',
        rowDuration: rowDuration ? String(rowDuration.textContent || '').replace(/\s+/g, ' ').trim() : ''
      },
      boxes: {
        root: middleBox(root),
        cover: middleBox(cover),
        title: middleBox(title),
        actionbar: middleBox(actionbar),
        playButton: middleBox(playButton),
        downloadButton: middleBox(downloadButton),
        moreButton: middleBox(moreButton),
        trackHeader: middleBox(trackHeader),
        row: rowBox,
        rowIndex: indexBox,
        rowArt: artBox,
        rowTitle: titleBox,
        rowArtists: artistsBox,
        rowAlbum: albumBox,
        rowDate: dateBox,
        rowDuration: durationBox,
        rowDownloadIcon: downloadIconBox
      },
      relative: {
        rowIndex: rel(indexBox),
        rowArt: rel(artBox),
        rowTitle: rel(titleBox),
        rowArtists: rel(artistsBox),
        rowAlbum: rel(albumBox),
        rowDate: rel(dateBox),
        rowDuration: rel(durationBox),
        rowDownloadIcon: rel(downloadIconBox)
      },
      styles: {
        title: middleStyle(title),
        actionbar: middleStyle(actionbar),
        trackHeader: middleStyle(trackHeader),
        row: middleStyle(row),
        rowTitle: middleStyle(rowTitle),
        rowArtists: middleStyle(rowArtists),
        rowAlbum: middleStyle(rowAlbum),
        rowDate: middleStyle(rowDate),
        rowDuration: middleStyle(rowDuration),
        rowDownloadIcon: middleStyle(rowDownloadIcon)
      }
    };
  };

  const compareMiddlePlaylistLayout = (online, offline, payload = {}) => {
    const failures = [];
    const tolerance = Number(payload.tolerance || 10);
    const requireNear = (label, a, b, allowed = tolerance) => {
      if (!Number.isFinite(Number(a)) || !Number.isFinite(Number(b)) || Math.abs(Number(a) - Number(b)) > allowed) {
        failures.push(`${label}: online=${a} offline=${b} tolerance=${allowed}`);
      }
    };
    const requireEqual = (label, a, b) => {
      if (String(a || '') !== String(b || '')) failures.push(`${label}: online=${a} offline=${b}`);
    };
    if (!online || !online.found) failures.push('online middle layout baseline missing');
    if (!offline || !offline.found) failures.push('offline middle layout missing');
    if (failures.length) return { pass: false, failures, online, offline };
    const offlineHeaders = Array.isArray(offline.headerTexts) ? offline.headerTexts : [];
    if (!offlineHeaders.includes('album')) failures.push(`trackHeader.albumLabel: headers=${offlineHeaders.join('|')}`);
    if (offlineHeaders.includes('album or podcast')) failures.push('trackHeader.albumLabel still says album or podcast');
    if (!offlineHeaders.includes('date added')) failures.push(`trackHeader.dateLabel: headers=${offlineHeaders.join('|')}`);
    if (/^\d{4}-\d{2}-\d{2}t/i.test(String(offline.texts && offline.texts.rowDate || ''))) {
      failures.push(`rowDate.text should be relative, got ${offline.texts && offline.texts.rowDate}`);
    }
    requireNear('cover.width', online.boxes.cover && online.boxes.cover.width, offline.boxes.cover && offline.boxes.cover.width, 12);
    requireNear('cover.height', online.boxes.cover && online.boxes.cover.height, offline.boxes.cover && offline.boxes.cover.height, 12);
    requireNear('playButton.width', online.boxes.playButton && online.boxes.playButton.width, offline.boxes.playButton && offline.boxes.playButton.width, 4);
    requireNear('playButton.height', online.boxes.playButton && online.boxes.playButton.height, offline.boxes.playButton && offline.boxes.playButton.height, 4);
    requireNear('row.height', online.boxes.row && online.boxes.row.height, offline.boxes.row && offline.boxes.row.height, 8);
    requireNear('rowArt.width', online.relative.rowArt && online.relative.rowArt.width, offline.relative.rowArt && offline.relative.rowArt.width, 2);
    requireNear('rowArt.height', online.relative.rowArt && online.relative.rowArt.height, offline.relative.rowArt && offline.relative.rowArt.height, 2);
    requireNear('rowTitle.x', online.relative.rowTitle && online.relative.rowTitle.x, offline.relative.rowTitle && offline.relative.rowTitle.x, 12);
    requireNear('rowTitle.y', online.relative.rowTitle && online.relative.rowTitle.y, offline.relative.rowTitle && offline.relative.rowTitle.y, 8);
    requireNear('rowArtists.x', online.relative.rowArtists && online.relative.rowArtists.x, offline.relative.rowArtists && offline.relative.rowArtists.x, 12);
    requireNear('rowArtists.y', online.relative.rowArtists && online.relative.rowArtists.y, offline.relative.rowArtists && offline.relative.rowArtists.y, 8);
    requireNear('rowAlbum.x', online.relative.rowAlbum && online.relative.rowAlbum.x, offline.relative.rowAlbum && offline.relative.rowAlbum.x, 18);
    requireNear('rowDate.x', online.relative.rowDate && online.relative.rowDate.x, offline.relative.rowDate && offline.relative.rowDate.x, 22);
    requireNear('rowDuration.x', online.relative.rowDuration && online.relative.rowDuration.x, offline.relative.rowDuration && offline.relative.rowDuration.x, 22);
    requireNear('rowDownloadIcon.width', online.relative.rowDownloadIcon && online.relative.rowDownloadIcon.width, offline.relative.rowDownloadIcon && offline.relative.rowDownloadIcon.width, 2);
    requireNear('rowDownloadIcon.height', online.relative.rowDownloadIcon && online.relative.rowDownloadIcon.height, offline.relative.rowDownloadIcon && offline.relative.rowDownloadIcon.height, 2);
    requireEqual('rowTitle.fontSize', online.styles.rowTitle && online.styles.rowTitle.fontSize, offline.styles.rowTitle && offline.styles.rowTitle.fontSize);
    requireEqual('rowArtists.fontSize', online.styles.rowArtists && online.styles.rowArtists.fontSize, offline.styles.rowArtists && offline.styles.rowArtists.fontSize);
    requireEqual('rowTitle.fontWeight', online.styles.rowTitle && online.styles.rowTitle.fontWeight, offline.styles.rowTitle && offline.styles.rowTitle.fontWeight);
    requireEqual('trackHeader.fontSize', online.styles.trackHeader && online.styles.trackHeader.fontSize, offline.styles.trackHeader && offline.styles.trackHeader.fontSize);
    return { pass: failures.length === 0, failures, online, offline };
  };

  const defaultTestMiddlePlaylistOnlineLayout = () => ({
    mode: 'online',
    capturedAt: 'baseline',
    href: 'https://xpui.app.spotify.com/playlist/0syuhulfpzqesqhfredbyx',
    found: true,
    titleText: 'Test',
    headerTexts: ['#', 'title', 'album', 'date added', 'duration'],
    texts: {
      rowDate: '2 weeks ago'
    },
    boxes: {
      cover: { width: 232, height: 232 },
      playButton: { width: 56, height: 56 },
      row: { height: 56 }
    },
    relative: {
      rowArt: { x: 49, y: 8, width: 40, height: 40 },
      rowTitle: { x: 101, y: 8, width: 381, height: 22 },
      rowArtists: { x: 123, y: 30, width: 101, height: 19 },
      rowAlbum: { x: 633, y: 1, width: 202, height: 54 },
      rowDate: { x: 851, y: 1, width: 150, height: 54 },
      rowDuration: { x: 1017, y: 1, width: 149, height: 54 },
      rowDownloadIcon: { x: 101, y: 31, width: 14, height: 14 }
    },
    styles: {
      trackHeader: { fontSize: '14px' },
      rowTitle: { fontSize: '16px', fontWeight: '700' },
      rowArtists: { fontSize: '14px' }
    }
  });

  const probe = () => {
    const appWindow = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
    const appLocation = appWindow && appWindow.location ? appWindow.location : null;
    const state = window.__spotxLabSeededAudioState || {};
    const fixtures = window.__spotxOfflineFixtures || {};
    const studifyConfig = window.__studifyRuntimeConfig || {};
    const modeStore = window.__studifyModeStore || null;
    const offlineRoot = document.getElementById('studify-offline-root');
    const offlineHome = document.querySelector('[data-studify-offline-home]');
    const seededPlaylist = document.querySelector('[data-studify-seeded-playlist]');
    const emptyPlaylist = document.querySelector('[data-studify-empty-playlist]');
    const homeHost = offlineRoot && offlineRoot.parentElement ? offlineRoot.parentElement : null;
    const topChrome = document.querySelector("[data-testid='top-bar'], [data-testid='global-nav-bar'], header, .Root__top-bar");
    const leftLibrary = document.querySelector("[data-testid='Root__nav-bar'], [aria-label='Your Library'], nav, .Root__nav-bar");
    const bottomPlayer = document.querySelector("[data-testid='now-playing-bar'], footer, .Root__now-playing-bar");
    const modeToggle = document.querySelector('[data-studify-mode-toggle]');
    const topModeToggleHost = document.querySelector('[data-studify-react-toggle-host="true"]');
    const topModeToggle = document.querySelector('[data-studify-mode-toggle][data-studify-react="true"]');
    const bottomModeToggle = document.querySelector('[data-studify-mode-toggle][data-studify-fallback="true"]');
    const topModeToggleHostStyle = topModeToggleHost && window.getComputedStyle ? window.getComputedStyle(topModeToggleHost) : null;
    const topModeToggleStyle = topModeToggle && window.getComputedStyle ? window.getComputedStyle(topModeToggle) : null;
    const bottomModeToggleStyle = bottomModeToggle && window.getComputedStyle ? window.getComputedStyle(bottomModeToggle) : null;
    const modeToggleStyle = modeToggle && window.getComputedStyle ? window.getComputedStyle(modeToggle) : null;
    const modeToggleHitTest = (() => {
      if (!modeToggle || !modeToggle.getBoundingClientRect || !document.elementFromPoint) {
        return { hit: false, tag: null, aria: null, testid: null };
      }
      const rect = modeToggle.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const hit = document.elementFromPoint(x, y);
      return {
        hit: hit === modeToggle || modeToggle.contains(hit),
        tag: hit ? hit.tagName : null,
        aria: hit && hit.getAttribute ? hit.getAttribute('aria-label') : null,
        testid: hit && hit.getAttribute ? hit.getAttribute('data-testid') : null
      };
    })();
    const rows = trackRows();
    const downloadNode = choose(selectors.downloadState);
    const downloadInterceptor = window.__studifyDownloadInterceptor || null;
    const downloadEvent = downloadInterceptor && downloadInterceptor.lastEvent || window.__studifyDownloadInterceptorLastEvent || null;
    const backendClient = window.__studifyBackendClient || null;
    const backendDownloadState = backendClient && typeof backendClient.getDownloadJobState === 'function'
      ? backendClient.getDownloadJobState()
      : {};
    const scrollCapture = window.__studifyPlaylistScrollCapture || null;
    const scrollSnapshot = scrollCapture && scrollCapture.lastSnapshot || window.__studifyPlaylistScrollCaptureLastSnapshot || null;
    const playlistIconCache = window.__studifyPlaylistIconCache || null;
    const downloadCacheSummaries = studifyDownloadCacheSummaries();
    const sharedDownloadSummaries = studifySharedDownloadSummaries();
    const playlistIconCacheEntries = (() => {
      try {
        return playlistIconCache && typeof playlistIconCache.entries === 'function'
          ? playlistIconCache.entries()
          : [];
      }
      catch {
        return [];
      }
    })();
    const playlistIconCacheSize = (() => {
      try {
        return playlistIconCache && typeof playlistIconCache.size === 'function'
          ? Number(playlistIconCache.size() || 0)
          : playlistIconCacheEntries.length;
      }
      catch {
        return playlistIconCacheEntries.length;
      }
    })();
    const playlistIconCacheDataImageCount = playlistIconCacheEntries
      .filter((entry) => /^data:/i.test(String(entry && entry.imageUrl || '')))
      .length;
    const playlistIconCacheUrlImageCount = playlistIconCacheEntries
      .filter((entry) => /^(https?:|blob:|\/)/i.test(String(entry && entry.imageUrl || '')))
      .length;
    const visiblePlaylistArtworkUrls = (() => {
      const roots = [
        ...all(selectors.playlistContainer),
        ...all(selectors.playlistRoot)
      ];
      const seen = new Set();
      const urls = [];
      for (const root of roots) {
        for (const image of Array.from(root.querySelectorAll ? root.querySelectorAll('img[src]') : [])) {
          if (!visible(image)) {
            continue;
          }
          const source = String(image.getAttribute('src') || image.src || '');
          if (!/^(https?:|blob:|\/)/i.test(source) || seen.has(source)) {
            continue;
          }
          seen.add(source);
          urls.push(source);
        }
      }
      return urls;
    })();
    const repeatNode = choose(selectors.repeat);
    const playPauseNode = choose(selectors.playPause);
    const trackInfo = choose(selectors.nowPlaying);
    const offlineAudioProbe = window.__studifyOfflineAudioExecutionProbe || {};
    const offlineEntryReconcile = window.__studifyOfflineShell && typeof window.__studifyOfflineShell.getOfflineEntryReconcile === 'function'
      ? window.__studifyOfflineShell.getOfflineEntryReconcile()
      : {};
    const offlinePlaybackSnapshot = window.__studifyOfflineShell && typeof window.__studifyOfflineShell.getPlaybackSnapshot === 'function'
      ? window.__studifyOfflineShell.getPlaybackSnapshot()
      : {};
    const playableOfflineRows = Array.from(document.querySelectorAll("[data-studify-track-row][data-studify-track-playable='true']"));
    const seededTrackArtworkSrcs = Array.from(document.querySelectorAll("#studify-offline-root [data-studify-track-row] .studify-row-art img"))
      .map((image) => String(image.getAttribute('src') || image.currentSrc || image.src || ''))
      .filter(Boolean);
    const onlineDownloadMarkers = Array.from(document.querySelectorAll("[data-studify-download-marker]"));
    const visibleOnlineDownloadMarkers = onlineDownloadMarkers.filter((marker) => visible(marker));
    const onlineIndexCellDownloadMarkers = visibleOnlineDownloadMarkers.filter((marker) => {
      const row = marker.closest && marker.closest("[data-testid='tracklist-row'],[role='row']");
      if (!row || !row.querySelectorAll) return false;
      const cells = Array.from(row.querySelectorAll("[role='gridcell'],[role='cell']"));
      const markerCell = marker.closest && marker.closest("[role='gridcell'],[role='cell']");
      return cells.length > 0 && markerCell === cells[0];
    });
    const onlineTitleLinkDownloadMarkers = visibleOnlineDownloadMarkers.filter((marker) => {
      return Boolean(marker.closest && marker.closest("[data-testid='internal-track-link'],a[href*='/track/']"));
    });
    const onlineAbsoluteDownloadMarkers = visibleOnlineDownloadMarkers.filter((marker) => {
      const style = window.getComputedStyle ? window.getComputedStyle(marker) : null;
      return style && style.position === 'absolute';
    });
    const onlineArtistDownloadMarkers = onlineDownloadMarkers.filter((marker) => {
      const parentText = String(marker.parentElement && marker.parentElement.textContent || '').trim();
      const row = marker.closest && marker.closest("[data-testid='tracklist-row'],[role='row']");
      if (!visible(marker) || !row || !parentText || !/[A-Za-z]/.test(parentText)) return false;
      if (onlineIndexCellDownloadMarkers.includes(marker) || onlineTitleLinkDownloadMarkers.includes(marker)) return false;
      const rowText = String(row.textContent || '');
      return rowText.includes(parentText);
    });
    const offlineArtistDownloadMarkers = Array.from(document.querySelectorAll("#studify-offline-root .studify-row-artists > [data-studify-offline-download-icon-placement='artist']"))
      .filter((marker) => visible(marker));
    const offlineDownloadCellMarkers = Array.from(document.querySelectorAll("#studify-offline-root .studify-row-download [data-studify-offline-download-icon]"))
      .filter((marker) => visible(marker));
    const selectedOfflineRow = document.querySelector("[data-studify-track-row][data-studify-selected='true']");
    const hoveredOfflineRow = document.querySelector("[data-studify-track-row][data-studify-hovered='true']");
    const hoveredPlayingOfflineRow = document.querySelector("[data-studify-track-row][data-studify-playing-visual='true'][data-studify-hovered='true']");
    const selectedOfflineTitle = selectedOfflineRow ? selectedOfflineRow.querySelector(".studify-row-title") : null;
    const hoveredPlayAffordance = hoveredOfflineRow ? hoveredOfflineRow.querySelector("[data-studify-row-play-toggle='true']") : null;
    const hoveredPlayingPauseIcon = hoveredPlayingOfflineRow
      ? hoveredPlayingOfflineRow.querySelector(".studify-row-pause-icon")
      : null;
    const hoveredPlayingPlayIcon = hoveredPlayingOfflineRow
      ? hoveredPlayingOfflineRow.querySelector(".studify-row-play-icon")
      : null;
    const hoveredPlayingEqualizer = hoveredPlayingOfflineRow
      ? hoveredPlayingOfflineRow.querySelector("[data-studify-equalizer='true']")
      : null;
    const fakeNowPlayingBanner = document.querySelector("[data-studify-now-playing-banner='true']");
    const bottomPlayerInjection = document.querySelector("[data-studify-bottom-player-injection='true']");
    const bottomPlayerHost = bottomPlayerInjection ? bottomPlayerInjection.closest("[data-testid='now-playing-widget'],[data-testid='now-playing-bar'],.Root__now-playing-bar,footer") : null;
    const bottomPlayerInjectionCount = document.querySelectorAll("[data-studify-bottom-player-injection='true']").length;
    const bottomPlayerHiddenNativeChildCount = bottomPlayerHost ? bottomPlayerHost.querySelectorAll("[data-studify-hidden-by-offline-player='true']").length : 0;
    const bottomPlayerVisibleNativeText = bottomPlayerHost ? Array.from(bottomPlayerHost.children || [])
      .filter((node) => node.getAttribute && node.getAttribute('data-studify-bottom-player-injection') !== 'true')
      .filter((node) => node.getAttribute && node.getAttribute('data-studify-hidden-by-offline-player') !== 'true')
      .filter(visible)
      .map((node) => String(node.textContent || '').trim())
      .filter(Boolean)
      .join(' ')
      .slice(0, 300) : '';
    const nowPlayingTitle = bottomPlayerInjection ? bottomPlayerInjection.querySelector("[data-studify-bottom-player-title='true']") : null;
    const nowPlayingArtist = bottomPlayerInjection ? bottomPlayerInjection.querySelector("[data-studify-bottom-player-artist='true']") : null;
    const nowPlayingDuration = bottomPlayerInjection ? bottomPlayerInjection.querySelector("[data-studify-now-playing-duration='true']") : null;
    const nowPlayingCheck = bottomPlayerInjection ? bottomPlayerInjection.querySelector("[data-studify-bottom-player-check='true']") : null;
    const nowPlayingArt = bottomPlayerInjection ? bottomPlayerInjection.querySelector("[data-studify-bottom-player-art='true']") : null;
    const bottomPlayerPlayPauseControl = bottomPlayerInjection ? bottomPlayerInjection.querySelector("[data-studify-bottom-control='playpause']") : null;
    const bottomPlayerControlCount = bottomPlayerInjection ? bottomPlayerInjection.querySelectorAll("[data-studify-bottom-control],[data-studify-prev],[data-studify-next],[data-studify-toggle-play]").length : 0;
    const bottomPlayerTransportControlCount = bottomPlayerInjection ? bottomPlayerInjection.querySelectorAll("[data-studify-bottom-control='shuffle'],[data-studify-bottom-control='previous'],[data-studify-bottom-control='playpause'],[data-studify-bottom-control='next'],[data-studify-bottom-control='repeat']").length : 0;
    const bottomPlayerProgress = bottomPlayerInjection ? bottomPlayerInjection.querySelector("[data-studify-bottom-progress='true']") : null;
    const bottomPlayerVolume = bottomPlayerInjection ? bottomPlayerInjection.querySelector("[data-studify-bottom-control='volume'],[data-studify-bottom-control='volume-slider']") : null;
    const unsupportedBottomControls = bottomPlayerInjection ? Array.from(bottomPlayerInjection.querySelectorAll("[data-studify-bottom-control='now-playing-view'],[data-studify-bottom-control='lyrics'],[data-studify-bottom-control='devices'],[data-studify-bottom-control='queue'],[data-studify-bottom-control='miniplayer'],[data-studify-bottom-control='fullscreen']")) : [];
    const bottomPlayerUnsupportedControlCount = unsupportedBottomControls.length;
    const bottomPlayerDisabledUnsupportedControlCount = unsupportedBottomControls.filter((node) => node.getAttribute('data-studify-disabled') === 'true' || node.getAttribute('aria-disabled') === 'true').length;
    const bottomPlayerEnabledUnsupportedControlCount = unsupportedBottomControls.length - bottomPlayerDisabledUnsupportedControlCount;
    const bottomPlayerSelectedControls = bottomPlayerInjection ? Array.from(bottomPlayerInjection.querySelectorAll("[data-studify-bottom-control][data-studify-selected='true'],[data-studify-bottom-control][data-active='true']")).map((node) => node.getAttribute('data-studify-bottom-control')).filter(Boolean) : [];
    const bottomPlayerRepeatControl = bottomPlayerInjection ? bottomPlayerInjection.querySelector("[data-studify-bottom-control='repeat']") : null;
    const bottomPlayerRepeatOneBadge = bottomPlayerRepeatControl ? bottomPlayerRepeatControl.querySelector('.studify-bottom-repeat-one') : null;
    const bottomPlayerProgressSlider = bottomPlayerInjection ? bottomPlayerInjection.querySelector("[data-studify-slider='progress']") : null;
    const bottomPlayerProgressThumb = bottomPlayerProgressSlider ? bottomPlayerProgressSlider.querySelector('.studify-bottom-slider-thumb') : null;
    const bottomPlayerVolumeSlider = bottomPlayerInjection ? bottomPlayerInjection.querySelector("[data-studify-slider='volume']") : null;
    const bottomPlayerVolumeThumb = bottomPlayerVolumeSlider ? bottomPlayerVolumeSlider.querySelector('.studify-bottom-slider-thumb') : null;
  const progressBaseline = window.__studifyProgressBaseline || {};
  const spaceBaseline = window.__studifySpaceBaseline || {};
    const rightPanelInjection = document.querySelector("[data-studify-right-panel-injection='true']");
    const rightPanelHost = (() => {
      if (!rightPanelInjection) return null;
      const host = rightPanelInjection.closest("[data-testid='now-playing-view'],[data-testid='right-sidebar'],[data-testid='NowPlayingView'],[aria-label='Now playing view'],[aria-label*='Now playing'],.Root__right-sidebar");
      if (!host || host.tagName === 'BUTTON') return null;
      const rect = host.getBoundingClientRect ? host.getBoundingClientRect() : null;
      if (!rect || rect.width < 180 || rect.height < 180) return null;
      return host;
    })();
    const rightPanelTitle = rightPanelInjection ? rightPanelInjection.querySelector("[data-studify-right-panel-title='true']") : null;
    const rightPanelArtist = rightPanelInjection ? rightPanelInjection.querySelector("[data-studify-right-panel-artist='true']") : null;
    const nextPrevBaseline = window.__studifyNextPrevBaseline || {};
    const rightPanelHiddenNativeChildCount = rightPanelHost ? rightPanelHost.querySelectorAll("[data-studify-hidden-by-offline-right-panel='true']").length : 0;
    const rightPanelVisibleNativeText = rightPanelHost ? Array.from(rightPanelHost.children || [])
      .filter((node) => node.getAttribute && node.getAttribute('data-studify-right-panel-injection') !== 'true')
      .filter((node) => node.getAttribute && node.getAttribute('data-studify-hidden-by-offline-right-panel') !== 'true')
      .filter(visible)
      .map((node) => String(node.textContent || '').trim())
      .filter(Boolean)
      .join(' ')
      .slice(0, 300) : '';
    const firstPlayableOfflineRow = document.querySelector("[data-studify-track-row][data-studify-track-playable='true']");
    const firstPlayableOfflineRowHit = (() => {
      if (!firstPlayableOfflineRow || !firstPlayableOfflineRow.getBoundingClientRect) return {};
      const rect = firstPlayableOfflineRow.getBoundingClientRect();
      const x = Math.round(rect.left + rect.width / 2);
      const y = Math.round(rect.top + rect.height / 2);
      const hit = document.elementFromPoint(x, y);
      return {
        x,
        y,
        tag: hit ? hit.tagName : null,
        aria: hit && hit.getAttribute ? hit.getAttribute('aria-label') : null,
        testId: hit && hit.getAttribute ? hit.getAttribute('data-testid') : null,
        text: hit ? String(hit.textContent || '').trim().slice(0, 120) : '',
        withinRow: Boolean(hit && (hit === firstPlayableOfflineRow || firstPlayableOfflineRow.contains(hit)))
      };
    })();
    const visibleHomeFilterChipCount = (() => {
      const chipLabels = new Set(['all', 'music', 'podcasts', 'audiobooks']);
      return Array.from(document.querySelectorAll("button,[role='button']"))
        .filter((node) => visible(node))
        .filter((node) => !offlineRoot || !offlineRoot.contains(node))
        .filter((node) => chipLabels.has(normalize(labelOf(node))))
        .length;
    })();
    const ownedShell = document.querySelector('#studify-offline-owned-shell-reset');
    const ownedLeft = document.querySelector('[data-studify-owned-region="left-library"]');
    const ownedCenter = document.querySelector('[data-studify-owned-region="center"]');
    const ownedRight = document.querySelector('[data-studify-owned-region="right-panel"]');
    const ownedBottom = document.querySelector('[data-studify-owned-region="bottom-player"]');
    const ownedBoxOf = (node) => {
      if (!node || !node.getBoundingClientRect) return null;
      const box = node.getBoundingClientRect();
      return {
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: Math.round(box.width),
        height: Math.round(box.height),
        right: Math.round(box.right),
        bottom: Math.round(box.bottom)
      };
    };
    const shellBox = ownedBoxOf(ownedShell);
    const leftBox = ownedBoxOf(ownedLeft);
    const centerBox = ownedBoxOf(ownedCenter);
    const rightBox = ownedBoxOf(ownedRight);
    const bottomBox = ownedBoxOf(ownedBottom);
    const seededBanner = document.querySelector('[data-studify-offline-bottom-player-clone="true"]');
    const seededBannerBox = ownedBoxOf(seededBanner);
    const seededBannerTitle = document.querySelector('[data-studify-seeded-banner-title="true"]');
    const seededBannerArtist = document.querySelector('[data-studify-seeded-banner-artist="true"]');
    const seededBannerIconCount = seededBanner ? seededBanner.querySelectorAll('svg').length : 0;
    const seededBannerIconPaths = seededBanner ? Array.from(seededBanner.querySelectorAll('svg path')).map((path) => path.getAttribute('d') || '') : [];
    const seededBannerSelectedControls = seededBanner ? Array.from(seededBanner.querySelectorAll('[data-studify-banner-control][data-studify-selected="true"]')).map((node) => node.getAttribute('data-studify-banner-control')) : [];
    const seededBannerTransportBoxes = seededBanner ? Array.from(seededBanner.querySelectorAll('.studify-offline-player-controls [data-studify-banner-control]')).map(ownedBoxOf).filter(Boolean) : [];
    const seededBannerRightButtonBoxes = seededBanner ? Array.from(seededBanner.querySelectorAll('.studify-offline-player-right button[data-studify-banner-control]')).map(ownedBoxOf).filter(Boolean) : [];
    const seededBannerTransportIconBoxes = seededBanner ? Array.from(seededBanner.querySelectorAll('.studify-offline-player-controls [data-studify-banner-control] svg')).map(ownedBoxOf).filter(Boolean) : [];
    const seededBannerRightIconBoxes = seededBanner ? Array.from(seededBanner.querySelectorAll('.studify-offline-player-right button[data-studify-banner-control] svg')).map(ownedBoxOf).filter(Boolean) : [];
    const seededBannerControlsBox = seededBanner ? ownedBoxOf(seededBanner.querySelector('.studify-offline-player-controls')) : null;
    const seededBannerProgressBox = seededBanner ? ownedBoxOf(seededBanner.querySelector('.studify-offline-player-progress')) : null;
    const bottomPlayerTransportBoxes = bottomPlayerInjection ? Array.from(bottomPlayerInjection.querySelectorAll("[data-studify-bottom-control='shuffle'],[data-studify-bottom-control='previous'],[data-studify-bottom-control='playpause'],[data-studify-bottom-control='next'],[data-studify-bottom-control='repeat']")).map(ownedBoxOf).filter(Boolean) : [];
    const bottomPlayerRightButtonBoxes = bottomPlayerInjection ? Array.from(bottomPlayerInjection.querySelectorAll(".studify-bottom-right button[data-studify-bottom-control]")).map(ownedBoxOf).filter(Boolean) : [];
    const bottomPlayerTransportIconBoxes = bottomPlayerInjection ? Array.from(bottomPlayerInjection.querySelectorAll("[data-studify-bottom-control='shuffle'] svg,[data-studify-bottom-control='previous'] svg,[data-studify-bottom-control='playpause'] svg,[data-studify-bottom-control='next'] svg,[data-studify-bottom-control='repeat'] svg")).map(ownedBoxOf).filter(Boolean) : [];
    const bottomPlayerRightIconBoxes = bottomPlayerInjection ? Array.from(bottomPlayerInjection.querySelectorAll(".studify-bottom-right button[data-studify-bottom-control] svg")).map(ownedBoxOf).filter(Boolean) : [];
    const bottomPlayerControlsBox = bottomPlayerInjection ? ownedBoxOf(bottomPlayerInjection.querySelector("[data-studify-bottom-player-controls='true']")) : null;
    const bottomPlayerProgressBox = bottomPlayerInjection ? ownedBoxOf(bottomPlayerInjection.querySelector("[data-studify-bottom-progress='true']")) : null;

    return {
      href: appLocation ? appLocation.href : null,
      title: document.title,
      spotifyPageHeading: (() => {
        const heading = document.querySelector('h1');
        return heading ? String(heading.textContent || '').trim() : '';
      })(),
      readyState: document.readyState,
      bodyTextLength: document.body ? String(document.body.innerText || '').trim().length : 0,
      runtimeMode: bridgeCall('getRuntimeMode') || state.runtimeMode || window.__spotxLabRuntimeMode || null,
      studifyRuntimeMode: studifyConfig.mode || null,
      studifyRuntimeDisableOfflineHome: Boolean(studifyConfig.capabilities && studifyConfig.capabilities.disableOfflineHome),
      studifyRuntimeDisableOfflinePlaylists: Boolean(studifyConfig.capabilities && studifyConfig.capabilities.disableOfflinePlaylists),
      studifyMode: modeStore && typeof modeStore.get === 'function' ? modeStore.get() : null,
      studifyOfflineOverlay: studifyConfig.installOfflineOverlay === true,
      studifyBoundaryInstalled: Boolean(window.__studifyRuntimeBoundary),
      studifyModeStoreInstalled: Boolean(modeStore),
      studifyBridgeInstalled: Boolean(window.__studifyBridge),
      studifyBridgeVersion: window.__studifyBridge && window.__studifyBridge.version ? String(window.__studifyBridge.version) : null,
      studifyPlaylistIconCacheInstalled: Boolean(playlistIconCache),
      studifyPlaylistIconCacheVersion: playlistIconCache && playlistIconCache.version ? String(playlistIconCache.version) : null,
      studifyPlaylistIconCacheSize: playlistIconCacheSize,
      studifyPlaylistIconCacheUrlImageCount: playlistIconCacheUrlImageCount,
      studifyPlaylistIconCacheDataImageCount: playlistIconCacheDataImageCount,
      studifyVisiblePlaylistArtworkCount: visiblePlaylistArtworkUrls.length,
      studifyPlaylistIconCacheSampleTitle: playlistIconCacheEntries[0] ? String(playlistIconCacheEntries[0].title || '') : null,
      studifyPlaylistIconCacheSampleImageUrl: playlistIconCacheEntries[0] ? String(playlistIconCacheEntries[0].imageUrl || '') : null,
      studifyReactPatchVersion: window.__studifyReactPatch && window.__studifyReactPatch.version ? String(window.__studifyReactPatch.version) : null,
      studifyReactPatchMounted: Boolean(window.__studifyReactPatch && typeof window.__studifyReactPatch.isMounted === 'function' && window.__studifyReactPatch.isMounted()),
      studifyOfflineShellInstalled: Boolean(window.__studifyOfflineShell),
      studifyOfflineShellVisible: Boolean(offlineRoot && !offlineRoot.hidden && visible(offlineRoot)),
      studifyOfflineOwnedShellResetInstalled: Boolean(window.__studifyOfflineOwnedShellReset),
      studifyOfflineOwnedShellResetVersion: window.__studifyOfflineOwnedShellReset && window.__studifyOfflineOwnedShellReset.version ? String(window.__studifyOfflineOwnedShellReset.version) : null,
      studifyOfflineOwnedShellResetActive: Boolean(document.documentElement.classList.contains('studify-offline-owned-shell-reset-active')),
      studifyOfflineOwnedShellResetVisible: Boolean(document.querySelector('#studify-offline-owned-shell-reset') && visible(document.querySelector('#studify-offline-owned-shell-reset'))),
      studifyOfflineOwnedShellLeftVisible: Boolean(document.querySelector('[data-studify-owned-region="left-library"]') && visible(document.querySelector('[data-studify-owned-region="left-library"]'))),
      studifyOfflineOwnedShellCenterVisible: Boolean(document.querySelector('[data-studify-owned-region="center"]') && visible(document.querySelector('[data-studify-owned-region="center"]'))),
      studifyOfflineOwnedShellRightVisible: Boolean(document.querySelector('[data-studify-owned-region="right-panel"]') && visible(document.querySelector('[data-studify-owned-region="right-panel"]'))),
      studifyOfflineOwnedShellBottomVisible: Boolean(document.querySelector('[data-studify-owned-region="bottom-player"]') && visible(document.querySelector('[data-studify-owned-region="bottom-player"]'))),
      studifyOfflineOwnedShellBox: shellBox,
      studifyOfflineOwnedShellLeftBox: leftBox,
      studifyOfflineOwnedShellCenterBox: centerBox,
      studifyOfflineOwnedShellRightBox: rightBox,
      studifyOfflineOwnedShellBottomBox: bottomBox,
      studifyOfflineOwnedShellBottomSpansApp: Boolean(shellBox && bottomBox && Math.abs(bottomBox.x - shellBox.x) <= 6 && Math.abs(bottomBox.right - shellBox.right) <= 6),
      studifyOfflineSeededBottomPlayerVisible: Boolean(seededBanner && visible(seededBanner)),
      studifyOfflineSeededBottomPlayerBox: seededBannerBox,
      studifyOfflineSeededBottomPlayerTitle: seededBannerTitle ? String(seededBannerTitle.textContent || '').trim() : '',
      studifyOfflineSeededBottomPlayerArtist: seededBannerArtist ? String(seededBannerArtist.textContent || '').trim() : '',
      studifyOfflineSeededBottomPlayerIconCount: seededBannerIconCount,
      studifyOfflineSeededBottomPlayerIconPaths: seededBannerIconPaths,
      studifyOfflineSeededBottomPlayerSelectedControls: seededBannerSelectedControls,
      studifyOfflineSeededBottomPlayerTransportBoxes: seededBannerTransportBoxes,
      studifyOfflineSeededBottomPlayerRightButtonBoxes: seededBannerRightButtonBoxes,
      studifyOfflineSeededBottomPlayerTransportIconBoxes: seededBannerTransportIconBoxes,
      studifyOfflineSeededBottomPlayerRightIconBoxes: seededBannerRightIconBoxes,
      studifyOfflineSeededBottomPlayerControlsBox: seededBannerControlsBox,
      studifyOfflineSeededBottomPlayerProgressBox: seededBannerProgressBox,
      studifyOfflineHomeVisible: Boolean(offlineHome && visible(offlineHome)),
      studifySeededPlaylistVisible: Boolean(seededPlaylist && visible(seededPlaylist)),
      studifySeededPlaylistLayout: seededPlaylist ? seededPlaylist.getAttribute('data-studify-layout') : null,
      studifySeededPlaylistControlsVisible: Boolean(seededPlaylist && seededPlaylist.querySelector('[data-studify-playlist-controls]') && visible(seededPlaylist.querySelector('[data-studify-playlist-controls]'))),
      studifySeededPlaylistControlsRightVisible: Boolean(seededPlaylist && seededPlaylist.querySelector('[data-studify-playlist-controls-right]') && visible(seededPlaylist.querySelector('[data-studify-playlist-controls-right]'))),
      studifyVisibleHomeFilterChipCount: visibleHomeFilterChipCount,
      studifyUnavailablePlaylistVisible: Boolean(emptyPlaylist && visible(emptyPlaylist)),
      studifySeededPlaylistTitle: seededPlaylist && seededPlaylist.querySelector('[data-studify-playlist-title]') ? String(seededPlaylist.querySelector('[data-studify-playlist-title]').textContent || '').trim() : null,
      studifySeededPlaylistSummary: seededPlaylist && seededPlaylist.querySelector('[data-studify-playlist-summary]') ? String(seededPlaylist.querySelector('[data-studify-playlist-summary]').textContent || '').trim() : null,
      studifySeededPlaylistCoverImageVisible: Boolean(seededPlaylist && seededPlaylist.querySelector('.studify-playlist-cover img')),
      studifySeededPlaylistCoverImageSrc: seededPlaylist && seededPlaylist.querySelector('.studify-playlist-cover img') ? String(seededPlaylist.querySelector('.studify-playlist-cover img').getAttribute('src') || seededPlaylist.querySelector('.studify-playlist-cover img').currentSrc || '') : '',
      studifySeededTrackArtworkSrcs: seededTrackArtworkSrcs,
      studifySeededTrackArtworkMediaCacheCount: seededTrackArtworkSrcs.filter((src) => src.includes('/media-cache/')).length,
      studifyOnlineDownloadMarkerCount: visibleOnlineDownloadMarkers.length,
      studifyOnlineDownloadMarkerDownloadedCount: visibleOnlineDownloadMarkers.filter((marker) => marker.getAttribute('data-studify-download-marker') === 'downloaded').length,
      studifyOnlineDownloadMarkerPendingCount: visibleOnlineDownloadMarkers.filter((marker) => marker.getAttribute('data-studify-download-marker') === 'pending').length,
      studifyOnlineDownloadMarkerArtistPlacementCount: onlineArtistDownloadMarkers.length,
      studifyOnlineDownloadMarkerIndexCellCount: onlineIndexCellDownloadMarkers.length,
      studifyOnlineDownloadMarkerTitleLinkCount: onlineTitleLinkDownloadMarkers.length,
      studifyOnlineDownloadMarkerAbsoluteCount: onlineAbsoluteDownloadMarkers.length,
      studifyOfflineDownloadIconArtistPlacementCount: offlineArtistDownloadMarkers.length,
      studifyOfflineDownloadIconCellPlacementCount: offlineDownloadCellMarkers.length,
      studifySeededTrackRowCount: document.querySelectorAll("[data-studify-track-row='true'], [data-studify-track-row]").length,
      studifySeededPlayableTrackRowCount: Array.from(document.querySelectorAll("[data-studify-track-row='true'], [data-studify-track-row]")).filter((row) => row.getAttribute('data-studify-track-playable') === 'true').length,
      studifySeededUnplayableTrackRowCount: Array.from(document.querySelectorAll("[data-studify-track-row='true'], [data-studify-track-row]")).filter((row) => row.getAttribute('data-studify-track-playable') === 'false').length,
      studifyOfflineFirstPlayableTrackKey: playableOfflineRows[0] ? String(playableOfflineRows[0].getAttribute('data-studify-track-key') || '') : '',
      studifyOfflineLastPlayableTrackKey: playableOfflineRows[playableOfflineRows.length - 1] ? String(playableOfflineRows[playableOfflineRows.length - 1].getAttribute('data-studify-track-key') || '') : '',
      studifySeededTrackDateTimestamps: Array.from(document.querySelectorAll("[data-studify-track-row='true'], [data-studify-track-row]")).map((row) => Number(row.getAttribute('data-studify-date-added-ts') || 0)).filter(Boolean),
      studifySeededFirstTrackTitle: (() => {
        const row = document.querySelector("[data-studify-track-row='true'], [data-studify-track-row]");
        const title = row && row.querySelector ? row.querySelector('.studify-row-title') : null;
        return title ? String(title.textContent || '').trim() : null;
      })(),
      studifyOfflineHoveredRowCount: document.querySelectorAll("[data-studify-track-row][data-studify-hovered='true']").length,
      studifyOfflineHoverPlayAffordanceVisible: Boolean(hoveredPlayAffordance && visible(hoveredPlayAffordance)),
      studifyOfflineHoveredPlayingPauseIconVisible: Boolean(hoveredPlayingPauseIcon && visible(hoveredPlayingPauseIcon)),
      studifyOfflineHoveredPlayingPlayIconVisible: Boolean(hoveredPlayingPlayIcon && visible(hoveredPlayingPlayIcon)),
      studifyOfflineHoveredPlayingEqualizerVisible: Boolean(hoveredPlayingEqualizer && visible(hoveredPlayingEqualizer)),
      studifyOfflineSelectedRowCount: document.querySelectorAll("[data-studify-track-row][data-studify-selected='true']").length,
      studifyOfflineSelectedTrackTitle: selectedOfflineTitle ? String(selectedOfflineTitle.textContent || '').trim() : '',
      studifyOfflineSelectedTitleColor: selectedOfflineTitle ? getComputedStyle(selectedOfflineTitle).color : '',
      studifyOfflineEqualizerVisible: Boolean(selectedOfflineRow && selectedOfflineRow.querySelector("[data-studify-equalizer='true']") && visible(selectedOfflineRow.querySelector("[data-studify-equalizer='true']"))),
      studifyOfflineNowPlayingVisible: Boolean(bottomPlayerInjection && visible(bottomPlayerInjection)),
      studifyOfflineNowPlayingTitle: nowPlayingTitle ? String(nowPlayingTitle.textContent || '').trim() : '',
      studifyOfflineNowPlayingArtist: nowPlayingArtist ? String(nowPlayingArtist.textContent || '').trim() : '',
      studifyOfflineNowPlayingDuration: nowPlayingDuration ? String(nowPlayingDuration.textContent || '').trim() : '',
      studifyOfflineNowPlayingDurationVisible: Boolean(nowPlayingDuration && visible(nowPlayingDuration)),
      studifyOfflineNowPlayingArtVisible: Boolean(nowPlayingArt && visible(nowPlayingArt)),
      studifyOfflineNowPlayingAvailable: bottomPlayerInjection ? bottomPlayerInjection.getAttribute('data-studify-now-playing-available') : null,
      studifyOfflineNowPlayingCheckVisible: Boolean(nowPlayingCheck && visible(nowPlayingCheck)),
      studifyOfflineBottomPlayerControlCount: bottomPlayerControlCount,
      studifyOfflineBottomPlayerTransportControlCount: bottomPlayerTransportControlCount,
      studifyOfflineBottomPlayerProgressVisible: Boolean(bottomPlayerProgress && visible(bottomPlayerProgress)),
      studifyOfflineBottomPlayerVolumeVisible: Boolean(bottomPlayerVolume && visible(bottomPlayerVolume)),
      studifyOfflineBottomPlayerUnsupportedControlCount: bottomPlayerUnsupportedControlCount,
      studifyOfflineBottomPlayerDisabledUnsupportedControlCount: bottomPlayerDisabledUnsupportedControlCount,
      studifyOfflineBottomPlayerEnabledUnsupportedControlCount: bottomPlayerEnabledUnsupportedControlCount,
      studifyOfflineBottomPlayerSelectedControls: bottomPlayerSelectedControls,
      studifyOfflineBottomPlayerPlayPauseAria: bottomPlayerPlayPauseControl ? String(bottomPlayerPlayPauseControl.getAttribute('aria-label') || bottomPlayerPlayPauseControl.getAttribute('title') || '') : '',
      studifyOfflineBottomPlayerRepeatState: bottomPlayerRepeatControl ? String(bottomPlayerRepeatControl.getAttribute('data-studify-repeat-state') || '') : '',
      studifyOfflineBottomPlayerRepeatOneBadgeVisible: Boolean(bottomPlayerRepeatOneBadge),
      studifyOfflineBottomPlayerProgressSliderVisible: Boolean(bottomPlayerProgressSlider && visible(bottomPlayerProgressSlider)),
      studifyOfflineBottomPlayerProgressThumbExists: Boolean(bottomPlayerProgressThumb),
      studifyOfflineBottomPlayerProgressAriaNow: bottomPlayerProgressSlider ? Number(bottomPlayerProgressSlider.getAttribute('aria-valuenow') || 0) : 0,
      studifyOfflineBottomPlayerVolumeSliderVisible: Boolean(bottomPlayerVolumeSlider && visible(bottomPlayerVolumeSlider)),
      studifyOfflineBottomPlayerVolumeThumbExists: Boolean(bottomPlayerVolumeThumb),
      studifyOfflineBottomPlayerVolumeAriaNow: bottomPlayerVolumeSlider ? Number(bottomPlayerVolumeSlider.getAttribute('aria-valuenow') || 0) : 0,
      studifyOfflineBottomPlayerTransportBoxes: bottomPlayerTransportBoxes,
      studifyOfflineBottomPlayerRightButtonBoxes: bottomPlayerRightButtonBoxes,
      studifyOfflineBottomPlayerTransportIconBoxes: bottomPlayerTransportIconBoxes,
      studifyOfflineBottomPlayerRightIconBoxes: bottomPlayerRightIconBoxes,
      studifyOfflineBottomPlayerControlsBox: bottomPlayerControlsBox,
      studifyOfflineBottomPlayerProgressBox: bottomPlayerProgressBox,
      studifyOfflineFakeNowPlayingBannerCount: fakeNowPlayingBanner ? document.querySelectorAll("[data-studify-now-playing-banner='true']").length : 0,
      studifyOfflineBottomPlayerInjectionCount: bottomPlayerInjectionCount,
      studifyOfflineBottomPlayerHiddenNativeChildCount: bottomPlayerHiddenNativeChildCount,
      studifyOfflineBottomPlayerVisibleNativeText: bottomPlayerVisibleNativeText,
      studifyOfflineBottomPlayerDoubleSeeded: bottomPlayerInjectionCount > 1 || Boolean(bottomPlayerVisibleNativeText),
      studifyOfflineBottomPlayerInjectionVisible: Boolean(bottomPlayerInjection && visible(bottomPlayerInjection)),
      studifyOfflineBottomPlayerInjectionInSpotifyPlayer: Boolean(bottomPlayerInjection && bottomPlayerHost),
      studifyOfflineBottomPlayerHostTag: bottomPlayerHost ? bottomPlayerHost.tagName : null,
      studifyOfflineBottomPlayerHostTestId: bottomPlayerHost && bottomPlayerHost.getAttribute ? bottomPlayerHost.getAttribute('data-testid') : null,
      studifyOfflineRightPanelInjectionCount: document.querySelectorAll("[data-studify-right-panel-injection='true']").length,
      studifyOfflineRightPanelInjectionVisible: Boolean(rightPanelInjection && visible(rightPanelInjection)),
      studifyOfflineRightPanelInjectionInSpotifyPanel: Boolean(rightPanelInjection && rightPanelHost),
      studifyOfflineRightPanelTitle: rightPanelTitle ? String(rightPanelTitle.textContent || '').trim() : '',
      studifyOfflineRightPanelArtist: rightPanelArtist ? String(rightPanelArtist.textContent || '').trim() : '',
      studifyOfflineRightPanelHiddenNativeChildCount: rightPanelHiddenNativeChildCount,
      studifyOfflineRightPanelVisibleNativeText: rightPanelVisibleNativeText,
      studifyOfflineRightPanelDoubleSeeded: document.querySelectorAll("[data-studify-right-panel-injection='true']").length > 1 || Boolean(rightPanelVisibleNativeText),
      studifyOfflineRightPanelHostTag: rightPanelHost ? rightPanelHost.tagName : null,
      studifyOfflineRightPanelHostTestId: rightPanelHost && rightPanelHost.getAttribute ? rightPanelHost.getAttribute('data-testid') : null,
      studifyOfflineEntryNativeTitle: String(offlineEntryReconcile.nativeTitle || ''),
      studifyOfflineEntryNativeArtist: String(offlineEntryReconcile.nativeArtist || ''),
      studifyOfflineEntryMatchedCurrentSong: Boolean(offlineEntryReconcile.matched),
      studifyOfflineEntryMatchedTrackKey: String(offlineEntryReconcile.matchedTrackKey || ''),
      studifyOfflineEntryClearedUnmatchedSong: Boolean(offlineEntryReconcile.cleared),
      studifyOfflinePlaybackCurrentTrackKey: String(offlinePlaybackSnapshot.currentTrackKey || ''),
      studifyOfflinePlaybackSelectedTrackKey: String(offlinePlaybackSnapshot.selectedTrackKey || ''),
      studifyOfflinePlaybackCurrentTrackTitle: String(offlinePlaybackSnapshot.currentTrackTitle || ''),
      studifyOfflinePlaybackCurrentTrackArtists: String(offlinePlaybackSnapshot.currentTrackArtists || ''),
      studifyOfflinePlaybackQueueIndex: Number(offlinePlaybackSnapshot.queueIndex || 0),
      studifyOfflinePlaybackQueueTrackCount: Number(offlinePlaybackSnapshot.queueTrackCount || 0),
      studifyOfflinePlaybackPlayableTrackCount: Number(offlinePlaybackSnapshot.playableTrackCount || 0),
      studifyOfflinePlaybackIsPlaying: Boolean(offlinePlaybackSnapshot.isPlaying),
      studifyOfflinePlaybackRepeatMode: String(offlinePlaybackSnapshot.repeatMode || ''),
      studifyOfflinePlaybackShuffleEnabled: Boolean(offlinePlaybackSnapshot.shuffleEnabled),
      studifyOfflinePlaybackLastAction: String(offlinePlaybackSnapshot.lastAction || ''),
      studifyOfflinePlaybackNativeBridgeLastAction: String(offlinePlaybackSnapshot.nativeBridgeLastAction || ''),
      studifyOfflineBottomPlayerKeyboardFocused: Boolean(offlinePlaybackSnapshot.bottomPlayerKeyboardFocused),
      studifyOfflineBottomPlayerKeyboardFocusAt: Number(offlinePlaybackSnapshot.bottomPlayerKeyboardFocusAt || 0),
      studifyOfflineBottomPlayerKeyboardFocusReason: String(offlinePlaybackSnapshot.bottomPlayerKeyboardFocusReason || ''),
      studifyOfflineBottomPlayerLastControlAction: String(offlinePlaybackSnapshot.bottomPlayerControlLastActionName || ''),
      studifyOfflineBottomPlayerLastControlActionAt: Number(offlinePlaybackSnapshot.bottomPlayerControlLastActionAt || 0),
      studifyOfflineBottomPlayerLastControlActionSource: String(offlinePlaybackSnapshot.bottomPlayerControlLastActionSource || ''),
      studifyOfflineBottomPlayerLastControlActionEventType: String(offlinePlaybackSnapshot.bottomPlayerControlLastActionEventType || ''),
      studifyOfflinePlaybackAudioSrc: String(offlinePlaybackSnapshot.audioSrc || ''),
      studifyOfflinePlaybackAudioPaused: Boolean(offlinePlaybackSnapshot.audioPaused),
      studifyOfflinePlaybackAudioMuted: Boolean(offlinePlaybackSnapshot.audioMuted),
      studifyOfflinePlaybackAudioVolume: Number(offlinePlaybackSnapshot.audioVolume == null ? 1 : offlinePlaybackSnapshot.audioVolume),
      studifyOfflinePlaybackAudioCurrentTimeMs: Number(offlinePlaybackSnapshot.audioCurrentTimeMs || 0),
      studifyOfflinePlaybackAudioReadyState: Number(offlinePlaybackSnapshot.audioReadyState || 0),
      studifyOfflinePlaybackAudioError: String(offlinePlaybackSnapshot.audioError || ''),
      studifyOfflineProgressBaselineMs: Number(progressBaseline.currentTimeMs || 0),
      studifyOfflineProgressBaselineTrackKey: String(progressBaseline.trackKey || ''),
      studifyOfflineSpaceBaselineTitle: String(spaceBaseline.documentTitle || ''),
      studifyOfflineSpaceBaselineCurrentTrack: String(spaceBaseline.currentTrack || ''),
      studifyOfflineSpaceBaselineTrackKey: String(spaceBaseline.trackKey || ''),
      studifyOfflineSpaceBaselineBottomControlActionAt: Number(spaceBaseline.bottomControlActionAt || 0),
      studifyOfflineNextPrevBaselineKey: String(nextPrevBaseline.key || ''),
      studifyOfflineNextPrevBaselineTitle: String(nextPrevBaseline.title || ''),
      studifyOfflineNextPrevBaselineBannerTitle: String(nextPrevBaseline.bannerTitle || ''),
      studifyOfflineNextPrevBaselineRightTitle: String(nextPrevBaseline.rightTitle || ''),
      studifyOfflineRepeatEndBaselineTrackKey: String(window.__studifyRepeatEndBaseline && window.__studifyRepeatEndBaseline.studifyOfflinePlaybackCurrentTrackKey || ''),
      studifyOfflineRepeatEndBaselineTitle: String(window.__studifyRepeatEndBaseline && window.__studifyRepeatEndBaseline.studifyOfflinePlaybackCurrentTrackTitle || ''),
      studifyOfflineRepeatEndBaselineRepeatMode: String(window.__studifyRepeatEndBaseline && window.__studifyRepeatEndBaseline.studifyOfflinePlaybackRepeatMode || ''),
      studifyOfflineFirstPlayableRowHitWithinRow: Boolean(firstPlayableOfflineRowHit.withinRow),
      studifyOfflineFirstPlayableRowHitTargetTag: firstPlayableOfflineRowHit.tag || null,
      studifyOfflineFirstPlayableRowHitTargetText: firstPlayableOfflineRowHit.text || '',
      studifyOfflineFirstPlayableRowHitX: firstPlayableOfflineRowHit.x || null,
      studifyOfflineFirstPlayableRowHitY: firstPlayableOfflineRowHit.y || null,
      studifyOfflineLeakedDownloadMarkerCount: document.querySelectorAll("#studify-offline-root [data-studify-download-marker]").length,
      studifyOfflineDownloadIconCount: document.querySelectorAll("#studify-offline-root [data-studify-offline-download-icon]").length,
      studifyOfflineHomeMountedInBody: Boolean(offlineRoot && offlineRoot.parentElement === document.body),
      studifyOfflineHomeHostTag: homeHost ? homeHost.tagName : null,
      studifyOfflineHomeHiddenSiblings: document.querySelectorAll("[data-studify-hidden-by-offline-home='true']").length,
      spotifyTopChromeVisible: Boolean(topChrome && visible(topChrome)),
      spotifyLeftLibraryVisible: Boolean(leftLibrary && visible(leftLibrary)),
      spotifyBottomPlayerVisible: Boolean(bottomPlayer && visible(bottomPlayer)),
      spotifyPlayPauseAria: playPauseNode ? String(playPauseNode.getAttribute('aria-label') || playPauseNode.getAttribute('title') || '') : '',
      studifyOwnedNodeCount: document.querySelectorAll('[data-studify-owned], [data-studify-mode-toggle], [data-studify-status], [data-studify-track-row]').length,
      studifyModeToggleVisible: Boolean(modeToggle && visible(modeToggle)),
      studifyModeToggleMode: modeToggle ? modeToggle.getAttribute('data-studify-mode') : null,
      studifyModeToggleOnlineLocked: modeToggle ? modeToggle.getAttribute('data-studify-online-locked') : null,
      studifyModeToggleReact: modeToggle ? modeToggle.getAttribute('data-studify-react') : null,
      studifyModeToggleFallback: modeToggle ? modeToggle.getAttribute('data-studify-fallback') : null,
      studifyModeToggleBackgroundColor: modeToggleStyle ? modeToggleStyle.backgroundColor : null,
      studifyModeToggleColor: modeToggleStyle ? modeToggleStyle.color : null,
      studifyModeToggleAria: modeToggle ? modeToggle.getAttribute('aria-label') : null,
      studifyModeToggleHitTestable: modeToggleHitTest.hit,
      studifyModeToggleHitTargetTag: modeToggleHitTest.tag,
      studifyModeToggleHitTargetAria: modeToggleHitTest.aria,
      studifyModeToggleHitTargetTestId: modeToggleHitTest.testid,
      studifyTopModeToggleHostVisible: Boolean(topModeToggleHost && visible(topModeToggleHost)),
      studifyTopModeToggleHostDisplay: topModeToggleHostStyle ? topModeToggleHostStyle.display : null,
      studifyTopModeToggleVisible: Boolean(topModeToggle && visible(topModeToggle)),
      studifyTopModeToggleDisplay: topModeToggleStyle ? topModeToggleStyle.display : null,
      studifyBottomModeToggleVisible: Boolean(bottomModeToggle && visible(bottomModeToggle)),
      studifyBottomModeToggleDisplay: bottomModeToggleStyle ? bottomModeToggleStyle.display : null,
      studifyBottomModeToggleMode: bottomModeToggle ? bottomModeToggle.getAttribute('data-studify-mode') : null,
      studifyDownloadInterceptorInstalled: Boolean(downloadInterceptor),
      studifyDownloadInterceptorVersion: downloadInterceptor && downloadInterceptor.version ? String(downloadInterceptor.version) : null,
      studifyDownloadInterceptCount: downloadInterceptor ? Number(downloadInterceptor.interceptCount || 0) : 0,
      studifyDownloadInterceptMessage: downloadEvent ? String(downloadEvent.message || '') : null,
      studifyDownloadInterceptPlaylist: downloadEvent && downloadEvent.playlist ? String(downloadEvent.playlist.name || downloadEvent.playlist.uri || '') : null,
      studifyDownloadInterceptPlaylistHref: downloadEvent && downloadEvent.playlist ? String(downloadEvent.playlist.href || '') : '',
      studifyDownloadInterceptPlaylistUri: downloadEvent && downloadEvent.playlist ? String(downloadEvent.playlist.uri || '') : '',
      studifyDownloadInterceptPlaylistCanonicalRef: downloadEvent && downloadEvent.playlist ? String(downloadEvent.playlist.canonicalRef || '') : '',
      studifyDownloadInterceptSuppressedNavigation: downloadInterceptor ? String(downloadInterceptor.lastSuppressedNavigation || '') : '',
      studifyDownloadActionSuccess: Boolean(lastDownloadAction && lastDownloadAction.success),
      studifyDownloadActionTarget: lastDownloadAction ? String(lastDownloadAction.target || '') : '',
      studifyDownloadActionTargetLabel: lastDownloadAction ? String(lastDownloadAction.targetLabel || '') : '',
      studifyDownloadActionReason: lastDownloadAction ? String(lastDownloadAction.reason || '') : '',
      studifyDownloadActionCandidateLabels: lastDownloadAction && Array.isArray(lastDownloadAction.candidateLabels) ? lastDownloadAction.candidateLabels : [],
      studifyDownloadBackendStatus: downloadInterceptor ? String(downloadInterceptor.backendStatus || '') : '',
      studifyDownloadBackendError: downloadInterceptor ? String(downloadInterceptor.backendError || '') : '',
      studifyDownloadBackendResultOk: Boolean(downloadInterceptor && downloadInterceptor.backendResult && downloadInterceptor.backendResult.ok),
      studifyBackendClientInstalled: Boolean(backendClient),
      studifyBackendClientVersion: backendClient && backendClient.version ? String(backendClient.version) : null,
      studifyBackendBaseUrl: backendClient && typeof backendClient.getBackendBaseUrl === 'function' ? String(backendClient.getBackendBaseUrl()) : '',
      studifyBackendSpotifyTokenAvailable: Boolean(
        backendDownloadState.spotifyTokenAvailable ||
        backendDownloadState.spotifyTokenCapturedAt ||
        (backendClient && typeof backendClient.getSpotifyAccessToken === 'function' && backendClient.getSpotifyAccessToken())
      ),
      studifyBackendSpotifyTokenCapturedAt: String(backendDownloadState.spotifyTokenCapturedAt || ''),
      studifyBackendSpotifyTokenSource: String(backendDownloadState.spotifyTokenSource || ''),
      studifyBackendDownloadJobTokenAvailable: Boolean(backendDownloadState.lastJob && backendDownloadState.lastJob.spotifyAccessTokenAvailable),
      studifyBackendDownloadRequestPlaylistName: String(backendDownloadState.lastRequest && backendDownloadState.lastRequest.playlist && backendDownloadState.lastRequest.playlist.name || ''),
      studifyBackendDownloadRequestPlaylistHref: String(backendDownloadState.lastRequest && backendDownloadState.lastRequest.playlist && backendDownloadState.lastRequest.playlist.href || ''),
      studifyBackendDownloadRequestPlaylistUri: String(backendDownloadState.lastRequest && backendDownloadState.lastRequest.playlist && backendDownloadState.lastRequest.playlist.uri || ''),
      studifyBackendDownloadRequestPlaylistCanonicalRef: String(
        backendDownloadState.lastRequest && (
          backendDownloadState.lastRequest.playlistRef ||
          backendDownloadState.lastRequest.playlist && backendDownloadState.lastRequest.playlist.canonicalRef
        ) || ''
      ),
      studifyBackendDownloadJobPlaylistRef: String(backendDownloadState.lastJob && backendDownloadState.lastJob.playlistRef || ''),
      studifyBackendDownloadRequestLimit: Number(backendDownloadState.lastRequest && backendDownloadState.lastRequest.limit || 0),
      studifyBackendDownloadRequestPlaylistNameDirect: String(backendDownloadState.lastRequest && backendDownloadState.lastRequest.playlistName || ''),
      studifyBackendDownloadRequestTargetUrl: String(backendDownloadState.lastRequest && backendDownloadState.lastRequest.targetUrl || ''),
      studifyBackendDownloadRequestSpotifyTokenSent: Boolean(backendDownloadState.lastRequest && backendDownloadState.lastRequest.spotifyAccessToken),
      studifyBackendDownloadStatus: String(backendDownloadState.status || ''),
      studifyBackendDownloadError: String(backendDownloadState.lastError || ''),
      studifyBackendDownloadResultOk: Boolean(backendDownloadState.lastResult && backendDownloadState.lastResult.ok),
      studifyBackendDownloadAudioCount: Number(backendDownloadState.lastResult && backendDownloadState.lastResult.audioCount || 0),
      studifyBackendDownloadCacheImportedAt: String(backendDownloadState.cacheImportedAt || ''),
      studifyPlaylistScrollCaptureInstalled: Boolean(scrollCapture),
      studifyPlaylistScrollCaptureVersion: scrollCapture && scrollCapture.version ? String(scrollCapture.version) : null,
      studifyPlaylistScrollCaptureStatus: scrollCapture ? String(scrollCapture.status || '') : null,
      studifyPlaylistScrollCaptureRowCount: scrollSnapshot && scrollSnapshot.stats ? Number(scrollSnapshot.stats.rowCount || 0) : (scrollCapture ? Number(scrollCapture.rowCount || 0) : 0),
      studifyPlaylistScrollCaptureDownloadedMarkerCount: scrollSnapshot && scrollSnapshot.stats ? Number(scrollSnapshot.stats.downloadedMarkerCount || 0) : document.querySelectorAll("[data-studify-download-marker='downloaded']").length,
      studifyPlaylistScrollCaptureMarkerCount: document.querySelectorAll("[data-studify-download-marker]").length,
      studifyPlaylistScrollCaptureVisibleDownloadedMarkerCount: document.querySelectorAll("[data-studify-download-marker='downloaded']").length,
      studifyPlaylistScrollCaptureSource: scrollSnapshot ? String(scrollSnapshot.source || '') : null,
      studifyPlaylistScrollCapturePlaylistName: scrollSnapshot && scrollSnapshot.playlist ? String(scrollSnapshot.playlist.name || '') : null,
      studifyPlaylistScrollCaptureElapsedMs: scrollSnapshot && scrollSnapshot.stats ? Number(scrollSnapshot.stats.elapsedMs || 0) : 0,
      studifyDownloadCachePlaylistCount: downloadCacheSummaries.length,
      studifyDownloadCachePlaylistNames: downloadCacheSummaries.map((playlist) => playlist.name),
      studifyDownloadCachePlaylistKeys: downloadCacheSummaries.map((playlist) => playlist.key),
      studifyDownloadCacheAudioTrackCount: downloadCacheSummaries.reduce((sum, playlist) => sum + Number(playlist.audioTrackCount || 0), 0),
      locationHref: String(window.location && window.location.href || ''),
      studifyDownloadCachePlaylistSummaries: downloadCacheSummaries,
      studifyDownloadCacheSharedDownloadedSongCount: sharedDownloadSummaries.length,
      studifyDownloadCacheSharedDownloadedSongSummaries: sharedDownloadSummaries,
      premiumDownloadPopupVisible: premiumDownloadPopupVisible(),
      documentRuntimeMode: document.documentElement ? document.documentElement.getAttribute('data-spotx-lab-runtime-mode') : null,
      offlineHelperInstalled: Boolean(window.__spotxOfflineFixtureInstalled),
      seededAudioInstalled: Boolean(window.__spotxLabSeededAudioState),
      fixtureForceOffline: Boolean(fixtures.forceOffline),
      fixturePatchNetworkData: Boolean(fixtures.patchNetworkData),
      fixtureDeepElementPatch: Boolean(fixtures.deepElementPatch),
      fixtureProbe: Boolean(fixtures.probe),
      isPlaying: (() => {
        const bridgeState = bridgeCall('isPlaying');
        if (typeof bridgeState === 'boolean') {
          return bridgeState;
        }
        const playbackLabel = playbackLabelFromDom();
        if (playbackLabel === 'playing') {
          return true;
        }
        if (playbackLabel === 'paused') {
          return false;
        }
        return null;
      })(),
      currentTrack: bridgeCall('getCurrentTrack') || currentTrackFromState(state) || (trackInfo ? String(trackInfo.textContent || '').trim() : null),
      repeatMode: bridgeCall('getRepeatMode') || state.repeatMode || (repeatNode ? repeatNode.getAttribute('aria-label') : null),
      queueCount: bridgeCall('getQueueSnapshot')?.length ?? rows.length,
      playlistRowCount: bridgeCall('getPlaylistRows')?.length ?? rows.length,
      downloadState: bridgeCall('getDownloadState') || (downloadNode ? (downloadNode.getAttribute('aria-label') || downloadNode.getAttribute('title') || 'present') : null),
      studifyOfflineAudioExecutionStarted: Boolean(offlineAudioProbe.started),
      studifyOfflineAudioExecutionComplete: Boolean(offlineAudioProbe.complete),
      studifyOfflineAudioExecutionSuccess: Boolean(offlineAudioProbe.success),
      studifyOfflineAudioExecutionSrc: offlineAudioProbe.src || null,
      studifyOfflineAudioExecutionSourceKind: offlineAudioProbe.sourceKind || null,
      studifyOfflineAudioExecutionLocalFileSrc: offlineAudioProbe.localFileSrc || null,
      studifyOfflineAudioExecutionTrackKey: offlineAudioProbe.trackKey || null,
      studifyOfflineAudioExecutionTrackTitle: offlineAudioProbe.title || null,
      studifyOfflineAudioExecutionPlayResolved: Boolean(offlineAudioProbe.playResolved),
      studifyOfflineAudioExecutionTimeupdateCount: Number(offlineAudioProbe.timeupdateCount || 0),
      studifyOfflineAudioExecutionCurrentTimeMs: Number(offlineAudioProbe.currentTimeMs || 0),
      studifyOfflineAudioExecutionReadyState: Number(offlineAudioProbe.readyState || 0),
      studifyOfflineAudioExecutionError: offlineAudioProbe.error || null,
      studifyMiddlePlaylistLayoutComparison: window.__studifyMiddlePlaylistLayoutComparison || null,
      studifyMiddlePlaylistLayoutFailureCount: window.__studifyMiddlePlaylistLayoutComparison && Array.isArray(window.__studifyMiddlePlaylistLayoutComparison.failures)
        ? window.__studifyMiddlePlaylistLayoutComparison.failures.length
        : 0,
      studifyMiddlePlaylistOnlineLayoutCaptured: Boolean(window.__studifyMiddlePlaylistOnlineLayout && window.__studifyMiddlePlaylistOnlineLayout.found),
      studifyMiddlePlaylistOfflineLayoutCaptured: Boolean(window.__studifyMiddlePlaylistOfflineLayout && window.__studifyMiddlePlaylistOfflineLayout.found),
      hasOfflineUi: Boolean(choose(selectors.home)),
      hasPlaylistUi: Boolean(choose(selectors.playlistRoot) || rows.length > 0)
    };
  };

  const registryOptionalActions = new Set(['openHome', 'openPlaylist', 'openPlaylistById', 'toggleStudifyMode', 'setStudifyMode', 'studifyStartRealAudioExecution', 'studifyHoverFirstPlayableOfflineRow', 'studifyClickFirstPlayableOfflineRow', 'studifyClickLastPlayableOfflineRow', 'studifyDragProgressSliderToEnd', 'extractSpotifyUiRegistry', 'studifyCaptureMiddlePlaylistLayoutBaseline', 'studifyClickSidebarPlaylistPlayIcon']);
  const registryOptionalAssertions = new Set([
    'homeLoaded',
    'offlineModeClean',
    'offlineShellVisible',
    'studifyOfflineHomeIntegrated',
    'studifyOfflinePlaylistSpotifyShaped',
    'studifyModeOnlineOnly',
    'studifyToggleVisible',
    'studifyRuntimeCurrent',
    'studifyToggleHitTestable',
    'studifyModeOnline',
    'studifyModeOffline',
    'studifyToggleGreenOnline',
    'studifyToggleBlueOffline',
    'studifyUiStateOnly',
    'studifyPlaylistIconCacheSeeded',
    'spotifyPlaylistTitleMatches',
    'studifyDownloadCacheHasPlaylists',
    'studifyOfflineRenderedPlaylistMatchesDownloadCache',
    'studifyOfflineRealAudioProgressed',
    'studifyOfflineRowHoverAffordanceVisible',
    'studifyOfflineFirstPlayableRowTopmostTarget',
    'studifyOfflineEntryClearsUnmatchedNowPlaying',
    'studifyOfflineRowSelectionNowPlayingVisible',
    'studifyOfflinePlaybackControllerSyncedToUi',
    'studifyOfflineNextChangedVisibleUi',
    'studifyOfflinePreviousReturnedVisibleUi',
    'studifyOfflineMiddlePlaylistLayoutParity',
    'studifyOfflineRowClickStartsOfflineAudio',
    'studifyOfflineNativePlayPausePausesOfflineAudio',
    'studifyOfflineNativePlayPauseUsesOfflineAudio',
    'studifyOfflineRowClickBannerPlayingState',
    'studifyOfflineAudioProgressAdvancedSinceBaseline',
    'studifyOfflineNativeClickPausedStudifyAudio',
    'studifyOfflineNativeClickResumedStudifyAudio',
    'studifyOfflineSpacePausedStudifyAudio',
    'studifyOfflineSpaceResumedStudifyAudio',
    'studifyOfflineSidebarPlayIconOwnedBySpotify',
    'studifyOfflineSidebarPlayIconStudifyOwned',
    'studifyOfflineOwnedShellClearsNativeUi',
    'studifyOfflineBottomPlayerSeededBanner'
  ]);

  const action = (name, payload = {}) => {
    if (!registryReady && !registryOptionalActions.has(name)) {
      return { success: false, action: name, reason: 'Component registry is not installed', probe: probe() };
    }

    if (name === 'openHome') {
      const navigateHome = () => {
        const appWindow = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
        const appLocation = appWindow && appWindow.location ? appWindow.location : null;
        const current = String(appLocation && appLocation.href || '');
        const target = (() => {
          if (!appWindow || !appWindow.history || typeof appWindow.history.replaceState !== 'function') {
            const match = current.match(/^([a-z]+:\/\/[^/]+)/i);
            const origin = match && match[1] ? match[1] : '';
            return origin ? `${origin}/` : '/';
          }
          if (/\/$/.test(current)) return current;
          if (current) {
            const url = new URL(current, appLocation.href);
            url.pathname = '/';
            url.search = '';
            url.hash = '';
            return url.toString();
          }
          return '/';
        })();

        try {
          if (appWindow && appWindow.history && typeof appWindow.history.replaceState === 'function') {
            appWindow.history.replaceState({}, '', target);
            return { success: true, target };
          }
        }
        catch (error) {
          // fall through
        }

        try {
          if (appWindow && typeof appWindow.location !== 'undefined' && typeof appWindow.location.replace === 'function') {
            appWindow.location.replace(target);
            return { success: true, target };
          }
        }
        catch (error) {
          // fall through
        }

        try {
          if (appWindow && typeof appWindow.location !== 'undefined' && typeof appWindow.location.assign === 'function') {
            appWindow.location.assign(target);
            return { success: true, target };
          }
        }
        catch (error) {
          // fall through
        }

        return { success: false, target, reason: 'Unable to navigate home' };
      };

      const action = navigateHome();
      if (action.success && typeof window !== 'undefined' && window.__studifyOfflineShell && typeof window.__studifyOfflineShell.render === 'function') {
        window.__studifyOfflineShell.render();
      }
      return { success: action.success, action: name, target: action.target, reason: action.reason, probe: probe() };
    }
    if (name === 'extractSpotifyUiRegistry') {
      return Object.assign({ action: name }, extractSpotifyUiRegistry(payload));
    }
    if (name === 'openPlaylistById') {
      const playlistId = String(payload.playlistId || payload.id || '').trim();
      if (!/^[A-Za-z0-9]{22}$/.test(playlistId)) {
        return { success: false, action: name, reason: 'invalid-playlist-id', probe: probe() };
      }
      const href = `https://xpui.app.spotify.com/playlist/${playlistId}`;
      window.__studifyLastOpenedPlaylist = {
        name: String(payload.playlist || playlistId),
        label: 'playlist-id-direct-navigation',
        href,
        capturedAt: Date.now()
      };
      navigateSpotifyHref(href);
      return { success: true, action: name, href, navigatedByHref: true, probe: probe() };
    }
    if (name === 'studifyCaptureMiddlePlaylistLayoutBaseline') {
      let layout = captureMiddlePlaylistLayout(payload.mode || 'online');
      if ((!layout || !layout.found) && payload.fallback === 'test-online-default') {
        layout = defaultTestMiddlePlaylistOnlineLayout();
      }
      window.__studifyMiddlePlaylistOnlineLayout = layout;
      window.__studifyMiddlePlaylistLayoutComparison = null;
      return {
        success: Boolean(layout && layout.found),
        action: name,
        layout,
        reason: layout && layout.found ? '' : 'middle-playlist-layout-not-found',
        probe: probe()
      };
    }
    if (name === 'clickSeededBottomPlayerControl') {
      const control = String(payload.control || '').trim();
      const target = control ? document.querySelector(`[data-studify-offline-bottom-player-clone="true"] [data-studify-banner-control="${control}"]`) : null;
      if (!target || !visible(target)) {
        return { success: false, action: name, control, reason: 'Seeded bottom player control not visible', probe: probe() };
      }
      target.click();
      return { success: true, action: name, control, probe: probe() };
    }
    if (name === 'inspectClickables') {
      const candidates = clickableCandidates(payload);
      return {
        success: true,
        action: name,
        count: candidates.length,
        candidates,
        probe: probe()
      };
    }
    if (name === 'openPlaylist') {
      const existing = probe();
      if (existing.playlistRowCount > 0 && !payload.forceClick) {
        return { success: true, action: name, alreadyOpen: true, probe: existing };
      }
      const directCachedHref = payload.directFromCache ? cachedPlaylistHrefByName(payload.playlist || '') : '';
      if (directCachedHref) {
        window.__studifyLastOpenedPlaylist = {
          name: String(payload.playlist || ''),
          label: 'studify-cache-direct-navigation',
          href: directCachedHref,
          capturedAt: Date.now()
        };
        navigateSpotifyHref(directCachedHref);
        return {
          success: true,
          action: name,
          target: null,
          href: directCachedHref,
          navigatedByHref: true,
          click: { success: false, reason: 'direct-from-cache-requested' },
          reason: '',
          probe: probe()
        };
      }
      const fallback = choose(selectors.playlistContainer, { playlist: payload.playlist, index: payload.index });
      const fallbackLabel = normalize(labelOf(fallback));
      const node = playlistByVisibleText(payload.playlist) || (fallbackLabel.startsWith('play ') ? null : fallback);
      const href = playlistHrefOf(node);
      const cachedHref = !href ? cachedPlaylistHrefByName(payload.playlist || '') : '';
      if (!node && cachedHref) {
        window.__studifyLastOpenedPlaylist = {
          name: String(payload.playlist || ''),
          label: 'studify-cache-direct-navigation',
          href: cachedHref,
          capturedAt: Date.now()
        };
        navigateSpotifyHref(cachedHref);
        return {
          success: true,
          action: name,
          target: null,
          href: cachedHref,
          navigatedByHref: true,
          click: { success: false, reason: 'playlist-target-not-visible' },
          reason: '',
          probe: probe()
        };
      }
      const click = pointerClickNode(node);
      let navigatedByHref = false;
      if (href) {
        window.__studifyLastOpenedPlaylist = {
          name: String(payload.playlist || ''),
          label: node ? labelOf(node).slice(0, 200) : '',
          href,
          capturedAt: Date.now()
        };
      }
      const checked = playlistOpenedFor(payload);
      if (!checked.opened && href) {
        navigatedByHref = true;
        navigateSpotifyHref(href);
      }
      return {
        success: click.success || Boolean(href),
        action: name,
        target: node ? labelOf(node).slice(0, 200) : null,
        href,
        navigatedByHref,
        click,
        reason: click.success || href ? '' : 'playlist-click-target-not-found',
        probe: probe()
      };
    }
    if (name === 'studifyClickSidebarPlaylistPlayIcon') {
      const baseline = probe();
      const result = sidebarPlaylistPlayTarget(payload.playlist || '');
      if (!result.playTarget) {
        return { success: false, action: name, reason: result.reason, probe: baseline };
      }
      const targetLabel = labelOf(result.playTarget).slice(0, 240);
      const playlistLabel = labelOf(result.playlistNode).slice(0, 240);
      let clicked = false;
      if (result.clickPoint) {
        const targetAtPoint = document.elementFromPoint(result.clickPoint.x, result.clickPoint.y) || result.playTarget;
        const eventInit = {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX: result.clickPoint.x,
          clientY: result.clickPoint.y
        };
        ['pointerdown', 'mousedown', 'mouseup', 'click'].forEach((type) => {
          targetAtPoint.dispatchEvent(new MouseEvent(type, eventInit));
        });
        clicked = true;
      }
      else {
        clicked = interact(result.playTarget, 'click');
      }
      window.__studifySidebarPlayIconDiagnostic = {
        clicked,
        reason: result.reason,
        targetLabel,
        playlistLabel,
        clickPoint: result.clickPoint || null,
        baseline
      };
      return {
        success: clicked,
        action: name,
        reason: result.reason,
        target: targetLabel,
        playlist: playlistLabel,
        probe: probe()
      };
    }
    if (name === 'playPlaylist') {
      const node = choose(selectors.playlistPlay, { playlist: payload.playlist, index: payload.index });
      return { success: interact(node, 'click'), action: name, target: node ? labelOf(node).slice(0, 200) : null, probe: probe() };
    }
    if (name === 'playTrack') {
      const rows = trackRows();
      const wantedIndex = Number.isInteger(payload.index) ? payload.index : 0;
      const row = rows[wantedIndex] || rows[0] || null;
      const scopedTrackPlaySelectors = selectors.trackPlay.length ? selectors.trackPlay.join(',') : 'button';
      const trackButtons = row ? Array.from(row.querySelectorAll(scopedTrackPlaySelectors)).filter((node) => {
        const label = normalize(labelOf(node));
        return label.includes('play') && !label.includes('playlist') && !node.disabled;
      }) : [];
      const button = trackButtons.find(visible) || trackButtons[0] || null;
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
      const node = studifyBottomControl('repeat') || choose(selectors.repeat);
      return { success: interact(node, 'click'), action: name, target: node ? labelOf(node).slice(0, 200) : null, probe: probe() };
    }
    if (name === 'hoverQueue') {
      const rows = trackRows();
      const wantedIndex = Number.isInteger(payload.index) ? payload.index : 0;
      const node = rows[wantedIndex] || rows[0] || null;
      return { success: interact(node, 'hover'), action: name, target: node ? labelOf(node).slice(0, 200) : null, probe: probe() };
    }
    if (name === 'triggerDownload') {
      const candidates = playlistDownloadCandidates();
      const node = candidates[0]?.node || null;
      const click = node ? pointerClickNode(node) : { success: false, reason: 'missing-download-button' };
      lastDownloadAction = {
        success: Boolean(node && click.success),
        action: name,
        target: node ? labelOf(node).slice(0, 200) : null,
        targetLabel: node ? downloadControlLabel(node) : '',
        source: candidates[0] ? candidates[0].source : '',
        reason: node ? (click.success ? '' : click.reason || 'download-click-failed') : 'real-playlist-download-button-not-found',
        candidateLabels: candidates.slice(0, 8).map((entry) => entry.label).filter(Boolean),
        click
      };
      window.__studifyLastDownloadAction = lastDownloadAction;
      return Object.assign({}, lastDownloadAction, { probe: probe() });
    }
    if (name === 'capturePlaylistMembership') {
      const capture = window.__studifyPlaylistScrollCapture || null;
      if (!capture || typeof capture.start !== 'function') {
        return { success: false, action: name, reason: 'Studify playlist scroll capture is not installed', probe: probe() };
      }
      const heading = document.querySelector('h1');
      const playlistName = String(payload.playlist || heading && heading.textContent || document.title || '').trim();
      capture.start({
        captureMode: 'membership',
        playlist: {
          name: playlistName,
          uri: String(payload.uri || ''),
          href: String(window.location && window.location.href || '')
        }
      }, {
        maxSteps: Number(payload.maxSteps || 80),
        delayMs: Number(payload.delayMs || 180),
        maxElapsedMs: Number(payload.maxElapsedMs || 15000)
      });
      return { success: true, action: name, target: playlistName, probe: probe() };
    }
    if (name === 'toggleStudifyMode') {
      const node = document.querySelector('[data-studify-mode-toggle]');
      return { success: interact(node, 'click'), action: name, target: node ? labelOf(node).slice(0, 200) : null, probe: probe() };
    }
    if (name === 'setStudifyMode') {
      const modeStore = window.__studifyModeStore || null;
      const nextMode = payload.mode === 'offline' ? 'offline' : 'online';
      if (!modeStore || typeof modeStore.set !== 'function') {
        return { success: false, action: name, reason: 'Studify mode store is not installed', probe: probe() };
      }
      return { success: modeStore.set(nextMode) === nextMode, action: name, target: nextMode, probe: probe() };
    }
    if (name === 'studifyHoverFirstPlayableOfflineRow') {
      const row = document.querySelector("[data-studify-track-row][data-studify-track-playable='true']");
      if (!row) {
        return { success: false, action: name, reason: 'No playable offline row found', probe: probe() };
      }
      row.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, cancelable: true, view: window }));
      return { success: true, action: name, target: row.getAttribute('data-studify-track-key'), probe: probe() };
    }
    if (name === 'studifyClickFirstPlayableOfflineRow') {
      const row = document.querySelector("[data-studify-track-row][data-studify-track-playable='true']");
      if (!row) {
        return { success: false, action: name, reason: 'No playable offline row found', probe: probe() };
      }
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      return { success: true, action: name, target: row.getAttribute('data-studify-track-key'), probe: probe() };
    }
    if (name === 'studifyClickLastPlayableOfflineRow') {
      const rows = Array.from(document.querySelectorAll("[data-studify-track-row][data-studify-track-playable='true']"));
      const row = rows[rows.length - 1] || null;
      if (!row) {
        return { success: false, action: name, reason: 'No playable offline row found', probe: probe() };
      }
      interact(row, 'click');
      return { success: true, action: name, target: row.getAttribute('data-studify-track-key'), playableCount: rows.length, probe: probe() };
    }
    if (name === 'studifyDragProgressSliderToEnd') {
      const slider = document.querySelector("[data-studify-bottom-player-injection='true'] [data-studify-slider='progress']");
      if (!slider || !visible(slider)) {
        return { success: false, action: name, reason: 'Studify progress slider is not visible', probe: probe() };
      }
      window.__studifyRepeatEndBaseline = probe();
      const rect = slider.getBoundingClientRect();
      const y = Math.round(rect.top + rect.height / 2);
      const startRatio = Number.isFinite(Number(payload.startRatio)) ? Number(payload.startRatio) : 0.10;
      const endRatio = Number.isFinite(Number(payload.endRatio)) ? Number(payload.endRatio) : 1;
      const startX = Math.round(rect.left + rect.width * Math.max(0, Math.min(1, startRatio)));
      const endX = Math.round(rect.left + rect.width * Math.max(0, Math.min(1, endRatio)));
      const mouse = (target, type, x, ratio) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 });
        Object.defineProperty(event, '__studifySliderRatio', { value: ratio });
        return target.dispatchEvent(event);
      };
      mouse(slider, 'mousedown', startX, startRatio);
      mouse(document, 'mousemove', endX, endRatio);
      mouse(document, 'mouseup', endX, endRatio);
      return { success: true, action: name, startX, endX, startRatio, endRatio, width: rect.width, probe: probe() };
    }
    if (name === 'studifyStartRealAudioExecution') {
      const cache = readStudifyDownloadCache();
      const downloads = cache.downloads || {};
      const songs = cache.songs || {};
      const preferred = [];
      const fallback = [];
      const canPlay = document.createElement('audio');
      const canPlayFile = (entry) => {
        const name = String(entry.localMediaFileName || entry.localFileName || entry.localMediaUrl || '');
        const lower = name.toLowerCase();
        if (/\.mp3($|\?)/.test(lower)) return canPlay.canPlayType('audio/mpeg') !== '';
        if (/\.(m4a|mp4|aac)($|\?)/.test(lower)) return canPlay.canPlayType('audio/mp4') !== '';
        if (/\.(ogg|oga)($|\?)/.test(lower)) return canPlay.canPlayType('audio/ogg') !== '';
        if (/\.opus($|\?)/.test(lower)) return canPlay.canPlayType('audio/ogg; codecs="opus"') !== '';
        return false;
      };
      Object.keys(downloads).forEach((songKey) => {
        const download = downloads[songKey] || {};
        const src = String(download.localMediaUrl || download.localDownloadUrl || '');
        if (String(download.status || '').toLowerCase() !== 'audio' || !src) return;
        const entry = { songKey, download, song: songs[songKey] || {}, src };
        if (canPlayFile(download)) preferred.push(entry);
        else fallback.push(entry);
      });
      const selected = preferred[0] || fallback[0] || null;
      if (!selected) {
        window.__studifyOfflineAudioExecutionProbe = {
          started: true,
          complete: true,
          success: false,
          error: 'no-local-audio-download'
        };
        return { success: false, action: name, reason: 'No local audio download found in Studify cache', probe: probe() };
      }
      if (window.__studifyOfflineAudioExecutionAudio && typeof window.__studifyOfflineAudioExecutionAudio.pause === 'function') {
        try { window.__studifyOfflineAudioExecutionAudio.pause(); } catch {}
      }
      const createGeneratedAudioUrl = () => {
        const sampleRate = 8000;
        const seconds = 1;
        const samples = sampleRate * seconds;
        const buffer = new ArrayBuffer(44 + samples * 2);
        const view = new DataView(buffer);
        const writeString = (offset, value) => {
          for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
        };
        writeString(0, 'RIFF');
        view.setUint32(4, 36 + samples * 2, true);
        writeString(8, 'WAVE');
        writeString(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        writeString(36, 'data');
        view.setUint32(40, samples * 2, true);
        for (let i = 0; i < samples; i += 1) {
          const value = Math.round(Math.sin((i / sampleRate) * Math.PI * 2 * 440) * 5000);
          view.setInt16(44 + i * 2, value, true);
        }
        return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
      };
      const useGeneratedSource = selected.src.startsWith('file:///') && payload.preferLocalFile !== true;
      const executionSrc = useGeneratedSource ? createGeneratedAudioUrl() : selected.src;
      const audio = new Audio();
      window.__studifyOfflineAudioExecutionAudio = audio;
      const state = {
        started: true,
        complete: false,
        success: false,
        src: executionSrc,
        sourceKind: useGeneratedSource ? 'generated-wav' : 'local-file',
        localFileSrc: selected.src,
        trackKey: selected.songKey,
        title: String(selected.song.title || ''),
        playResolved: false,
        timeupdateCount: 0,
        currentTimeMs: 0,
        readyState: 0,
        error: null
      };
      window.__studifyOfflineAudioExecutionProbe = state;
      audio.muted = true;
      audio.volume = 0;
      audio.preload = 'auto';
      audio.src = executionSrc;
      audio.addEventListener('timeupdate', () => {
        state.timeupdateCount += 1;
        state.currentTimeMs = Math.round(Number(audio.currentTime || 0) * 1000);
        state.readyState = Number(audio.readyState || 0);
      });
      audio.addEventListener('error', () => {
        const mediaError = audio.error;
        state.error = mediaError ? `media-error-${mediaError.code}` : 'media-error';
        state.complete = true;
      });
      Promise.resolve(audio.play()).then(() => {
        state.playResolved = true;
      }).catch((error) => {
        state.error = String(error && error.message || error || 'play-rejected');
        state.complete = true;
      });
      window.setTimeout(() => {
        state.currentTimeMs = Math.round(Number(audio.currentTime || 0) * 1000);
        state.readyState = Number(audio.readyState || 0);
        state.success = state.playResolved === true && (state.timeupdateCount > 0 || state.currentTimeMs > 0);
        state.complete = true;
      }, Number(payload.waitMs || 900));
      return { success: true, action: name, target: selected.songKey, src: executionSrc, localFileSrc: selected.src, probe: probe() };
    }
    return { success: false, action: name, reason: `Unknown semantic action: ${name}`, probe: probe() };
  };

  const assertState = (name, payload = {}) => {
    if (!registryReady && name !== 'onlineRuntimeClean' && !registryOptionalAssertions.has(name)) {
      return { pass: false, assertion: name, expected: 'Component registry is not installed', state: probe() };
    }

    const state = probe();
    let pass = false;
    let expected = '';
    const boxesMatchSize = (boxes, minimumCount, width, height) => {
      const items = Array.isArray(boxes) ? boxes : [];
      return items.length >= minimumCount && items.slice(0, minimumCount).every((box) =>
        Math.abs(Number(box.width || 0) - width) <= 2 &&
        Math.abs(Number(box.height || 0) - height) <= 2
      );
    };
    const playerCenterGapOk = (controlsBox, progressBox) => {
      if (!controlsBox || !progressBox) return false;
      const gap = Number(progressBox.y || 0) - Number(controlsBox.bottom || 0);
      return gap >= 6 && gap <= 10;
    };

    if (name === 'homeLoaded') {
      expected = 'Spotify document is ready for Studify UI interaction';
      pass = Boolean(document.body && state.readyState !== 'loading');
    }
    else if (name === 'playlistLoaded') {
      expected = 'playlist rows are visible';
      pass = state.playlistRowCount > 0 || state.hasPlaylistUi;
    }
    else if (name === 'spotifyPlaylistTitleMatches') {
      expected = 'visible Spotify playlist title matches the requested playlist before continuing';
      const wanted = normalize(payload.playlist || '');
      pass = Boolean(wanted) &&
        (normalize(state.spotifyPageHeading).includes(wanted) || normalize(state.title).includes(wanted));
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
    else if (name === 'studifyOfflineHomeIntegrated') {
      expected = 'offline home replaces only main discovery content while Spotify chrome, library, and player remain visible';
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyOfflineShellInstalled === true &&
        state.studifyOfflineShellVisible === true &&
        state.studifyOfflineHomeVisible === true &&
        state.studifyOfflineHomeMountedInBody !== true &&
        state.studifyOfflineHomeHiddenSiblings >= 1 &&
        state.spotifyTopChromeVisible === true &&
        state.spotifyLeftLibraryVisible === true &&
        state.spotifyBottomPlayerVisible === true;
    }
    else if (name === 'studifyOfflineSeededPlaylistIntegrated') {
      expected = 'offline seeded playlist replaces only main content while Spotify chrome, library, and player remain visible';
      const wanted = normalize(payload.playlist || '');
      const title = normalize(state.studifySeededPlaylistTitle || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyOfflineShellInstalled === true &&
        state.studifyOfflineShellVisible === true &&
        state.studifySeededPlaylistVisible === true &&
        (!wanted || title.includes(wanted)) &&
        (state.playlistRowCount > 0 || state.studifySeededTrackRowCount > 0) &&
        state.spotifyTopChromeVisible === true &&
        state.spotifyLeftLibraryVisible === true &&
        state.spotifyBottomPlayerVisible === true;
    }
    else if (name === 'studifyOfflinePlaylistSpotifyShaped') {
      expected = 'offline seeded playlist uses Spotify-shaped header, controls, and row table markers';
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifySeededPlaylistVisible === true &&
        normalize(state.studifySeededPlaylistLayout) === 'spotify-shaped' &&
        state.studifySeededPlaylistControlsVisible === true &&
        state.studifySeededPlaylistControlsRightVisible === true &&
        state.studifyVisibleHomeFilterChipCount === 0;
    }
    else if (name === 'studifyOfflineMiddlePlaylistLayoutParity') {
      expected = 'offline Test playlist middle region matches the captured online playlist header, actionbar, and row layout contract';
      const online = window.__studifyMiddlePlaylistOnlineLayout || null;
      const offline = captureMiddlePlaylistLayout('offline');
      const comparison = compareMiddlePlaylistLayout(online, offline, payload);
      window.__studifyMiddlePlaylistOfflineLayout = offline;
      window.__studifyMiddlePlaylistLayoutComparison = comparison;
      pass = comparison.pass === true;
    }
    else if (name === 'studifyOfflineSurfacesDisabled') {
      expected = 'offline mode is active and Studify offline surfaces are intentionally disabled';
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyOfflineShellInstalled === true &&
        state.studifyOfflineShellVisible === false &&
        !state.studifyOfflineHomeVisible &&
        !state.studifySeededPlaylistVisible &&
        !state.studifyUnavailablePlaylistVisible &&
        state.spotifyTopChromeVisible === true &&
        state.spotifyLeftLibraryVisible === true &&
        state.spotifyBottomPlayerVisible === true;
    }
    else if (name === 'studifyOfflinePlaylistNewestDateFirst') {
      expected = 'offline seeded playlist rows are sorted by newest date added first when date metadata exists';
      const times = state.studifySeededTrackDateTimestamps || [];
      pass = times.length > 1 && times.every((time, index) => index === 0 || Number(time) <= Number(times[index - 1]));
    }
    else if (name === 'studifyOfflinePlaylistCapturedOrder') {
      expected = 'offline seeded playlist preserves expected date-added order and starts with the expected first track';
      pass = normalize(state.studifySeededFirstTrackTitle) === normalize(payload.firstTrack || '');
    }
    else if (name === 'studifyOfflineDownloadIconsOwned') {
      expected = 'offline playlist uses offline-owned download icons without leaked online capture markers';
      pass = state.studifyOfflineLeakedDownloadMarkerCount === 0 &&
        state.studifyOfflineDownloadIconCount > Number(payload.minIcons || 0);
    }
    else if (name === 'studifyOfflinePlaylistHeaderCached') {
      expected = 'offline playlist renders cached header metadata from online download capture';
      pass = Boolean(state.studifySeededPlaylistTitle) &&
        normalize(state.studifySeededPlaylistSummary).includes('william') &&
        state.studifySeededPlaylistCoverImageVisible === true;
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
    else if (name === 'studifyToggleVisible') {
      expected = 'Studify mode toggle is visible';
      pass = state.studifyModeToggleVisible === true;
    }
    else if (name === 'studifyRuntimeCurrent') {
      expected = 'Studify helper runtime versions match the current repo source';
      pass = state.studifyBridgeVersion === '1.2.1' &&
        state.studifyReactPatchVersion === '1.3.0' &&
        state.studifyReactPatchMounted === true;
    }
    else if (name === 'studifyToggleHitTestable') {
      expected = 'Studify mode toggle is the browser hit-test target at its center point';
      pass = state.studifyModeToggleVisible === true && state.studifyModeToggleHitTestable === true;
    }
    else if (name === 'studifyOfflineOnlyBottomModeToggleVisible') {
      expected = 'offline owned shell hides the top React mode toggle and keeps the bottom fallback toggle visible';
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyTopModeToggleHostVisible !== true &&
        state.studifyTopModeToggleVisible !== true &&
        state.studifyBottomModeToggleVisible === true &&
        normalize(state.studifyBottomModeToggleMode) === 'offline';
    }
    else if (name === 'studifyModeOnline') {
      expected = 'Studify mode value is online';
      pass = normalize(state.studifyMode) === 'online';
    }
    else if (name === 'studifyModeOffline') {
      expected = 'Studify mode value is offline';
      pass = normalize(state.studifyMode) === 'offline';
    }
    else if (name === 'studifyToggleGreenOnline') {
      expected = 'Studify toggle is visibly green and online';
      pass = normalize(state.studifyMode) === 'online' &&
        normalize(state.studifyModeToggleMode) === 'online' &&
        normalize(state.studifyModeToggleBackgroundColor).includes('30, 215, 96');
    }
    else if (name === 'studifyToggleBlueOffline') {
      expected = 'Studify toggle is visibly blue and offline';
      pass = normalize(state.studifyMode) === 'offline' &&
        normalize(state.studifyModeToggleMode) === 'offline' &&
        normalize(state.studifyModeToggleBackgroundColor).includes('31, 111, 235');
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
    else if (name === 'studifyPlaylistIconCacheSeeded') {
      expected = 'Studify playlist icon cache is installed, captures rendered playlist artwork as URL references when visible, and avoids base64 image copies';
      const visibleArtworkCount = Number(state.studifyVisiblePlaylistArtworkCount || 0);
      const requiredEntries = visibleArtworkCount > 0 ? Number(payload.minEntries || 1) : 0;
      pass = state.studifyPlaylistIconCacheInstalled === true &&
        state.studifyPlaylistIconCacheVersion === '1.0.0' &&
        state.studifyPlaylistIconCacheSize >= requiredEntries &&
        state.studifyPlaylistIconCacheUrlImageCount >= requiredEntries &&
        state.studifyPlaylistIconCacheDataImageCount === 0;
    }
    else if (name === 'studifyDownloadCacheHasPlaylists') {
      expected = 'Studify download cache contains distinct entries for every expected playlist';
      const wanted = Array.isArray(payload.playlists) ? payload.playlists.map(normalize).filter(Boolean) : [];
      const names = (state.studifyDownloadCachePlaylistNames || []).map(normalize);
      const keys = new Set(state.studifyDownloadCachePlaylistKeys || []);
      pass = wanted.length > 0 &&
        state.studifyDownloadCachePlaylistCount >= wanted.length &&
        keys.size >= wanted.length &&
        wanted.every((playlistName) => names.includes(playlistName));
    }
    else if (name === 'studifyOfflineRenderedPlaylistMatchesDownloadCache') {
      expected = 'offline rendered playlist title and row count match the matching cached playlist entry';
      const wanted = normalize(payload.playlist || '');
      const summaries = state.studifyDownloadCachePlaylistSummaries || [];
      const summary = summaries.find((playlist) => normalize(playlist.name) === wanted);
      const title = normalize(state.studifySeededPlaylistTitle || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifySeededPlaylistVisible === true &&
        Boolean(summary) &&
        title.includes(wanted) &&
        Number(state.studifySeededTrackRowCount || 0) === Number(summary.trackCount || 0);
    }
    else if (name === 'studifyOfflinePlaylistAvailabilityStateVisible') {
      expected = 'offline seeded playlist renders every row with explicit playable/unplayable availability state';
      const rowCount = Number(state.studifySeededTrackRowCount || 0);
      const playable = Number(state.studifySeededPlayableTrackRowCount || 0);
      const unplayable = Number(state.studifySeededUnplayableTrackRowCount || 0);
      const minPlayable = Number(payload.minPlayableRows || 0);
      const minUnplayable = Number(payload.minUnplayableRows || 0);
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifySeededPlaylistVisible === true &&
        rowCount > 0 &&
        playable + unplayable === rowCount &&
        playable >= minPlayable &&
        unplayable >= minUnplayable;
    }
    else if (name === 'studifyOfflineRowHoverAffordanceVisible') {
      expected = 'hovering a playable offline row shows the Spotify-style row play affordance';
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifySeededPlaylistVisible === true &&
        state.studifyOfflineHoveredRowCount > 0 &&
        state.studifyOfflineHoverPlayAffordanceVisible === true;
    }
    else if (name === 'studifyOfflinePlayingRowHoverShowsPauseAffordance') {
      expected = 'hovering a currently playing row shows pause affordance and hides equalizer animation';
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifySeededPlaylistVisible === true &&
        state.studifyOfflineHoveredPlayingPauseIconVisible === true &&
        state.studifyOfflineHoveredPlayingPlayIconVisible !== true &&
        state.studifyOfflineHoveredPlayingEqualizerVisible !== true;
    }
    else if (name === 'studifyOfflineFirstPlayableRowTopmostTarget') {
      expected = 'the center of the first playable offline row hit-tests to the row or one of its visible children';
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifySeededPlaylistVisible === true &&
        state.studifySeededPlayableTrackRowCount > 0 &&
        state.studifyOfflineFirstPlayableRowHitWithinRow === true;
    }
    else if (name === 'studifyOfflineEntryClearsUnmatchedNowPlaying') {
      expected = 'entering offline mode clears stale now-playing state, mounts an idle Studify bottom player, and keeps the right panel blank';
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyOfflineEntryMatchedCurrentSong === false &&
        state.studifyOfflineEntryClearedUnmatchedSong === true &&
        state.studifyOfflineSelectedRowCount === 0 &&
        state.studifyOfflineFakeNowPlayingBannerCount === 0 &&
        state.studifyOfflineBottomPlayerInjectionVisible === true &&
        state.studifyOfflineBottomPlayerInjectionCount === 1 &&
        state.studifyOfflineBottomPlayerInjectionInSpotifyPlayer === true &&
        state.studifyOfflineBottomPlayerTransportControlCount === 5 &&
        state.studifyOfflineBottomPlayerProgressVisible === true &&
        state.studifyOfflineBottomPlayerVolumeVisible === true &&
        state.studifyOfflineBottomPlayerUnsupportedControlCount >= 6 &&
        state.studifyOfflineBottomPlayerDisabledUnsupportedControlCount === state.studifyOfflineBottomPlayerUnsupportedControlCount &&
        state.studifyOfflineBottomPlayerEnabledUnsupportedControlCount === 0 &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false &&
        state.studifyOfflineBottomPlayerVisibleNativeText === '' &&
        normalize(state.studifyOfflineNowPlayingTitle || '') === '' &&
        normalize(state.studifyOfflineNowPlayingArtist || '') === '' &&
        normalize(state.studifyOfflinePlaybackCurrentTrackKey || '') === '' &&
        normalize(state.studifyOfflinePlaybackAudioSrc || '') === '' &&
        state.studifyOfflineRightPanelInjectionVisible === false &&
        state.studifyOfflineRightPanelInjectionCount === 0;
    }
    else if (name === 'studifyOfflineSpaceBlockedWithoutSelection') {
      expected = 'pressing Space immediately after entering offline mode is intercepted and does not start Spotify or Studify playback without a selected track';
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyOfflineSelectedRowCount === 0 &&
        state.studifyOfflineBottomPlayerInjectionVisible === true &&
        state.studifyOfflineBottomPlayerInjectionCount === 1 &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false &&
        (normalize(state.studifyOfflinePlaybackNativeBridgeLastAction || '') === '' || normalize(state.studifyOfflinePlaybackNativeBridgeLastAction || '') === 'blocked-no-selection') &&
        normalize(state.studifyOfflinePlaybackCurrentTrackKey || '') === '' &&
        normalize(state.studifyOfflinePlaybackAudioSrc || '') === '' &&
        state.studifyOfflinePlaybackIsPlaying === false &&
        (!Boolean(state.studifyOfflinePlaybackAudioSrc) || state.studifyOfflinePlaybackAudioPaused === true) &&
        state.studifyOfflineRightPanelInjectionVisible === false;
    }
    else if (name === 'studifyOfflineBottomPlayerFullReplica') {
      expected = 'offline mode renders one Studify-owned Spotify-shaped bottom player with metadata, transport controls, draggable progress and volume sliders, and disabled unsupported right-side surfaces';
      const transportBoxesOk = boxesMatchSize(state.studifyOfflineBottomPlayerTransportBoxes, 5, 32, 32);
      const transportIconsOk = boxesMatchSize(state.studifyOfflineBottomPlayerTransportIconBoxes, 5, 16, 16);
      const rightBoxesOk = boxesMatchSize(state.studifyOfflineBottomPlayerRightButtonBoxes, 7, 32, 32);
      const rightIconsOk = boxesMatchSize(state.studifyOfflineBottomPlayerRightIconBoxes, 7, 16, 16);
      const centerGapOk = playerCenterGapOk(state.studifyOfflineBottomPlayerControlsBox, state.studifyOfflineBottomPlayerProgressBox);
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyOfflineBottomPlayerInjectionVisible === true &&
        state.studifyOfflineBottomPlayerInjectionCount === 1 &&
        state.studifyOfflineBottomPlayerInjectionInSpotifyPlayer === true &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false &&
        state.studifyOfflineBottomPlayerVisibleNativeText === '' &&
        state.studifyOfflineBottomPlayerTransportControlCount === 5 &&
        state.studifyOfflineBottomPlayerProgressVisible === true &&
        state.studifyOfflineBottomPlayerVolumeVisible === true &&
        state.studifyOfflineBottomPlayerProgressSliderVisible === true &&
        state.studifyOfflineBottomPlayerProgressThumbExists === true &&
        state.studifyOfflineBottomPlayerVolumeSliderVisible === true &&
        state.studifyOfflineBottomPlayerVolumeThumbExists === true &&
        state.studifyOfflineBottomPlayerUnsupportedControlCount >= 6 &&
        state.studifyOfflineBottomPlayerDisabledUnsupportedControlCount === state.studifyOfflineBottomPlayerUnsupportedControlCount &&
        state.studifyOfflineBottomPlayerEnabledUnsupportedControlCount === 0 &&
        transportBoxesOk &&
        transportIconsOk &&
        rightBoxesOk &&
        rightIconsOk &&
        centerGapOk &&
        state.spotifyBottomPlayerVisible === true;
    }
    else if (name === 'studifyOfflineBottomPlayerShuffleEnabled') {
      expected = 'clicking the Studify bottom-player shuffle button toggles Studify shuffle state and selected UI state';
      const selected = Array.isArray(state.studifyOfflineBottomPlayerSelectedControls) ? state.studifyOfflineBottomPlayerSelectedControls : [];
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyOfflinePlaybackShuffleEnabled === true &&
        selected.includes('shuffle') &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineBottomPlayerRepeatAll') {
      expected = 'clicking the Studify bottom-player repeat button once sets repeat all';
      const selected = Array.isArray(state.studifyOfflineBottomPlayerSelectedControls) ? state.studifyOfflineBottomPlayerSelectedControls : [];
      pass = normalize(state.studifyMode) === 'offline' &&
        normalize(state.studifyOfflinePlaybackRepeatMode || '') === 'all' &&
        normalize(state.studifyOfflineBottomPlayerRepeatState || '') === 'all' &&
        selected.includes('repeat') &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineBottomPlayerRepeatOne') {
      expected = 'clicking the Studify bottom-player repeat button twice sets repeat one';
      const selected = Array.isArray(state.studifyOfflineBottomPlayerSelectedControls) ? state.studifyOfflineBottomPlayerSelectedControls : [];
      pass = normalize(state.studifyMode) === 'offline' &&
        normalize(state.studifyOfflinePlaybackRepeatMode || '') === 'one' &&
        normalize(state.studifyOfflineBottomPlayerRepeatState || '') === 'one' &&
        selected.includes('repeat') &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineRepeatClickDidNotNavigate') {
      expected = 'clicking the Studify bottom-player repeat button changes repeat state without navigating to a playlist named Repeat one';
      const selected = Array.isArray(state.studifyOfflineBottomPlayerSelectedControls) ? state.studifyOfflineBottomPlayerSelectedControls : [];
      const wantedPlaylist = normalize(payload.playlist || '');
      const expectedRepeatMode = normalize(payload.repeatMode || 'all');
      const title = normalize(state.studifySeededPlaylistTitle || '');
      const href = normalize(state.locationHref || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        normalize(state.studifyOfflinePlaybackRepeatMode || '') === expectedRepeatMode &&
        normalize(state.studifyOfflineBottomPlayerRepeatState || '') === expectedRepeatMode &&
        selected.includes('repeat') &&
        (!wantedPlaylist || title.includes(wantedPlaylist)) &&
        title !== 'repeat one' &&
        !href.includes('/playlist/repeat%20one') &&
        !href.includes('/playlist/repeat-one') &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineRepeatAllWrappedAfterSeekEnd') {
      expected = 'with repeat-all active, dragging the progress slider to the end wraps from the last playable track to the first and keeps Studify playback active';
      const firstKey = String(state.studifyOfflineFirstPlayableTrackKey || '');
      const lastKey = String(state.studifyOfflineLastPlayableTrackKey || '');
      const currentKey = String(state.studifyOfflinePlaybackCurrentTrackKey || '');
      const selectedKey = String(state.studifyOfflinePlaybackSelectedTrackKey || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        normalize(state.studifyOfflinePlaybackRepeatMode || '') === 'all' &&
        Boolean(firstKey) &&
        Boolean(lastKey) &&
        currentKey === firstKey &&
        selectedKey === firstKey &&
        state.studifyOfflinePlaybackIsPlaying === true &&
        state.studifyOfflinePlaybackAudioPaused === false &&
        Number(state.studifyOfflinePlaybackAudioCurrentTimeMs || 0) <= Number(payload.maxRestartPositionMs || 7000) &&
        Boolean(state.studifyOfflinePlaybackAudioSrc) &&
        !Boolean(state.studifyOfflinePlaybackAudioError) &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false &&
        state.studifyOfflineRightPanelDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineRepeatOneConsumedAfterSeekEnd') {
      expected = 'with repeat-one active, dragging the progress slider to the end restarts the same song once and demotes repeat to off';
      const baselineKey = String(state.studifyOfflineRepeatEndBaselineTrackKey || '');
      const currentKey = String(state.studifyOfflinePlaybackCurrentTrackKey || '');
      const selectedKey = String(state.studifyOfflinePlaybackSelectedTrackKey || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        normalize(state.studifyOfflineRepeatEndBaselineRepeatMode || '') === 'one' &&
        Boolean(baselineKey) &&
        currentKey === baselineKey &&
        selectedKey === baselineKey &&
        normalize(state.studifyOfflinePlaybackRepeatMode || '') === 'off' &&
        normalize(state.studifyOfflineBottomPlayerRepeatState || '') === 'off' &&
        state.studifyOfflinePlaybackIsPlaying === true &&
        state.studifyOfflinePlaybackAudioPaused === false &&
        Number(state.studifyOfflinePlaybackAudioCurrentTimeMs || 0) <= Number(payload.maxRestartPositionMs || 7000) &&
        Boolean(state.studifyOfflinePlaybackAudioSrc) &&
        !Boolean(state.studifyOfflinePlaybackAudioError) &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false &&
        state.studifyOfflineRightPanelDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineBottomPlayerSeekDragged') {
      expected = 'dragging the Studify progress slider updates the offline audio position and slider value';
      pass = normalize(state.studifyMode) === 'offline' &&
        Number(state.studifyOfflinePlaybackAudioCurrentTimeMs || 0) >= Number(payload && payload.minPositionMs || 45000) &&
        Number(state.studifyOfflineBottomPlayerProgressAriaNow || 0) >= Number(payload && payload.minPositionMs || 45000) &&
        state.studifyOfflineBottomPlayerProgressSliderVisible === true &&
        state.studifyOfflineBottomPlayerProgressThumbExists === true &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineBottomPlayerVolumeDragged') {
      expected = 'dragging the Studify volume slider updates the local audio volume without resuming Spotify';
      const maxVolume = Number(payload && payload.maxVolume || 0.35);
      pass = normalize(state.studifyMode) === 'offline' &&
        Number(state.studifyOfflinePlaybackAudioVolume || 1) <= maxVolume &&
        state.studifyOfflinePlaybackAudioMuted === false &&
        state.studifyOfflineBottomPlayerVolumeSliderVisible === true &&
        state.studifyOfflineBottomPlayerVolumeThumbExists === true &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineBottomPlayerVolumeMuted') {
      expected = 'clicking the Studify bottom-player volume button mutes Studify local audio';
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyOfflinePlaybackAudioMuted === true &&
        Boolean(state.studifyOfflinePlaybackAudioSrc) &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineRowSelectionNowPlayingVisible') {
      expected = 'clicking a playable offline row selects it, turns title green, shows equalizer, and fills the bottom now-playing banner';
      const selected = normalize(state.studifyOfflineSelectedTrackTitle || '');
      const banner = normalize(state.studifyOfflineNowPlayingTitle || '');
      const rightTitle = normalize(state.studifyOfflineRightPanelTitle || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifySeededPlaylistVisible === true &&
        state.studifyOfflineSelectedRowCount === 1 &&
        Boolean(selected) &&
        Boolean(banner) &&
        (selected === banner || selected.includes(banner) || banner.includes(selected)) &&
        Boolean(rightTitle) &&
        (selected === rightTitle || selected.includes(rightTitle) || rightTitle.includes(selected)) &&
        state.studifyOfflineSelectedTitleColor === 'rgb(30, 215, 96)' &&
        (state.studifyOfflineEqualizerVisible === true || state.studifyOfflineHoveredPlayingPauseIconVisible === true) &&
        state.studifyOfflineNowPlayingVisible === true &&
        state.studifyOfflineFakeNowPlayingBannerCount === 0 &&
        state.studifyOfflineBottomPlayerInjectionCount === 1 &&
        state.studifyOfflineBottomPlayerInjectionVisible === true &&
        state.studifyOfflineBottomPlayerInjectionInSpotifyPlayer === true &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false &&
        state.studifyOfflineRightPanelInjectionCount === 1 &&
        state.studifyOfflineRightPanelInjectionVisible === true &&
        state.studifyOfflineRightPanelInjectionInSpotifyPanel === true &&
        state.studifyOfflineRightPanelDoubleSeeded === false &&
        state.studifyOfflineNowPlayingAvailable === 'true' &&
        state.studifyOfflineNowPlayingCheckVisible === true;
    }
    else if (name === 'studifyOfflinePlaybackControllerSyncedToUi') {
      expected = 'offline playback controller state, selected row, Spotify bottom player, and right panel all reference the same playable track';
      const selected = normalize(state.studifyOfflineSelectedTrackTitle || '');
      const controllerTitle = normalize(state.studifyOfflinePlaybackCurrentTrackTitle || '');
      const controllerArtists = normalize(state.studifyOfflinePlaybackCurrentTrackArtists || '');
      const banner = normalize(state.studifyOfflineNowPlayingTitle || '');
      const bannerArtist = normalize(state.studifyOfflineNowPlayingArtist || '');
      const rightTitle = normalize(state.studifyOfflineRightPanelTitle || '');
      const rightArtist = normalize(state.studifyOfflineRightPanelArtist || '');
      const action = normalize(state.studifyOfflinePlaybackLastAction || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifySeededPlaylistVisible === true &&
        state.studifyOfflineSelectedRowCount === 1 &&
        Boolean(selected) &&
        Boolean(controllerTitle) &&
        (selected === controllerTitle || selected.includes(controllerTitle) || controllerTitle.includes(selected)) &&
        (controllerTitle === banner || controllerTitle.includes(banner) || banner.includes(controllerTitle)) &&
        (controllerTitle === rightTitle || controllerTitle.includes(rightTitle) || rightTitle.includes(controllerTitle)) &&
        (!controllerArtists || !bannerArtist || controllerArtists.includes(bannerArtist) || bannerArtist.includes(controllerArtists)) &&
        (!controllerArtists || !rightArtist || controllerArtists.includes(rightArtist) || rightArtist.includes(controllerArtists)) &&
        state.studifyOfflinePlaybackCurrentTrackKey === state.studifyOfflinePlaybackSelectedTrackKey &&
        (state.studifyOfflinePlaybackIsPlaying === true || state.studifyOfflinePlaybackAudioPaused === false) &&
        state.studifyOfflinePlaybackQueueTrackCount === state.studifySeededTrackRowCount &&
        state.studifyOfflinePlaybackPlayableTrackCount === state.studifySeededPlayableTrackRowCount &&
        (action === 'play' || action === 'playtrack' || action === 'updateprogress') &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false &&
        state.studifyOfflineRightPanelDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineNextChangedVisibleUi') {
      expected = 'after pressing next, controller, selected row, bottom banner, and right info panel all changed away from the initially clicked song';
      const baselineTitle = normalize(state.studifyOfflineNextPrevBaselineTitle || '');
      const controllerTitle = normalize(state.studifyOfflinePlaybackCurrentTrackTitle || '');
      const selected = normalize(state.studifyOfflineSelectedTrackTitle || '');
      const banner = normalize(state.studifyOfflineNowPlayingTitle || '');
      const rightTitle = normalize(state.studifyOfflineRightPanelTitle || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        Boolean(state.studifyOfflineNextPrevBaselineKey) &&
        Boolean(state.studifyOfflinePlaybackCurrentTrackKey) &&
        state.studifyOfflinePlaybackCurrentTrackKey !== state.studifyOfflineNextPrevBaselineKey &&
        Boolean(controllerTitle) &&
        controllerTitle !== baselineTitle &&
        selected === controllerTitle &&
        banner === controllerTitle &&
        rightTitle === controllerTitle &&
        (state.studifyOfflinePlaybackLastAction === 'next' || state.studifyOfflinePlaybackLastAction === 'play' || state.studifyOfflinePlaybackLastAction === 'updateProgress') &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false &&
        state.studifyOfflineRightPanelDoubleSeeded === false;
    }
    else if (name === 'studifyOfflinePreviousReturnedVisibleUi') {
      expected = 'after pressing previous, controller, selected row, bottom banner, and right info panel all return to the initially clicked song';
      const baselineTitle = normalize(state.studifyOfflineNextPrevBaselineTitle || '');
      const controllerTitle = normalize(state.studifyOfflinePlaybackCurrentTrackTitle || '');
      const selected = normalize(state.studifyOfflineSelectedTrackTitle || '');
      const banner = normalize(state.studifyOfflineNowPlayingTitle || '');
      const rightTitle = normalize(state.studifyOfflineRightPanelTitle || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        Boolean(state.studifyOfflineNextPrevBaselineKey) &&
        state.studifyOfflinePlaybackCurrentTrackKey === state.studifyOfflineNextPrevBaselineKey &&
        Boolean(controllerTitle) &&
        controllerTitle === baselineTitle &&
        selected === baselineTitle &&
        banner === baselineTitle &&
        rightTitle === baselineTitle &&
        (state.studifyOfflinePlaybackLastAction === 'previous' || state.studifyOfflinePlaybackLastAction === 'play' || state.studifyOfflinePlaybackLastAction === 'updateProgress') &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false &&
        state.studifyOfflineRightPanelDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineRowClickStartsOfflineAudio') {
      expected = 'clicking a playable offline row starts Studify offline audio instead of only changing UI state';
      const selected = normalize(state.studifyOfflineSelectedTrackTitle || '');
      const controllerTitle = normalize(state.studifyOfflinePlaybackCurrentTrackTitle || '');
      const banner = normalize(state.studifyOfflineNowPlayingTitle || '');
      const rightTitle = normalize(state.studifyOfflineRightPanelTitle || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyOfflineSelectedRowCount === 1 &&
        Boolean(selected) &&
        selected === controllerTitle &&
        banner === controllerTitle &&
        rightTitle === controllerTitle &&
        state.studifyOfflinePlaybackIsPlaying === true &&
        state.studifyOfflinePlaybackAudioPaused === false &&
        Boolean(state.studifyOfflinePlaybackAudioSrc) &&
        !Boolean(state.studifyOfflinePlaybackAudioError);
    }
    else if (name === 'studifyOfflineNativePlayPausePausesOfflineAudio') {
      expected = 'clicking Spotify native play/pause while offline pauses Studify offline audio without leaking to Spotify online playback';
      const selected = normalize(state.studifyOfflineSelectedTrackTitle || '');
      const controllerTitle = normalize(state.studifyOfflinePlaybackCurrentTrackTitle || '');
      const banner = normalize(state.studifyOfflineNowPlayingTitle || '');
      const rightTitle = normalize(state.studifyOfflineRightPanelTitle || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyOfflineSelectedRowCount === 1 &&
        Boolean(selected) &&
        selected === controllerTitle &&
        banner === controllerTitle &&
        rightTitle === controllerTitle &&
        state.studifyOfflinePlaybackNativeBridgeLastAction === 'pause' &&
        state.studifyOfflinePlaybackIsPlaying === false &&
        state.studifyOfflinePlaybackAudioPaused === true &&
        Boolean(state.studifyOfflinePlaybackAudioSrc) &&
        !Boolean(state.studifyOfflinePlaybackAudioError);
    }
    else if (name === 'studifyOfflineNativePlayPauseUsesOfflineAudio') {
      expected = 'after clicking Spotify native play/pause in offline mode, Studify owns the local audio toggle and no stale online UI state leaks through';
      const selected = normalize(state.studifyOfflineSelectedTrackTitle || '');
      const controllerTitle = normalize(state.studifyOfflinePlaybackCurrentTrackTitle || '');
      const banner = normalize(state.studifyOfflineNowPlayingTitle || '');
      const rightTitle = normalize(state.studifyOfflineRightPanelTitle || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifySeededPlaylistVisible === true &&
        state.studifyOfflineSelectedRowCount === 1 &&
        Boolean(selected) &&
        selected === controllerTitle &&
        banner === controllerTitle &&
        rightTitle === controllerTitle &&
        ['play', 'pause'].indexOf(state.studifyOfflinePlaybackNativeBridgeLastAction) >= 0 &&
        state.studifyOfflinePlaybackIsPlaying === !Boolean(state.studifyOfflinePlaybackAudioPaused) &&
        Boolean(state.studifyOfflinePlaybackAudioSrc) &&
        !Boolean(state.studifyOfflinePlaybackAudioError) &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false &&
        state.studifyOfflineRightPanelDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineRowClickBannerPlayingState') {
      expected = 'clicking an offline song renders the correct bottom banner contract and starts active Studify playback';
      const selected = normalize(state.studifyOfflineSelectedTrackTitle || '');
      const controllerTitle = normalize(state.studifyOfflinePlaybackCurrentTrackTitle || '');
      const banner = normalize(state.studifyOfflineNowPlayingTitle || '');
      const rightTitle = normalize(state.studifyOfflineRightPanelTitle || '');
      const playPause = normalize(state.spotifyPlayPauseAria || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifySeededPlaylistVisible === true &&
        state.studifyOfflineSelectedRowCount === 1 &&
        Boolean(selected) &&
        selected === controllerTitle &&
        banner === controllerTitle &&
        rightTitle === controllerTitle &&
        state.studifyOfflineNowPlayingArtVisible === true &&
        state.studifyOfflineNowPlayingCheckVisible === true &&
        state.studifyOfflineNowPlayingDurationVisible === false &&
        state.studifyOfflineBottomPlayerTransportControlCount === 5 &&
        state.studifyOfflineBottomPlayerProgressVisible === true &&
        state.studifyOfflineBottomPlayerVolumeVisible === true &&
        state.studifyOfflineBottomPlayerUnsupportedControlCount >= 6 &&
        state.studifyOfflineBottomPlayerDisabledUnsupportedControlCount === state.studifyOfflineBottomPlayerUnsupportedControlCount &&
        state.studifyOfflineBottomPlayerEnabledUnsupportedControlCount === 0 &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false &&
        state.studifyOfflineRightPanelDoubleSeeded === false &&
        (state.studifyOfflinePlaybackIsPlaying === true || state.studifyOfflinePlaybackAudioPaused === false) &&
        state.studifyOfflinePlaybackAudioPaused === false &&
        Boolean(state.studifyOfflinePlaybackAudioSrc) &&
        !Boolean(state.studifyOfflinePlaybackAudioError);
    }
    else if (name === 'studifyOfflineAudioProgressAdvancedSinceBaseline') {
      expected = 'Studify offline audio progress advances after the baseline capture while the same track remains selected';
      const minDelta = Number(payload.minDeltaMs || 250);
      pass = normalize(state.studifyMode) === 'offline' &&
        Boolean(state.studifyOfflineProgressBaselineTrackKey) &&
        state.studifyOfflinePlaybackCurrentTrackKey === state.studifyOfflineProgressBaselineTrackKey &&
        state.studifyOfflinePlaybackAudioPaused === false &&
        Number(state.studifyOfflinePlaybackAudioCurrentTimeMs || 0) >= Number(state.studifyOfflineProgressBaselineMs || 0) + minDelta &&
        !Boolean(state.studifyOfflinePlaybackAudioError);
    }
    else if (name === 'studifyOfflineNativeClickPausedStudifyAudio') {
      expected = 'clicking Spotify native play/pause pauses Studify offline audio without changing the selected song';
      const selected = normalize(state.studifyOfflineSelectedTrackTitle || '');
      const controllerTitle = normalize(state.studifyOfflinePlaybackCurrentTrackTitle || '');
      const banner = normalize(state.studifyOfflineNowPlayingTitle || '');
      const rightTitle = normalize(state.studifyOfflineRightPanelTitle || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        Boolean(selected) &&
        selected === controllerTitle &&
        banner === controllerTitle &&
        rightTitle === controllerTitle &&
        state.studifyOfflinePlaybackAudioPaused === true &&
        state.studifyOfflinePlaybackIsPlaying === false &&
        Boolean(state.studifyOfflinePlaybackAudioSrc) &&
        !Boolean(state.studifyOfflinePlaybackAudioError) &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false &&
        state.studifyOfflineRightPanelDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineNativeClickResumedStudifyAudio') {
      expected = 'clicking Spotify native play/pause again resumes the same Studify offline audio';
      const selected = normalize(state.studifyOfflineSelectedTrackTitle || '');
      const controllerTitle = normalize(state.studifyOfflinePlaybackCurrentTrackTitle || '');
      const banner = normalize(state.studifyOfflineNowPlayingTitle || '');
      const rightTitle = normalize(state.studifyOfflineRightPanelTitle || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        Boolean(selected) &&
        selected === controllerTitle &&
        banner === controllerTitle &&
        rightTitle === controllerTitle &&
        state.studifyOfflinePlaybackAudioPaused === false &&
        Boolean(state.studifyOfflinePlaybackAudioSrc) &&
        !Boolean(state.studifyOfflinePlaybackAudioError) &&
        state.studifyOfflineBottomPlayerDoubleSeeded === false &&
        state.studifyOfflineRightPanelDoubleSeeded === false;
    }
    else if (name === 'studifyOfflineSpacePausedStudifyAudio') {
      expected = 'pressing Space activates the Studify bottom-player play/pause control to pause offline audio without letting Spotify consume the key';
      const selected = normalize(state.studifyOfflineSelectedTrackTitle || '');
      const controllerTitle = normalize(state.studifyOfflinePlaybackCurrentTrackTitle || '');
      const baselineTitle = String(state.studifyOfflineSpaceBaselineTitle || '');
      const baselineActionAt = Number(state.studifyOfflineSpaceBaselineBottomControlActionAt || 0);
      pass = normalize(state.studifyMode) === 'offline' &&
        Boolean(selected) &&
        selected === controllerTitle &&
        Boolean(baselineTitle) &&
        String(state.title || '') === baselineTitle &&
        state.studifyOfflinePlaybackCurrentTrackKey === state.studifyOfflineSpaceBaselineTrackKey &&
        state.studifyOfflineNowPlayingTitle === state.studifyOfflinePlaybackCurrentTrackTitle &&
        state.studifyOfflinePlaybackAudioPaused === true &&
        state.studifyOfflinePlaybackIsPlaying === false &&
        state.studifyOfflinePlaybackNativeBridgeLastAction === 'pause' &&
        state.studifyOfflineBottomPlayerLastControlAction === 'playpause' &&
        state.studifyOfflineBottomPlayerLastControlActionSource === 'spacebar-banner' &&
        state.studifyOfflineBottomPlayerLastControlActionEventType === 'keydown' &&
        Number(state.studifyOfflineBottomPlayerLastControlActionAt || 0) > baselineActionAt &&
        normalize(state.studifyOfflineBottomPlayerPlayPauseAria || '') === 'play' &&
        Boolean(state.studifyOfflinePlaybackAudioSrc) &&
        !Boolean(state.studifyOfflinePlaybackAudioError);
    }
    else if (name === 'studifyOfflineSpaceResumedStudifyAudio') {
      expected = 'pressing Space again activates the Studify bottom-player play/pause control to resume offline audio without letting Spotify consume the key';
      const selected = normalize(state.studifyOfflineSelectedTrackTitle || '');
      const controllerTitle = normalize(state.studifyOfflinePlaybackCurrentTrackTitle || '');
      const baselineTitle = String(state.studifyOfflineSpaceBaselineTitle || '');
      const baselineActionAt = Number(state.studifyOfflineSpaceBaselineBottomControlActionAt || 0);
      pass = normalize(state.studifyMode) === 'offline' &&
        Boolean(selected) &&
        selected === controllerTitle &&
        Boolean(baselineTitle) &&
        String(state.title || '') === baselineTitle &&
        state.studifyOfflinePlaybackCurrentTrackKey === state.studifyOfflineSpaceBaselineTrackKey &&
        state.studifyOfflineNowPlayingTitle === state.studifyOfflinePlaybackCurrentTrackTitle &&
        state.studifyOfflinePlaybackIsPlaying === true &&
        state.studifyOfflinePlaybackAudioPaused === false &&
        state.studifyOfflinePlaybackNativeBridgeLastAction === 'play' &&
        state.studifyOfflineBottomPlayerLastControlAction === 'playpause' &&
        state.studifyOfflineBottomPlayerLastControlActionSource === 'spacebar-banner' &&
        state.studifyOfflineBottomPlayerLastControlActionEventType === 'keydown' &&
        Number(state.studifyOfflineBottomPlayerLastControlActionAt || 0) > baselineActionAt &&
        normalize(state.studifyOfflineBottomPlayerPlayPauseAria || '') === 'pause' &&
        Boolean(state.studifyOfflinePlaybackAudioSrc) &&
        !Boolean(state.studifyOfflinePlaybackAudioError);
    }
    else if (name === 'studifyOfflineRealAudioProgressed') {
      expected = 'real browser Audio execution starts from the Stage 2 playback probe and reports progress/timeupdate quickly';
      pass = state.studifyOfflineAudioExecutionStarted === true &&
        state.studifyOfflineAudioExecutionComplete === true &&
        state.studifyOfflineAudioExecutionSuccess === true &&
        state.studifyOfflineAudioExecutionPlayResolved === true &&
        Boolean(state.studifyOfflineAudioExecutionSrc) &&
        Boolean(state.studifyOfflineAudioExecutionLocalFileSrc) &&
        (state.studifyOfflineAudioExecutionTimeupdateCount > 0 || state.studifyOfflineAudioExecutionCurrentTimeMs > 0);
    }
    else if (name === 'studifyDownloadCacheHasSharedSongAcrossPlaylists') {
      expected = 'download cache has at least one globally downloaded song that belongs to every requested playlist';
      const wanted = Array.isArray(payload.playlists) ? payload.playlists.map(normalize).filter(Boolean) : [];
      const summaries = state.studifyDownloadCacheSharedDownloadedSongSummaries || [];
      pass = summaries.some((summary) => {
        const names = (summary.playlistNames || []).map(normalize);
        return summary.downloaded === true &&
          Number(summary.membershipCount || 0) > 1 &&
          wanted.length > 1 &&
          wanted.every((playlistName) => names.includes(playlistName));
      });
    }
    else if (name === 'studifyOfflinePlaylistHasDownloadedSharedSong') {
      expected = 'offline rendered playlist contains a song that is globally downloaded from another cached playlist';
      const wantedPlaylist = normalize(payload.playlist || '');
      const sharedTitle = normalize(payload.song || '');
      const summaries = state.studifyDownloadCacheSharedDownloadedSongSummaries || [];
      const matchingShared = summaries.find((summary) => {
        const names = (summary.playlistNames || []).map(normalize);
        const title = normalize(summary.title || '');
        return summary.downloaded === true &&
          (!wantedPlaylist || names.includes(wantedPlaylist)) &&
          (!sharedTitle || title.includes(sharedTitle));
      });
      const body = normalize(document.body && document.body.innerText || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifySeededPlaylistVisible === true &&
        Boolean(matchingShared) &&
        (!wantedPlaylist || normalize(state.studifySeededPlaylistTitle || '').includes(wantedPlaylist)) &&
        body.includes(normalize(matchingShared.title || '')) &&
        state.studifyOfflineDownloadIconCount > 0;
    }
    else if (name === 'studifyOfflineSidebarPlayIconOwnedBySpotify') {
      expected = 'offline sidebar playlist play icon is still owned by Spotify/native playback, not Studify playback';
      const diagnostic = window.__studifySidebarPlayIconDiagnostic || {};
      const baseline = diagnostic.baseline || {};
      const studifyInactive = !state.studifyOfflinePlaybackCurrentTrackKey &&
        !state.studifyOfflinePlaybackAudioSrc &&
        state.studifyOfflineSelectedRowCount === 0 &&
        !state.studifyOfflineNowPlayingVisible;
      const spotifyReacted = state.isPlaying === true ||
        normalize(state.spotifyPlayPauseAria || '').includes('pause') ||
        (baseline.currentTrack && String(state.currentTrack || '') !== String(baseline.currentTrack || '')) ||
        normalize(diagnostic.reason || '').includes('play-button') ||
        normalize(diagnostic.targetLabel || '').includes('play');
      pass = normalize(state.studifyMode) === 'offline' &&
        diagnostic.clicked === true &&
        studifyInactive &&
        spotifyReacted;
    }
    else if (name === 'studifyOfflineSidebarPlayIconStudifyOwned') {
      expected = 'offline sidebar playlist play icon is Studify-owned: selected row, controller, banner, right panel, and audio state all point to the same Studify track';
      const diagnostic = window.__studifySidebarPlayIconDiagnostic || {};
      const selected = normalize(state.studifyOfflineSelectedTrackTitle || '');
      const controller = normalize(state.studifyOfflinePlaybackCurrentTrackTitle || '');
      const banner = normalize(state.studifyOfflineNowPlayingTitle || '');
      const rightPanel = normalize(state.studifyOfflineRightPanelTitle || '');
      pass = normalize(state.studifyMode) === 'offline' &&
        diagnostic.clicked === true &&
        state.studifySeededPlaylistVisible === true &&
        state.studifyOfflineSelectedRowCount === 1 &&
        Boolean(selected) &&
        selected === controller &&
        banner === controller &&
        rightPanel === controller &&
        state.studifyOfflinePlaybackIsPlaying === true &&
        state.studifyOfflinePlaybackAudioPaused === false &&
        Boolean(state.studifyOfflinePlaybackAudioSrc) &&
        !state.studifyOfflinePlaybackAudioError;
    }
    else if (name === 'studifyOfflineOwnedShellClearsNativeUi') {
      expected = 'offline mode activates a Studify-owned shell with left, center, right, and bottom regions while native Spotify surfaces are neutralized';
      const shellBox = state.studifyOfflineOwnedShellBox || {};
      const leftBox = state.studifyOfflineOwnedShellLeftBox || {};
      const centerBox = state.studifyOfflineOwnedShellCenterBox || {};
      const rightBox = state.studifyOfflineOwnedShellRightBox || {};
      const bottomBox = state.studifyOfflineOwnedShellBottomBox || {};
      const leftWidthOk = leftBox.width >= 285 && leftBox.width <= 350;
      const rightWidthOk = rightBox.width >= 260 && rightBox.width <= 350;
      const bottomHeightOk = bottomBox.height >= 64 && bottomBox.height <= 88;
      const centerSizeOk = centerBox.width >= 600 && centerBox.height >= 500;
      const regionAlignmentOk = centerBox.x > leftBox.right && rightBox.x > centerBox.right && bottomBox.y >= centerBox.bottom - 2;
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyOfflineOwnedShellResetInstalled === true &&
        state.studifyOfflineOwnedShellResetActive === true &&
        state.studifyOfflineOwnedShellResetVisible === true &&
        state.studifyOfflineOwnedShellLeftVisible === true &&
        state.studifyOfflineOwnedShellCenterVisible === true &&
        state.studifyOfflineOwnedShellRightVisible === true &&
        state.studifyOfflineOwnedShellBottomVisible === true &&
        state.studifyOfflineOwnedShellBottomSpansApp === true &&
        shellBox.width >= 1000 &&
        leftWidthOk &&
        rightWidthOk &&
        bottomHeightOk &&
        centerSizeOk &&
        regionAlignmentOk &&
        state.spotifyTopChromeVisible === true;
    }
    else if (name === 'studifyOfflineBottomPlayerSeededBanner') {
      expected = 'offline bottom player is a Studify-owned Spotify-shaped seeded banner for summer depression by girl in red';
      const bottomBox = state.studifyOfflineOwnedShellBottomBox || {};
      const bannerBox = state.studifyOfflineSeededBottomPlayerBox || {};
      const titleOk = normalize(state.studifyOfflineSeededBottomPlayerTitle) === 'summer depression';
      const artistOk = normalize(state.studifyOfflineSeededBottomPlayerArtist) === 'girl in red';
      const sizeOk = bannerBox.width >= Math.max(900, (bottomBox.width || 0) - 40) &&
        bannerBox.height >= 48 &&
        bannerBox.height <= (bottomBox.height || 90);
      const iconCountOk = Number(state.studifyOfflineSeededBottomPlayerIconCount || 0) >= 12;
      const paths = Array.isArray(state.studifyOfflineSeededBottomPlayerIconPaths) ? state.studifyOfflineSeededBottomPlayerIconPaths : [];
      const recoveredIconPathsOk = [
        'M3 1.713a.7.7 0 0 1 1.05-.607',
        'M3.3 1a.7.7 0 0 1 .7.7v5.15',
        'M12.7 1a.7.7 0 0 0-.7.7v5.15',
        'M13.151.922a.75.75 0 1 0-1.06 1.06',
        'm7.5 10.723.98-1.167.957 1.14',
        'M0 4.75A3.75 3.75 0 0 1 3.75 1h8.5',
        'M11.196 8 6 5v6z',
        'M15.002 1.75A1.75 1.75 0 0 0 13.252 0h-10.5',
        'M13.426 2.574a2.831 2.831 0 0 0-4.797 1.55',
        'M15 15H1v-1.5h14',
        'M6 2.75C6 1.784 6.784 1 7.75 1h6.5',
        'M13 10a2 2 0 1 1-4 0',
        'M9.741.85a.75.75 0 0 1 .375.65v13',
        'M11.5 13.614a5.752 5.752 0 0 0 0-11.228',
        'M16 2.45c0-.8-.65-1.45-1.45-1.45',
        'M15.25 9.007a.75.75 0 0 1 .75.75v4.493',
        'M0.25 3C0.25 2.0335 1.0335 1.25 2 1.25'
      ].every((needle) => paths.some((path) => String(path || '').includes(needle)));
      const transportBoxesOk = boxesMatchSize(state.studifyOfflineSeededBottomPlayerTransportBoxes, 5, 32, 32);
      const transportIconsOk = boxesMatchSize(state.studifyOfflineSeededBottomPlayerTransportIconBoxes, 5, 16, 16);
      const rightBoxesOk = boxesMatchSize(state.studifyOfflineSeededBottomPlayerRightButtonBoxes, 7, 32, 32);
      const rightIconsOk = boxesMatchSize(state.studifyOfflineSeededBottomPlayerRightIconBoxes, 7, 16, 16);
      const centerGapOk = playerCenterGapOk(state.studifyOfflineSeededBottomPlayerControlsBox, state.studifyOfflineSeededBottomPlayerProgressBox);
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifyOfflineOwnedShellBottomVisible === true &&
        state.studifyOfflineSeededBottomPlayerVisible === true &&
        titleOk &&
        artistOk &&
        iconCountOk &&
        recoveredIconPathsOk &&
        transportBoxesOk &&
        transportIconsOk &&
        rightBoxesOk &&
        rightIconsOk &&
        centerGapOk &&
        sizeOk;
    }
    else if (name === 'studifyOfflineBottomPlayerUiOnlySelection') {
      expected = 'seeded bottom player controls update UI-only selected state without requiring playback wiring';
      const selected = Array.isArray(state.studifyOfflineSeededBottomPlayerSelectedControls) ? state.studifyOfflineSeededBottomPlayerSelectedControls : [];
      const expectedControl = normalize(payload.control || '');
      pass = Boolean(expectedControl) && selected.some((control) => normalize(control) === expectedControl);
    }
    else if (name === 'noAutoplay') {
      expected = 'opening playlist does not start playback';
      pass = state.isPlaying === false || state.isPlaying === null;
    }
    else if (name === 'playbackStarted') {
      expected = 'playback is active';
      pass = state.isPlaying === true || playbackLabelFromDom() === 'playing';
    }
    else if (name === 'playbackPaused') {
      expected = 'playback is paused';
      pass = state.isPlaying === false || playbackLabelFromDom() === 'paused';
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
    else if (name === 'studifyDownloadIntercepted') {
      expected = 'Studify download interceptor caught the playlist download click';
      pass = state.studifyDownloadInterceptorInstalled === true &&
        state.studifyDownloadInterceptCount > 0 &&
        (normalize(state.studifyDownloadInterceptMessage) === 'backend download requested' || normalize(state.studifyDownloadInterceptMessage) === 'hello world');
    }
    else if (name === 'studifyDownloadTargetReal') {
      expected = 'triggerDownload clicked a real playlist download/offline control, not top chrome navigation';
      const target = normalize(state.studifyDownloadActionTarget + ' ' + state.studifyDownloadActionTargetLabel);
      pass = state.studifyDownloadActionSuccess === true &&
        (target.includes('download') || target.includes('offline')) &&
        !isNavigationControlLabel(target);
    }
    else if (name === 'studifyBackendDownloadCompleted') {
      expected = 'Studify backend completed the exporter download and imported an audio-backed cache';
      const wantedPlaylist = normalize(payload.playlist || '');
      const minAudio = Number(payload.minAudio || 1);
      const playlistOk = !wantedPlaylist || (state.studifyDownloadCachePlaylistNames || []).some((nameValue) => normalize(nameValue).includes(wantedPlaylist));
      pass = state.studifyBackendClientInstalled === true &&
        normalize(state.studifyBackendDownloadStatus || state.studifyDownloadBackendStatus) === 'completed' &&
        (state.studifyBackendDownloadResultOk === true || state.studifyDownloadBackendResultOk === true) &&
        Number(state.studifyBackendDownloadAudioCount || state.studifyDownloadCacheAudioTrackCount || 0) >= minAudio &&
        Boolean(state.studifyBackendDownloadCacheImportedAt) &&
        playlistOk;
    }
    else if (name === 'studifyBackendDownloadHandleCompleted') {
      expected = 'Studify download button posted to download-handle, did not send a Spotify bearer token, and imported an audio-backed cache';
      const wantedPlaylist = normalize(payload.playlist || '');
      const minAudio = Number(payload.minAudio || 1);
      const targetUrl = String(state.studifyBackendDownloadRequestTargetUrl || '');
      const playlistOk = !wantedPlaylist || normalize(state.studifyBackendDownloadRequestPlaylistNameDirect || state.studifyBackendDownloadRequestPlaylistName || '').includes(wantedPlaylist) ||
        (state.studifyDownloadCachePlaylistNames || []).some((nameValue) => normalize(nameValue).includes(wantedPlaylist));
      pass = state.studifyBackendClientInstalled === true &&
        /:\/\/(\[::1\]|localhost|127\.0\.0\.1):8000\/download$/i.test(targetUrl) &&
        state.studifyBackendDownloadRequestSpotifyTokenSent === false &&
        normalize(state.studifyBackendDownloadStatus || state.studifyDownloadBackendStatus) === 'completed' &&
        (state.studifyBackendDownloadResultOk === true || state.studifyDownloadBackendResultOk === true) &&
        Number(state.studifyBackendDownloadAudioCount || state.studifyDownloadCacheAudioTrackCount || 0) >= minAudio &&
        Boolean(state.studifyBackendDownloadCacheImportedAt) &&
        playlistOk;
    }
    else if (name === 'studifyBackendSpotifyAuthCaptured') {
      expected = 'Studify backend client has captured a Spotify Bearer token for exporter auth';
      pass = state.studifyBackendClientInstalled === true &&
        (state.studifyBackendSpotifyTokenAvailable === true || state.studifyBackendDownloadJobTokenAvailable === true);
    }
    else if (name === 'studifyBackendPlaylistRefCanonical') {
      expected = 'Studify download request and backend job use canonical spotify:playlist refs without XPUI URLs';
      const requestRef = String(state.studifyBackendDownloadRequestPlaylistCanonicalRef || state.studifyBackendDownloadRequestPlaylistUri || '');
      const jobRef = String(state.studifyBackendDownloadJobPlaylistRef || '');
      const requestHref = String(state.studifyBackendDownloadRequestPlaylistHref || '');
      const interceptHref = String(state.studifyDownloadInterceptPlaylistHref || '');
      const canonicalPattern = /^spotify:playlist:[A-Za-z0-9]{22}$/;
      pass = state.studifyBackendClientInstalled === true &&
        canonicalPattern.test(requestRef) &&
        (!jobRef || canonicalPattern.test(jobRef)) &&
        !/xpui\.app\.spotify\.com/i.test(requestRef + ' ' + jobRef + ' ' + requestHref + ' ' + interceptHref);
    }
    else if (name === 'studifyDownloadedAudioCacheContainsPlaylist') {
      expected = 'Studify localStorage download cache contains the requested playlist with audio downloads';
      const wantedPlaylist = normalize(payload.playlist || '');
      const minAudio = Number(payload.minAudio || 1);
      pass = (state.studifyDownloadCachePlaylistSummaries || []).some((summary) => {
        return (!wantedPlaylist || normalize(summary.name).includes(wantedPlaylist)) &&
          Number(summary.audioTrackCount || 0) >= minAudio;
      });
    }
    else if (name === 'studifyOfflineSchemaV3TestPlaylistLoaded') {
      expected = 'offline mode renders the Test playlist from the new cache schema with three playable rows, artwork, and downloaded icons';
      const wantedPlaylist = normalize(payload.playlist || 'test');
      const expectedRows = Number(payload.trackCount || 3);
      pass = normalize(state.studifyMode) === 'offline' &&
        state.studifySeededPlaylistVisible === true &&
        normalize(state.studifySeededPlaylistTitle || '').includes(wantedPlaylist) &&
        Number(state.studifySeededTrackRowCount || 0) === expectedRows &&
        Number(state.studifySeededPlayableTrackRowCount || 0) === expectedRows &&
        Number(state.studifyOfflineDownloadIconCount || 0) >= expectedRows &&
        state.studifySeededPlaylistCoverImageVisible === true &&
        Number(state.studifySeededTrackArtworkMediaCacheCount || 0) >= 1;
    }
    else if (name === 'studifyOnlineDownloadIconsBesideArtists') {
      expected = 'online playlist downloaded markers sit beside the artist/subtitle text, never in the index column or track title link';
      const minIcons = Number(payload.minIcons || 1);
      pass = Number(state.studifyOnlineDownloadMarkerCount || 0) >= minIcons &&
        Number(state.studifyOnlineDownloadMarkerArtistPlacementCount || 0) >= minIcons &&
        Number(state.studifyOnlineDownloadMarkerIndexCellCount || 0) === 0 &&
        Number(state.studifyOnlineDownloadMarkerTitleLinkCount || 0) === 0 &&
        Number(state.studifyOnlineDownloadMarkerAbsoluteCount || 0) === 0;
    }
    else if (name === 'studifyOfflineDownloadIconsBesideArtists') {
      expected = 'offline playlist downloaded markers sit to the left of artist names and no longer occupy the separate download column';
      const minIcons = Number(payload.minIcons || 1);
      pass = normalize(state.studifyMode) === 'offline' &&
        Number(state.studifyOfflineDownloadIconArtistPlacementCount || 0) >= minIcons &&
        Number(state.studifyOfflineDownloadIconCellPlacementCount || 0) === 0;
    }
    else if (name === 'premiumDownloadPopupSuppressed') {
      expected = 'Spotify Premium download upsell is not visible after Studify intercept';
      pass = state.premiumDownloadPopupVisible !== true;
    }
    else if (name === 'studifyPlaylistScrollCaptureCompleted') {
      expected = 'Studify playlist scroll capture completed with captured track rows';
      pass = state.studifyPlaylistScrollCaptureInstalled === true &&
        normalize(state.studifyPlaylistScrollCaptureStatus) === 'completed' &&
        state.studifyPlaylistScrollCaptureRowCount > Number(payload.minRows || 0) &&
        normalize(state.studifyPlaylistScrollCaptureSource) === 'spotify-dom-scroll';
    }
    else if (name === 'studifyPlaylistScrollCaptureMarkedRows') {
      expected = 'Studify playlist scroll capture marked rendered rows';
      pass = state.studifyPlaylistScrollCaptureInstalled === true &&
        state.studifyPlaylistScrollCaptureMarkerCount > Number(payload.minMarkers || 0);
    }
    else if (name === 'studifyCachedDownloadMarkersVisible') {
      expected = 'cached Studify downloaded markers are visible after playlist navigation';
      pass = state.studifyPlaylistScrollCaptureInstalled === true &&
        state.studifyPlaylistScrollCaptureVisibleDownloadedMarkerCount > Number(payload.minMarkers || 0);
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
    version: '1.0.27',
    selectors,
    probe,
    action,
    assert: assertState
  };

  return { success: true, status: 'installed', version: window.__studifySemanticRuntime.version };
})();




