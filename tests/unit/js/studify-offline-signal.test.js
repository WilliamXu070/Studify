import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const sourcePath = path.resolve(process.cwd(), 'labs/spotx-lab/helpers/js-helper/studify/offlineSignal.js');
const source = fs.readFileSync(sourcePath, 'utf8');

function loadOfflineSignal({
  physicalOnline = true,
  pendingRemoteFetch = false,
  preserveLocalPlaylist = false,
  routePath = '/',
  libraryGuard = null
} = {}) {
  const events = [];
  const listeners = [];
  const fetchCalls = [];
  const physical = { online: physicalOnline };
  const context = { window: null };

  function Event(type) {
    this.type = type;
  }
  function CustomEvent(type, init) {
    this.type = type;
    this.detail = init && init.detail;
  }

  class FakeWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    constructor(url) {
      this.url = url;
      this.readyState = FakeWebSocket.OPEN;
      this.listeners = new Map();
      this.closed = false;
    }
    addEventListener(type, listener) {
      this.listeners.set(type, listener);
    }
    close(code, reason) {
      this.closed = true;
      this.closeCode = code;
      this.closeReason = reason;
      this.readyState = FakeWebSocket.CLOSED;
      const listener = this.listeners.get('close');
      if (listener) listener(new Event('close'));
    }
  }

  function FakeXhr() {
    this.listeners = new Map();
    this.aborted = false;
  }
  FakeXhr.prototype.addEventListener = function addEventListener(type, listener) {
    this.listeners.set(type, listener);
  };
  FakeXhr.prototype.open = function open(method, url) {
    this.method = method;
    this.url = url;
  };
  FakeXhr.prototype.send = function send() {
    this.sent = true;
    return true;
  };
  FakeXhr.prototype.abort = function abort() {
    this.aborted = true;
    const abortListener = this.listeners.get('abort');
    if (abortListener) abortListener(new Event('abort'));
    const loadEndListener = this.listeners.get('loadend');
    if (loadEndListener) loadEndListener(new Event('loadend'));
  };

  const attrs = new Map();
  Object.assign(context, {
    Navigator: function Navigator() {},
    navigator: {},
    document: {
      documentElement: {
        setAttribute(name, value) {
          attrs.set(name, String(value));
        }
      },
      querySelectorAll() { return preserveLocalPlaylist ? [{}, {}] : []; }
    },
    location: { href: `https://xpui.app.spotify.com${routePath}` },
    fetch(url, init = {}) {
      fetchCalls.push({ url: String(url), init });
      if (pendingRemoteFetch && /^https:\/\/example\.com/.test(String(url))) {
        return new Promise((resolve, reject) => {
          if (init.signal) {
            init.signal.addEventListener('abort', () => reject(init.signal.reason || new Error('aborted')), { once: true });
          }
        });
      }
      return Promise.resolve({ ok: true, url });
    },
    AbortController,
    WebSocket: FakeWebSocket,
    XMLHttpRequest: FakeXhr,
    URL,
    Event,
    CustomEvent,
    addEventListener(type, listener) {
      listeners.push({ type, listener });
    },
    dispatchEvent(event) {
      const signalState = context.__studifyOfflineSignal && context.__studifyOfflineSignal.getState();
      events.push({
        event,
        navigatorOnline: context.navigator.onLine,
        signalActive: Boolean(signalState && signalState.active),
        remoteBlocked: Boolean(context.__studifyOfflineSignal && context.__studifyOfflineSignal.isBlockedRemoteUrl('https://api.spotify.com/v1/me')),
        activeRemoteFetchCount: signalState ? signalState.activeRemoteFetchCount : 0,
        activeRemoteXhrCount: signalState ? signalState.activeRemoteXhrCount : 0,
        activeRemoteSocketCount: signalState ? signalState.activeRemoteSocketCount : 0
      });
      listeners.filter((entry) => entry.type === event.type).forEach((entry) => entry.listener(event));
      return true;
    }
  });
  Object.defineProperty(context.Navigator.prototype, 'onLine', {
    configurable: true,
    get() {
      return physical.online;
    }
  });
  Object.setPrototypeOf(context.navigator, context.Navigator.prototype);
  if (preserveLocalPlaylist) {
    context.__studifyEmbeddedFixture = { studifyRuntimeConfig: { capabilities: { nativeLocalFilesPlayback: true, nativePlaylistRowEnhancement: true } } };
    context.__studifyNativeLocalFiles = { getPlaylistState() { return { mappedCount: 3 }; } };
    context.Spicetify = { Platform: { History: { location: { pathname: routePath } } } };
  }
  if (libraryGuard) context.__studifyNativeLibrarySelectionGuard = libraryGuard;
  context.window = context;

  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);
  return { context, signal: context.__studifyOfflineSignal, attrs, events, listeners, fetchCalls, physical, FakeXhr };
}

