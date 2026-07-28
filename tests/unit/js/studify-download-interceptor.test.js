import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const sourcePath = path.resolve(process.cwd(), 'labs/spotx-lab/helpers/js-helper/studify/downloadInterceptor.js');
const source = fs.readFileSync(sourcePath, 'utf8');

function makeButton() {
  const attrs = new Map([['aria-label', 'Download']]);
  return {
    isConnected: true,
    style: {},
    textContent: '',
    innerText: '',
    innerHTML: '',
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) || null;
    },
    querySelector(selector) {
      return selector === 'svg' && this.innerHTML.includes('<svg') ? {} : null;
    },
    querySelectorAll() {
      return [];
    },
    closest(selector) {
      if (selector.includes('button')) return this;
      return null;
    }
  };
}

test('download interceptor suppresses playlist download clicks and records the backend request', () => {
  const playlistId = '0SyuhUlfpZqeSQHFreDBYX';
  const listeners = {};
  const button = makeButton();
  const body = {
    innerText: 'Playlist Kale wll def like',
    querySelectorAll() {
      return [];
    }
  };
  const heading = {
    textContent: 'Kale wll def like'
  };
  const context = {
    window: null,
    document: {
      body,
      addEventListener(type, callback) {
        listeners[type] = callback;
      },
      querySelector(selector) {
        if (selector === 'h1') return heading;
        return null;
      },
      querySelectorAll() {
        return [];
      }
    },
    location: {
      href: 'https://xpui.app.spotify.com/index.html'
    },
    Spicetify: {
      Platform: {
        History: {
          location: {
            pathname: `/playlist/${playlistId}`
          }
        }
      }
    },
    console: {
      log() {}
    },
    CustomEvent: class CustomEvent {
      constructor(type, options) {
        this.type = type;
        this.detail = options && options.detail;
      }
    },
    dispatchedEvents: [],
    dispatchEvent(event) {
      this.dispatchedEvents.push(event);
    },
    setTimeout(callback) {
      callback();
      return 1;
    },
    MutationObserver: null
  };
  context.window = context;

  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  let prevented = false;
  let stopped = false;
  let immediateStopped = false;
  listeners.click({
    target: button,
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {
      stopped = true;
    },
    stopImmediatePropagation() {
      immediateStopped = true;
    }
  });

  assert.equal(typeof context.__studifyDownloadInterceptor.isDownloadButton, 'function');
  assert.equal(typeof context.__studifyDownloadInterceptor.suppressPremiumPopup, 'function');
  assert.equal(context.__studifyDownloadInterceptor.interceptCount, 1);
  assert.equal(typeof context.__studifyDownloadInterceptor.lastEvent.message, 'string');
  assert.ok(context.__studifyDownloadInterceptor.lastEvent.message.length > 0);
  assert.equal(typeof context.__studifyDownloadInterceptor.lastEvent.playlist, 'object');
  assert.equal(context.__studifyDownloadInterceptor.lastEvent.playlist.uri, `spotify:playlist:${playlistId}`);
  assert.equal(context.__studifyDownloadInterceptor.lastEvent.playlist.canonicalSource, 'spicetify-history.pathname');
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(immediateStopped, true);
  assert.deepEqual(context.dispatchedEvents.map((event) => event.type), [
    'studify:download-intercept',
    'studify:playlist-download-requested',
  ]);
});

