const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.resolve(process.cwd(), "labs/spotx-lab/helpers/js-helper/studify/nativeLocalFilesPlayback.js"), "utf8");
const playlistUri = "spotify:playlist:BBBBBBBBBBBBBBBBBBBBBB";
const otherPlaylistUri = "spotify:playlist:CCCCCCCCCCCCCCCCCCCCCC";
const trackUri = "spotify:track:AAAAAAAAAAAAAAAAAAAAAA";
const otherTrackUri = "spotify:track:DDDDDDDDDDDDDDDDDDDDDD";
const unavailableTrackUri = "spotify:track:EEEEEEEEEEEEEEEEEEEEEE";
const localUri = "spotify:local:Fixture:Track:studify-test";
const otherLocalUri = "spotify:local:Fixture:Other:studify-test-two";

function selectorParts(selector) {
  return String(selector || "").split(",").map((part) => part.trim()).filter(Boolean);
}

function matchesSimple(node, selector) {
  const value = String(selector || "").trim();
  if (!value || value === "*") return true;
  if (value.includes(">")) return false;
  const attributes = [];
  const attributePattern = /\[([A-Za-z0-9:_-]+)(?:([*^$]?=)['"]([^'"]*)['"](?:\s+(i))?)?\]/g;
  let match;
  while ((match = attributePattern.exec(value))) {
    attributes.push({ name: match[1], operator: match[2] || "", expected: match[3], insensitive: Boolean(match[4]) });
  }
  const remainder = value.replace(attributePattern, "");
  const tag = remainder.match(/^[A-Za-z][A-Za-z0-9-]*/);
  if (tag && node.tagName !== tag[0].toUpperCase()) return false;
  const classes = Array.from(remainder.matchAll(/\.([A-Za-z0-9_-]+)/g), (entry) => entry[1]);
  if (classes.some((className) => !node.classNames.has(className))) return false;
  return attributes.every((attribute) => {
    if (!node.hasAttribute(attribute.name)) return false;
    if (!attribute.operator) return true;
    let actual = String(node.getAttribute(attribute.name));
    let expected = String(attribute.expected);
    if (attribute.insensitive) {
      actual = actual.toLowerCase();
      expected = expected.toLowerCase();
    }
    if (attribute.operator === "=") return actual === expected;
    if (attribute.operator === "*=") return actual.includes(expected);
    if (attribute.operator === "^=") return actual.startsWith(expected);
    if (attribute.operator === "$=") return actual.endsWith(expected);
    return false;
  });
}

class FakeElement {
  constructor(tagName, attributes = {}, className = "", textContent = "") {
    this.tagName = String(tagName || "div").toUpperCase();
    this.attributes = new Map();
    this.attributeWrites = [];
    this.classNames = new Set(String(className || "").split(/\s+/).filter(Boolean));
    this.children = [];
    this.parentNode = null;
    this.ownerDocument = null;
    this.textContent = textContent;
    Object.entries(attributes).forEach(([name, value]) => this.setAttribute(name, value));
  }

  get className() { return Array.from(this.classNames).join(" "); }
  set className(value) { this.classNames = new Set(String(value || "").split(/\s+/).filter(Boolean)); }
  get id() { return this.getAttribute("id") || ""; }
  set id(value) { this.setAttribute("id", value); }

  setAttribute(name, value) {
    this.attributeWrites.push({ name: String(name), value: String(value) });
    this.attributes.set(String(name), String(value));
    if (name === "class") this.className = value;
    if (name === "id" && this.ownerDocument) this.ownerDocument._nodes.set(String(value), this);
  }
  getAttribute(name) { return this.attributes.has(String(name)) ? this.attributes.get(String(name)) : null; }
  hasAttribute(name) { return this.attributes.has(String(name)); }
  removeAttribute(name) { this.attributes.delete(String(name)); }

  appendChild(child) {
    child.parentNode = this;
    child.ownerDocument = this.ownerDocument;
    this.children.push(child);
    if (child.id && child.ownerDocument) child.ownerDocument._nodes.set(child.id, child);
    return child;
  }

  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    if (this.ownerDocument && this.id) this.ownerDocument._nodes.delete(this.id);
    this.parentNode = null;
  }

  contains(candidate) {
    for (let current = candidate; current; current = current.parentNode) {
      if (current === this) return true;
    }
    return false;
  }

  matches(selector) { return selectorParts(selector).some((part) => matchesSimple(this, part)); }

  closest(selector) {
    for (let current = this; current; current = current.parentNode) {
      if (current.matches && current.matches(selector)) return current;
    }
    return null;
  }

  descendants() {
    const result = [];
    this.children.forEach((child) => {
      result.push(child);
      result.push(...child.descendants());
    });
    return result;
  }

  querySelectorAll(selector) {
    const found = [];
    selectorParts(selector).forEach((part) => {
      if (part.includes(">")) {
        const [parentSelector, childSelector] = part.split(">").map((value) => value.trim());
        this.descendants().filter((node) => node.matches(parentSelector)).forEach((parent) => {
          parent.children.filter((child) => childSelector === "*" || child.matches(childSelector)).forEach((child) => found.push(child));
        });
      }
      else {
        this.descendants().filter((node) => node.matches(part)).forEach((node) => found.push(node));
      }
    });
    return Array.from(new Set(found));
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function createDocument() {
  const listeners = new Map();
  const document = {
    _nodes: new Map(),
    createElement(tagName) {
      const node = new FakeElement(tagName);
      node.ownerDocument = document;
      return node;
    },
    getElementById(id) { return document._nodes.get(id) || null; },
    querySelector(selector) { return document.body.matches(selector) ? document.body : document.body.querySelector(selector); },
    querySelectorAll(selector) {
      const result = document.body.querySelectorAll(selector);
      if (document.body.matches(selector)) result.unshift(document.body);
      return result;
    },
    addEventListener(name, handler, options) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push({ handler, capture: options === true || Boolean(options && options.capture) });
    },
    removeEventListener(name, handler) {
      listeners.set(name, (listeners.get(name) || []).filter((record) => record.handler !== handler));
    },
    dispatch(name, target) {
      const event = {
        type: name,
        target,
        defaultPrevented: false,
        propagationStopped: false,
        immediateStopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; },
        stopImmediatePropagation() { this.immediateStopped = true; this.propagationStopped = true; }
      };
      const records = (listeners.get(name) || []).slice().sort((left, right) => Number(right.capture) - Number(left.capture));
      for (const record of records) {
        record.handler(event);
        if (event.immediateStopped) break;
      }
      return event;
    }
  };
  document.head = new FakeElement("head");
  document.body = new FakeElement("body");
  document.head.ownerDocument = document;
  document.body.ownerDocument = document;
  return document;
}

function element(document, tagName, attributes = {}, className = "", textContent = "") {
  const node = new FakeElement(tagName, attributes, className, textContent);
  node.ownerDocument = document;
  return node;
}

function addPlaylistDom(document, tracks) {
  const center = element(document, "div", {}, "main-view-container");
  const root = element(document, "section", { "data-testid": "playlist-page", role: "presentation" }, "playlist-playlist-page");
  const headerWrapper = element(document, "div", {}, "main-playButton-PlayButton");
  const heading = element(document, "h1", {}, "", "Test");
  const headerButton = element(document, "button", {
    "aria-label": "Play Test",
    title: "Play Test",
    "data-encore-id": "buttonPrimary",
    "data-is-icon-only": "true"
  });
  const headerIcon = element(document, "svg");
  headerButton.appendChild(headerIcon);
  headerWrapper.appendChild(heading);
  headerWrapper.appendChild(headerButton);
  root.appendChild(headerWrapper);
  const grid = element(document, "div", { role: "grid", "aria-label": "Test" }, "main-trackList-trackList");
  root.appendChild(grid);

  const rows = tracks.map((track, index) => {
    const row = element(document, "div", {
      "data-testid": "tracklist-row",
      role: "row",
      "aria-rowindex": String(index + 2)
    }, "main-trackList-trackListRow main-trackList-disabled", `${track.title} ${track.artist}`);
    const start = element(document, "div", {}, "main-trackList-rowSectionStart");
    const marker = element(document, "span", {}, "main-trackList-rowMarker");
    const image = element(document, "img", {}, "main-trackList-rowImage");
    const playButton = element(document, "button", {
      "aria-label": `Play ${track.title}`,
      title: `Play ${track.title}`,
      "data-encore-id": "buttonTertiary"
    });
    const playIcon = element(document, "svg");
    playButton.appendChild(playIcon);
    start.appendChild(marker);
    start.appendChild(image);
    start.appendChild(playButton);

    const variable = element(document, "div", {}, "main-trackList-rowSectionVariable");
    const content = element(document, "div", {}, "main-trackList-rowMainContent");
    const title = element(document, "span", {}, "main-trackList-rowMainContentTitle", track.title);
    const artist = element(document, "span", {}, "main-trackList-rowMainContentArtist", track.artist);
    const link = element(document, "a", { href: `/track/${track.uri.split(":").pop()}` }, "", track.title);
    content.appendChild(title);
    content.appendChild(artist);
    content.appendChild(link);
    variable.appendChild(content);

    const end = element(document, "div", {}, "main-trackList-rowSectionEnd");
    const duration = element(document, "span", {}, "main-trackList-duration", "0:12");
    const moreButton = element(document, "button", { "aria-label": `More options for ${track.title}` });
    end.appendChild(duration);
    end.appendChild(moreButton);
    row.appendChild(start);
    row.appendChild(variable);
    row.appendChild(end);
    grid.appendChild(row);
    return { row, marker, title, playButton, playIcon, moreButton, visualNodes: [marker, image, content, duration] };
  });
  center.appendChild(root);
  document.body.appendChild(center);
  return { center, root, grid, heading, headerWrapper, headerButton, headerIcon, rows };
}