test('offline signal dispatches one native transition before Studify diagnostics and after blocking', () => {
  const app = loadOfflineSignal();

  assert.equal(app.signal.getState().active, false);
  assert.equal(app.context.navigator.onLine, true);

  app.signal.setMode('offline');

  const offlineIndex = app.events.findIndex((entry) => entry.event.type === 'offline');
  const diagnosticIndex = app.events.findIndex((entry) => entry.event.type === 'studify:offlinechange');
  assert.ok(offlineIndex >= 0);
  assert.ok(diagnosticIndex > offlineIndex);
  assert.equal(app.events[offlineIndex].navigatorOnline, false);
  assert.equal(app.events[offlineIndex].signalActive, true);
  assert.equal(app.events[offlineIndex].remoteBlocked, true);
  assert.equal(app.events[diagnosticIndex].navigatorOnline, false);
  assert.equal(app.events[diagnosticIndex].signalActive, true);
  assert.equal(app.events[diagnosticIndex].remoteBlocked, true);
  assert.equal(app.signal.isBlockedRemoteUrl('https://example.com/api'), true);
  assert.equal(app.context.__spotifyOfflineMode, true);
  assert.equal(app.attrs.get('data-studify-offline-signal'), 'true');

  app.signal.setMode('offline');
  assert.equal(app.signal.getState().counts.nativeOfflineEvents, 1, 'idempotent offline transition must not recount');
  assert.equal(app.signal.getState().counts.suppressedOfflineEvents, 0);
  assert.equal(app.signal.getState().lastOfflineEventSuppressionReason, '');

  app.signal.setMode('online');
  const onlineIndex = app.events.findIndex((entry) => entry.event.type === 'online');
  const onlineDiagnosticIndex = app.events.findIndex((entry, index) => index > diagnosticIndex && entry.event.type === 'studify:offlinechange');
  assert.ok(onlineIndex > diagnosticIndex);
  assert.ok(onlineDiagnosticIndex > onlineIndex);
  assert.equal(app.events[onlineIndex].navigatorOnline, true);
  assert.equal(app.events[onlineIndex].signalActive, false);
  assert.equal(app.events[onlineIndex].remoteBlocked, false);
  assert.equal(app.context.navigator.onLine, true);
  assert.equal(app.signal.getState().counts.nativeOnlineEvents, 1);
  assert.equal(app.attrs.get('data-studify-offline-signal'), 'false');
});

test('publishes offline readiness immediately while native library preservation settles independently', async () => {
  let release;
  const calls = [];
  const guard = {
    getState() { return { status: calls.at(-1) || 'ready' }; },
    captureBeforeOffline(options) {
      calls.push(`capture:${options.transitionSequence}`);
    },
    settleAfterNativeOffline(options) {
      calls.push(`settle:${options.transitionSequence}`);
      return new Promise((resolve) => {
        release = () => {
          calls.push(`preserved:${options.transitionSequence}`);
          resolve({ status: 'preserved' });
        };
      });
    },
    handleOnline() {
      calls.push('online');
    }
  };
  const app = loadOfflineSignal({ libraryGuard: guard });

  app.signal.setMode('offline');
  assert.deepEqual(calls, ['capture:1', 'settle:1']);
  assert.equal(app.events.filter((entry) => entry.event.type === 'offline').length, 1);
  assert.equal(app.events.filter((entry) => entry.event.type === 'studify:offlinechange').length, 1);
  const beforeRelease = app.signal.getState().timing;
  assert.ok(beforeRelease.offlineChangeDispatchedAt >= beforeRelease.nativeOfflineEventDispatchedAt);
  assert.equal(beforeRelease.libraryGuardFinishedAt, undefined);

  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ['capture:1', 'settle:1', 'preserved:1']);
  assert.equal(app.events.filter((entry) => entry.event.type === 'studify:offlinechange').length, 1);
  const afterRelease = app.signal.getState().timing;
  assert.ok(afterRelease.libraryGuardFinishedAt >= afterRelease.libraryGuardStartedAt);
});