test('download control visibly transitions from downloading to downloaded after backend completion', async () => {
  const listeners = {};
  const button = makeButton();
  let finishDownload;
  const context = {
    window: null,
    document: {
      title: 'Authorized Canary - playlist by William | Spotify',
      body: { innerText: 'Authorized Canary Playlist', querySelectorAll() { return []; } },
      addEventListener(type, callback) { listeners[type] = callback; },
      querySelector(selector) {
        if (selector === 'h1') return { textContent: 'Authorized Canary' };
        if (selector === "[data-studify-download-control='true']") return null;
        return null;
      },
      querySelectorAll() { return []; }
    },
    location: { href: 'https://open.spotify.com/playlist/AAAAAAAAAAAAAAAAAAAAAA' },
    console: { log() {} },
    CustomEvent: class CustomEvent {
      constructor(type, options) { this.type = type; this.detail = options && options.detail; }
    },
    dispatchedEvents: [],
    dispatchEvent(event) { this.dispatchedEvents.push(event); },
    setTimeout(callback) { callback(); return 1; },
    MutationObserver: null,
    __studifyBackendClient: {
      startDownload() {
        return new Promise((resolve) => { finishDownload = resolve; });
      }
    }
  };
  context.window = context;
  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  listeners.click({
    target: button,
    preventDefault() {},
    stopPropagation() {},
    stopImmediatePropagation() {}
  });
  assert.equal(button.getAttribute('data-studify-download-state'), 'downloading');
  assert.equal(button.getAttribute('aria-busy'), 'true');
  assert.equal(context.__studifyDownloadInterceptor.controlState, 'downloading');

  finishDownload({ status: 'completed', phase: 'completed' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(button.getAttribute('data-studify-download-state'), 'downloaded');
  assert.equal(button.getAttribute('aria-label'), 'Downloaded with Studify');
  assert.equal(button.getAttribute('aria-busy'), 'false');
  assert.equal(context.__studifyDownloadInterceptor.controlState, 'downloaded');
  assert.equal(context.dispatchedEvents.at(-1).type, 'studify:playlist-download-completed');
});

test('audio-incomplete download control remains retryable after a DOM-state refresh', async () => {
  const playlistId = 'BBBBBBBBBBBBBBBBBBBBBB';
  const playlistUri = `spotify:playlist:${playlistId}`;
  const trackUris = ['one', 'two', 'three', 'four'].map((id) => `spotify:track:${id}`);
  const cache = {
    schemaVersion: 3,
    playlists: {
      [playlistUri]: {
        uri: playlistUri,
        tracks: trackUris.map((uri, index) => ({ uri, position: index + 1 }))
      }
    },
    songs: Object.fromEntries(trackUris.map((uri, index) => [
      uri,
      {
        uri,
        music: index < 3
          ? { local: `audio/${index + 1}.mp3`, status: 'audio' }
          : { local: '', status: 'metadata' }
      }
    ]))
  };
  const listeners = {};
  const button = makeButton();
  let finishDownload;
  const context = {
    window: null,
    document: {
      title: 'Partial Playlist - playlist by William | Spotify',
      body: { innerText: 'Partial Playlist', querySelectorAll() { return []; } },
      addEventListener(type, callback) { listeners[type] = callback; },
      querySelector(selector) {
        if (selector === 'h1') return { textContent: 'Partial Playlist' };
        if (selector === "[data-studify-download-control='true']") return button;
        return null;
      },
      querySelectorAll() { return []; }
    },
    location: { href: `https://open.spotify.com/playlist/${playlistId}` },
    console: { log() {} },
    CustomEvent: class CustomEvent {
      constructor(type, options) { this.type = type; this.detail = options && options.detail; }
    },
    dispatchedEvents: [],
    dispatchEvent(event) { this.dispatchedEvents.push(event); },
    setTimeout(callback) { callback(); return 1; },
    MutationObserver: null,
    __studifyBackendClient: {
      getDownloadCache() { return cache; },
      startDownload() {
        return new Promise((resolve) => { finishDownload = resolve; });
      }
    }
  };
  context.window = context;
  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  listeners.click({
    target: button,
    preventDefault() {},
    stopPropagation() {},
    stopImmediatePropagation() {}
  });
  finishDownload({
    status: 'audio_incomplete',
    phase: 'audio_incomplete',
    trackCount: 4,
    audioCount: 3,
    lastErrorCode: 'audio_incomplete',
    error: 'One requested track was not mapped to genuine audio.'
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(button.getAttribute('data-studify-download-state'), 'failed');
  assert.equal(button.getAttribute('aria-label'), '3 of 4 downloaded. Retry 1 with Studify');
  assert.equal(context.__studifyDownloadInterceptor.controlState, 'failed');

  context.__studifyDownloadInterceptor.refreshDownloadControlState();
  assert.equal(button.getAttribute('data-studify-download-state'), 'failed');
  assert.equal(button.getAttribute('aria-label'), '3 of 4 downloaded. Retry 1 with Studify');
  assert.equal(context.__studifyDownloadInterceptor.controlPhase, 'audio_incomplete');
});
