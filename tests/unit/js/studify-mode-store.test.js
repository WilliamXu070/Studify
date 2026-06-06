import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const sourcePath = path.resolve(process.cwd(), 'labs/spotx-lab/helpers/js-helper/studify/modeStore.js');
const source = fs.readFileSync(sourcePath, 'utf8');

function loadModeStore({ configuredMode = 'online', storedMode = '', online = true } = {}) {
  const storage = new Map();
  if (storedMode) {
    storage.set('studify-mode', storedMode);
  }

  const listeners = new Map();
  const attributes = new Map();
  const context = {
    window: null,
    navigator: { onLine: online },
    document: {
      documentElement: {
        setAttribute(name, value) {
          attributes.set(name, String(value));
        },
        getAttribute(name) {
          return attributes.get(name) || null;
        }
      }
    },
    sessionStorage: {
      getItem(key) {
        return storage.has(key) ? storage.get(key) : null;
      },
      setItem(key, value) {
        storage.set(key, String(value));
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
    __studifyEmbeddedFixture: {
      studifyRuntimeConfig: {
        mode: configuredMode
      }
    }
  };
  context.window = context;

  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  return {
    context,
    store: context.__studifyModeStore,
    storage,
    attributes,
    fire(type) {
      const listener = listeners.get(type);
      assert.equal(typeof listener, 'function', `${type} listener should be installed`);
      return listener();
    }
  };
}

test('configured online launch overrides stale stored offline mode', () => {
  const app = loadModeStore({ configuredMode: 'online', storedMode: 'offline', online: true });

  assert.equal(app.store.get(), 'online');
  assert.equal(app.storage.get('studify-mode'), 'online');
  assert.equal(app.attributes.get('data-studify-mode'), 'online');
  assert.equal(app.attributes.get('data-studify-network-offline'), 'false');
});

test('user mode changes persist and do not automatically revert', () => {
  const app = loadModeStore({ configuredMode: 'online', storedMode: '', online: true });

  assert.equal(app.store.get(), 'online');
  assert.equal(app.store.set('offline'), 'offline');
  assert.equal(app.store.get(), 'offline');
  assert.equal(app.storage.get('studify-mode'), 'offline');

  assert.equal(app.store.set('online'), 'online');
  assert.equal(app.store.get(), 'online');
  assert.equal(app.storage.get('studify-mode'), 'online');

  assert.equal(app.store.toggle(), 'offline');
  assert.equal(app.store.get(), 'offline');
});

test('browser offline event forces offline and blocks online until network returns', () => {
  const app = loadModeStore({ configuredMode: 'online', storedMode: '', online: true });

  app.context.navigator.onLine = false;
  app.fire('offline');

  assert.equal(app.store.get(), 'offline');
  assert.equal(app.store.isOnlineLocked(), true);
  assert.equal(app.attributes.get('data-studify-network-offline'), 'true');

  assert.equal(app.store.set('online'), 'offline');
  assert.equal(app.store.get(), 'offline');

  app.context.navigator.onLine = true;
  app.fire('online');

  assert.equal(app.store.get(), 'offline');
  assert.equal(app.store.isOnlineLocked(), false);
  assert.equal(app.attributes.get('data-studify-network-offline'), 'false');

  assert.equal(app.store.set('online'), 'online');
  assert.equal(app.store.get(), 'online');
});

test('external SpotX runtime offline forces Studify offline while browser remains online', () => {
  const app = loadModeStore({ configuredMode: 'online', storedMode: '', online: true });

  assert.equal(app.store.get(), 'online');
  app.context.__spotxLabRuntimeMode = 'offline';
  assert.equal(app.store.syncForcedOfflineState(), 'offline');

  assert.equal(app.store.get(), 'offline');
  assert.equal(app.store.isOnlineLocked(), true);
  assert.equal(app.store.getLockReason(), 'spotx-runtime');
  assert.equal(app.store.set('online'), 'offline');

  app.context.__spotxLabRuntimeMode = 'online';
  assert.equal(app.store.syncForcedOfflineState(), 'offline');
  assert.equal(app.store.isOnlineLocked(), false);
  assert.equal(app.store.set('online'), 'online');
});