function createHarness(options = {}) {
  const addFolderCalls = [];
  const removeFolderCalls = [];
  const indexRequestCalls = [];
  const playCalls = [];
  const pauseCalls = [];
  const resumeCalls = [];
  const setLocalFilesEnabledCalls = [];
  const statusCalls = [];
  const connectPlaybackValidations = [];
  const connectEventValidations = [];
  const connectProgressObservations = [];
  const connectSessionConfirmations = [];
  const connectTransportIntents = [];
  const connectSupersededTransportIntents = [];
  const configuredAudioRoot = options.macPlatform
    ? "/Users/Fixture/Studify/studify-download-cache/audio"
    : "C:\\workspace\\studify-download-cache\\audio";
  const desktopAudioRoot = options.macPlatform
    ? "/Users/Fixture/Desktop/Spotify"
    : "C:\\Users\\Fixture\\Desktop\\Spotify";
  const sourceFolders = options.initialFolderRegistered
    ? (options.multiRoot ? [{ path: desktopAudioRoot }, { path: configuredAudioRoot }] : [{ path: configuredAudioRoot }])
    : [];
  let folderRecycled = false;
  let indexRequested = false;
  let localFilesEnabled = options.localFilesEnabled !== false;
  let modeValue = options.mode || "online";
  let fakeNow = 1000;
  const fixtureFileName = options.retiredFixture
    ? "studify-test-v3-AAAAAAAAAAAAAAAAAAAAAA.wav"
    : "studify-test-AAAAAAAAAAAAAAAAAAAAAA.wav";
  const otherFixtureFileName = options.retiredFixture
    ? "studify-test-v3-DDDDDDDDDDDDDDDDDDDDDD.wav"
    : "studify-test-DDDDDDDDDDDDDDDDDDDDDD.wav";
  const firstRelativePath = options.desktopMedia ? `Chopin/${fixtureFileName}` : `audio/${fixtureFileName}`;
  const separator = options.macPlatform ? "/" : "\\";
  const firstAbsolutePath = options.desktopMedia
    ? `${desktopAudioRoot}${separator}Chopin${separator}${fixtureFileName}`
    : `${configuredAudioRoot}${separator}${fixtureFileName}`;
  const fileUri = (absolutePath) => absolutePath.startsWith("/")
    ? `file://${absolutePath}`
    : `file:///${absolutePath.replace(/\\/g, "/")}`;

  const firstSong = {
    uri: trackUri,
    name: "Fixture Track",
    authors: ["Fixture Artist"],
    album: "Fixture Album",
    image: { local: "artwork/tracks/fixture.jpg", remote: "", candidates: [] },
    lengthMs: 266200,
    music: options.noDownloads ? { status: "metadata" } : {
      status: "audio",
      local: firstRelativePath,
      ...(options.desktopMedia ? { localRoot: options.portableRoot ? "desktop-spotify" : desktopAudioRoot } : {}),
      durationMs: 266200,
      artworkIdentity: "spotify-image:fixture",
      provenance: { type: "legacy-import" }
    }
  };
  const songs = {
    [trackUri]: firstSong,
    [unavailableTrackUri]: {
      uri: unavailableTrackUri,
      name: "Unavailable Track",
      authors: ["Metadata Artist"],
      album: "Metadata Album",
      music: { status: "metadata" }
    }
  };
  const firstTracks = [{ uri: trackUri, position: 1 }];
  if (options.includeUnavailable) firstTracks.push({ uri: unavailableTrackUri, position: 2 });
  if (options.includeSecondDownloaded) firstTracks.push({ uri: otherTrackUri, position: firstTracks.length + 1 });
  const playlists = {
    [playlistUri]: { uri: playlistUri, name: "Test", tracks: firstTracks }
  };
  if (options.includeLikedSongs) {
    playlists["spotify:collection:tracks"] = { uri: "spotify:collection:tracks", kind: "liked-songs", name: "Liked Songs", tracks: firstTracks };
    Object.values(songs).forEach((entry) => {
      entry.playlists = (entry.playlists || []).concat([{ uri: "spotify:collection:tracks", name: "Liked Songs" }]);
    });
  }
  if (options.includeSecondPlaylist || options.includeSecondDownloaded) {
    songs[otherTrackUri] = {
      uri: otherTrackUri,
      name: "Other Fixture",
      authors: ["Other Artist"],
      album: "Other Album",
      music: { status: "audio", local: `audio/${otherFixtureFileName}` }
    };
  }
  if (options.includeSecondPlaylist) {
    playlists[otherPlaylistUri] = {
      uri: otherPlaylistUri,
      name: "Other",
      tracks: options.sharedOverlap
        ? [{ uri: otherTrackUri, position: 1 }, { uri: trackUri, position: 2 }]
        : [{ uri: otherTrackUri, position: 1 }]
    };
  }
  const cache = { schemaVersion: 3, playlists, songs };

  const indexedTracks = [];
  const rawTracks = [];
  if (!options.noDownloads) {
    indexedTracks.push({
      uid: "row-1",
      uri: localUri,
      name: "Indexed Fixture Track",
      title: "Indexed Fixture Track",
      artists: [{ name: "Indexed Artist", type: "artist", uri: "spotify:local:artist" }],
      album: { name: "Indexed Album", type: "album", uri: "spotify:local:album" },
      isPlayable: true
    });
    rawTracks.push({
      rowId: "row-1",
      contentUri: fileUri(firstAbsolutePath),
      metadata: { playable: true, playableLocalTrack: true, locallyPlayable: true },
      addTime: 1721646000
    });
  }
  if (options.includeSecondPlaylist || options.includeSecondDownloaded) {
    indexedTracks.push({ uid: "row-2", uri: otherLocalUri, name: "Other Fixture", isPlayable: true });
    rawTracks.push({
      rowId: "row-2",
      contentUri: options.macPlatform
        ? `file://${configuredAudioRoot}/${otherFixtureFileName}`
        : `file:///C:/workspace/studify-download-cache/audio/${otherFixtureFileName}`,
      metadata: { playable: true, playableLocalTrack: true, locallyPlayable: true },
      addTime: 1721646001
    });
  }

  if (indexedTracks[0] && options.publicPlayable === "missing") delete indexedTracks[0].isPlayable;
  else if (indexedTracks[0] && options.publicPlayable !== undefined) indexedTracks[0].isPlayable = options.publicPlayable;
  if (indexedTracks[0] && options.publicPlayableAlias === true) {
    delete indexedTracks[0].isPlayable;
    indexedTracks[0].playable = true;
  }
  if (rawTracks[0]) {
    if (options.rawPlayable === "missing") delete rawTracks[0].metadata.playable;
    else if (options.rawPlayable !== undefined) rawTracks[0].metadata.playable = options.rawPlayable;
    if (options.playableLocalTrack === "missing") delete rawTracks[0].metadata.playableLocalTrack;
    else if (options.playableLocalTrack !== undefined) rawTracks[0].metadata.playableLocalTrack = options.playableLocalTrack;
    if (options.locallyPlayable === "missing") delete rawTracks[0].metadata.locallyPlayable;
    else if (options.locallyPlayable !== undefined) rawTracks[0].metadata.locallyPlayable = options.locallyPlayable;
    if (options.legacyRootFlags === true) {
      delete rawTracks[0].metadata.playableLocalTrack;
      delete rawTracks[0].metadata.locallyPlayable;
      rawTracks[0].playableLocalTrack = true;
      rawTracks[0].locallyPlayable = true;
    }
  }
  if (options.duplicatePublicIdentity && indexedTracks[0]) {
    indexedTracks.push(Object.assign({}, indexedTracks[0], { uri: "spotify:local:Ambiguous:Duplicate:identity" }));
  }

  const playerListeners = new Map();
  const player = {
    data: {
      item: options.initialPlayerUri ? { uri: options.initialPlayerUri } : null,
      isPaused: options.initialPlayerPlaying === true ? false : true,
      progressMs: 0
    },
    isPlaying() { return this.data.isPaused === false; },
    getProgress() { return this.data.progressMs; },
    addEventListener(name, handler) {
      if (!playerListeners.has(name)) playerListeners.set(name, []);
      playerListeners.get(name).push(handler);
    },
    removeEventListener(name, handler) {
      playerListeners.set(name, (playerListeners.get(name) || []).filter((candidate) => candidate !== handler));
    }
  };
  let asynchronousPlayerState = options.asyncPlayerState
    ? {
        item: player.data.item,
        isPaused: player.data.isPaused,
        isBuffering: false,
        progressMs: player.data.progressMs
      }
    : null;
  function emitPlayer(name) { (playerListeners.get(name) || []).slice().forEach((handler) => handler()); }

  const localFiles = {
    getIsEnabled: async () => localFilesEnabled,
    setIsEnabled: async (enabled) => { setLocalFilesEnabledCalls.push(enabled); localFilesEnabled = enabled === true; },
    getSources: async () => ({ defaultSources: [], folders: sourceFolders.slice() }),
    addFolder: async (folder) => { addFolderCalls.push(folder); sourceFolders.push({ path: folder.path }); },
    removeFolder: async (folder) => {
      removeFolderCalls.push(folder);
      const index = sourceFolders.findIndex((sourceFolder) => sourceFolder.path === folder.path);
      if (index >= 0) sourceFolders.splice(index, 1);
      folderRecycled = true;
    },
    getTracks: async () => {
      const requiredRoot = options.desktopMedia ? desktopAudioRoot : configuredAudioRoot;
      if (!sourceFolders.some((folder) => folder.path === requiredRoot)) return [];
      if (options.requireRecycleForTracks && !folderRecycled) return [];
      if (options.requireIndexRequestForTracks && !indexRequested) return [];
      const tracks = indexedTracks.map((track) => Object.assign({}, track));
      if (options.unplayableUntilRecycle && !folderRecycled) tracks.forEach((track) => { track.isPlayable = false; delete track.playable; });
      return tracks;
    }
  };
  if (!options.withoutPrivateClient) {
    localFiles._client = {
      getTracks: async (request) => {
        assert.equal(JSON.stringify(request), '{"query":{}}');
        const requiredRoot = options.desktopMedia ? desktopAudioRoot : configuredAudioRoot;
        if (!sourceFolders.some((folder) => folder.path === requiredRoot)) return { data: { item: [] } };
        if (options.requireRecycleForTracks && !folderRecycled) return { data: { item: [] } };
        if (options.requireIndexRequestForTracks && !indexRequested) return { data: { item: [] } };
        const tracks = rawTracks.map((track) => Object.assign({}, track, { metadata: Object.assign({}, track.metadata) }));
        if (options.unplayableUntilRecycle && !folderRecycled) tracks.forEach((track) => {
          track.metadata.playable = false;
          track.metadata.playableLocalTrack = false;
          track.metadata.locallyPlayable = false;
        });
        return { data: { item: tracks } };
      },
      ...(!options.withoutIndexTrigger ? {
        notifyDefaultSources: async (request) => {
          assert.equal(JSON.stringify(request), '{}');
          indexRequestCalls.push(request);
          indexRequested = true;
          return {};
        }
      } : {})
    };
  }

  const document = createDocument();
  const domTracks = [
    { uri: trackUri, title: "Fixture Track", artist: "Fixture Artist" },
    ...(options.includeUnavailable ? [{ uri: unavailableTrackUri, title: "Unavailable Track", artist: "Metadata Artist" }] : []),
    ...(options.includeSecondDownloaded ? [{ uri: otherTrackUri, title: "Other Fixture", artist: "Other Artist" }] : [])
  ];
  const dom = options.withDom ? addPlaylistDom(document, domTracks) : null;
  if (dom && options.withNowPlayingView) {
    const nowPlayingView = element(
      document,
      "aside",
      { "data-testid": "now-playing-view" }
    );
    const nowPlayingContent = element(
      document,
      "div",
      {},
      "main-watchFeed-contentWrapper"
    );
    const nowPlayingTitle = element(
      document,
      "h1",
      {},
      "",
      "Local Files"
    );
    nowPlayingContent.appendChild(nowPlayingTitle);
    nowPlayingView.appendChild(nowPlayingContent);
    document.body.appendChild(nowPlayingView);
    Object.assign(dom, {
      nowPlayingView,
      nowPlayingContent,
      nowPlayingTitle
    });
  }
  if (dom && options.currentSpotifyWrapper) {
    dom.rows.forEach(({ row }) => {
      row.classNames.delete("main-trackList-disabled");
      row.classNames.add("generated-current-wrapper");
    });
  }
  const globalListeners = new Map();
  const initialPath = options.collectionRoute ? "/collection/tracks" : `/playlist/${playlistUri.split(":").pop()}`;
  const history = { location: { pathname: initialPath } };
  const FakeDate = class extends Date { static now() { return fakeNow; } };
  const mutationObservers = [];
  class FakeMutationObserver {
    constructor(handler) {
      this.handler = handler;
      this.root = null;
      this.connected = false;
      mutationObservers.push(this);
    }
    observe(root) {
      this.root = root;
      this.connected = true;
    }
    disconnect() {
      this.connected = false;
    }
  }
  const window = {
    document,
    Date: FakeDate,
    location: { href: `https://xpui.app.spotify.com${initialPath}`, pathname: initialPath },
    localStorage: { getItem() { return JSON.stringify(cache); } },
    __studifyEmbeddedFixture: {
      studifyRuntimeConfig: {
        platform: options.macPlatform ? "macos" : "windows",
        downloadCacheRoot: options.macPlatform ? "/Users/Fixture/Studify/studify-download-cache" : "C:\\workspace\\studify-download-cache",
        downloadAudioRoot: configuredAudioRoot,
        downloadCacheBaseUrl: "http://127.0.0.1:43879/media-cache",
        ...(options.multiRoot ? {
          localMediaRoot: desktopAudioRoot,
          localFilesRoots: [desktopAudioRoot, configuredAudioRoot]
        } : {})
      }
    },
    __studifyBackendClient: { getDownloadCache() { return cache; } },
    __studifyModeStore: { get() { return modeValue; } },
    __studifyBridge: { setStatus(message) { statusCalls.push(message); } },
    ...(!options.withoutConnectOwnership ? {
      __studifyNativeConnectOwnership: {
        beginLocalTransportIntent(request) {
          const ticket = {
            generation: connectTransportIntents.length + 1,
            key: JSON.stringify([
              request && request.contextUri || "",
              request && request.expectedLocalUri || "",
              request && request.sourcePlaylistUri || "",
              request && request.sourceTrackUri || "",
              request && request.queueFingerprint || ""
            ])
          };
          connectTransportIntents.push({
            request,
            ticket
          });
          return ticket;
        },
        supersedeLocalTransportIntent(ticket) {
          connectSupersededTransportIntents.push(ticket);
          return true;
        },
        async validatePlaybackState(request) {
          connectPlaybackValidations.push(request);
          return options.connectPlaybackValidation || { ok: true, mayPauseAccountItem: true };
        },
        async validatePlayerEvent(request) {
          connectEventValidations.push(
            request || null
          );
          if (typeof options.connectEventValidation === "function") {
            return options.connectEventValidation(request);
          }
          return options.connectEventValidation || { ok: true, ignored: false };
        },
        observeLocalPlaybackProgress(request) {
          connectProgressObservations.push(request || null);
          return {
            ok: true,
            observed: true,
            armed: false
          };
        },
        async confirmLocalPlaybackSession(request) {
          connectSessionConfirmations.push(request);
          return options.connectSessionConfirmation || { ok: true };
        }
      }
    } : {}),
    Spicetify: {
      Platform: {
        LocalFilesAPI: localFiles,
        PlayerAPI: {
          ...(options.asyncPlayerState ? {
            async getState() {
              return {
                ...asynchronousPlayerState,
                item: asynchronousPlayerState &&
                  asynchronousPlayerState.item
                  ? { ...asynchronousPlayerState.item }
                  : null
              };
            }
          } : {}),
          async play(...args) {
            playCalls.push(args);
            const selected = args[0].pages[0].items.find((item) => item.uri === args[2].skipTo.uri);
            player.data.item = selected;
            player.data.context = {
              uri: args[0].uri,
              metadata: { ...(args[0].metadata || {}) }
            };
            player.data.isPaused = false;
            player.data.progressMs = 0;
            if (asynchronousPlayerState) {
              asynchronousPlayerState = {
                ...asynchronousPlayerState,
                item: selected,
                context: {
                  uri: args[0].uri,
                  metadata: { ...(args[0].metadata || {}) }
                },
                isPaused: false,
                isBuffering: false,
                progressMs: 0
              };
            }
            emitPlayer("songchange");
          },
          async pause(...args) {
            pauseCalls.push(args);
            player.data.isPaused = true;
            if (asynchronousPlayerState) {
              asynchronousPlayerState = {
                ...asynchronousPlayerState,
                isPaused: true
              };
            }
            emitPlayer("onplaypause");
          },
          async resume(...args) {
            resumeCalls.push(args);
            player.data.isPaused = false;
            if (asynchronousPlayerState) {
              asynchronousPlayerState = {
                ...asynchronousPlayerState,
                isPaused: false
              };
            }
            emitPlayer("onplaypause");
          }
        },
        History: history
      },
      Player: player
    },
    getComputedStyle(node) {
      const row = node.closest && node.closest("[data-testid='tracklist-row']");
      const playable = row && row.getAttribute("data-studify-native-local-playable") === "true";
      const section = node.parentNode;
      const currentSpotifyDimmedDescendant = Boolean(
        options.currentSpotifyWrapper &&
        section && section.classNames &&
        Array.from(section.classNames).some((name) =>
          name.startsWith("main-trackList-rowSection")
        )
      );
      const style = document.getElementById("studify-native-local-files-style");
      const directMacOpacityRule = Boolean(
        style && style.textContent.includes(
          "[data-studify-native-local-row='true'][data-studify-native-local-playable='true'] .main-trackList-rowSectionStart>"
        )
      );
      const playableOpaque = playable && (
        !currentSpotifyDimmedDescendant || directMacOpacityRule
      );
      const active = row && (row.getAttribute("data-studify-native-local-playing") === "true" || row.getAttribute("data-studify-native-local-paused") === "true");
      const accentTarget = node.classNames && (node.classNames.has("main-trackList-rowMarker") || node.classNames.has("main-trackList-rowMainContentTitle"));
      return { opacity: playableOpaque ? "1" : row ? "0.4" : "1", color: active && accentTarget ? "rgb(30, 215, 96)" : "rgb(255, 255, 255)" };
    },
    addEventListener(name, handler) {
      if (!globalListeners.has(name)) globalListeners.set(name, []);
      globalListeners.get(name).push(handler);
    },
    removeEventListener(name, handler) {
      globalListeners.set(name, (globalListeners.get(name) || []).filter((candidate) => candidate !== handler));
    },
    setTimeout(handler, delay) {
      const requested = Number(delay || 0);
      const effective = options.preserveTimerDelays
        ? requested
        : options.throttleRenderFrames && requested === 32
          ? 1000
          : Math.min(requested, 10);
      return setTimeout(handler, effective);
    },
    clearTimeout,
    Promise,
    Map,
    Set,
    MutationObserver: FakeMutationObserver,
    URL,
    console
  };
  window.window = window;
  const context = vm.createContext(window);
  new vm.Script(source, { filename: "nativeLocalFilesPlayback.js" }).runInContext(context);
  return {
    window,
    document,
    dom,
    addFolderCalls,
    removeFolderCalls,
    indexRequestCalls,
    playCalls,
    pauseCalls,
    resumeCalls,
    setLocalFilesEnabledCalls,
    statusCalls,
    connectPlaybackValidations,
    connectEventValidations,
    connectProgressObservations,
    connectSessionConfirmations,
    connectTransportIntents,
    connectSupersededTransportIntents,
    setPublicPlayable(value) {
      if (!indexedTracks[0]) return;
      delete indexedTracks[0].playable;
      if (value === "missing") delete indexedTracks[0].isPlayable;
      else indexedTracks[0].isPlayable = value;
    },
    setRawPlayability(flags = {}) {
      if (!rawTracks[0]) return;
      rawTracks[0].metadata = rawTracks[0].metadata || {};
      for (const [name, value] of Object.entries(flags)) {
        if (name === "rawPlayable") {
          if (value === "missing") delete rawTracks[0].metadata.playable;
          else rawTracks[0].metadata.playable = value;
        }
        else if (value === "missing") delete rawTracks[0].metadata[name];
        else rawTracks[0].metadata[name] = value;
      }
    },
    presentationWriteCount() {
      if (!dom) return 0;
      const names = new Set([
        "aria-label",
        "title",
        "data-studify-native-local-control-state",
        "data-studify-native-local-playing",
        "data-studify-native-local-paused"
      ]);
      return [dom.headerButton, ...dom.rows.flatMap((row) => [row.row, row.playButton])]
        .reduce((count, node) => count + node.attributeWrites.filter((write) => names.has(write.name)).length, 0);
    },
    emitPlayer,
    setAsyncPlayerState(next) {
      asynchronousPlayerState = {
        ...(asynchronousPlayerState || {}),
        ...(next || {})
      };
    },
    advance(milliseconds = 401) { fakeNow += milliseconds; },
    setProgress(milliseconds) { player.data.progressMs = milliseconds; },
    setMode(next) { modeValue = next; },
    dispatchGlobal(name, detail) { (globalListeners.get(name) || []).slice().forEach((handler) => handler({ detail })); },
    emitMutations(records) {
      mutationObservers.filter((observer) => observer.connected).forEach((observer) => observer.handler(records || []));
    },
    navigate(uri) {
      const id = uri.split(":").pop();
      history.location.pathname = `/playlist/${id}`;
      window.location.pathname = `/playlist/${id}`;
      window.location.href = `https://xpui.app.spotify.com/playlist/${id}`;
    }
  };
}

