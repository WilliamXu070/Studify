import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
import test from "node:test";

const sourcePath = path.resolve(
  process.cwd(),
  "labs/spotx-lab/helpers/js-helper/studify/nativeLibrarySelectionGuard.js"
);
const source = fs.readFileSync(sourcePath, "utf8");

class FakeNode {
  constructor(attrs = {}, text = "") {
    this.attrs = new Map(Object.entries(attrs).map(([name, value]) => [name, String(value)]));
    this.textContent = text;
    this.parentNode = null;
    this.children = [];
    this.clickCount = 0;
    this.onClick = null;
  }

  append(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  getAttribute(name) {
    return this.attrs.has(name) ? this.attrs.get(name) : null;
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }

  matches(selector) {
    if (selector.includes("[data-encore-id='chip']") && this.getAttribute("data-encore-id") !== "chip") return false;
    if (selector.includes("[aria-label='Downloaded' i]") && this.getAttribute("aria-label")?.toLowerCase() !== "downloaded") return false;
    if (selector === "[role='option']" && this.getAttribute("role") !== "option") return false;
    return true;
  }

  closest(selector) {
    let current = this;
    while (current) {
      if (selector === "[role='option']" && current.getAttribute("role") === "option") return current;
      if (selector.includes("[data-encore-id='chip']") && current.matches(selector)) return current;
      current = current.parentNode;
    }
    return null;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  querySelectorAll(selector) {
    const all = [];
    const visit = (node) => {
      for (const child of node.children) {
        all.push(child);
        visit(child);
      }
    };
    visit(this);
    if (selector.includes("[data-encore-id='chip'][aria-label]")) {
      return all.filter((node) => node.getAttribute("data-encore-id") === "chip" && node.getAttribute("aria-label"));
    }
    if (selector.includes("[data-encore-id='chip'][aria-label='Downloaded' i]")) {
      return all.filter((node) => node.getAttribute("data-encore-id") === "chip" &&
        node.getAttribute("aria-label")?.toLowerCase() === "downloaded");
    }
    if (selector.includes("[data-encore-id='chip'][aria-label='Playlists' i]")) {
      return all.filter((node) => node.getAttribute("data-encore-id") === "chip" &&
        node.getAttribute("aria-label")?.toLowerCase() === "playlists");
    }
    if (selector.includes("[role='row']") || selector.includes("[aria-labelledby*='spotify:")) {
      return all.filter((node) => node.getAttribute("role") === "row");
    }
    return [];
  }

  click() {
    this.clickCount += 1;
    if (typeof this.onClick === "function") this.onClick();
    const chip = this.querySelector("[data-encore-id='chip'][aria-label='Downloaded' i]");
    if (chip) chip.setAttribute("aria-checked", chip.getAttribute("aria-checked") === "true" ? "false" : "true");
  }

  getBoundingClientRect() {
    return { width: 400, height: 80 };
  }
}

function createHarness({ downloadedSelected = false, homeVisible = true } = {}) {
  const listeners = new Map();
  const library = new FakeNode();
  const option = library.append(new FakeNode({ role: "option" }));
  const downloaded = option.append(new FakeNode({
    "data-encore-id": "chip",
    "aria-label": "Downloaded",
    "aria-checked": downloadedSelected ? "true" : "false"
  }, "Downloaded"));
  const playlistsOption = library.append(new FakeNode({ role: "option" }));
  const playlists = playlistsOption.append(new FakeNode({
    "data-encore-id": "chip",
    "aria-label": "Playlists",
    "aria-checked": "false"
  }, "Playlists"));

  const rows = [
    new FakeNode({ role: "row", "aria-labelledby": "listrow-title-spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA" }),
    new FakeNode({ role: "row", "aria-labelledby": "listrow-title-spotify:playlist:BBBBBBBBBBBBBBBBBBBBBB" }),
    new FakeNode({ role: "row", "aria-labelledby": "listrow-title-spotify:collection:tracks" })
  ];
  rows.forEach((row) => library.append(row));
  const heading = new FakeNode({}, "You're offline");
  let activeLibrary = library;

  const document = {
    body: new FakeNode(),
    querySelector(selector) {
      if (selector.includes("Your Library") || selector.includes("main-yourLibraryX")) return activeLibrary;
      return null;
    },
    querySelectorAll(selector) {
      if (selector.includes("heading") || selector.includes("main h1")) return homeVisible ? [heading] : [];
      return [];
    },
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    removeEventListener(type) {
      listeners.delete(type);
    }
  };

  class MutationObserver {
    constructor(handler) {
      this.handler = handler;
    }
    observe() {}
    disconnect() {}
  }

  function CustomEvent(type, init) {
    this.type = type;
    this.detail = init?.detail;
  }

  const context = {
    window: null,
    document,
    MutationObserver,
    CustomEvent,
    Date,
    setTimeout,
    clearTimeout,
    dispatchEvent() {
      return true;
    }
  };
  context.window = context;
  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  return {
    api: context.__studifyNativeLibrarySelectionGuard,
    downloaded,
    option,
    playlists,
    playlistsOption,
    rows,
    listeners,
    replaceLibrary(nextLibrary) {
      activeLibrary = nextLibrary;
    },
    hideAllButFirstRow() {
      library.children = library.children.filter((node) => node.getAttribute("role") === "option" || node === rows[0]);
      playlistsOption.onClick = () => {
        rows.slice(1).forEach((row) => {
          if (!library.children.includes(row)) library.append(row);
        });
      };
    },
    applyAutomaticDownloadedFilter() {
      downloaded.setAttribute("aria-checked", "true");
      library.children = library.children.filter((node) =>
        node.getAttribute("role") === "option" || node === rows[0]
      );
      option.onClick = () => {
        rows.slice(1).forEach((row) => {
          if (!library.children.includes(row)) library.append(row);
        });
      };
    }
  };
}

test("removes only the Downloaded filter added by Spotify's offline transition", async () => {
  const harness = createHarness();
  const captured = harness.api.captureBeforeOffline({ transitionSequence: 7 });
  assert.deepEqual(Array.from(captured.preSelectedFilters), []);
  assert.equal(captured.beforeOfflineUris.length, 3);

  harness.downloaded.setAttribute("aria-checked", "true");
  const settled = await harness.api.settleAfterNativeOffline({ transitionSequence: 7, timeoutMs: 0 });

  assert.equal(harness.option.clickCount, 1);
  assert.equal(harness.downloaded.getAttribute("aria-checked"), "false");
  assert.equal(settled.autoDownloadedDetected, true);
  assert.equal(settled.restorationAttempts, 1);
  assert.equal(settled.successfulRestorations, 1);
  assert.equal(settled.nativeOfflineHomeObserved, true);
  assert.deepEqual(Array.from(settled.missingAfterOfflineUris), []);
});

test("preserves an intentionally selected Downloaded filter", async () => {
  const harness = createHarness({ downloadedSelected: true });
  harness.api.captureBeforeOffline({ transitionSequence: 2 });
  const settled = await harness.api.settleAfterNativeOffline({ transitionSequence: 2, timeoutMs: 0 });

  assert.equal(harness.option.clickCount, 0);
  assert.equal(harness.downloaded.getAttribute("aria-checked"), "true");
  assert.equal(settled.downloadedWasSelected, true);
  assert.equal(settled.autoDownloadedDetected, false);
});

test("does not fight a user selecting Downloaded after entering offline", () => {
  const harness = createHarness();
  harness.api.captureBeforeOffline({ transitionSequence: 3 });
  harness.listeners.get("click")({ target: harness.downloaded });
  harness.downloaded.setAttribute("aria-checked", "true");

  assert.equal(harness.api.preserveSelection(), false);
  assert.equal(harness.option.clickCount, 0);
  assert.equal(harness.api.getState().userDownloadedSelectionChanged, true);
});

test("reapplies the transition selection policy after Spotify remounts the sidebar", () => {
  const harness = createHarness();
  harness.api.captureBeforeOffline({ transitionSequence: 4 });

  const replacement = new FakeNode();
  const option = replacement.append(new FakeNode({ role: "option" }));
  const downloaded = option.append(new FakeNode({
    "data-encore-id": "chip",
    "aria-label": "Downloaded",
    "aria-checked": "true"
  }, "Downloaded"));
  replacement.append(new FakeNode({
    role: "row",
    "aria-labelledby": "listrow-title-spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA"
  }));
  harness.replaceLibrary(replacement);

  assert.equal(harness.api.preserveSelection(), true);
  assert.equal(option.clickCount, 1);
  assert.equal(downloaded.getAttribute("aria-checked"), "false");
  assert.equal(harness.api.getState().successfulRestorations, 1);
});

test("does not select a new Playlists filter when native rows are still remounting", async () => {
  const harness = createHarness();
  harness.api.captureBeforeOffline({ transitionSequence: 5 });
  harness.hideAllButFirstRow();

  const settled = await harness.api.settleAfterNativeOffline({ transitionSequence: 5, timeoutMs: 0 });

  assert.equal(harness.playlistsOption.clickCount, 0);
  assert.equal(settled.libraryRefreshAttempts, 0);
  assert.ok(settled.missingAfterOfflineUris.length > 0);
  assert.equal(harness.option.clickCount, 0);
});

test("physical Offline uses the last Online selection when Spotify filters before the helper listener", async () => {
  const harness = createHarness();
  harness.applyAutomaticDownloadedFilter();

  const captured = harness.api.captureBeforeOffline({
    transitionSequence: 9,
    source: "physical-network",
    preferLastOnlineSnapshot: true
  });
  const settled = await harness.api.settleAfterNativeOffline({
    transitionSequence: 9,
    source: "physical-network",
    timeoutMs: 0
  });

  assert.deepEqual(Array.from(captured.preSelectedFilters), []);
  assert.equal(captured.downloadedWasSelected, false);
  assert.equal(captured.beforeOfflineUris.length, 3);
  assert.equal(harness.option.clickCount, 1);
  assert.equal(harness.downloaded.getAttribute("aria-checked"), "false");
  assert.deepEqual(Array.from(settled.missingAfterOfflineUris), []);
});