test('uses the same native connectivity transition on mounted mapped playlists', async () => {
  const app = loadOfflineSignal({
    preserveLocalPlaylist: true,
    routePath: '/playlist/BBBBBBBBBBBBBBBBBBBBBB'
  });
  app.signal.setMode('offline');

  assert.equal(app.signal.getState().active, true);
  assert.equal(app.context.navigator.onLine, false);
  assert.equal(app.events.filter((entry) => entry.event.type === 'offline').length, 1);
  assert.equal(app.signal.getState().counts.nativeOfflineEvents, 1);
  assert.equal(app.signal.getState().counts.suppressedOfflineEvents, 0);
  assert.equal(app.signal.getState().lastOfflineEventSuppressionReason, '');
  await assert.rejects(() => app.context.fetch('https://api.spotify.com/v1/me'), /blocked remote network request/);

  app.signal.setMode('online');
  assert.equal(app.events.filter((entry) => entry.event.type === 'online').length, 1);
  assert.equal(app.context.navigator.onLine, true);
});

test('simulated native transitions are independent of Spotify route identity', () => {
  const routes = [
    '/',
    '/playlist/AAAAAAAAAAAAAAAAAAAAAA',
    '/playlist/BBBBBBBBBBBBBBBBBBBBBB',
    '/collection/tracks'
  ];

  for (const routePath of routes) {
    const app = loadOfflineSignal({ routePath });
    app.signal.setMode('offline');

    assert.equal(app.signal.getState().active, true, routePath);
    assert.equal(app.context.navigator.onLine, false, routePath);
    assert.equal(app.events.filter((entry) => entry.event.type === 'offline').length, 1, routePath);
    assert.equal(app.signal.getState().counts.nativeOfflineEvents, 1, routePath);
    assert.equal(app.signal.getState().counts.suppressedOfflineEvents, 0, routePath);
    assert.equal(app.signal.getState().lastOfflineEventSuppressionReason, '', routePath);
  }
});

test('offline signal blocks every remote transport while allowing local and XPUI shell resources', async () => {
  const app = loadOfflineSignal();
  app.signal.setMode('offline');

  await assert.rejects(() => app.context.fetch('https://example.com/data'), /blocked remote network request/);
  await assert.rejects(() => app.context.fetch('https://api.spotify.com/v1/me'), /blocked remote network request/);
  await assert.doesNotReject(() => app.context.fetch('http://127.0.0.1:43879/media/song.mp3'));
  await assert.doesNotReject(() => app.context.fetch('http://localhost:8000/health'));
  await assert.doesNotReject(() => app.context.fetch('https://xpui.app.spotify.com/assets/app.js'));
  await assert.doesNotReject(() => app.context.fetch('data:text/plain,ok'));

  const xhr = new app.context.XMLHttpRequest();
  xhr.open('GET', 'https://unrelated.example/api');
  assert.throws(() => xhr.send(), /blocked remote network request/);
  assert.throws(() => new app.context.WebSocket('wss://dealer.spotify.com'), /blocked remote network request/);

  const counts = app.signal.getState().counts;
  assert.equal(counts.blockedFetch, 2);
  assert.equal(counts.blockedXhr, 1);
  assert.equal(counts.blockedWebSocket, 1);

  app.signal.setMode('online');
  await assert.doesNotReject(() => app.context.fetch('https://example.com/data'));
});