function flush() { return new Promise((resolve) => setImmediate(resolve)); }

async function waitForPresentation(harness, minimumCount, timeoutMs = 500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (harness.window.__studifyNativeLocalFiles.getState().presentationApplyCount >= minimumCount) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`presentationApplyCount did not reach ${minimumCount}`);
}

test("maps canonical schema-v3 audio to Spotify Local Files without changing Local Files settings", async () => {
  const harness = createHarness();
  const result = await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  assert.equal(result.status, "ready");
  assert.equal(result.folderRegistered, true);
  assert.equal(result.indexedCount, 1);
  assert.equal(result.mappedCount, 1);
  assert.equal(harness.addFolderCalls.length, 1);
  assert.match(harness.addFolderCalls[0].path, /studify-download-cache\\audio$/i);
  const playlist = harness.window.__studifyNativeLocalFiles.getPlaylistState(playlistUri);
  assert.equal(playlist.mappedCount, 1);
  assert.equal(playlist.tracks[0].sourceUri, trackUri);
  assert.equal(playlist.tracks[0].localUri, localUri);
  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.validatedMappingCount, 1);
  assert.equal(state.validatedMappings.length, 1);
  assert.equal(state.validatedMappings[0].sourceUri, trackUri);
  assert.equal(state.validatedMappings[0].normalizedPath, "c:\\workspace\\studify-download-cache\\audio\\studify-test-aaaaaaaaaaaaaaaaaaaaaa.wav");
  assert.equal(state.validatedMappings[0].uid, "row-1");
  assert.equal(state.validatedMappings[0].rowId, "row-1");
  assert.equal(state.validatedMappings[0].identity, "row-1");
  assert.equal(state.validatedMappings[0].localUri, localUri);
  assert.equal(state.validatedMappings[0].publicPlayable, true);
  assert.equal(state.validatedMappings[0].rawPlayable, true);
  assert.equal(state.validatedMappings[0].playableLocalTrack, true);
  assert.equal(state.validatedMappings[0].locallyPlayable, true);
  assert.equal(state.validatedMappings[0].rawAddTime, 1721646000);
});

test("registers configured and schema-declared roots and maps an exact Desktop relative path", async () => {
  const harness = createHarness({ desktopMedia: true, multiRoot: true });
  const state = await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  const playlist = harness.window.__studifyNativeLocalFiles.getPlaylistState(playlistUri);

  assert.equal(state.status, "ready");
  assert.equal(state.folderRegistered, true);
  assert.deepEqual(
    Array.from(state.folderPaths, (entry) => entry.toLowerCase()),
    ["c:\\users\\fixture\\desktop\\spotify", "c:\\workspace\\studify-download-cache\\audio"]
  );
  assert.equal(harness.addFolderCalls.length, 2);
  assert.equal(playlist.tracks[0].playable, true);
  assert.equal(playlist.tracks[0].localRoot, "C:\\Users\\Fixture\\Desktop\\Spotify");
  assert.equal(playlist.tracks[0].relativePath, "Chopin/studify-test-AAAAAAAAAAAAAAAAAAAAAA.wav");
  assert.equal(playlist.tracks[0].path, "c:\\users\\fixture\\desktop\\spotify\\chopin\\studify-test-aaaaaaaaaaaaaaaaaaaaaa.wav");
  assert.equal(state.validatedMappings[0].localRoot, "C:\\Users\\Fixture\\Desktop\\Spotify");
  assert.equal(state.validatedMappings[0].durationMs, 266200);
  assert.equal(state.validatedMappings[0].artworkIdentity, "spotify-image:fixture");
});

test("preserves case and maps a portable schema root to an exact macOS Local Files path", async () => {
  const harness = createHarness({ desktopMedia: true, multiRoot: true, macPlatform: true, portableRoot: true });
  const state = await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  const playlist = harness.window.__studifyNativeLocalFiles.getPlaylistState(playlistUri);

  assert.equal(state.status, "ready");
  assert.deepEqual(Array.from(state.folderPaths), [
    "/Users/Fixture/Desktop/Spotify",
    "/Users/Fixture/Studify/studify-download-cache/audio"
  ]);
  assert.equal(playlist.tracks[0].playable, true);
  assert.equal(playlist.tracks[0].localRoot, "/Users/Fixture/Desktop/Spotify");
  assert.equal(playlist.tracks[0].path, "/Users/Fixture/Desktop/Spotify/Chopin/studify-test-AAAAAAAAAAAAAAAAAAAAAA.wav");
  assert.equal(state.validatedMappings[0].normalizedPath, playlist.tracks[0].path);
});

test("fails closed when the public Local Files UID join is ambiguous", async () => {
  const harness = createHarness({ duplicatePublicIdentity: true });
  const state = await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  assert.equal(state.status, "ready");
  assert.equal(state.mappedCount, 0);
  assert.equal(state.validatedMappingCount, 0);
  assert.equal(harness.window.__studifyNativeLocalFiles.getPlaylistState(playlistUri).tracks[0].playable, false);
});

test("builds the Local Files queue from downloaded schema rows in canonical order only", async () => {
  const harness = createHarness({ includeUnavailable: true, includeSecondDownloaded: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  const playlist = harness.window.__studifyNativeLocalFiles.getPlaylistState(playlistUri);

  assert.deepEqual(playlist.tracks.map((track) => [track.sourceUri, track.playable]), [
    [trackUri, true],
    [unavailableTrackUri, false],
    [otherTrackUri, true]
  ]);
  assert.deepEqual(playlist.queueItems.map((item) => item.uri), [localUri, otherLocalUri]);
  await harness.window.__studifyNativeLocalFiles.activatePlaylist(playlistUri);
  assert.equal(harness.playCalls.length, 1);
  assert.deepEqual(harness.window.__studifyNativeLocalFiles.getState().queueSourceUris, [trackUri, otherTrackUri]);
});

test("macOS confirms the exact authorized Local Files queue and source playlist context", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    macPlatform: true,
    includeSecondDownloaded: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  await harness.window.__studifyNativeLocalFiles.activateTrack(trackUri);
  await flush();

  assert.equal(harness.connectTransportIntents.length, 1);
  assert.equal(harness.connectSessionConfirmations.length, 1);
  assert.deepEqual(
    harness.connectPlaybackValidations[0].transportIntent,
    harness.connectTransportIntents[0].ticket
  );
  assert.deepEqual(
    harness.connectSessionConfirmations[0].transportIntent,
    harness.connectTransportIntents[0].ticket
  );
  assert.equal(
    harness.connectSupersededTransportIntents.length,
    0
  );
  assert.deepEqual(
    Array.from(harness.connectSessionConfirmations[0].allowedLocalUris),
    [localUri, otherLocalUri]
  );
  assert.equal(
    harness.connectSessionConfirmations[0].queueFingerprint,
    `${playlistUri}|${trackUri}|${otherTrackUri}`
  );
  assert.deepEqual(
    Array.from(harness.connectPlaybackValidations[0].allowedLocalUris),
    [localUri, otherLocalUri]
  );
  assert.equal(
    harness.connectPlaybackValidations[0].queueFingerprint,
    `${playlistUri}|${trackUri}|${otherTrackUri}`
  );
  assert.equal(harness.playCalls[0][0].uri, "spotify:internal:local-files");
  assert.equal(
    Object.prototype.hasOwnProperty.call(harness.playCalls[0][0], "url"),
    false,
    "page-backed Local Files contexts must not be routed through Spotify's generic context player"
  );
  assert.deepEqual(
    { ...harness.playCalls[0][0].metadata },
    {
      context_description: "Test",
      source_playlist_uri: playlistUri,
      source_playlist_kind: "playlist"
    }
  );
});

test("rejects retired deterministic v3 fixture paths even when Spotify has indexed them", async () => {
  const harness = createHarness({ retiredFixture: true });
  const result = await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  const playlist = harness.window.__studifyNativeLocalFiles.getPlaylistState(playlistUri);

  assert.equal(result.status, "ready");
  assert.equal(playlist.mappedCount, 0);
  assert.equal(playlist.queueItems.length, 0);
  assert.equal(playlist.tracks[0].playable, false);
  assert.equal(playlist.tracks[0].reason, "metadata-only");
});

test("maps the native Liked Songs route through spotify:collection:tracks", async () => {
  const harness = createHarness({ includeLikedSongs: true, collectionRoute: true, withDom: true, mode: "offline" });
  const state = await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  const liked = harness.window.__studifyNativeLocalFiles.getPlaylistState("spotify:collection:tracks");
  assert.equal(liked.kind, "liked-songs");
  assert.equal(liked.mappedCount, 1);
  assert.equal(state.currentPlaylistUri, "spotify:collection:tracks");
  assert.equal(state.currentPlaylistKind, "liked-songs");
  assert.equal(state.currentTrackCount, 1);
  assert.equal(state.nativeRoutePrepared, true);
});

test("fails closed without changing the Spotify Local Files setting", async () => {
  const harness = createHarness({ localFilesEnabled: false });
  const state = await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  assert.equal(state.status, "failed");
  assert.equal(state.localFilesEnabled, false);
  assert.equal(state.localFilesEnabledByStudify, false);
  assert.equal(state.lastFailureReason, "spotify-local-files-disabled");
  assert.deepEqual(harness.setLocalFilesEnabledCalls, []);
});

test("requires explicit public and target-build raw playability flags", async (t) => {
  const cases = [
    ["missing public flag", { publicPlayable: "missing" }],
    ["false public flag", { publicPlayable: false }],
    ["missing metadata.playable", { rawPlayable: "missing" }],
    ["false metadata.playable", { rawPlayable: false }],
    ["string metadata.playable", { rawPlayable: "true" }],
    ["missing playableLocalTrack", { playableLocalTrack: "missing" }],
    ["false playableLocalTrack", { playableLocalTrack: false }],
    ["string playableLocalTrack", { playableLocalTrack: "true" }],
    ["missing locallyPlayable", { locallyPlayable: "missing" }],
    ["false locallyPlayable", { locallyPlayable: false }],
    ["string locallyPlayable", { locallyPlayable: "true" }],
    ["legacy root-level raw flags", { legacyRootFlags: true }]
  ];
  for (const [name, options] of cases) {
    await t.test(name, async () => {
      const harness = createHarness(options);
      const state = await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
      assert.equal(state.mappedCount, 0);
      assert.equal(state.validatedMappingCount, 0);
      assert.equal(Array.isArray(state.validatedMappings), true);
      assert.equal(state.validatedMappings.length, 0);
    });
  }

  await t.test("accepts the public playable alias", async () => {
    const harness = createHarness({ publicPlayableAlias: true });
    const state = await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
    assert.equal(state.validatedMappingCount, 1);
  });
});

test("rejects a last-moment stale raw record before submitting PlayerAPI.play", async () => {
  const harness = createHarness();
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  harness.setRawPlayability({ locallyPlayable: false });
  await assert.rejects(harness.window.__studifyNativeLocalFiles.play(trackUri), /downloaded-track-not-mapped/);
  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(harness.playCalls.length, 0);
  assert.equal(state.playRequestCount, 0);
  assert.equal(state.validatedMappingCount, 0);
  assert.equal(state.mappingInvalidatedCount, 1);
  assert.equal(state.presentationAppliedAt, 0);
  assert.equal(state.presentationSuspended, false);
});

test("uses the exact native PlayerAPI local-files context and suppresses duplicate start aliases", async () => {
  const harness = createHarness();
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  const first = await harness.window.__studifyNativeLocalFiles.play(trackUri);
  const duplicate = await harness.window.__studifyNativeLocalFiles.play(trackUri);
  assert.equal(first.ok, true);
  assert.equal(duplicate.duplicateSuppressed, true);
  assert.equal(harness.playCalls.length, 1);
  assert.equal(harness.playCalls[0][0].uri, "spotify:internal:local-files");
  assert.equal(harness.playCalls[0][0].pages[0].items.length, 1);
  assert.equal(harness.playCalls[0][0].pages[0].items[0].name, "Fixture Track");
  assert.equal(harness.playCalls[0][0].pages[0].items[0].title, "Fixture Track");
  assert.equal(harness.playCalls[0][0].pages[0].items[0].artists[0].name, "Fixture Artist");
  assert.equal(harness.playCalls[0][0].pages[0].items[0].artists[0].uri, "spotify:local:artist");
  assert.equal(harness.playCalls[0][0].pages[0].items[0].album.name, "Fixture Album");
  assert.equal(harness.playCalls[0][0].pages[0].items[0].album.uri, "spotify:local:album");
  assert.equal(harness.playCalls[0][0].pages[0].items[0].durationMs, 266200);
  assert.equal(harness.playCalls[0][0].pages[0].items[0].imageUrl, "http://127.0.0.1:43879/media-cache/artwork/tracks/fixture.jpg");
  assert.equal(harness.playCalls[0][0].pages[0].items[0].provider, null);
  assert.equal(harness.playCalls[0][0].pages[0].items[0].__studifySourceTrackUri, undefined);
  assert.equal(harness.playCalls[0][1].featureIdentifier, "local_files");
  assert.equal(harness.playCalls[0][2].skipTo.uri, localUri);
  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.playRequestCount, 1);
  assert.equal(state.duplicateSuppressedCount, 1);
  assert.equal(state.activeSourceTrackUri, trackUri);
  assert.equal(state.activeLocalPath, "c:\\workspace\\studify-download-cache\\audio\\studify-test-aaaaaaaaaaaaaaaaaaaaaa.wav");
  assert.equal(state.activeSourceTitle, "Fixture Track");
  assert.deepEqual(Array.from(state.activeSourceArtists), ["Fixture Artist"]);
  assert.equal(state.activeSourceAlbum, "Fixture Album");
  assert.equal(state.activeDurationMs, 266200);
  assert.equal(state.activeArtworkIdentity, "spotify-image:fixture");
  assert.equal(state.activeArtworkUrl, "http://127.0.0.1:43879/media-cache/artwork/tracks/fixture.jpg");
});

test("pauses one active remote item before the single Local Files queue start", async () => {
  const remoteUri = "spotify:track:FFFFFFFFFFFFFFFFFFFFFF";
  const harness = createHarness({ initialPlayerUri: remoteUri, initialPlayerPlaying: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  const result = await harness.window.__studifyNativeLocalFiles.activatePlaylist(playlistUri);
  assert.equal(result.ok, true);
  assert.equal(harness.pauseCalls.length, 1);
  assert.equal(harness.playCalls.length, 1);
  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.remotePreflightPauseCount, 1);
  assert.equal(state.pauseRequestCount, 0);
  assert.equal(state.playRequestCount, 1);
});

test("does not issue a compatibility pause when the prior remote item is already paused", async () => {
  const harness = createHarness({ initialPlayerUri: "spotify:track:FFFFFFFFFFFFFFFFFFFFFF" });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  await harness.window.__studifyNativeLocalFiles.activatePlaylist(playlistUri);
  assert.equal(harness.pauseCalls.length, 0);
  assert.equal(harness.playCalls.length, 1);
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().remotePreflightPauseCount, 0);
});

