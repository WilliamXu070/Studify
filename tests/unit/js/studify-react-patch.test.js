import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const sourcePath = path.resolve(process.cwd(), 'labs/spotx-lab/helpers/js-helper/studify/reactPatch.js');
const source = fs.readFileSync(sourcePath, 'utf8');

function fakeElement(tagName = 'div') {
  const attributes = new Map();
  const children = [];
  const listeners = new Map();
  return {
    tagName: tagName.toUpperCase(),
    parentElement: null,
    nextSibling: null,
    style: {},
    attributes,
    children,
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.get(name) || null;
    },
    appendChild(child) {
      child.parentElement = this;
      children.push(child);
      return child;
    },
    addEventListener(type, listener) {
      const callbacks = listeners.get(type) || [];
      callbacks.push(listener);
      listeners.set(type, callbacks);
    },
    removeEventListener(type, listener) {
      const callbacks = listeners.get(type) || [];
      listeners.set(type, callbacks.filter((callback) => callback !== listener));
    },
    insertBefore(child, before) {
      child.parentElement = this;
      const index = children.indexOf(before);
      if (index >= 0) children.splice(index, 0, child);
      else children.push(child);
      return child;
    },
    remove() {
      this.removed = true;
    },
    getBoundingClientRect() {
      return { width: 48, height: 48, top: 8, left: 100, x: 100, y: 8 };
    }
  };
}

function findElementById(root, id) {
  if (!root) return null;
  if (root.getAttribute && root.getAttribute('id') === id) return root;
  for (const child of root.children || []) {
    const found = findElementById(child, id);
    if (found) return found;
  }
  return null;
}

test('React patch mounts when webpack exposes module factories without require cache', () => {
  const body = fakeElement('body');
  const head = fakeElement('head');
  const profileParent = fakeElement('div');
  const profileButton = fakeElement('button');
  profileButton.setAttribute('data-testid', 'user-widget-link');
  profileParent.appendChild(profileButton);
  body.appendChild(profileParent);

  let renderedElement = null;
  const React = {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children };
    },
    useState(initial) {
      return [initial, () => {}];
    },
    useEffect() {},
    useMemo(factory) {
      return factory();
    },
    useCallback(callback) {
      return callback;
    }
  };
  const ReactDOM = {
    createRoot(host) {
      return {
        render(element) {
          renderedElement = { host, element };
        }
      };
    }
  };

  function webpackRequire(id) {
    if (id === '30758') return React;
    if (id === '19481') return ReactDOM;
    return {};
  }
  webpackRequire.m = {
    30758: function reactFactory() { return 'createElement useState useEffect Children PureComponent'; },
    19481: function reactDomFactory() { return 'createRoot hydrateRoot unmountComponentAtNode findDOMNode react-dom'; }
  };

  const context = {
    window: null,
    document: {
      readyState: 'complete',
      body,
      head,
      getElementById(id) {
        return findElementById(head, id) || findElementById(body, id);
      },
      querySelector(selector) {
        if (selector === "[data-testid='user-widget-link']") return profileButton;
        if (selector === "[data-studify-react-toggle-host='true']") return null;
        return null;
      },
      querySelectorAll() {
        return [];
      },
      createElement: fakeElement
    },
    getComputedStyle() {
      return { display: 'block', visibility: 'visible', opacity: '1' };
    },
    MutationObserver: null,
    addEventListener() {},
    removeEventListener() {},
    setTimeout(callback) {
      callback();
      return 1;
    },
    __studifyWebpackRequire: webpackRequire,
    webpackChunkclient_web: [],
    __studifyModeStore: {
      get() { return 'online'; },
      subscribe() { return () => {}; },
      isOnlineLocked() { return false; }
    },
    __studifyBridge: {
      preferReactPatch() { return true; },
      ensureStyle() {},
      iconSvg() { return '<svg></svg>'; },
      toggleStudifyMode() { return Promise.resolve('offline'); }
    }
  };
  context.window = context;

  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  assert.equal(typeof context.__studifyReactPatch.mount, 'function');
  assert.equal(typeof context.__studifyReactPatch.isMounted, 'function');
  assert.equal(context.__studifyReactPatch.isMounted(), true);
  assert.ok(context.__studifyReactPatch.getHost());
  assert.ok(renderedElement);
  assert.equal(renderedElement.element.type.name, 'StudifyModeButton');
});

test('React-mounted mode button selection toggles Studify mode', async () => {
  const body = fakeElement('body');
  const head = fakeElement('head');
  const profileParent = fakeElement('div');
  const profileButton = fakeElement('button');
  profileButton.setAttribute('data-testid', 'user-widget-link');
  profileParent.appendChild(profileButton);
  body.appendChild(profileParent);

  let renderedElement = null;
  const stateValues = [];
  const React = {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children };
    },
    useState(initial) {
      let value = initial;
      return [value, (next) => {
        value = next;
        stateValues.push(next);
      }];
    },
    useEffect() {},
    useMemo(factory) {
      return factory();
    },
    useCallback(callback) {
      return callback;
    }
  };
  const ReactDOM = {
    createRoot(host) {
      return {
        render(element) {
          renderedElement = { host, element };
        }
      };
    }
  };

  function webpackRequire(id) {
    if (id === '30758') return React;
    if (id === '19481') return ReactDOM;
    return {};
  }
  webpackRequire.m = {
    30758: function reactFactory() { return 'createElement useState useEffect Children PureComponent'; },
    19481: function reactDomFactory() { return 'createRoot hydrateRoot unmountComponentAtNode findDOMNode react-dom'; }
  };

  let mode = 'online';
  const context = {
    window: null,
    document: {
      readyState: 'complete',
      body,
      head,
      getElementById(id) {
        return findElementById(head, id) || findElementById(body, id);
      },
      querySelector(selector) {
        if (selector === "[data-testid='user-widget-link']") return profileButton;
        if (selector === "[data-studify-react-toggle-host='true']") return null;
        return null;
      },
      querySelectorAll() {
        return [];
      },
      createElement: fakeElement
    },
    getComputedStyle() {
      return { display: 'block', visibility: 'visible', opacity: '1' };
    },
    MutationObserver: null,
    addEventListener() {},
    removeEventListener() {},
    setTimeout(callback) {
      callback();
      return 1;
    },
    __studifyWebpackRequire: webpackRequire,
    webpackChunkclient_web: [],
    __studifyModeStore: {
      get() { return mode; },
      subscribe() { return () => {}; },
      isOnlineLocked() { return false; }
    },
    __studifyBridge: {
      preferReactPatch() { return true; },
      ensureStyle() {},
      iconSvg() { return '<svg></svg>'; },
      toggleStudifyMode() {
        mode = mode === 'offline' ? 'online' : 'offline';
        return Promise.resolve(mode);
      }
    }
  };
  context.window = context;

  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  assert.equal(context.__studifyReactPatch.isMounted(), true);
  assert.equal(mode, 'online');

  const buttonElement = renderedElement.element.type(renderedElement.element.props || {});
  buttonElement.props.onPointerDown({
    preventDefault() {},
    stopPropagation() {}
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(mode, 'offline');
  assert.equal(stateValues.length, 1);
  assert.equal(stateValues[0], 'offline');
});
