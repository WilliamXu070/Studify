import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const sourcePath = path.resolve(process.cwd(), 'labs/spotx-lab/helpers/js-helper/studify/playlistScrollCapture.js');
const source = fs.readFileSync(sourcePath, 'utf8');

function element(tagName = 'div', options = {}) {
  const attrs = new Map(Object.entries(options.attrs || {}));
  const children = [];
  const node = {
    tagName: tagName.toUpperCase(),
    children,
    parentElement: null,
    style: {},
    textContent: options.text || '',
    innerText: options.text || '',
    scrollTop: options.scrollTop || 0,
    scrollHeight: options.scrollHeight || 300,
    clientHeight: options.clientHeight || 300,
    naturalWidth: options.naturalWidth || 40,
    naturalHeight: options.naturalHeight || 40,
    currentSrc: options.currentSrc || '',
    src: options.src || '',
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) || null;
    },
    appendChild(child) {
      child.parentElement = this;
      children.push(child);
      return child;
    },
    matches(selector) {
      if (selector === 'img') return this.tagName === 'IMG';
      return false;
    },
    closest() {
      return null;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const descendants = [];
      const collect = (child) => {
        descendants.push(child);
        if (child.children) child.children.forEach(collect);
      };
      children.forEach(collect);
      if (selector.includes('a[href*=') || selector.includes("a[href*='track']")) {
        return descendants.filter((child) => child.tagName === 'A');
      }
      if (selector === 'img' || selector.includes('img')) {
        return descendants.filter((child) => child.tagName === 'IMG');
      }
      if (selector.includes('[data-studify-download-marker]')) {
        return descendants.filter((child) => child.getAttribute && child.getAttribute('data-studify-download-marker'));
      }
      if (selector.includes("[dir='auto']")) {
        return [];
      }
      return [];
    },
    dispatchEvent() {},
    getBoundingClientRect() {
      return { width: options.width || 500, height: options.height || 56, left: 0, top: 0 };
    }
  };
  return node;
}