test("skips compatibility pause when Spotify reports playing without a current item", async () => {
  const harness = createHarness({ initialPlayerPlaying: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  const result = await harness.window.__studifyNativeLocalFiles.activatePlaylist(playlistUri);
  assert.equal(result.ok, true);
  assert.equal(harness.pauseCalls.length, 0);
  assert.equal(harness.playCalls.length, 1);
  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.playRequestCount, 1);
  assert.equal(state.remotePreflightPauseCount, 0);
  assert.equal(state.lastActivationFailureReason, "");
});

test("captures the strict playlist header control and toggles native pause and resume without replay", async () => {
  const harness = createHarness({ mode: "offline", withDom: true, includeUnavailable: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  let remoteFallthrough = 0;
  harness.document.addEventListener("click", () => { remoteFallthrough += 1; });

  const startEvent = harness.document.dispatch("click", harness.dom.headerIcon);
  await waitForPresentation(harness, 1);
  assert.equal(startEvent.defaultPrevented, true);
  assert.equal(remoteFallthrough, 0);
  assert.equal(harness.playCalls.length, 1);
  assert.equal(harness.playCalls[0][2].skipTo.uri, localUri);
  assert.equal(harness.dom.headerButton.getAttribute("aria-label"), "Pause Test");

  harness.advance();
  harness.document.dispatch("click", harness.dom.headerButton);
  await waitForPresentation(harness, 2);
  assert.equal(harness.pauseCalls.length, 1);
  assert.equal(harness.playCalls.length, 1);
  assert.equal(harness.pauseCalls[0].length, 0);
  assert.equal(harness.dom.headerButton.getAttribute("aria-label"), "Play Test");

  harness.advance();
  harness.document.dispatch("click", harness.dom.headerButton);
  await waitForPresentation(harness, 3);
  assert.equal(harness.resumeCalls.length, 1);
  assert.equal(harness.playCalls.length, 1);
  assert.equal(harness.resumeCalls[0].length, 0);
  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.activePlaylistUri, playlistUri);
  assert.equal(state.lastActivationSurface, "playlist-header");
  assert.equal(state.lastTransportAction, "resume");
  assert.equal(state.routeBeforeActivation, state.routeAfterActivation);
});

test("rapid playlist-header Pause then Play invokes pause and resume once each", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeUnavailable: true,
    macPlatform: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  harness.document.dispatch("click", harness.dom.headerButton);
  await waitForPresentation(harness, 1);
  const before = harness.window.__studifyNativeLocalFiles.getState()
    .duplicateSuppressedCount;

  harness.document.dispatch("click", harness.dom.headerButton);
  await waitForPresentation(harness, 2);
  harness.document.dispatch("click", harness.dom.headerButton);
  await waitForPresentation(harness, 3);

  assert.equal(harness.pauseCalls.length, 1);
  assert.equal(harness.resumeCalls.length, 1);
  assert.equal(harness.playCalls.length, 1);
  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.duplicateSuppressedCount, before);
  assert.equal(state.lastTransportAction, "resume");
  assert.equal(
    harness.dom.headerButton.getAttribute("aria-label"),
    "Pause Test"
  );
});

test("playlist-header duplicate events for one intended action remain suppressed", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeUnavailable: true,
    macPlatform: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  harness.document.dispatch("click", harness.dom.headerButton);
  await waitForPresentation(harness, 1);
  const before = harness.window.__studifyNativeLocalFiles.getState()
    .duplicateSuppressedCount;

  harness.document.dispatch("click", harness.dom.headerButton);
  harness.document.dispatch("click", harness.dom.headerButton);
  await waitForPresentation(harness, 2);
  assert.equal(harness.pauseCalls.length, 1);
  assert.equal(harness.resumeCalls.length, 0);

  harness.document.dispatch("click", harness.dom.headerButton);
  harness.document.dispatch("click", harness.dom.headerButton);
  await waitForPresentation(harness, 3);

  assert.equal(harness.pauseCalls.length, 1);
  assert.equal(harness.resumeCalls.length, 1);
  assert.equal(harness.playCalls.length, 1);
  assert.equal(
    harness.window.__studifyNativeLocalFiles.getState()
      .duplicateSuppressedCount,
    before + 2
  );
});

test("header starts the first canonical download and a later row starts the exact second schema file", async () => {
  const harness = createHarness({ mode: "offline", withDom: true, includeUnavailable: true, includeSecondDownloaded: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });

  harness.document.dispatch("click", harness.dom.headerButton);
  await waitForPresentation(harness, 1);
  assert.equal(harness.playCalls.length, 1);
  assert.equal(harness.playCalls[0][2].skipTo.uri, localUri);
  assert.deepEqual(Array.from(harness.playCalls[0][0].pages[0].items, (item) => item.uri), [localUri, otherLocalUri]);

  harness.advance();
  harness.document.dispatch("click", harness.dom.rows[2].playButton);
  await waitForPresentation(harness, 2);
  assert.equal(harness.playCalls.length, 2);
  assert.equal(harness.playCalls[1][2].skipTo.uri, otherLocalUri);
  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.activeSourceTrackUri, otherTrackUri);
  assert.equal(state.activeLocalPath, "c:\\workspace\\studify-download-cache\\audio\\studify-test-dddddddddddddddddddddd.wav");
  assert.equal(state.activeSourceTitle, "Other Fixture");
  assert.equal(state.lastActivationSurface, "row");
  assert.equal(state.routeBeforeActivation, state.routeAfterActivation);
});

test("playlist activation replaces another adapter-owned local context with the mounted playlist", async () => {
  const harness = createHarness({ includeSecondPlaylist: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  await harness.window.__studifyNativeLocalFiles.activatePlaylist(otherPlaylistUri);
  assert.equal(harness.playCalls[0][2].skipTo.uri, otherLocalUri);
  harness.advance();
  await harness.window.__studifyNativeLocalFiles.activatePlaylist(playlistUri);
  assert.equal(harness.playCalls.length, 2);
  assert.equal(harness.playCalls[1][2].skipTo.uri, localUri);
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().activePlaylistUri, playlistUri);
});

test("restarts one shared local item in the target playlist context and replaces the queue", async () => {
  const harness = createHarness({ includeSecondPlaylist: true, sharedOverlap: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });

  await harness.window.__studifyNativeLocalFiles.activateTrack(trackUri);
  harness.setProgress(64000);
  harness.advance();
  harness.navigate(otherPlaylistUri);
  await harness.window.__studifyNativeLocalFiles.activateTrack(trackUri);

  assert.equal(harness.playCalls.length, 2);
  assert.equal(harness.playCalls[0][2].skipTo.uri, localUri);
  assert.equal(harness.playCalls[1][2].skipTo.uri, localUri);
  assert.deepEqual(
    Array.from(harness.playCalls[1][0].pages[0].items, (item) => item.uri),
    [otherLocalUri, localUri]
  );
  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.previousActivePlaylistUri, playlistUri);
  assert.equal(state.activePlaylistUri, otherPlaylistUri);
  assert.equal(state.activeSourceTrackUri, trackUri);
  assert.equal(state.activeLocalUri, localUri);
  assert.equal(state.contextSwitchCount, 1);
  assert.equal(state.lastContextSwitchFrom, playlistUri);
  assert.equal(state.lastContextSwitchTo, otherPlaylistUri);
  assert.deepEqual(Array.from(state.previousQueueSourceUris), [trackUri]);
  assert.deepEqual(Array.from(state.lastQueueSourceUris), [otherTrackUri, trackUri]);
  assert.match(state.previousQueueFingerprint, new RegExp(`^${playlistUri.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\|`));
  assert.match(state.activeQueueFingerprint, new RegExp(`^${otherPlaylistUri.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\|`));
  assert.equal(state.selectedQueuePosition, 2);
  assert.equal(state.targetPredecessorSourceUri, otherTrackUri);
  assert.equal(state.restartPositionMs, 0);
});

test("row gesture deduplication includes the mounted playlist identity for a shared track", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondPlaylist: true,
    sharedOverlap: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });

  harness.document.dispatch("click", harness.dom.rows[0].playButton);
  await waitForPresentation(harness, 1);
  harness.navigate(otherPlaylistUri);
  harness.document.dispatch("click", harness.dom.rows[0].playButton);
  await waitForPresentation(harness, 2);

  assert.equal(harness.playCalls.length, 2);
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().duplicateSuppressedCount, 0);
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().activePlaylistUri, otherPlaylistUri);
});

test("playlist header fails closed when the mounted playlist has no mapped downloads", async () => {
  const harness = createHarness({ mode: "offline", withDom: true, noDownloads: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  let remoteFallthrough = 0;
  harness.document.addEventListener("click", () => { remoteFallthrough += 1; });
  const event = harness.document.dispatch("click", harness.dom.headerButton);
  await flush();
  assert.equal(event.defaultPrevented, true);
  assert.equal(remoteFallthrough, 0);
  assert.equal(harness.playCalls.length, 0);
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().lastFailureReason, "no-downloaded-tracks");
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().playlistHeaderState, "unavailable");
  assert.ok(harness.statusCalls.includes("No downloaded tracks available."));
});

test("fails closed before pause or queue submission when the Connect ownership adapter is unavailable", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    withoutConnectOwnership: true,
    initialPlayerUri: "spotify:track:FFFFFFFFFFFFFFFFFFFFFF",
    initialPlayerPlaying: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  await assert.rejects(
    harness.window.__studifyNativeLocalFiles.activateTrack(trackUri),
    /connect-ownership-adapter-unavailable/
  );
  assert.equal(harness.pauseCalls.length, 0);
  assert.equal(harness.playCalls.length, 0);
});

test("ignores production player events rejected by the Connect session guard", async () => {
  const harness = createHarness({ mode: "offline", withDom: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  await harness.window.__studifyNativeLocalFiles.activateTrack(trackUri);
  const row = harness.dom.rows[0].row;
  assert.equal(row.getAttribute("data-studify-native-local-playing"), "true");

  harness.window.__studifyNativeConnectOwnership.validatePlayerEvent = async () => ({
    ok: false,
    ignored: true,
    failureReason: "remote-connect-player-event"
  });
  harness.window.Spicetify.Player.data.item = { uri: "spotify:track:FFFFFFFFFFFFFFFFFFFFFF" };
  harness.window.Spicetify.Player.data.isPaused = false;
  harness.emitPlayer("songchange");
  await flush();

  assert.equal(row.getAttribute("data-studify-native-local-playing"), "true");
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().activeSourceTrackUri, trackUri);
});

test("does not capture unrelated primary, row-selection, menu, or bottom-player-like controls", async () => {
  const harness = createHarness({ mode: "offline", withDom: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  let nativeEvents = 0;
  harness.document.addEventListener("click", () => { nativeEvents += 1; });
  const unrelated = element(harness.document, "button", {
    "aria-label": "Play something else",
    "data-encore-id": "buttonPrimary",
    "data-is-icon-only": "true"
  });
  harness.dom.root.appendChild(unrelated);
  const unrelatedEvent = harness.document.dispatch("click", unrelated);
  const selectionEvent = harness.document.dispatch("click", harness.dom.rows[0].row);
  const menuEvent = harness.document.dispatch("click", harness.dom.rows[0].moreButton);
  assert.equal(unrelatedEvent.defaultPrevented, false);
  assert.equal(selectionEvent.defaultPrevented, false);
  assert.equal(menuEvent.defaultPrevented, false);
  assert.equal(nativeEvents, 3);
  assert.equal(harness.playCalls.length, 0);
});

test("row activation starts once, toggles pause/resume, ignores active double-click, and keeps unavailable rows inert", async () => {
  const harness = createHarness({ mode: "offline", withDom: true, includeUnavailable: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  const firstRow = harness.dom.rows[0];
  const unavailableRow = harness.dom.rows[1];

  const startEvent = harness.document.dispatch("dblclick", firstRow.row);
  await waitForPresentation(harness, 1);
  assert.equal(startEvent.defaultPrevented, true);
  assert.equal(harness.playCalls.length, 1);
  harness.document.dispatch("dblclick", firstRow.row);
  await flush();
  assert.equal(harness.playCalls.length, 1);

  harness.advance();
  harness.document.dispatch("dblclick", firstRow.row);
  await flush();
  assert.equal(harness.pauseCalls.length, 0);
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().lastTransportAction, "active-doubleclick-ignored");

  harness.advance();
  harness.document.dispatch("click", firstRow.playButton);
  await waitForPresentation(harness, 2);
  assert.equal(harness.pauseCalls.length, 1);
  assert.equal(firstRow.playButton.getAttribute("aria-label"), "Play Fixture Track");

  harness.advance();
  harness.document.dispatch("dblclick", firstRow.row);
  await waitForPresentation(harness, 3);
  assert.equal(harness.resumeCalls.length, 1);
  assert.equal(firstRow.playButton.getAttribute("aria-label"), "Pause Fixture Track");

  harness.advance();
  const unavailableEvent = harness.document.dispatch("dblclick", unavailableRow.row);
  await flush();
  assert.equal(unavailableEvent.defaultPrevented, true);
  assert.equal(harness.playCalls.length, 1);
  assert.ok(harness.statusCalls.includes("This track has not been downloaded."));
});

test("undims only mapped rows, exposes native active visuals, and restores all owned state online and on destroy", async () => {
  const harness = createHarness({ mode: "offline", withDom: true, includeUnavailable: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  const style = harness.document.getElementById("studify-native-local-files-style");
  assert.ok(style);
  assert.match(style.textContent, /main-trackList-rowSectionStart>/);
  assert.match(style.textContent, /text-bright-accent/);
  assert.doesNotMatch(style.textContent, /data-studify-native-local-playing='true'\]\s+button/);
  assert.doesNotMatch(style.textContent, /data-studify-native-local-paused='true'\]\s+button/);
  assert.match(style.textContent, /:hover \.main-trackList-rowMarker>span/);
  assert.match(style.textContent, /visibility:visible!important;top:0!important/);
  assert.match(style.textContent, /playlist-header'\]\[data-studify-native-local-control-state='pause'\]::after\{background:linear-gradient\(to right,#000/);
  assert.doesNotMatch(style.textContent, /playable='true'\]\s+\*\{pointer-events/);
  assert.ok(harness.dom.rows[0].row.classNames.has("main-trackList-disabled"));
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().fullyVisiblePlayableRowCount, 1);
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().unavailableRowCount, 1);
  harness.dom.rows[0].visualNodes.forEach((node) => assert.equal(harness.window.getComputedStyle(node).opacity, "1"));
  harness.dom.rows[1].visualNodes.forEach((node) => assert.equal(harness.window.getComputedStyle(node).opacity, "0.4"));

  await harness.window.__studifyNativeLocalFiles.activateTrack(trackUri);
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().activeAccentRowCount, 1);
  assert.equal(harness.window.getComputedStyle(harness.dom.rows[0].title).color, "rgb(30, 215, 96)");
  assert.equal(harness.dom.headerButton.getAttribute("aria-label"), "Pause Test");

  harness.setMode("online");
  harness.dispatchGlobal("studify:modechange", { mode: "online" });
  assert.equal(harness.dom.rows[0].row.hasAttribute("data-studify-native-local-row"), false);
  assert.equal(harness.dom.rows[0].playButton.getAttribute("aria-label"), "Play Fixture Track");
  assert.equal(harness.dom.rows[0].playButton.getAttribute("title"), "Play Fixture Track");
  assert.equal(harness.dom.headerButton.getAttribute("aria-label"), "Play Test");
  assert.equal(harness.dom.headerButton.getAttribute("title"), "Play Test");
  assert.equal(harness.dom.headerButton.hasAttribute("data-studify-native-local-control-state"), false);
  assert.equal(harness.window.Spicetify.Player.isPlaying(), true);

  harness.window.__studifyNativeLocalFiles.destroy();
  harness.window.__studifyNativeLocalFiles.destroy();
  assert.equal(harness.document.getElementById("studify-native-local-files-style"), null);
  harness.setMode("offline");
  const afterDestroy = harness.document.dispatch("click", harness.dom.headerButton);
  assert.equal(afterDestroy.defaultPrevented, false);
});

test("macOS mirrors Spotify's native selected-row equalizer presentation and restores the row online", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    macPlatform: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  assert.equal(harness.dom.rows[0].row.hasAttribute("aria-selected"), false);

  await harness.window.__studifyNativeLocalFiles.activateTrack(trackUri);
  await flush();

  const indicator = harness.dom.rows[0].row.querySelector(
    "img[data-studify-native-local-playing-indicator='true']"
  );
  assert.ok(indicator);
  assert.equal(
    indicator.getAttribute("src"),
    "/images/equaliser-animated-green.gif"
  );
  assert.equal(indicator.getAttribute("width"), "14");
  assert.equal(indicator.getAttribute("height"), "14");
  assert.equal(harness.dom.rows[0].row.getAttribute("aria-selected"), "true");

  harness.setMode("online");
  harness.dispatchGlobal("studify:modechange", { mode: "online" });
  assert.equal(
    harness.dom.rows[0].row.querySelector(
      "img[data-studify-native-local-playing-indicator='true']"
    ),
    null
  );
  assert.equal(harness.dom.rows[0].row.hasAttribute("aria-selected"), false);
});

test("macOS keeps Spotify's native Now Playing view but attributes it to the source playlist", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    withNowPlayingView: true,
    macPlatform: true
  });
  const spotifyOwnedTitle = harness.dom.nowPlayingTitle;

  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(trackUri);
  await flush();

  assert.equal(harness.dom.nowPlayingTitle, spotifyOwnedTitle);
  assert.equal(spotifyOwnedTitle.textContent, "Test");
  assert.equal(
    harness.document.querySelectorAll(
      "[data-studify-owned-offline-surface]," +
      "[data-studify-owned-replacement-surface]"
    ).length,
    0
  );
  let state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.sourcePlaylistTitleText, "Test");
  assert.equal(state.sourcePlaylistTitleNodeCount, 1);
  assert.equal(state.sourcePlaylistTitleApplyCount, 1);

  spotifyOwnedTitle.remove();
  const replacementTitle = element(
    harness.document,
    "h1",
    {},
    "",
    "Local Files"
  );
  harness.dom.nowPlayingContent.appendChild(replacementTitle);
  harness.emitMutations([{
    target: harness.dom.nowPlayingContent,
    addedNodes: [replacementTitle],
    removedNodes: [spotifyOwnedTitle]
  }]);
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(spotifyOwnedTitle.textContent, "Local Files");
  assert.equal(replacementTitle.textContent, "Test");
  state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.sourcePlaylistTitleNodeCount, 1);
  assert.equal(state.sourcePlaylistTitleApplyCount, 2);

  harness.setMode("online");
  harness.dispatchGlobal("studify:modechange", { mode: "online" });
  assert.equal(replacementTitle.textContent, "Local Files");
  state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.sourcePlaylistTitleText, "");
  assert.equal(state.sourcePlaylistTitleNodeCount, 0);

  harness.window.__studifyNativeLocalFiles.destroy();
  assert.equal(replacementTitle.textContent, "Local Files");
});

