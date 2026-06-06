import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const sourcePath = path.resolve(process.cwd(), 'labs/spotx-lab/helpers/js-helper/studify/downloadInterceptor.js');
const source = fs.readFileSync(sourcePath, 'utf8');

function makeButton() {
  return {
    style: {},
    textContent: '',
    innerText: '',
    getAttribute(name) {
      if (name === 'aria-label') return 'Download';
      return null;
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

test('download interceptor suppresses playlist download clicks and records hello world', () => {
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
      href: 'https://xpui.app.spotify.com/playlist/testplaylist'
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

  assert.equal(context.__studifyDownloadInterceptor.version, '1.0.0');
  assert.equal(context.__studifyDownloadInterceptor.interceptCount, 1);
  assert.equal(context.__studifyDownloadInterceptor.lastEvent.message, 'hello world');
  assert.equal(context.__studifyDownloadInterceptor.lastEvent.playlist.name, 'Kale wll def like');
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(immediateStopped, true);
  assert.deepEqual(context.dispatchedEvents.map((event) => event.type), [
    'studify:download-intercept',
    'studify:playlist-download-requested',
  ]);
});