test('playlist scroll capture clears stale download cache once per generated online helper launch', () => {
  const storage = new Map([
    ['studify.playlistDownloadCache.v1', JSON.stringify({
      schemaVersion: 1,
      updatedAt: 'stale',
      playlists: {
        stale: { name: 'Old playlist header' }
      },
      tracks: {
        stale: { title: 'Old track info', metadataAvailable: true }
      }
    })]
  ]);
  const session = new Map();
  const context = {
    window: null,
    document: {
      body: element('body'),
      documentElement: element('html'),
      scrollingElement: element('main'),
      createElement: element,
      getElementById() {
        return null;
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      head: {
        appendChild() {}
      }
    },
    addEventListener() {},
    setTimeout(callback) {
      callback();
      return 1;
    },
    getComputedStyle() {
      return { display: 'block', visibility: 'visible', opacity: '1', backgroundImage: '' };
    },
    localStorage: {
      getItem(key) {
        return storage.get(key) || null;
      },
      setItem(key, value) {
        storage.set(key, value);
      },
      removeItem(key) {
        storage.delete(key);
      }
    },
    sessionStorage: {
      getItem(key) {
        return session.get(key) || null;
      },
      setItem(key, value) {
        session.set(key, value);
      }
    },
    __studifyEmbeddedFixture: {
      studifyRuntimeConfig: {
        generatedAt: '2026-06-05T00:00:00.000Z',
        capabilities: {
          resetPlaylistCaptureCache: true
        }
      }
    },
    location: {
      href: 'https://xpui.app.spotify.com/index.html'
    }
  };
  context.window = context;

  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  assert.equal(storage.has('studify.playlistDownloadCache.v1'), false);
  assert.equal(session.get('studify.playlistDownloadCache.v1.resetToken'), '2026-06-05T00:00:00.000Z');
  assert.ok(context.__studifyPlaylistScrollCapture.cacheResetAt);

  storage.set('studify.playlistDownloadCache.v1', '{"schemaVersion":1,"playlists":{"new":{}},"tracks":{}}');
  assert.equal(context.__studifyPlaylistScrollCapture.resetDownloadCacheIfRequested(), false);
  assert.equal(storage.has('studify.playlistDownloadCache.v1'), true);
});

test('playlist scroll capture stores rows and adds permanent downloaded markers', async () => {
  const rowOne = element('div', { text: '1\nsummer depression\ngirl in red\nsummer depression\n2:32' });
  rowOne.appendChild(element('a', { attrs: { href: '/track/one' }, text: 'summer depression' }));
  rowOne.appendChild(element('img', { src: 'https://image/one.jpg', currentSrc: 'https://image/one.jpg' }));

  const rowTwo = element('div', { text: '2\nAnother Day Of Sun\nLa La Land Cast\nLa La Land\n3:48' });
  rowTwo.appendChild(element('a', { attrs: { href: '/track/two' }, text: 'Another Day Of Sun' }));

  const main = element('main', { scrollHeight: 300, clientHeight: 300 });
  main.querySelectorAll = (selector) => {
    if (selector.includes("[data-testid='tracklist-row']") || selector.includes("[role='row']")) {
      return [rowOne, rowTwo];
    }
    if (selector.includes('img')) {
      return [];
    }
    return [];
  };

  const listeners = {};
  const storage = new Map();
  const context = {
    window: null,
    document: {
      body: element('body', { text: 'Playlist Kale wll def like 2 items 6 min' }),
      documentElement: main,
      scrollingElement: main,
      createElement: element,
      getElementById() {
        return null;
      },
      querySelector(selector) {
        if (selector === 'main') return main;
        if (selector === 'h1') return element('h1', { text: 'Kale wll def like' });
        return null;
      },
      querySelectorAll(selector) {
        if (selector === '*') return [];
        return main.querySelectorAll(selector);
      },
      head: {
        appendChild() {}
      }
    },
    Event: class Event {
      constructor(type) {
        this.type = type;
      }
    },
    addEventListener(type, callback) {
      listeners[type] = callback;
    },
    setTimeout(callback) {
      callback();
      return 1;
    },
    getComputedStyle() {
      return { display: 'block', visibility: 'visible', opacity: '1', backgroundImage: '' };
    },
    localStorage: {
      getItem(key) {
        return storage.get(key) || null;
      },
      setItem(key, value) {
        storage.set(key, value);
      }
    },
    __studifyEmbeddedFixture: {
      library: {
        schemaVersion: 1,
        downloads: {
          'spotify:track:one': {
            available: true,
            localMediaUrl: 'http://127.0.0.1/media/one.mp3'
          }
        }
      }
    },
    location: {
      href: 'https://xpui.app.spotify.com/index.html'
    }
  };
  context.window = context;

  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  const snapshot = await context.__studifyPlaylistScrollCapture.start({
    playlist: {
      name: 'Kale wll def like',
      uri: 'spotify:playlist:kale'
    }
  }, { maxSteps: 2, delayMs: 1, maxElapsedMs: 100 });

  assert.equal(context.__studifyPlaylistScrollCapture.version, '1.6.0');
  assert.equal(snapshot.source, 'spotify-dom-scroll');
  assert.equal(snapshot.playlist.name, 'Kale wll def like');
  assert.equal(snapshot.playlist.capturedFrom, 'playlist-header-dom');
  assert.equal(snapshot.tracks.length, 2);
  assert.equal(snapshot.tracks[0].uri, 'spotify:track:one');
  assert.equal(snapshot.tracks[0].downloadState, 'downloaded');
  assert.equal(snapshot.tracks[1].downloadState, 'downloaded');
  assert.equal(snapshot.stats.downloadedMarkerCount, 2);
  assert.equal(rowTwo.querySelector("[data-studify-download-marker]").textContent, '');
  assert.equal(rowOne.querySelector("[data-studify-download-marker]").textContent, '');
  assert.equal(rowTwo.querySelector("[data-studify-download-marker]").getAttribute('aria-label'), 'Downloaded');
  const persisted = JSON.parse(storage.get('studify.playlistDownloadCache.v1'));
  assert.equal(persisted.schemaVersion, 2);
  assert.equal(persisted.songs['spotify:track:one'].metadataAvailable, true);
  assert.equal(persisted.songs['spotify:track:two'].metadataAvailable, true);
  assert.equal(persisted.downloads['spotify:track:one'].status, 'metadata');
  assert.equal(persisted.downloads['spotify:track:two'].status, 'metadata');
  assert.deepEqual(persisted.playlists['spotify:playlist:kale'].trackRefs.map((ref) => ref.songKey), ['spotify:track:one', 'spotify:track:two']);
  assert.equal(persisted.playlists['spotify:playlist:kale'].capturedFrom, 'playlist-header-dom');
  assert.equal(typeof listeners['studify:playlist-download-requested'], 'function');
});

test('playlist scroll capture appends downloaded marker to row wrapper outside artist container', async () => {
  const row = element('div', { text: '1\nSummer Depression\nFrédéric Chopin, Mikhail Pletnev\nPiano Works\n4:26' });
  const titleCell = element('div', { attrs: { role: 'gridcell' }, text: 'Summer Depression' });
  const artistCell = element('div', { attrs: { role: 'gridcell' }, text: 'Frédéric Chopin, Mikhail Pletnev' });
  const artistWrapper = element('div', { text: 'Frédéric Chopin, Mikhail Pletnev' });
  artistWrapper.appendChild(element('a', { attrs: { href: '/track/one' }, text: 'Frédéric Chopin, Mikhail Pletnev' }));
  artistCell.appendChild(artistWrapper);
  row.appendChild(titleCell);
  row.appendChild(artistCell);

  row.querySelectorAll = function querySelectorAll(selector) {
    const descendants = [];
    const collect = (child) => {
      descendants.push(child);
      if (child.children) child.children.forEach(collect);
    };
    this.children.forEach(collect);
    if (selector.includes("[role='gridcell']") || selector.includes("[role='cell']")) {
      return descendants.filter((child) => child.getAttribute && (child.getAttribute('role') === 'gridcell' || child.getAttribute('role') === 'cell'));
    }
    if (selector.includes("a[href*='track']")) {
      return descendants.filter((child) => child.tagName === 'A');
    }
    if (selector.includes('[data-studify-download-marker]')) {
      return descendants.filter((child) => child.getAttribute && child.getAttribute('data-studify-download-marker'));
    }
    return [];
  };
  row.querySelector = function querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  };

  const main = element('main', { scrollHeight: 300, clientHeight: 300 });
  main.querySelectorAll = (selector) => {
    if (selector.includes("[data-testid='tracklist-row']") || selector.includes("[role='row']")) return [row];
    return [];
  };

  const listeners = {};
  const storage = new Map();
  const context = {
    window: null,
    document: {
      body: element('body', { text: 'Playlist Test 1 item 4 min' }),
      documentElement: main,
      scrollingElement: main,
      createElement: element,
      getElementById() {
        return null;
      },
      querySelector(selector) {
        if (selector === 'main') return main;
        if (selector === 'h1') return element('h1', { text: 'Playlist Test' });
        return null;
      },
      querySelectorAll(selector) {
        if (selector === '*') return [];
        return main.querySelectorAll(selector);
      },
      head: {
        appendChild() {}
      }
    },
    Event: class Event {
      constructor(type) {
        this.type = type;
      }
    },
    addEventListener(type, callback) {
      listeners[type] = callback;
    },
    setTimeout(callback) {
      callback();
      return 1;
    },
    getComputedStyle() {
      return { display: 'block', visibility: 'visible', opacity: '1', backgroundImage: '' };
    },
    localStorage: {
      getItem(key) {
        return storage.get(key) || null;
      },
      setItem(key, value) {
        storage.set(key, value);
      }
    },
    __studifyEmbeddedFixture: {
      library: {
        schemaVersion: 1,
        downloads: {
          'spotify:track:one': {
            available: true,
            localMediaUrl: 'http://127.0.0.1/media/one.mp3'
          }
        }
      }
    },
    location: {
      href: 'https://xpui.app.spotify.com/index.html'
    }
  };
  context.window = context;

  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  await context.__studifyPlaylistScrollCapture.start({
    playlist: {
      name: 'Playlist Test',
      uri: 'spotify:playlist:test'
    }
  }, { maxSteps: 1, delayMs: 1, maxElapsedMs: 100 });

  const marker = artistCell.querySelector('[data-studify-download-marker]');
  assert.ok(marker);
  assert.equal(marker.parentElement, artistCell);
  assert.equal(artistWrapper.querySelector('[data-studify-download-marker]'), null);
});