test("Windows leaves Spotify's native Local Files Now Playing title unchanged", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    withNowPlayingView: true
  });

  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(trackUri);
  await flush();

  assert.equal(harness.dom.nowPlayingTitle.textContent, "Local Files");
  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.sourcePlaylistTitleText, "");
  assert.equal(state.sourcePlaylistTitleNodeCount, 0);
  assert.equal(state.sourcePlaylistTitleApplyCount, 0);

  harness.window.__studifyNativeLocalFiles.destroy();
});

test("macOS current Spotify row wrapper restores playable descendants without changing Windows styles", async () => {
  const macHarness = createHarness({
    mode: "offline",
    withDom: true,
    includeUnavailable: true,
    macPlatform: true,
    currentSpotifyWrapper: true
  });
  await macHarness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  const macStyle = macHarness.document.getElementById(
    "studify-native-local-files-style"
  );
  const directSelector =
    /\[data-studify-native-local-row='true'\]\[data-studify-native-local-playable='true'\] \.main-trackList-rowSectionStart>/;

  assert.ok(macStyle);
  assert.equal(
    macHarness.dom.rows[0].row.classNames.has("main-trackList-disabled"),
    false
  );
  assert.match(macStyle.textContent, directSelector);
  assert.equal(
    macHarness.window.__studifyNativeLocalFiles.getState()
      .fullyVisiblePlayableRowCount,
    1
  );
  macHarness.dom.rows[0].visualNodes.forEach((node) =>
    assert.equal(macHarness.window.getComputedStyle(node).opacity, "1")
  );
  macHarness.dom.rows[1].visualNodes.forEach((node) =>
    assert.equal(macHarness.window.getComputedStyle(node).opacity, "0.4")
  );

  const windowsHarness = createHarness({
    mode: "offline",
    withDom: true,
    includeUnavailable: true,
    currentSpotifyWrapper: true
  });
  await windowsHarness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  const windowsStyle = windowsHarness.document.getElementById(
    "studify-native-local-files-style"
  );
  assert.doesNotMatch(windowsStyle.textContent, directSelector);
  assert.equal(
    windowsHarness.window.__studifyNativeLocalFiles.getState()
      .fullyVisiblePlayableRowCount,
    0
  );

  macHarness.window.__studifyNativeLocalFiles.destroy();
  windowsHarness.window.__studifyNativeLocalFiles.destroy();
});

test("uses Spotify's canonical React row URI when offline removes the track link", async () => {
  const harness = createHarness({ withDom: true, includeUnavailable: true });
  const row = harness.dom.rows[0].row;
  const trackLink = row.querySelector("a[href*='/track/']");
  trackLink.removeAttribute("href");
  row.__reactFiber$studifyTest = {
    memoizedProps: {},
    pendingProps: {},
    return: {
      memoizedProps: { uri: trackUri },
      pendingProps: null,
      return: null
    }
  };

  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  harness.setMode("offline");
  harness.dispatchGlobal("studify:modechange", { mode: "offline" });
  harness.dispatchGlobal("studify:offlinechange", { offline: true });
  await waitForPresentation(harness, 1, 200);

  assert.equal(row.getAttribute("data-studify-native-local-source-uri"), trackUri);
  assert.equal(row.getAttribute("data-studify-native-local-map-method"), "react-uri");
  assert.equal(row.getAttribute("data-studify-native-local-playable"), "true");
});

test("applies offline row presentation without waiting for throttled background render frames", async () => {
  const harness = createHarness({ withDom: true, includeUnavailable: true, throttleRenderFrames: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().enhancedRowCount, 0);

  harness.setMode("offline");
  harness.dispatchGlobal("studify:modechange", { mode: "offline" });
  harness.dispatchGlobal("studify:offlinechange", { offline: true });
  await waitForPresentation(harness, 1, 200);

  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.currentPlaylistUri, playlistUri);
  assert.equal(state.fullyVisiblePlayableRowCount, 1);
  assert.equal(state.unavailableRowCount, 1);
  assert.equal(state.presentationSuspended, false);
  assert.equal(state.transportTransition, "");
  harness.window.__studifyNativeLocalFiles.destroy();
});

test("uses warm bootstrap mappings immediately without Local Files API work during Offline entry", async () => {
  const harness = createHarness({ withDom: true, includeUnavailable: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  harness.window.__studifyNativeLocalFiles.resetPerformanceMetrics();

  harness.setMode("offline");
  harness.dispatchGlobal("studify:modechange", { mode: "offline" });
  harness.dispatchGlobal("studify:offlinechange", { offline: true });
  await waitForPresentation(harness, 1, 200);

  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.mappingSource, "warm");
  assert.equal(state.performance.warmRenderCount, 1);
  assert.equal(state.performance.coldRefreshCount, 0);
  assert.deepEqual(Object.assign({}, state.performance.apiCallCounts), {});
  assert.equal(state.performance.classificationLatencyMs, 0);
  assert.equal(state.enhancedRowCount, 2);
  assert.equal(harness.dom.rows[0].row.getAttribute("data-studify-native-local-map-method"), "uri");
});

test("macOS Offline row playback uses exact warm mappings when Spotify LocalFilesAPI calls would hang", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  const before =
    harness.window.__studifyNativeLocalFiles.getState()
      .performance.apiCallCounts;
  const never = () => new Promise(() => {});
  harness.window.Spicetify.Platform.LocalFilesAPI.getTracks =
    never;
  harness.window.Spicetify.Platform.LocalFilesAPI._client.getTracks =
    never;

  const result = await Promise.race([
    harness.window.__studifyNativeLocalFiles.activateTrack(
      trackUri
    ),
    new Promise((resolve) => setTimeout(
      () => resolve({ timeout: true }),
      50
    ))
  ]);
  const state =
    harness.window.__studifyNativeLocalFiles.getState();

  assert.equal(result.timeout, undefined);
  assert.equal(result.ok, true);
  assert.equal(state.activeSourceTrackUri, trackUri);
  assert.equal(state.activeLocalUri, localUri);
  assert.equal(
    state.playbackRevalidationSource,
    "warm-offline"
  );
  assert.equal(state.warmPlaybackRevalidationCount, 1);
  assert.equal(
    state.performance.apiCallCounts.getTracks,
    before.getTracks
  );
  assert.equal(
    state.performance.apiCallCounts.getRawTracks,
    before.getRawTracks
  );
});

test("macOS Offline row playback fails closed while a stale mapping refresh is pending", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    macPlatform: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  const never = () => new Promise(() => {});
  harness.window.Spicetify.Platform.LocalFilesAPI.getTracks =
    never;
  harness.dispatchGlobal(
    "studify:download-cache-updated",
    {}
  );
  await flush();

  await assert.rejects(
    harness.window.__studifyNativeLocalFiles.activateTrack(
      trackUri
    ),
    /spotify-local-files-offline-mapping-stale/
  );
  const state =
    harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(
    state.playbackRevalidationSource,
    "rejected-offline-stale"
  );
  assert.equal(
    state.rejectedOfflinePlaybackRevalidationCount,
    1
  );
  assert.equal(state.playRequestCount, 0);
  assert.equal(state.presentationSuspended, false);
  assert.equal(state.transportTransition, "");
});

