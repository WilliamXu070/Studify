import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const root = process.cwd();
const modeStoreSource = fs.readFileSync(path.resolve(root, 'labs/spotx-lab/helpers/js-helper/studify/modeStore.js'), 'utf8');
const bridgeSource = fs.readFileSync(path.resolve(root, 'labs/spotx-lab/helpers/js-helper/studify/bridge.js'), 'utf8');

function fakeElement(tagName = 'div') {
  const attributes = new Map();
  const listeners = new Map();
  return {
    tagName,
    attributes,
    listeners,
    children: [],
    innerHTML: '',
    textContent: '',
    parentElement: null,
    style: {},
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.get(name) || null;
    },
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    remove() {
      this.removed = true;
    }
  };
}

function loadBridge({
  configuredMode = 'online',
  online = true,
  platform = 'windows'
} = {}) {
  const head = fakeElement('head');
  const body = fakeElement('body');
  const htmlAttributes = new Map();
  const listeners = new Map();
  let now = 1000;
  const context = {
    window: null,
    navigator: { onLine: online },
    document: {
      readyState: 'loading',
      head,
      body,
      documentElement: {
        setAttribute(name, value) {
          htmlAttributes.set(name, String(value));
        },
        getAttribute(name) {
          return htmlAttributes.get(name) || null;
        }
      },
      getElementById() {
        return null;
      },
      createElement(tagName) {
        return fakeElement(tagName);
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      addEventListener() {}
    },
    sessionStorage: {
      store: new Map(),
      getItem(key) {
        return this.store.has(key) ? this.store.get(key) : null;
      },
      setItem(key, value) {
        this.store.set(key, String(value));
      }
    },
    CustomEvent: function CustomEvent(type, init) {
      this.type = type;
      this.detail = init && init.detail;
    },
    Date: {
      now() {
        return now;
      }
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    dispatchEvent() {
      return true;
    },
    setTimeout(callback) {
      if (typeof callback === 'function') callback();
      return 1;
    },
    __studifyEmbeddedFixture: {
      studifyRuntimeConfig: {
        mode: configuredMode,
        platform,
        capabilities: {}
      }
    }
  };
  context.window = context;

  vm.createContext(context);
  new vm.Script(modeStoreSource).runInContext(context);
  new vm.Script(bridgeSource).runInContext(context);

  return {
    context,
    bridge: context.__studifyBridge,
    store: context.__studifyModeStore,
    listeners,
    body,
    advanceTime(milliseconds) {
      now += milliseconds;
    }
  };
}

test('bridge icon and attributes update when mode is forced offline', () => {
  const app = loadBridge({ configuredMode: 'online', online: true });
  const button = fakeElement('button');

  app.bridge.updateToggleElement(button);
  const onlineIcon = button.innerHTML;
  assert.equal(button.getAttribute('data-studify-mode'), 'online');
  assert.match(onlineIcon, /M12 3\.5a9 9 0 1 0/);

  app.store.set('offline');
  app.bridge.updateToggleElement(button);

  assert.equal(button.getAttribute('data-studify-mode'), 'offline');
  assert.notEqual(button.innerHTML, onlineIcon);
  assert.match(button.innerHTML, /M12 3\.5a9 9 0 0 1/);
});

test('bridge marks the button locked when browser network is offline', () => {
  const app = loadBridge({ configuredMode: 'online', online: true });
  const button = fakeElement('button');

  app.context.navigator.onLine = false;
  app.listeners.get('offline')();
  app.bridge.updateToggleElement(button);

  assert.equal(app.store.get(), 'offline');
  assert.equal(app.store.isOnlineLocked(), true);
  assert.equal(button.getAttribute('data-studify-mode'), 'offline');
  assert.equal(button.getAttribute('data-studify-online-locked'), 'true');
  assert.match(button.getAttribute('aria-label'), /online mode is locked/i);
});

test('bridge renders offline icon when external runtime forces offline', () => {
  const app = loadBridge({ configuredMode: 'online', online: true });
  const button = fakeElement('button');

  app.bridge.updateToggleElement(button);
  const onlineIcon = button.innerHTML;
  assert.equal(button.getAttribute('data-studify-mode'), 'online');

  app.context.__spotxLabRuntimeMode = 'offline';
  app.bridge.updateToggleElement(button);

  assert.equal(app.store.get(), 'offline');
  assert.equal(app.store.getLockReason(), 'spotx-runtime');
  assert.equal(button.getAttribute('data-studify-mode'), 'offline');
  assert.equal(button.getAttribute('data-studify-online-locked'), 'true');
  assert.notEqual(button.innerHTML, onlineIcon);
});

test('bridge toggle changes only the mode store and never invokes seed, routing, playback, or DOM adapters', async () => {
  const app = loadBridge({ configuredMode: 'online', online: true });
  const forbiddenCalls = [];
  const forbidden = new Proxy({}, {
    get(_target, property) {
      return () => forbiddenCalls.push(String(property));
    }
  });
  app.context.__studifyBackendClient = { setMode: forbidden.setMode };
  app.context.__studifyOfflineShell = forbidden;
  app.context.__studifyPlaylistScrollCapture = forbidden;
  app.context.__studifyPlaybackCoordinator = forbidden;
  app.context.__studifyNativePlaylistRowsAdapter = forbidden;

  const mode = await app.bridge.setStudifyMode('offline');

  assert.equal(mode, 'offline');
  assert.equal(app.store.get(), 'offline');
  assert.deepEqual(forbiddenCalls, []);
});

test('bridge click fallback toggles when pointerdown is absent and deduplicates normal pointer clicks', async () => {
  const app = loadBridge({
    configuredMode: 'online',
    online: true,
    platform: 'macos'
  });
  const event = () => ({
    preventDefault() {},
    stopPropagation() {},
    stopImmediatePropagation() {}
  });
  app.bridge.ensureButton();
  const button = app.body.children.find((child) =>
    child.getAttribute('data-studify-mode-toggle') === 'true'
  );
  assert.ok(button);

  button.listeners.get('pointerdown')(event());
  await Promise.resolve();
  assert.equal(app.store.get(), 'offline');

  button.listeners.get('click')(event());
  await Promise.resolve();
  assert.equal(app.store.get(), 'offline', 'the click following pointerdown must not toggle twice');

  app.store.set('online');
  app.advanceTime(1000);
  button.listeners.get('click')(event());
  await Promise.resolve();
  assert.equal(app.store.get(), 'offline', 'a click without recent pointerdown must toggle');
});

test('Mac gesture transactions survive missing click, deduplicate delivery, and preserve consecutive gestures', async () => {
  const app = loadBridge({
    configuredMode: 'online',
    online: true,
    platform: 'macos'
  });
  const transitions = [];
  const event = () => ({
    preventDefault() {},
    stopPropagation() {},
    stopImmediatePropagation() {}
  });
  app.store.subscribe((mode) => transitions.push(mode));
  app.bridge.ensureButton();
  const button = app.body.children.find((child) =>
    child.getAttribute('data-studify-mode-toggle') === 'true'
  );
  const deliverTwice = (type, gestureEvent = event()) => {
    const listener = button.listeners.get(type);
    if (!listener) return;
    listener(gestureEvent);
    listener(gestureEvent);
  };

  deliverTwice('pointerdown');
  deliverTwice('pointerup');
  await Promise.resolve();

  assert.equal(app.store.get(), 'offline');
  assert.deepEqual(
    transitions,
    ['offline'],
    'one physical Mac gesture must publish exactly one logical mode change'
  );

  deliverTwice('pointerdown');
  deliverTwice('pointerup');
  deliverTwice('click');
  await Promise.resolve();
  assert.equal(app.store.get(), 'online');
  assert.deepEqual(transitions, ['offline', 'online']);

  deliverTwice('pointerdown');
  deliverTwice('pointerup');
  app.advanceTime(5000);
  deliverTwice('click');
  await Promise.resolve();
  assert.equal(app.store.get(), 'offline');
  assert.deepEqual(transitions, ['offline', 'online', 'offline']);

  deliverTwice('pointerdown');
  deliverTwice('pointercancel');
  await Promise.resolve();
  assert.equal(app.store.get(), 'online');
  assert.deepEqual(transitions, ['offline', 'online', 'offline', 'online']);

  deliverTwice('pointerdown');
  deliverTwice('pointerup');
  deliverTwice('click');
  await Promise.resolve();
  assert.equal(app.store.get(), 'offline');
  assert.deepEqual(
    transitions,
    ['offline', 'online', 'offline', 'online', 'offline']
  );
});

test('bridge preserves the Windows click-only behavior', async () => {
  const app = loadBridge({
    configuredMode: 'online',
    online: true,
    platform: 'windows'
  });
  const event = {
    preventDefault() {},
    stopPropagation() {}
  };
  app.bridge.ensureButton();
  const button = app.body.children.find((child) =>
    child.getAttribute('data-studify-mode-toggle') === 'true'
  );

  button.listeners.get('click')(event);
  await Promise.resolve();

  assert.equal(app.store.get(), 'online');
});
