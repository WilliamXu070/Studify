import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const sourcePath = path.resolve(process.cwd(), 'labs/spotx-lab/helpers/js-helper/studify/offlineSignal.js');
const source = fs.readFileSync(sourcePath, 'utf8');

function loadOfflineSignal() {
  const events = [];
  const listeners = [];
  function Event(type) {
    this.type = type;
  }
  function CustomEvent(type, init) {
    this.type = type;
    this.detail = init && init.detail;
  }

  class FakeWebSocket {
    constructor(url) {
      this.url = url;
    }
  }

  function FakeXhr() {}
  FakeXhr.prototype.open = function open(method, url) {
    this.url = url;
  };
  FakeXhr.prototype.send = function send() {
    return true;
  };

  const attrs = new Map();
  const context = {
    window: null,
    Navigator: function Navigator() {},
    navigator: {},
    document: {
      documentElement: {
        setAttribute(name, value) {
          attrs.set(name, String(value));
        }
      }
    },
    location: { href: 'https://xpui.app.spotify.com/index.html' },
    fetch(url) {
      return Promise.resolve({ ok: true, url });
    },
    WebSocket: FakeWebSocket,
    XMLHttpRequest: FakeXhr,
    URL,
    Event,
    CustomEvent,
    addEventListener(type, listener) {
      listeners.push({ type, listener });
    },
    dispatchEvent(event) {
      events.push(event);
      return true;
    }
  };
  Object.defineProperty(context.Navigator.prototype, 'onLine', {
    configurable: true,
    get() {
      return true;
    }
  });
  Object.setPrototypeOf(context.navigator, context.Navigator.prototype);
  context.window = context;

  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);
  return { context, signal: context.__studifyOfflineSignal, attrs, events, listeners };
}

test('offline signal toggles navigator and Spotify runtime flags', () => {
  const app = loadOfflineSignal();

  assert.equal(app.signal.getState().active, false);
  assert.equal(app.context.navigator.onLine, true);

  app.signal.setMode('offline');

  const onlineListener = () => {};
  app.context.addEventListener('online', onlineListener);

  assert.equal(app.signal.getState().active, true);
  assert.equal(app.context.navigator.onLine, false);
  assert.equal(app.context.__spotifyOfflineMode, true);
  assert.equal(app.context.__spotxNativeOfflineMode, true);
  assert.equal(app.context.__spotxLabRuntimeMode, 'offline');
  assert.equal(app.attrs.get('data-studify-offline-signal'), 'true');
  assert.equal(app.events.some((event) => event.type === 'offline'), false);
  assert.equal(app.events.some((event) => event.type === 'studify:offlinechange' && event.detail.offline), true);
  assert.equal(app.listeners.some((entry) => entry.type === 'online' && entry.listener === onlineListener), true);

  app.signal.setMode('online');

  assert.equal(app.signal.getState().active, false);
  assert.equal(app.context.navigator.onLine, true);
  assert.equal(app.context.__spotifyOfflineMode, false);
  assert.equal(app.context.__spotxLabRuntimeMode, 'online');
  assert.equal(app.attrs.get('data-studify-offline-signal'), 'false');
  assert.equal(app.events.some((event) => event.type === 'online'), false);
  assert.equal(app.events.some((event) => event.type === 'studify:offlinechange' && !event.detail.offline), true);
});

test('offline signal blocks Spotify remote network and allows local media', async () => {
  const app = loadOfflineSignal();
  app.signal.setMode('offline');

  await assert.rejects(
    () => app.context.fetch('https://api.spotify.com/v1/me'),
    /Studify offline signal blocked/
  );

  await assert.doesNotReject(() => app.context.fetch('http://127.0.0.1:43879/media/song.mp3'));

  app.signal.setMode('online');
  await assert.doesNotReject(() => app.context.fetch('https://api.spotify.com/v1/me'));
});