test("scoped observer ignores unrelated DOM churn and deduplicates an unchanged row render", async () => {
  const harness = createHarness({ withDom: true, includeUnavailable: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  harness.setMode("offline");
  harness.dispatchGlobal("studify:modechange", { mode: "offline" });
  harness.dispatchGlobal("studify:offlinechange", { offline: true });
  await waitForPresentation(harness, 1, 200);
  harness.window.__studifyNativeLocalFiles.resetPerformanceMetrics();

  const unrelated = element(harness.document, "footer", { "data-testid": "now-playing-bar" });
  harness.emitMutations([{ target: unrelated, addedNodes: [], removedNodes: [] }]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  let performance = harness.window.__studifyNativeLocalFiles.getState().performance;
  assert.equal(performance.observerCallbackCount, 1);
  assert.equal(performance.observerIgnoredCount, 1);
  assert.equal(performance.scheduledRenderCount, 0);

  harness.emitMutations([{ target: harness.dom.rows[0].row, addedNodes: [], removedNodes: [] }]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  performance = harness.window.__studifyNativeLocalFiles.getState().performance;
  assert.equal(performance.observerRelevantCount, 1);
  assert.equal(performance.scheduledRenderCount, 1);
  assert.equal(performance.skippedRenderCount, 1);
  assert.deepEqual(Object.assign({}, performance.apiCallCounts), {});
});

test("classifies a same-signature React row remount as a new bounded mount cycle", async () => {
  const harness = createHarness({ withDom: true, includeUnavailable: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  harness.setMode("offline");
  harness.dispatchGlobal("studify:modechange", { mode: "offline" });
  harness.dispatchGlobal("studify:offlinechange", { offline: true });
  await waitForPresentation(harness, 1, 200);
  harness.window.__studifyNativeLocalFiles.resetPerformanceMetrics();

  const oldRows = harness.dom.rows.map((entry) => entry.row);
  const replacement = addPlaylistDom(harness.document, [
    { uri: trackUri, title: "Fixture Track", artist: "Fixture Artist" },
    { uri: unavailableTrackUri, title: "Unavailable Track", artist: "Metadata Artist" }
  ]);
  replacement.center.remove();
  oldRows.forEach((row) => row.remove());
  replacement.rows.forEach((entry) => harness.dom.grid.appendChild(entry.row));

  harness.emitMutations([{
    target: harness.dom.grid,
    addedNodes: replacement.rows.map((entry) => entry.row),
    removedNodes: oldRows
  }]);
  const immediate = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(immediate.enhancedRowCount, 2);
  assert.equal(immediate.performance.classificationP95Ms, 0);
  assert.equal(immediate.performance.incrementalRenderCount, 1);
  assert.equal(replacement.rows[0].row.getAttribute("data-studify-native-local-playable"), "true");
  harness.advance(17);
  await new Promise((resolve) => setTimeout(resolve, 25));

  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.enhancedRowCount, 2);
  assert.equal(state.visibleNativeRowCount, 2);
  assert.equal(state.performance.classificationLatencyMs, 0);
  assert.deepEqual(Array.from(state.performance.classificationLatencySamplesMs), [0]);
  assert.equal(replacement.rows[0].row.getAttribute("data-studify-native-local-playable"), "true");
  assert.equal(replacement.rows[1].row.getAttribute("data-studify-native-local-playable"), "false");
});

test("scopes classification to the current playlist grid while Spotify retains a stale route grid", async () => {
  const harness = createHarness({ withDom: true, includeUnavailable: true });
  const stale = addPlaylistDom(harness.document, [
    { uri: otherTrackUri, title: "Previous Route Track", artist: "Previous Artist" }
  ]);
  stale.grid.setAttribute("aria-label", "Previous route");
  stale.center.remove();
  harness.dom.root.appendChild(stale.grid);

  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  harness.window.__studifyNativeLocalFiles.resetPerformanceMetrics();
  harness.setMode("offline");
  harness.dispatchGlobal("studify:modechange", { mode: "offline" });
  harness.dispatchGlobal("studify:offlinechange", { offline: true });
  await waitForPresentation(harness, 1, 200);

  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.visibleNativeRowCount, 2);
  assert.equal(state.enhancedRowCount, 2);
  assert.equal(state.performance.classificationP95Ms, 0);
  assert.equal(stale.rows[0].row.hasAttribute("data-studify-native-local-row"), false);
});

test("detects a playlist-page replacement from the stable center observer", async () => {
  const harness = createHarness({ withDom: true, includeSecondPlaylist: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  harness.setMode("offline");
  harness.dispatchGlobal("studify:modechange", { mode: "offline" });
  harness.dispatchGlobal("studify:offlinechange", { offline: true });
  await waitForPresentation(harness, 1, 200);
  harness.window.__studifyNativeLocalFiles.resetPerformanceMetrics();

  const replacement = addPlaylistDom(harness.document, [
    { uri: otherTrackUri, title: "Other Fixture", artist: "Other Artist" }
  ]);
  replacement.heading.textContent = "Other";
  replacement.grid.setAttribute("aria-label", "Other");
  replacement.center.remove();
  harness.dom.center.appendChild(replacement.root);
  harness.navigate(otherPlaylistUri);
  harness.emitMutations([{
    target: harness.dom.center,
    addedNodes: [replacement.root],
    removedNodes: []
  }]);
  harness.advance(17);
  await new Promise((resolve) => setTimeout(resolve, 25));

  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.currentPlaylistUri, otherPlaylistUri);
  assert.equal(state.visibleNativeRowCount, 1);
  assert.equal(state.enhancedRowCount, 1);
  assert.ok(state.performance.classificationP95Ms <= 17);
  assert.equal(state.performance.classificationLatencySamplesMs.length, 1);
  assert.equal(replacement.rows[0].row.getAttribute("data-studify-native-local-playable"), "true");
  assert.equal(harness.dom.rows[0].row.hasAttribute("data-studify-native-local-row"), false);
});

test("cold Offline entry shares the bootstrap refresh and fails closed until mappings are ready", async () => {
  const harness = createHarness({ withDom: true, includeUnavailable: true });
  harness.window.__studifyNativeLocalFiles.resetPerformanceMetrics();
  harness.setMode("offline");
  harness.dispatchGlobal("studify:modechange", { mode: "offline" });
  harness.dispatchGlobal("studify:offlinechange", { offline: true });
  await waitForPresentation(harness, 1, 300);

  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.performance.coldRefreshCount, 1);
  assert.equal(state.performance.warmRenderCount, 0);
  assert.equal(state.status, "ready");
  assert.equal(state.enhancedRowCount, 2);
  assert.ok(Number(state.performance.apiCallCounts.getTracks || 0) <= 1);
});

test("applies confirmed playback presentation once and ignores duplicate player-event writes", async () => {
  const harness = createHarness({ mode: "offline", withDom: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  const before = harness.presentationWriteCount();
  await harness.window.__studifyNativeLocalFiles.activateTrack(trackUri);
  const afterPlayback = harness.presentationWriteCount();
  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.presentationApplyCount, 1);
  assert.equal(state.presentationAppliedAt, 1000);
  assert.equal(state.presentationSuspended, false);
  assert.equal(state.transportTransition, "");
  assert.ok(afterPlayback > before);
  assert.equal(harness.dom.rows[0].row.getAttribute("data-studify-native-local-playing"), "true");
  assert.equal(harness.dom.rows[0].playButton.getAttribute("aria-label"), "Pause Fixture Track");

  harness.emitPlayer("onprogress");
  assert.equal(harness.presentationWriteCount(), afterPlayback);
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().presentationApplyCount, 1);
});

test("macOS supersedes a delayed startTrack completion after Spotify-owned Next selects a newer local item", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });

  let resolveDelayedPlay = null;
  harness.window.Spicetify.Platform.PlayerAPI.play =
    (...args) => {
      harness.playCalls.push(args);
      const selected = args[0].pages[0].items.find(
        (item) => item.uri === args[2].skipTo.uri
      );
      harness.window.Spicetify.Player.data.item = selected;
      harness.window.Spicetify.Player.data.context = {
        uri: args[0].uri
      };
      harness.window.Spicetify.Player.data.isPaused = false;
      harness.setAsyncPlayerState({
        item: selected,
        context: { uri: args[0].uri },
        isPaused: false,
        isBuffering: false,
        playbackId: "delayed-start-playback",
        sessionId: "delayed-start-session"
      });
      harness.emitPlayer("songchange");
      return new Promise((resolve) => {
        resolveDelayedPlay = resolve;
      });
    };

  const delayedStart =
    harness.window.__studifyNativeLocalFiles.activateTrack(
      trackUri
    );
  for (
    let attempt = 0;
    attempt < 10 && !resolveDelayedPlay;
    attempt += 1
  ) await flush();
  assert.equal(typeof resolveDelayedPlay, "function");

  harness.window.Spicetify.Player.data.item = {
    uri: otherLocalUri,
    name: "Other Fixture"
  };
  harness.window.Spicetify.Player.data.context = {
    uri: "spotify:internal:local-files"
  };
  harness.window.Spicetify.Player.data.isPaused = false;
  harness.setAsyncPlayerState({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    context: {
      uri: "spotify:internal:local-files"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "native-next-playback",
    sessionId: "native-next-session"
  });
  harness.emitPlayer("songchange");
  await flush();
  await flush();

  resolveDelayedPlay();
  const result = await delayedStart;
  await flush();
  const state =
    harness.window.__studifyNativeLocalFiles.getState();

  assert.equal(result.ok, true);
  assert.equal(result.superseded, true);
  assert.equal(
    result.supersededReason,
    "spotify-owned-songchange"
  );
  assert.equal(
    result.supersededByLocalUri,
    otherLocalUri
  );
  assert.equal(state.activeSourceTrackUri, otherTrackUri);
  assert.equal(state.activeLocalUri, otherLocalUri);
  assert.equal(state.transportSupersededCount, 1);
  assert.equal(
    harness.connectSupersededTransportIntents.length,
    1
  );
  assert.deepEqual(
    harness.connectSupersededTransportIntents[0],
    harness.connectTransportIntents[0].ticket
  );
  assert.equal(state.activeTransportOperationAction, "");
  assert.equal(state.presentationSuspended, false);
  assert.equal(state.transportTransition, "");
  assert.equal(state.lastActivationFailureReason, "");
  assert.equal(
    harness.connectSessionConfirmations.length,
    0,
    "a superseded start must not authorize its stale session"
  );
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true"
  );
});

test("macOS keeps the newer row active when an older row play resolves late", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });

  let playCallCount = 0;
  let resolveFirstPlay = null;
  harness.window.Spicetify.Platform.PlayerAPI.play =
    (...args) => {
      playCallCount += 1;
      harness.playCalls.push(args);
      const selected = args[0].pages[0].items.find(
        (item) => item.uri === args[2].skipTo.uri
      );
      const playbackId = `row-playback-${playCallCount}`;
      const sessionId = `row-session-${playCallCount}`;
      harness.window.Spicetify.Player.data.item = selected;
      harness.window.Spicetify.Player.data.context = {
        uri: args[0].uri
      };
      harness.window.Spicetify.Player.data.isPaused = false;
      harness.window.Spicetify.Player.data.playbackId =
        playbackId;
      harness.window.Spicetify.Player.data.sessionId =
        sessionId;
      harness.setAsyncPlayerState({
        item: selected,
        context: { uri: args[0].uri },
        isPaused: false,
        isBuffering: false,
        playbackId,
        sessionId
      });
      harness.emitPlayer("songchange");
      if (playCallCount === 1) {
        return new Promise((resolve) => {
          resolveFirstPlay = resolve;
        });
      }
      return Promise.resolve();
    };

  const firstActivation =
    harness.window.__studifyNativeLocalFiles.activateTrack(
      trackUri
    );
  for (
    let attempt = 0;
    attempt < 10 && !resolveFirstPlay;
    attempt += 1
  ) await flush();
  assert.equal(typeof resolveFirstPlay, "function");

  harness.advance();
  const secondResult =
    await harness.window.__studifyNativeLocalFiles.activateTrack(
      otherTrackUri
    );
  resolveFirstPlay();
  const firstResult = await firstActivation;
  await flush();

  const state =
    harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(secondResult.ok, true);
  assert.equal(secondResult.superseded, undefined);
  assert.equal(secondResult.sourceTrackUri, otherTrackUri);
  assert.equal(firstResult.ok, true);
  assert.equal(firstResult.superseded, true);
  assert.equal(
    firstResult.supersededReason,
    "newer-helper-transport"
  );
  assert.equal(
    firstResult.supersededByLocalUri,
    otherLocalUri
  );
  assert.equal(state.activeSourceTrackUri, otherTrackUri);
  assert.equal(state.activeLocalUri, otherLocalUri);
  assert.equal(state.transportSupersededCount, 1);
  assert.equal(harness.connectTransportIntents.length, 2);
  assert.equal(
    harness.connectSupersededTransportIntents.length,
    1
  );
  assert.deepEqual(
    harness.connectSupersededTransportIntents[0],
    harness.connectTransportIntents[0].ticket
  );
  assert.equal(state.lastActivationFailureReason, "");
  assert.equal(state.presentationSuspended, false);
  assert.equal(state.transportTransition, "");
  assert.equal(harness.connectSessionConfirmations.length, 1);
  assert.equal(
    harness.connectSessionConfirmations[0].sourceTrackUri,
    otherTrackUri
  );
  assert.equal(
    harness.connectSessionConfirmations[0].playbackId,
    "row-playback-2"
  );
  assert.equal(
    harness.dom.rows[0].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "false"
  );
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true"
  );
});

test("macOS newer failed row action does not restore an older superseded operation when it resolves late", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });

  let playCallCount = 0;
  let resolveFirstPlay = null;
  harness.window.Spicetify.Platform.PlayerAPI.play =
    (...args) => {
      playCallCount += 1;
      harness.playCalls.push(args);
      if (playCallCount === 1) {
        return new Promise((resolve) => {
          resolveFirstPlay = resolve;
        });
      }
      throw new Error("newer-row-play-failed");
    };

  const olderActivation =
    harness.window.__studifyNativeLocalFiles.activateTrack(
      trackUri
    );
  for (
    let attempt = 0;
    attempt < 10 && !resolveFirstPlay;
    attempt += 1
  ) await flush();
  assert.equal(typeof resolveFirstPlay, "function");

  harness.advance();
  await assert.rejects(
    harness.window.__studifyNativeLocalFiles.activateTrack(
      otherTrackUri
    ),
    /newer-row-play-failed/
  );
  const afterNewerFailure =
    harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(afterNewerFailure.activePlaylistUri, "");
  assert.equal(afterNewerFailure.activeSourceTrackUri, "");
  assert.equal(afterNewerFailure.activeLocalUri, "");
  assert.equal(afterNewerFailure.activeQueueFingerprint, "");
  assert.deepEqual(
    Array.from(afterNewerFailure.lastQueueSourceUris),
    []
  );
  assert.equal(
    afterNewerFailure.previousActivePlaylistUri,
    ""
  );
  assert.deepEqual(
    Array.from(afterNewerFailure.previousQueueSourceUris),
    []
  );
  assert.equal(
    afterNewerFailure.previousQueueFingerprint,
    ""
  );
  assert.equal(afterNewerFailure.selectedQueuePosition, 0);
  assert.equal(
    afterNewerFailure.targetPredecessorSourceUri,
    ""
  );
  assert.equal(afterNewerFailure.restartPositionMs, null);
  assert.equal(
    afterNewerFailure.lastActivationFailureReason,
    "newer-row-play-failed"
  );
  assert.equal(
    afterNewerFailure.lastTransportAction,
    "failed"
  );

  resolveFirstPlay();
  const olderResult = await olderActivation;
  await flush();
  const finalState =
    harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(olderResult.ok, true);
  assert.equal(olderResult.superseded, true);
  assert.equal(
    olderResult.supersededReason,
    "newer-helper-transport"
  );
  assert.equal(finalState.activePlaylistUri, "");
  assert.equal(finalState.activeSourceTrackUri, "");
  assert.equal(finalState.activeLocalUri, "");
  assert.equal(finalState.activeQueueFingerprint, "");
  assert.deepEqual(
    Array.from(finalState.lastQueueSourceUris),
    []
  );
  assert.equal(finalState.previousActivePlaylistUri, "");
  assert.deepEqual(
    Array.from(finalState.previousQueueSourceUris),
    []
  );
  assert.equal(finalState.previousQueueFingerprint, "");
  assert.equal(finalState.selectedQueuePosition, 0);
  assert.equal(finalState.targetPredecessorSourceUri, "");
  assert.equal(finalState.restartPositionMs, null);
  assert.equal(
    finalState.lastActivationFailureReason,
    "newer-row-play-failed"
  );
  assert.equal(finalState.lastTransportAction, "failed");
  assert.equal(finalState.transportSupersededCount, 1);
  assert.equal(finalState.activeTransportOperationAction, "");
  assert.equal(finalState.presentationSuspended, false);
  assert.equal(finalState.transportTransition, "");
  assert.equal(
    harness.connectSessionConfirmations.length,
    0
  );
});

test("macOS failed pause that supersedes a delayed row start restores only committed queue state", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    macPlatform: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });

  let resolveDelayedPlay = null;
  harness.window.Spicetify.Platform.PlayerAPI.play =
    (...args) => {
      harness.playCalls.push(args);
      const selected = args[0].pages[0].items.find(
        (item) => item.uri === args[2].skipTo.uri
      );
      harness.window.Spicetify.Player.data.item = selected;
      harness.window.Spicetify.Player.data.context = {
        uri: args[0].uri
      };
      harness.window.Spicetify.Player.data.isPaused = false;
      return new Promise((resolve) => {
        resolveDelayedPlay = resolve;
      });
    };
  harness.window.Spicetify.Platform.PlayerAPI.pause =
    () => {
      harness.pauseCalls.push([]);
      throw new Error("newer-pause-failed");
    };

  const delayedActivation =
    harness.window.__studifyNativeLocalFiles.activateTrack(
      trackUri
    );
  for (
    let attempt = 0;
    attempt < 10 && !resolveDelayedPlay;
    attempt += 1
  ) await flush();
  assert.equal(typeof resolveDelayedPlay, "function");

  await assert.rejects(
    harness.window.__studifyNativeLocalFiles.pause(),
    /newer-pause-failed/
  );
  const afterPauseFailure =
    harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(afterPauseFailure.activePlaylistUri, "");
  assert.equal(afterPauseFailure.activeSourceTrackUri, "");
  assert.equal(afterPauseFailure.activeLocalUri, "");
  assert.deepEqual(
    Array.from(afterPauseFailure.lastQueueSourceUris),
    []
  );
  assert.equal(afterPauseFailure.selectedQueuePosition, 0);
  assert.equal(
    afterPauseFailure.lastActivationFailureReason,
    "newer-pause-failed"
  );

  resolveDelayedPlay();
  const delayedResult = await delayedActivation;
  const finalState =
    harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(delayedResult.ok, true);
  assert.equal(delayedResult.superseded, true);
  assert.equal(finalState.activePlaylistUri, "");
  assert.equal(finalState.activeSourceTrackUri, "");
  assert.equal(finalState.activeLocalUri, "");
  assert.equal(
    finalState.lastActivationFailureReason,
    "newer-pause-failed"
  );
  assert.equal(finalState.lastTransportAction, "failed");
  assert.equal(finalState.transportSupersededCount, 1);
  assert.equal(finalState.activeTransportOperationAction, "");
});