test('playlist scroll capture reapplies downloaded markers after rows are recreated', async () => {
  const makeRow = () => {
    const row = element('div', { text: '1\nsummer depression\ngirl in red\nsummer depression\n2:32' });
    row.appendChild(element('a', { attrs: { href: '/track/one' }, text: 'summer depression' }));
    return row;
  };

  let visibleRows = [makeRow()];
  const main = element('main', { scrollHeight: 300, clientHeight: 300 });
  main.querySelectorAll = (selector) => {
    if (selector.includes("[data-testid='tracklist-row']") || selector.includes("[role='row']")) {
      return visibleRows;
    }
    return [];
  };

  const listeners = {};
  const storage = new Map();
  let observerCallback = null;
  const context = {
    window: null,
    document: {
      body: element('body', { text: 'Playlist Kale wll def like 1 item 2 min' }),
      documentElement: main,
      scrollingElement: main,
      createElement: element,
      getElementById() {
        return null;
      },
      querySelector(selector) {
        if (selector === 'main') return main;
        if (selector === 'h1') return element('h1', { text: 'Kale wll def like' });
        return null;
      },
      querySelectorAll(selector) {
        if (selector === '*') return [];
        return main.querySelectorAll(selector);
      },
      head: {
        appendChild() {}
      }
    },
    Event: class Event {
      constructor(type) {
        this.type = type;
      }
    },
    MutationObserver: class MutationObserver {
      constructor(callback) {
        observerCallback = callback;
      }
      observe() {}
    },
    addEventListener(type, callback) {
      listeners[type] = callback;
    },
    setTimeout(callback) {
      callback();
      return 1;
    },
    getComputedStyle() {
      return { display: 'block', visibility: 'visible', opacity: '1', backgroundImage: '' };
    },
    localStorage: {
      getItem(key) {
        return storage.get(key) || null;
      },
      setItem(key, value) {
        storage.set(key, value);
      }
    },
    location: {
      href: 'https://xpui.app.spotify.com/index.html'
    }
  };
  context.window = context;

  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  await context.__studifyPlaylistScrollCapture.start({
    playlist: {
      name: 'Kale wll def like',
      uri: 'spotify:playlist:kale'
    }
  }, { maxSteps: 1, delayMs: 1, maxElapsedMs: 100 });

  assert.equal(visibleRows[0].querySelector("[data-studify-download-marker]").getAttribute('aria-label'), 'Downloaded');

  visibleRows = [makeRow()];
  assert.equal(visibleRows[0].querySelector("[data-studify-download-marker]"), null);

  observerCallback([{ type: 'childList', addedNodes: [visibleRows[0]], removedNodes: [] }]);

  assert.equal(visibleRows[0].querySelector("[data-studify-download-marker]").getAttribute('aria-label'), 'Downloaded');
});

