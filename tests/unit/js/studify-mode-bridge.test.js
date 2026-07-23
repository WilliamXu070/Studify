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
  return {
    tagName,
    attributes,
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
      return child;
    },
    addEventListener() {},
    remove() {
      this.removed = true;
    }
  };
}

function loadBridge({ configuredMode = 'online', online = true } = {}) {
  const head = fakeElement('head');
  const body = fakeElement('body');
  const htmlAttributes = new Map();
  const listeners = new Map();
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
    listeners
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