test("macOS supersedes a delayed pause completion after Spotify-owned Next changes the local item", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );

  let resolveDelayedPause = null;
  harness.window.Spicetify.Platform.PlayerAPI.pause = () => {
    harness.pauseCalls.push([]);
    harness.window.Spicetify.Player.data.isPaused = true;
    harness.setAsyncPlayerState({
      isPaused: true,
      isBuffering: false
    });
    harness.emitPlayer("onplaypause");
    return new Promise((resolve) => {
      resolveDelayedPause = resolve;
    });
  };

  const delayedPause =
    harness.window.__studifyNativeLocalFiles.pause();
  await flush();
  assert.equal(typeof resolveDelayedPause, "function");

  harness.window.Spicetify.Player.data.item = {
    uri: otherLocalUri,
    name: "Other Fixture"
  };
  harness.window.Spicetify.Player.data.isPaused = true;
  harness.setAsyncPlayerState({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    context: {
      uri: "spotify:internal:local-files"
    },
    isPaused: true,
    isBuffering: false,
    playbackId: "paused-native-next-playback",
    sessionId: "paused-native-next-session"
  });
  harness.emitPlayer("songchange");
  await flush();
  await flush();

  resolveDelayedPause();
  const result = await delayedPause;
  await flush();
  const state =
    harness.window.__studifyNativeLocalFiles.getState();

  assert.equal(result.ok, true);
  assert.equal(result.superseded, true);
  assert.equal(state.activeSourceTrackUri, otherTrackUri);
  assert.equal(state.activeLocalUri, otherLocalUri);
  assert.equal(state.transportSupersededCount, 1);
  assert.equal(state.lastActivationFailureReason, "");
  assert.equal(state.lastTransportAction, "pause");
  assert.equal(state.presentationSuspended, false);
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-paused"
    ),
    "true"
  );
});

test("macOS supersedes a delayed resume completion after Spotify-owned Next changes the local item", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );
  await harness.window.__studifyNativeLocalFiles.pause();

  let resolveDelayedResume = null;
  harness.window.Spicetify.Platform.PlayerAPI.resume = () => {
    harness.resumeCalls.push([]);
    harness.window.Spicetify.Player.data.isPaused = false;
    harness.setAsyncPlayerState({
      isPaused: false,
      isBuffering: false
    });
    harness.emitPlayer("onplaypause");
    return new Promise((resolve) => {
      resolveDelayedResume = resolve;
    });
  };

  const delayedResume =
    harness.window.__studifyNativeLocalFiles.resume();
  await flush();
  assert.equal(typeof resolveDelayedResume, "function");

  harness.window.Spicetify.Player.data.item = {
    uri: otherLocalUri,
    name: "Other Fixture"
  };
  harness.window.Spicetify.Player.data.isPaused = false;
  harness.setAsyncPlayerState({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    context: {
      uri: "spotify:internal:local-files"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "resumed-native-next-playback",
    sessionId: "resumed-native-next-session"
  });
  harness.emitPlayer("songchange");
  await flush();
  await flush();

  resolveDelayedResume();
  const result = await delayedResume;
  await flush();
  const state =
    harness.window.__studifyNativeLocalFiles.getState();

  assert.equal(result.ok, true);
  assert.equal(result.superseded, true);
  assert.equal(state.activeSourceTrackUri, otherTrackUri);
  assert.equal(state.activeLocalUri, otherLocalUri);
  assert.equal(state.transportSupersededCount, 1);
  assert.equal(state.lastActivationFailureReason, "");
  assert.equal(state.lastTransportAction, "resume");
  assert.equal(state.presentationSuspended, false);
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true"
  );
});

test("macOS player events await authoritative asynchronous PlayerAPI state before updating the active row", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );
  await flush();

  assert.equal(
    harness.dom.rows[0].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true"
  );
  harness.setAsyncPlayerState({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "async-playback-after-next",
    sessionId: "async-session-after-next",
    contextUri: "spotify:internal:local-files"
  });
  harness.emitPlayer("songchange");
  await flush();
  await flush();

  assert.equal(
    harness.window.Spicetify.Player.data.item.uri,
    localUri,
    "the synchronous Player.data fixture intentionally remains stale"
  );
  assert.equal(
    harness.dom.rows[0].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "false"
  );
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true"
  );
  assert.equal(
    harness.dom.rows[1].playButton.getAttribute("aria-label"),
    "Pause Other Fixture"
  );
  assert.equal(
    harness.window.__studifyNativeLocalFiles.getState()
      .activeSourceTrackUri,
    otherTrackUri
  );

  harness.dom.rows[1].row.setAttribute(
    "data-studify-native-local-playing",
    "false"
  );
  harness.dom.rows[1].playButton.setAttribute(
    "aria-label",
    "Play Other Fixture"
  );
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true",
    "the bounded Mac retry restores presentation after Spotify's React commit"
  );
  assert.equal(
    harness.dom.rows[1].playButton.getAttribute("aria-label"),
    "Pause Other Fixture"
  );
  assert.ok(
    harness.window.__studifyNativeLocalFiles.getState()
      .playerPresentationRetryCount >= 1
  );
});

test("macOS native Next propagates the exact schema-v3 logical origin with the trusted player event", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );
  await flush();
  await flush();
  const validationBaseline =
    harness.connectEventValidations.length;

  harness.setAsyncPlayerState({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    context: {
      uri: "spotify:internal:local-files"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "native-next-origin-playback",
    sessionId: "native-next-origin-session"
  });
  harness.emitPlayer("songchange");
  await flush();
  await flush();

  const request = harness.connectEventValidations
    .slice(validationBaseline)
    .find((candidate) =>
      candidate &&
      candidate.event === "songchange" &&
      candidate.expectedLocalUri === otherLocalUri
    );
  assert.ok(request);
  assert.equal(request.contextUri, "spotify:internal:local-files");
  assert.equal(request.sourcePlaylistUri, playlistUri);
  assert.equal(request.sourceTrackUri, otherTrackUri);
  assert.deepEqual(
    Array.from(request.allowedLocalUris || []),
    [localUri, otherLocalUri]
  );
  assert.equal(
    request.queueFingerprint,
    `${playlistUri}|${trackUri}|${otherTrackUri}`
  );
  harness.window.__studifyNativeLocalFiles.destroy();
});

test("a rejected concurrent Mac playpause event cannot cancel the trusted songchange presentation", async () => {
  let delayPlayerEvents = false;
  let resolveSongchange = null;
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true,
    connectEventValidation(request) {
      if (!delayPlayerEvents) return { ok: true, ignored: false };
      if (request && request.event === "songchange") {
        return new Promise((resolve) => {
          resolveSongchange = resolve;
        });
      }
      return {
        ok: false,
        ignored: true,
        failureReason: "stale-connect-session-token"
      };
    }
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );
  await flush();

  delayPlayerEvents = true;
  harness.setAsyncPlayerState({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "rotated-playback-after-next",
    sessionId: "rotated-session-after-next",
    contextUri: "spotify:internal:local-files"
  });
  harness.emitPlayer("songchange");
  harness.emitPlayer("onplaypause");
  await flush();
  assert.equal(typeof resolveSongchange, "function");
  resolveSongchange({ ok: true, ignored: false });
  await flush();
  await flush();

  assert.equal(
    harness.dom.rows[0].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "false"
  );
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true"
  );
  assert.equal(
    harness.window.__studifyNativeLocalFiles.getState()
      .activeSourceTrackUri,
    otherTrackUri
  );
});

test("macOS commits accepted player events in receipt order when Connect validations resolve in reverse", async () => {
  let delayPlayerEvents = false;
  const pendingValidations = [];
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true,
    connectEventValidation(request) {
      if (!delayPlayerEvents) return { ok: true, ignored: false };
      return new Promise((resolve) => {
        pendingValidations.push({ request, resolve });
      });
    }
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );
  await flush();
  await flush();

  delayPlayerEvents = true;
  harness.setAsyncPlayerState({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "older-received-playback",
    sessionId: "older-received-session",
    contextUri: "spotify:internal:local-files"
  });
  harness.emitPlayer("songchange");
  await flush();

  harness.setAsyncPlayerState({
    item: {
      uri: localUri,
      name: "Fixture Track"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "newer-received-playback",
    sessionId: "newer-received-session",
    contextUri: "spotify:internal:local-files"
  });
  harness.emitPlayer("songchange");
  await flush();

  assert.equal(pendingValidations.length, 2);
  pendingValidations[1].resolve({
    ok: true,
    ignored: false
  });
  await flush();
  await flush();
  pendingValidations[0].resolve({
    ok: true,
    ignored: false
  });
  await flush();
  await flush();

  const state =
    harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.activeSourceTrackUri, trackUri);
  assert.equal(state.activeLocalUri, localUri);
  assert.equal(
    harness.dom.rows[0].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true"
  );
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "false"
  );
  harness.window.__studifyNativeLocalFiles.destroy();
});

test("an in-flight Mac player event accepted after Online cannot repopulate presentation state", async () => {
  let delayPlayerEvents = false;
  let resolveDelayedEvent = null;
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    withNowPlayingView: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true,
    connectEventValidation() {
      if (!delayPlayerEvents) return { ok: true, ignored: false };
      return new Promise((resolve) => {
        resolveDelayedEvent = resolve;
      });
    }
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );
  await flush();
  await flush();
  const before =
    harness.window.__studifyNativeLocalFiles.getState();

  delayPlayerEvents = true;
  harness.setAsyncPlayerState({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "accepted-after-online-playback",
    sessionId: "accepted-after-online-session",
    contextUri: "spotify:internal:local-files"
  });
  harness.emitPlayer("songchange");
  await flush();
  assert.equal(typeof resolveDelayedEvent, "function");

  harness.setMode("online");
  harness.dispatchGlobal("studify:modechange", {
    mode: "online"
  });
  resolveDelayedEvent({ ok: true, ignored: false });
  await flush();
  await flush();

  const after =
    harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(
    after.playerPresentationSequence,
    before.playerPresentationSequence
  );
  assert.equal(after.activeSourceTrackUri, trackUri);
  assert.equal(after.activeLocalUri, localUri);
  assert.equal(harness.dom.nowPlayingTitle.textContent, "Local Files");
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    null
  );
  harness.window.__studifyNativeLocalFiles.destroy();
});

test("an in-flight Mac player event accepted after destroy cannot repopulate presentation state", async () => {
  let delayPlayerEvents = false;
  let resolveDelayedEvent = null;
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    withNowPlayingView: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true,
    connectEventValidation() {
      if (!delayPlayerEvents) return { ok: true, ignored: false };
      return new Promise((resolve) => {
        resolveDelayedEvent = resolve;
      });
    }
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );
  await flush();
  await flush();
  const before =
    harness.window.__studifyNativeLocalFiles.getState();

  delayPlayerEvents = true;
  harness.setAsyncPlayerState({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "accepted-after-destroy-playback",
    sessionId: "accepted-after-destroy-session",
    contextUri: "spotify:internal:local-files"
  });
  harness.emitPlayer("songchange");
  await flush();
  assert.equal(typeof resolveDelayedEvent, "function");

  harness.window.__studifyNativeLocalFiles.destroy();
  resolveDelayedEvent({ ok: true, ignored: false });
  await flush();
  await flush();

  const after =
    harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(after.status, "destroyed");
  assert.equal(
    after.playerPresentationSequence,
    before.playerPresentationSequence
  );
  assert.equal(after.activeSourceTrackUri, trackUri);
  assert.equal(after.activeLocalUri, localUri);
  assert.equal(harness.dom.nowPlayingTitle.textContent, "Local Files");
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    null
  );
});

test("a Mac presentation retry already reading player state cannot apply after Online", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true,
    preserveTimerDelays: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );
  await new Promise((resolve) => setTimeout(resolve, 120));

  harness.setAsyncPlayerState({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "retry-invalidated-playback",
    sessionId: "retry-invalidated-session",
    contextUri: "spotify:internal:local-files"
  });
  harness.emitPlayer("songchange");
  await flush();
  await flush();
  const beforeRetry =
    harness.window.__studifyNativeLocalFiles.getState();

  const pendingRetryReads = [];
  harness.window.Spicetify.Platform.PlayerAPI.getState =
    () => new Promise((resolve) => {
      pendingRetryReads.push(resolve);
    });
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.equal(
    pendingRetryReads.length,
    1,
    "the 32 ms retry has entered its asynchronous state read"
  );

  harness.setMode("online");
  harness.dispatchGlobal("studify:modechange", {
    mode: "online"
  });
  pendingRetryReads[0]({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "retry-invalidated-playback",
    sessionId: "retry-invalidated-session",
    contextUri: "spotify:internal:local-files"
  });
  await flush();
  await flush();
  await new Promise((resolve) => setTimeout(resolve, 70));

  const afterRetry =
    harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(
    afterRetry.playerPresentationRetryCount,
    beforeRetry.playerPresentationRetryCount
  );
  assert.equal(
    pendingRetryReads.length,
    1,
    "Online cancels the not-yet-fired 96 ms retry"
  );
  harness.window.__studifyNativeLocalFiles.destroy();
});

test("the bounded Mac retry follows a transient paused skip snapshot to its settled playing state", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true,
    preserveTimerDelays: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );

  harness.setAsyncPlayerState({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    isPaused: true,
    isBuffering: false,
    playbackId: "transient-paused-playback",
    sessionId: "transient-paused-session",
    contextUri: "spotify:internal:local-files"
  });
  harness.emitPlayer("songchange");
  setTimeout(() => {
    harness.setAsyncPlayerState({
      isPaused: false
    });
  }, 55);
  await new Promise((resolve) => setTimeout(resolve, 115));

  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true"
  );
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-paused"
    ),
    "false"
  );
  assert.equal(
    harness.dom.rows[1].row.querySelector(
      "[data-studify-native-local-playing-indicator='true']"
    ).getAttribute("src"),
    "/images/equaliser-animated-green.gif"
  );
  harness.window.__studifyNativeLocalFiles.destroy();
});

test("the bounded Mac songchange retry revalidates a delayed same-item identity rotation before rendering playing state", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true,
    preserveTimerDelays: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );

  harness.setAsyncPlayerState({
    item: {
      uri: localUri,
      name: "Fixture Track"
    },
    context: {
      uri: "spotify:internal:local-files"
    },
    isPaused: true,
    isBuffering: false,
    playbackId: "repeat-one-precommit-playback",
    sessionId: "repeat-one-precommit-session"
  });
  harness.emitPlayer("songchange");
  setTimeout(() => {
    harness.setAsyncPlayerState({
      isPaused: false,
      playbackId: "repeat-one-rotated-playback",
      sessionId: "repeat-one-rotated-session"
    });
  }, 650);
  await new Promise((resolve) => setTimeout(resolve, 1125));

  const rotatedValidations =
    harness.connectEventValidations.filter((request) =>
      request &&
      request.event === "songchange" &&
      request.playbackId === "repeat-one-rotated-playback" &&
      request.sessionId === "repeat-one-rotated-session" &&
      request.expectedLocalUri === localUri
    );
  const state =
    harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(rotatedValidations.length, 1);
  assert.equal(
    harness.dom.rows[0].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true"
  );
  assert.equal(
    harness.dom.rows[0].row.getAttribute(
      "data-studify-native-local-paused"
    ),
    "false"
  );
  assert.equal(state.playlistHeaderState, "pause");
  assert.equal(
    harness.dom.rows[0].row.querySelector(
      "[data-studify-native-local-playing-indicator='true']"
    ).getAttribute("src"),
    "/images/equaliser-animated-green.gif"
  );
  assert.equal(state.playerPresentationRevalidationCount, 1);
  assert.equal(state.playerPresentationRevalidationRejectedCount, 0);
  assert.equal(state.playerPresentationSettledCount, 1);
  assert.equal(state.playerPresentationRetryTimerCount, 0);

  const writesAfterSettlement =
    harness.presentationWriteCount();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(
    harness.presentationWriteCount(),
    writesAfterSettlement,
    "settlement cancels the remaining retry instead of producing a render storm"
  );
  harness.window.__studifyNativeLocalFiles.destroy();
});

