import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const root = process.cwd();
const modeStoreSource = fs.readFileSync(path.resolve(root, 'labs/spotx-lab/helpers/js-helper/studify/modeStore.js'), 'utf8');
const networkMonitorSource = fs.readFileSync(path.resolve(root, 'labs/spotx-lab/helpers/js-helper/studify/networkMonitor.js'), 'utf8');

function loadMonitor() {
  const attributes = new Map();
  const context = {
    window: null,
    navigator: { onLine: true },
    document: {
      readyState: 'complete',
      documentElement: {
        setAttribute(name, value) {
          attributes.set(name, String(value));
        },
        getAttribute(name) {
          return attributes.get(name) || null;
        }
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
    addEventListener() {},
    dispatchEvent() {
      return true;
    },
    setTimeout() {
      return 1;
    },
    clearTimeout() {},
    setInterval() {
      return 2;
    },
    clearInterval() {},
    fetch() {
      return Promise.resolve({});
    },
    __studifyEmbeddedFixture: {
      studifyRuntimeConfig: {
        mode: 'online',
        networkMonitor: {
          enabled: true,
          failThreshold: 2,
          recoverThreshold: 2,
          intervalMs: 5000,
          timeoutMs: 1000
        }
      }
    }
  };
  context.window = context;

  vm.createContext(context);
  new vm.Script(modeStoreSource).runInContext(context);
  new vm.Script(networkMonitorSource).runInContext(context);

  return {
    context,
    attributes,
    store: context.__studifyModeStore,
    monitor: context.__studifyNetworkMonitor
  };
}

test('network monitor failures force Studify offline after threshold', () => {
  const app = loadMonitor();

  assert.equal(app.store.get(), 'online');
  assert.equal(app.store.isOnlineLocked(), false);

  app.monitor.recordProbeResult(false, 'failed once');
  assert.equal(app.store.get(), 'online');
  assert.equal(app.store.isOnlineLocked(), false);

  app.monitor.recordProbeResult(false, 'failed twice');
  assert.equal(app.store.get(), 'offline');
  assert.equal(app.store.isOnlineLocked(), true);
  assert.equal(app.store.getLockReason(), 'studify-network-probe');
  assert.equal(app.attributes.get('data-studify-network-offline'), 'true');
});

test('network monitor recovery unlocks online without forcing current offline mode online', () => {
  const app = loadMonitor();

  app.monitor.recordProbeResult(false, 'failed once');
  app.monitor.recordProbeResult(false, 'failed twice');
  assert.equal(app.store.get(), 'offline');
  assert.equal(app.store.isOnlineLocked(), true);

  app.monitor.recordProbeResult(true);
  assert.equal(app.store.get(), 'offline');
  assert.equal(app.store.isOnlineLocked(), true);

  app.monitor.recordProbeResult(true);
  assert.equal(app.store.get(), 'offline');
  assert.equal(app.store.isOnlineLocked(), false);
  assert.equal(app.attributes.get('data-studify-network-offline'), 'false');

  assert.equal(app.store.set('online'), 'online');
  assert.equal(app.store.get(), 'online');
});