test('playlist scroll capture keeps multiple generic-href playlist downloads isolated by name', async () => {
  const storage = new Map();
  const listeners = {};
  let visibleRows = [];

  const makeRow = (title, artist, trackId) => {
    const row = element('div', { text: `1\n${title}\n${artist}\n${title}\n2:32` });
    row.appendChild(element('a', { attrs: { href: `/track/${trackId}` }, text: title }));
    return row;
  };
  const main = element('main', { scrollHeight: 200, clientHeight: 200 });
  main.querySelectorAll = (selector) => {
    if (selector.includes("[data-testid='tracklist-row']") || selector.includes("[role='row']")) return visibleRows;
    if (selector.includes('img')) return [];
    return [];
  };

  const context = {
    window: null,
    document: {
      title: '',
      body: element('body', { text: '' }),
      documentElement: main,
      scrollingElement: main,
      getElementById() {
        return null;
      },
      querySelector(selector) {
        if (selector === 'main') return main;
        if (selector === 'h1') return element('h1', { text: this.title || '' });
        return null;
      },
      querySelectorAll(selector) {
        if (selector === '*') return [];
        return main.querySelectorAll(selector);
      },
      createElement(tagName) {
        return element(tagName);
      },
      head: {
        appendChild() {}
      }
    },
    location: { href: 'https://xpui.app.spotify.com/index.html' },
    Event: function Event() {},
    MutationObserver: function MutationObserver() {
      this.observe = function observe() {};
    },
    setTimeout(callback) {
      callback();
      return 1;
    },
    clearTimeout() {},
    addEventListener(name, callback) {
      listeners[name] = callback;
    },
    getComputedStyle() {
      return { display: 'block', visibility: 'visible', opacity: '1', backgroundImage: '' };
    },
    localStorage: {
      getItem(key) {
        return storage.get(key) || null;
      },
      setItem(key, value) {
        storage.set(key, value);
      },
      removeItem(key) {
        storage.delete(key);
      }
    },
    sessionStorage: {
      getItem() {
        return null;
      },
      setItem() {}
    },
    __studifyRuntimeConfig: { capabilities: {} }
  };
  context.window = context;

  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  context.document.title = 'Peak Humanity';
  visibleRows = [makeRow('Peak Track', 'Peak Artist', 'peak')];
  await context.__studifyPlaylistScrollCapture.start({
    playlist: {
      name: 'Peak Humanity',
      uri: '',
      href: 'https://xpui.app.spotify.com/index.html'
    }
  }, { maxSteps: 1, delayMs: 1, maxElapsedMs: 100 });

  context.document.title = 'Test';
  visibleRows = [makeRow('Test Track', 'Test Artist', 'test')];
  await context.__studifyPlaylistScrollCapture.start({
    playlist: {
      name: 'Test',
      uri: '',
      href: 'https://xpui.app.spotify.com/index.html'
    }
  }, { maxSteps: 1, delayMs: 1, maxElapsedMs: 100 });

  const persisted = JSON.parse(storage.get('studify.playlistDownloadCache.v1'));
  assert.deepEqual(Object.keys(persisted.playlists).sort(), ['studify:name:peak-humanity', 'studify:name:test']);
  assert.deepEqual(persisted.playlists['studify:name:peak-humanity'].trackRefs.map((ref) => ref.songKey), ['spotify:track:peak']);
  assert.deepEqual(persisted.playlists['studify:name:test'].trackRefs.map((ref) => ref.songKey), ['spotify:track:test']);
  assert.equal(persisted.songs['spotify:track:peak'].title, 'Peak Track');
  assert.equal(persisted.songs['spotify:track:test'].title, 'Test Track');
});