test("a rejected delayed Mac same-item identity rotation cannot update the trusted row presentation", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true,
    preserveTimerDelays: true,
    connectEventValidation(request) {
      if (
        request &&
        request.playbackId ===
          "rejected-repeat-one-rotated-playback"
      ) {
        return {
          ok: false,
          ignored: true,
          failureReason: "stale-connect-session-token"
        };
      }
      return { ok: true, ignored: false };
    }
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );

  harness.setAsyncPlayerState({
    item: {
      uri: localUri,
      name: "Fixture Track"
    },
    context: {
      uri: "spotify:internal:local-files"
    },
    isPaused: true,
    isBuffering: false,
    playbackId: "rejected-repeat-one-precommit-playback",
    sessionId: "rejected-repeat-one-precommit-session"
  });
  harness.emitPlayer("songchange");
  setTimeout(() => {
    harness.setAsyncPlayerState({
      isPaused: false,
      playbackId: "rejected-repeat-one-rotated-playback",
      sessionId: "rejected-repeat-one-rotated-session"
    });
  }, 55);
  await new Promise((resolve) => setTimeout(resolve, 135));

  const rotatedValidations =
    harness.connectEventValidations.filter((request) =>
      request &&
      request.playbackId ===
        "rejected-repeat-one-rotated-playback"
    );
  const state =
    harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(rotatedValidations.length, 1);
  assert.equal(
    harness.dom.rows[0].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "false"
  );
  assert.equal(
    harness.dom.rows[0].row.getAttribute(
      "data-studify-native-local-paused"
    ),
    "true"
  );
  assert.equal(state.playlistHeaderState, "play");
  assert.equal(state.playerPresentationRevalidationCount, 1);
  assert.equal(state.playerPresentationRevalidationRejectedCount, 1);
  harness.window.__studifyNativeLocalFiles.destroy();
});

test("a later Mac row mutation cannot overwrite the final trusted player presentation", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true,
    preserveTimerDelays: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );
  await new Promise((resolve) => setTimeout(resolve, 120));

  harness.setAsyncPlayerState({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "trusted-remount-playback",
    sessionId: "trusted-remount-session",
    contextUri: "spotify:internal:local-files"
  });
  harness.emitPlayer("songchange");
  await new Promise((resolve) => setTimeout(resolve, 125));

  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true"
  );
  assert.ok(
    harness.window.__studifyNativeLocalFiles.getState()
      .playerPresentationRetryCount >= 2
  );

  harness.emitMutations([{
    target: harness.dom.rows[1].marker,
    addedNodes: [],
    removedNodes: []
  }]);
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.equal(
    harness.dom.rows[0].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "false"
  );
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true",
    "observer renders reuse the last Connect-validated PlayerAPI snapshot"
  );
  assert.equal(
    harness.window.__studifyNativeLocalFiles.getState()
      .playlistHeaderState,
    "pause"
  );
  assert.equal(
    harness.dom.rows[1].row.querySelector(
      "[data-studify-native-local-playing-indicator='true']"
    ).getAttribute("src"),
    "/images/equaliser-animated-green.gif"
  );
  harness.window.__studifyNativeLocalFiles.destroy();
});

test("online mode clears and cannot repopulate the Mac trusted presentation snapshot", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    includeSecondDownloaded: true,
    macPlatform: true,
    asyncPlayerState: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 20
  });
  await harness.window.__studifyNativeLocalFiles.activateTrack(
    trackUri
  );
  harness.setAsyncPlayerState({
    item: {
      uri: otherLocalUri,
      name: "Other Fixture"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "online-clear-playback",
    sessionId: "online-clear-session",
    contextUri: "spotify:internal:local-files"
  });
  harness.emitPlayer("songchange");
  await flush();
  await flush();
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true"
  );

  harness.setMode("online");
  harness.dispatchGlobal("studify:modechange", {
    mode: "online"
  });
  harness.emitPlayer("onplaypause");
  await flush();
  await flush();

  harness.window.Spicetify.Player.data.item = {
    uri: localUri,
    name: "Fixture Track"
  };
  harness.window.Spicetify.Player.data.isPaused = false;
  harness.setAsyncPlayerState({
    item: {
      uri: localUri,
      name: "Fixture Track"
    },
    isPaused: false,
    isBuffering: false,
    playbackId: "offline-return-playback",
    sessionId: "offline-return-session",
    contextUri: "spotify:internal:local-files"
  });
  harness.setMode("offline");
  harness.dispatchGlobal("studify:modechange", {
    mode: "offline"
  });
  harness.dispatchGlobal("studify:offlinechange", {
    offline: true
  });
  await flush();
  await flush();

  assert.equal(
    harness.dom.rows[0].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "true"
  );
  assert.equal(
    harness.dom.rows[1].row.getAttribute(
      "data-studify-native-local-playing"
    ),
    "false"
  );
});

test("macOS forwards lightweight progress observations without Connect identity reads or row synchronization", async () => {
  const harness = createHarness({
    mode: "offline",
    withDom: true,
    macPlatform: true
  });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  await harness.window.__studifyNativeLocalFiles.activateTrack(trackUri);
  await flush();
  const before = harness.connectEventValidations.length;
  const presentationWrites = harness.presentationWriteCount();

  for (let index = 0; index < 20; index += 1) {
    harness.setProgress(index * 100);
    harness.emitPlayer("onprogress");
  }
  await flush();

  assert.equal(
    harness.connectEventValidations.length,
    before,
    "progress is observed directly by the state probe and must not enqueue one ownership validation plus full row sync per event on macOS"
  );
  assert.equal(harness.connectProgressObservations.length, 20);
  assert.equal(
    harness.connectProgressObservations.at(-1).expectedLocalUri,
    localUri
  );
  assert.equal(
    harness.connectProgressObservations.at(-1).progressMs,
    1900
  );
  assert.equal(
    harness.connectProgressObservations.at(-1).durationMs,
    266200
  );
  assert.equal(
    harness.presentationWriteCount(),
    presentationWrites
  );
  const state =
    harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.playerProgressObservationCount, 20);
  assert.equal(state.playerProgressObservationArmedCount, 0);
  assert.equal(state.playerProgressObservationFailureCount, 0);
});

test("Windows retains its existing progress-event ownership validation behavior", async () => {
  const harness = createHarness({ mode: "offline", withDom: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  await harness.window.__studifyNativeLocalFiles.activateTrack(trackUri);
  await flush();
  const before = harness.connectEventValidations.length;

  harness.emitPlayer("onprogress");
  await flush();

  assert.equal(harness.connectEventValidations.length, before + 1);
});

test("fails closed when Spotify indexes a local item but reports that its file cannot be opened", async () => {
  const harness = createHarness({ mode: "offline", withDom: true });
  harness.window.Spicetify.Platform.PlayerAPI.play = async (...args) => {
    harness.playCalls.push(args);
    harness.window.Spicetify.Player.data.item = Object.assign({}, args[0].pages[0].items[0], {
      metadata: { availability_restrictions: "local_file_not_found" }
    });
    harness.window.Spicetify.Player.data.isPaused = true;
  };
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  const presentationWrites = harness.presentationWriteCount();
  await assert.rejects(harness.window.__studifyNativeLocalFiles.play(trackUri), /spotify-local-file-not-found/);
  const failedState = harness.window.__studifyNativeLocalFiles.getState();
  assert.ok(harness.presentationWriteCount() > presentationWrites);
  assert.equal(harness.dom.rows[0].row.getAttribute("data-studify-native-local-playing"), "false");
  assert.equal(harness.dom.rows[0].row.getAttribute("data-studify-native-local-paused"), "false");
  assert.equal(harness.dom.rows[0].row.getAttribute("data-studify-native-local-playable"), "false");
  assert.equal(harness.dom.headerButton.getAttribute("data-studify-native-local-control-state"), "unavailable");
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 0 });
  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.lastFailureReason, "spotify-local-file-not-found");
  assert.equal(state.lastActivationFailureReason, "spotify-local-file-not-found");
  assert.equal(harness.playCalls.length, 1);
  assert.equal(failedState.restrictionObservedAt, 1000);
  assert.equal(failedState.mappingInvalidatedCount, 1);
  assert.equal(failedState.validatedMappingCount, 0);
  assert.equal(failedState.activeAccentRowCount, 0);
  assert.equal(failedState.presentationAppliedAt, 0);
  assert.equal(failedState.presentationApplyCount, 0);
  assert.equal(failedState.presentationSuspended, false);
  assert.equal(failedState.transportTransition, "");
});

test("reconciles a delayed native local-file restriction after playback initially starts", async () => {
  const harness = createHarness({ mode: "offline", withDom: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  await harness.window.__studifyNativeLocalFiles.activateTrack(trackUri);
  assert.equal(harness.window.__studifyNativeLocalFiles.getState().activeSourceTrackUri, trackUri);

  harness.window.Spicetify.Player.data.item = Object.assign({}, harness.window.Spicetify.Player.data.item, {
    metadata: { availability_restrictions: "local_file_not_found" }
  });
  harness.window.Spicetify.Player.data.isPaused = true;
  harness.emitPlayer("songchange");
  await flush();

  const state = harness.window.__studifyNativeLocalFiles.getState();
  assert.equal(state.lastFailureReason, "spotify-local-file-not-found");
  assert.equal(state.lastActivationFailureReason, "spotify-local-file-not-found");
  assert.equal(state.lastTransportAction, "failed");
  assert.equal(state.activePlaylistUri, "");
  assert.equal(state.activeSourceTrackUri, "");
  assert.equal(state.activeLocalUri, "");
  assert.equal(state.lastContextUri, "");
  assert.equal(state.mappingInvalidatedCount, 1);
  assert.equal(state.validatedMappingCount, 0);
  assert.equal(harness.dom.rows[0].row.getAttribute("data-studify-native-local-playing"), "false");
  assert.equal(harness.dom.rows[0].row.getAttribute("data-studify-native-local-paused"), "false");
  assert.equal(harness.dom.rows[0].row.getAttribute("data-studify-native-local-playable"), "false");
});

test("fails closed when Spotify private Local Files path metadata is unavailable", async () => {
  const harness = createHarness({ withoutPrivateClient: true });
  const result = await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  assert.equal(result.status, "failed");
  assert.equal(result.mappedCount, 0);
  assert.equal(result.lastFailureReason, "spotify-local-files-api-unavailable");
});

test("keeps an already registered owned folder idempotent", async () => {
  const harness = createHarness({ initialFolderRegistered: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 20 });
  assert.equal(harness.addFolderCalls.length, 0);
  assert.equal(harness.removeFolderCalls.length, 0);
});

test("polls for expected cache tracks without recycling Spotify folder identities", async () => {
  const harness = createHarness({ initialFolderRegistered: true, requireRecycleForTracks: true });
  const result = await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 0,
    waitForSourceUris: [trackUri]
  });
  assert.equal(result.mappedCount, 0);
  assert.equal(result.folderRescanCount, 0);
  assert.equal(harness.removeFolderCalls.length, 0);
  assert.equal(harness.addFolderCalls.length, 0);
});

test("requests native indexing explicitly without recycling folder identities", async () => {
  const harness = createHarness({ initialFolderRegistered: true, requireIndexRequestForTracks: true });
  const passive = await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 0, waitForSourceUris: [trackUri] });
  assert.equal(passive.mappedCount, 0);
  assert.equal(harness.indexRequestCalls.length, 0);

  const indexed = await harness.window.__studifyNativeLocalFiles.refresh({ requestIndex: true, timeoutMs: 20, waitForSourceUris: [trackUri] });
  assert.equal(indexed.mappedCount, 1);
  assert.equal(indexed.indexRequestCount, 1);
  assert.equal(harness.indexRequestCalls.length, 1);
  assert.equal(harness.removeFolderCalls.length, 0);
  assert.equal(harness.addFolderCalls.length, 0);
  assert.equal(indexed.validatedMappings[0].uid, "row-1");
  assert.equal(indexed.validatedMappings[0].localUri, localUri);
});

test("coalesces a cache-update index request with an exact mapping wait", async () => {
  const harness = createHarness({ initialFolderRegistered: true });
  await harness.window.__studifyNativeLocalFiles.refresh({ timeoutMs: 0 });
  harness.dispatchGlobal("studify:download-cache-updated", {});
  const indexed = await harness.window.__studifyNativeLocalFiles.refresh({
    requestIndex: true,
    waitForSourceUris: [trackUri],
    timeoutMs: 20
  });
  assert.equal(indexed.mappedCount, 1);
  assert.equal(indexed.indexRequestCount, 1);
  assert.equal(harness.indexRequestCalls.length, 1);
  assert.equal(harness.removeFolderCalls.length, 0);
  assert.equal(harness.addFolderCalls.length, 0);
});

test("fails closed when an explicit native index request is unavailable", async () => {
  const harness = createHarness({ initialFolderRegistered: true, withoutIndexTrigger: true });
  const result = await harness.window.__studifyNativeLocalFiles.refresh({ requestIndex: true, timeoutMs: 0 });
  assert.equal(result.status, "failed");
  assert.equal(result.lastFailureReason, "spotify-local-files-index-trigger-unavailable");
  assert.equal(harness.removeFolderCalls.length, 0);
  assert.equal(harness.addFolderCalls.length, 0);
});

test("fails closed for unplayable records instead of recycling their Spotify identities", async () => {
  const harness = createHarness({ initialFolderRegistered: true, unplayableUntilRecycle: true });
  const result = await harness.window.__studifyNativeLocalFiles.refresh({
    timeoutMs: 0,
    waitForSourceUris: [trackUri]
  });
  assert.equal(result.folderRescanCount, 0);
  assert.equal(result.validatedMappingCount, 0);
  assert.equal(harness.removeFolderCalls.length, 0);
  assert.equal(harness.addFolderCalls.length, 0);
});

test("adapter source excludes prohibited playback and replacement-surface APIs", () => {
  assert.doesNotMatch(source, /\bplayUri\s*\(/);
  assert.doesNotMatch(source, /new\s+Audio\s*\(/);
  assert.doesNotMatch(source, /AudioContext/);
  assert.doesNotMatch(source, /\.setIsEnabled\s*\(/, "adapter must not modify Spotify's Local Files preference");
  assert.doesNotMatch(source, /\.removeFolder\s*\(/);
  assert.doesNotMatch(source, /__studifyPlaybackCoordinator/);
  assert.doesNotMatch(source, /data-studify-test-seeded-fallback/);
  assert.doesNotMatch(source, /\/cache\/reconcile|ffprobe|prepareLocalFilesFixture|syncOfflineCatalog/);
  assert.doesNotMatch(source, /\bfetch\s*\(/, "offline playback must not scan or call services at activation time");
});