test('entering offline aborts tracked fetch and XHR work and closes remote sockets', async () => {
  const app = loadOfflineSignal({ pendingRemoteFetch: true });
  const pendingFetch = app.context.fetch('https://example.com/pending').catch((error) => error);
  const xhr = new app.context.XMLHttpRequest();
  xhr.open('GET', 'https://example.com/xhr');
  xhr.send();
  const socket = new app.context.WebSocket('wss://example.com/socket');

  assert.equal(app.signal.getState().activeRemoteFetchCount, 1);
  assert.equal(app.signal.getState().activeRemoteXhrCount, 1);
  assert.equal(app.signal.getState().activeRemoteSocketCount, 1);

  app.signal.setMode('offline');
  const fetchError = await pendingFetch;
  const offlineEvent = app.events.find((entry) => entry.event.type === 'offline');

  assert.match(String(fetchError && fetchError.message), /blocked remote network request/);
  assert.equal(offlineEvent.activeRemoteFetchCount, 0);
  assert.equal(offlineEvent.activeRemoteXhrCount, 0);
  assert.equal(offlineEvent.activeRemoteSocketCount, 0);
  assert.equal(xhr.aborted, true);
  assert.equal(socket.closed, true);
  assert.equal(socket.closeCode, 1001);
  assert.equal(app.signal.getState().activeRemoteFetchCount, 0);
  assert.equal(app.signal.getState().activeRemoteXhrCount, 0);
  assert.equal(app.signal.getState().activeRemoteSocketCount, 0);
  assert.equal(app.signal.getState().counts.abortedFetch, 1);
  assert.equal(app.signal.getState().counts.abortedXhr, 1);
  assert.equal(app.signal.getState().counts.closedWebSocket, 1);
});

test('disabling simulation does not claim online while the physical navigator is offline', () => {
  const app = loadOfflineSignal({ physicalOnline: false });
  app.signal.setMode('offline');
  app.signal.setMode('online');

  assert.equal(app.signal.getState().active, false);
  assert.equal(app.context.navigator.onLine, false);
  assert.equal(app.events.some((entry) => entry.event.type === 'online'), false);
});

test('native connectivity events update physical navigator state without activating simulation', () => {
  const app = loadOfflineSignal({ physicalOnline: true });

  app.context.dispatchEvent(new app.context.Event('offline'));
  assert.equal(app.signal.getState().physicalOnline, false);
  assert.equal(app.context.navigator.onLine, false);
  assert.equal(app.signal.getState().active, false);

  app.context.dispatchEvent(new app.context.Event('online'));
  assert.equal(app.signal.getState().physicalOnline, true);
  assert.equal(app.context.navigator.onLine, true);
  assert.equal(app.signal.getState().active, false);
});

test('physical connectivity runs library preservation without activating simulation or redispatching offline', async () => {
  const calls = [];
  const guard = {
    getState() {
      return { status: calls.at(-1) || 'ready' };
    },
    captureBeforeOffline(options) {
      calls.push({
        action: 'capture',
        source: options.source,
        preferLastOnlineSnapshot: options.preferLastOnlineSnapshot,
        transitionSequence: options.transitionSequence
      });
    },
    settleAfterNativeOffline(options) {
      calls.push({
        action: 'settle',
        source: options.source,
        transitionSequence: options.transitionSequence
      });
      return Promise.resolve({ status: 'preserved' });
    },
    handleOnline(options) {
      calls.push({
        action: 'online',
        source: options && options.source
      });
    }
  };
  const app = loadOfflineSignal({
    physicalOnline: true,
    libraryGuard: guard
  });

  app.physical.online = false;
  app.context.dispatchEvent(new app.context.Event('offline'));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(app.signal.getState().active, false);
  assert.equal(app.signal.getState().physicalOnline, false);
  assert.equal(
    app.signal.getState().counts.nativeOfflineEvents,
    0,
    'the already-native physical event must not be dispatched again'
  );
  assert.deepEqual(calls.slice(0, 2), [
    {
      action: 'capture',
      source: 'physical-network',
      preferLastOnlineSnapshot: true,
      transitionSequence: 1
    },
    {
      action: 'settle',
      source: 'physical-network',
      transitionSequence: 1
    }
  ]);

  app.physical.online = true;
  app.context.dispatchEvent(new app.context.Event('online'));

  assert.equal(app.signal.getState().active, false);
  assert.equal(app.signal.getState().physicalOnline, true);
  assert.deepEqual(calls.at(-1), {
    action: 'online',
    source: 'physical-network'
  });
});