test('playlist scroll capture stores one global song with memberships across playlists', async () => {
  const storage = new Map();
  let visibleRows = [];

  const makeRow = (title, artist, trackId, position = 1) => {
    const row = element('div', { text: `${position}\n${title}\n${artist}\nShared Album\n2:32` });
    row.appendChild(element('a', { attrs: { href: `/track/${trackId}` }, text: title }));
    row.appendChild(element('img', { src: `https://image/${trackId}.jpg`, currentSrc: `https://image/${trackId}.jpg` }));
    return row;
  };

  const main = element('main', { scrollHeight: 200, clientHeight: 200 });
  main.querySelectorAll = (selector) => {
    if (selector.includes("[data-testid='tracklist-row']") || selector.includes("[role='row']")) return visibleRows;
    if (selector.includes('img')) return [];
    return [];
  };

  const context = {
    window: null,
    document: {
      title: '',
      body: element('body', { text: '' }),
      documentElement: main,
      scrollingElement: main,
      getElementById() {
        return null;
      },
      querySelector(selector) {
        if (selector === 'main') return main;
        if (selector === 'h1') return element('h1', { text: this.title || '' });
        return null;
      },
      querySelectorAll(selector) {
        if (selector === '*') return [];
        return main.querySelectorAll(selector);
      },
      createElement(tagName) {
        return element(tagName);
      },
      head: {
        appendChild() {}
      }
    },
    location: { href: 'https://xpui.app.spotify.com/index.html' },
    Event: function Event() {},
    MutationObserver: function MutationObserver() {
      this.observe = function observe() {};
    },
    setTimeout(callback) {
      callback();
      return 1;
    },
    clearTimeout() {},
    addEventListener() {},
    getComputedStyle() {
      return { display: 'block', visibility: 'visible', opacity: '1', backgroundImage: '' };
    },
    localStorage: {
      getItem(key) {
        return storage.get(key) || null;
      },
      setItem(key, value) {
        storage.set(key, value);
      },
      removeItem(key) {
        storage.delete(key);
      }
    },
    sessionStorage: {
      getItem() {
        return null;
      },
      setItem() {}
    }
  };
  context.window = context;

  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  visibleRows = [makeRow('Shared Song', 'Shared Artist', 'shared', 4)];
  await context.__studifyPlaylistScrollCapture.start({
    captureMode: 'membership',
    playlist: {
      name: 'Peak Humanity',
      uri: 'spotify:playlist:peak'
    }
  }, { maxSteps: 1, delayMs: 1, maxElapsedMs: 100 });

  visibleRows = [makeRow('Shared Song', 'Shared Artist', 'shared', 1)];
  await context.__studifyPlaylistScrollCapture.start({
    playlist: {
      name: 'Kale wll def like',
      uri: 'spotify:playlist:kale'
    }
  }, { maxSteps: 1, delayMs: 1, maxElapsedMs: 100 });

  const persisted = JSON.parse(storage.get('studify.playlistDownloadCache.v1'));

  assert.equal(Object.keys(persisted.songs).length, 1);
  assert.equal(persisted.songs['spotify:track:shared'].title, 'Shared Song');
  assert.deepEqual(persisted.playlists['spotify:playlist:kale'].trackRefs.map((ref) => ref.songKey), ['spotify:track:shared']);
  assert.deepEqual(persisted.playlists['spotify:playlist:peak'].trackRefs.map((ref) => ref.songKey), ['spotify:track:shared']);
  assert.deepEqual(
    persisted.songPlaylists['spotify:track:shared'].map((entry) => entry.playlistName).sort(),
    ['Kale wll def like', 'Peak Humanity']
  );
  assert.equal(persisted.downloads['spotify:track:shared'].status, 'metadata');
  assert.equal(persisted.downloads['spotify:track:shared'].sourcePlaylistName, 'Kale wll def like');
});

test('playlist scroll capture enriches downloaded cache with seeded local media index', async () => {
  const rowOne = element('div', { text: '1\nsummer depression\ngirl in red\nsummer depression\n2:32' });
  rowOne.appendChild(element('a', { attrs: { href: '/track/summer' }, text: 'summer depression' }));

  const rowTwo = element('div', { text: '2\nMissing Song\nMissing Artist\nMissing Album\n3:00' });
  rowTwo.appendChild(element('a', { attrs: { href: '/track/missing' }, text: 'Missing Song' }));

  const main = element('main', { scrollHeight: 200, clientHeight: 200 });
  main.querySelectorAll = (selector) => {
    if (selector.includes("[data-testid='tracklist-row']") || selector.includes("[role='row']")) return [rowOne, rowTwo];
    return [];
  };

  const storage = new Map();
  const context = {
    window: null,
    document: {
      title: 'Kale wll def like',
      body: element('body', { text: 'Playlist Kale wll def like 2 items 5 min' }),
      documentElement: main,
      scrollingElement: main,
      getElementById() {
        return null;
      },
      querySelector(selector) {
        if (selector === 'main') return main;
        if (selector === 'h1') return element('h1', { text: 'Kale wll def like' });
        return null;
      },
      querySelectorAll(selector) {
        if (selector === '*') return [];
        return main.querySelectorAll(selector);
      },
      createElement(tagName) {
        return element(tagName);
      },
      head: {
        appendChild() {}
      }
    },
    location: { href: 'https://xpui.app.spotify.com/index.html' },
    Event: function Event() {},
    MutationObserver: function MutationObserver() {
      this.observe = function observe() {};
    },
    setTimeout(callback) {
      callback();
      return 1;
    },
    addEventListener() {},
    getComputedStyle() {
      return { display: 'block', visibility: 'visible', opacity: '1', backgroundImage: '' };
    },
    localStorage: {
      getItem(key) {
        return storage.get(key) || null;
      },
      setItem(key, value) {
        storage.set(key, value);
      },
      removeItem(key) {
        storage.delete(key);
      }
    },
    sessionStorage: {
      getItem() {
        return null;
      },
      setItem() {}
    },
    __studifyEmbeddedFixture: {
      studifyDownloadCacheSeed: {
        schemaVersion: 2,
        playlists: {},
        songs: {},
        songPlaylists: {},
        downloads: {},
        indexes: {},
        localMediaIndex: [
          {
            fileName: 'summer depression.mp3',
            baseName: 'summer depression',
            normalizedName: 'summer depression',
            localFilePath: 'C:\\Spotify\\summer depression.mp3',
            localMediaUrl: 'file:///C:/Spotify/summer%20depression.mp3'
          }
        ]
      }
    }
  };
  context.window = context;

  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  await context.__studifyPlaylistScrollCapture.start({
    playlist: {
      name: 'Kale wll def like',
      uri: 'spotify:playlist:kale'
    }
  }, { maxSteps: 1, delayMs: 1, maxElapsedMs: 100 });

  const persisted = JSON.parse(storage.get('studify.playlistDownloadCache.v1'));

  assert.equal(persisted.downloads['spotify:track:summer'].status, 'audio');
  assert.equal(persisted.downloads['spotify:track:summer'].localMediaUrl, 'file:///C:/Spotify/summer%20depression.mp3');
  assert.equal(persisted.downloads['spotify:track:summer'].localFilePath, 'C:\\Spotify\\summer depression.mp3');
  assert.equal(persisted.downloads['spotify:track:missing'].status, 'metadata');
  assert.equal(persisted.downloads['spotify:track:missing'].unavailableReason, 'local audio file not matched');
});
