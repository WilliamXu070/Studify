const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const sourcePath = path.resolve(process.cwd(), "labs/spotx-lab/helpers/js-helper/studify/playlistIconCache.js");
const source = fs.readFileSync(sourcePath, "utf8");

function loadCache() {
  const context = {
    window: null,
    document: {
      readyState: "complete",
      body: {
        querySelectorAll() {
          return [];
        }
      },
      addEventListener() {},
      querySelectorAll() {
        return [];
      }
    },
    setTimeout(callback) {
      callback();
    }
  };
  context.window = context;
  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);
  return context.__studifyPlaylistIconCache;
}

function fakeRow({ name, href, imageUrl }) {
  const img = {
    getAttribute(attribute) {
      return attribute === "src" ? imageUrl : "";
    }
  };
  return {
    innerText: name + "\nPlaylist",
    textContent: name + "\nPlaylist",
    getAttribute(attribute) {
      if (attribute === "href") return href;
      if (attribute === "aria-label") return name;
      return "";
    },
    querySelector(selector) {
      if (selector === "img[src]") return img;
      return null;
    }
  };
}

test("playlist icon cache deduplicates by playlist URI and stores URL references only", () => {
  const cache = loadCache();

  const first = cache.put({
    uri: "spotify:playlist:ABC",
    name: "Kale wll def like",
    imageUrl: "https://cdn.example/cover-small.jpg"
  });
  const duplicate = cache.put({
    href: "https://open.spotify.com/playlist/ABC?si=test",
    name: "Kale wll def like",
    imageUrl: "https://cdn.example/cover-small.jpg"
  });

  assert.equal(cache.size(), 1);
  assert.equal(first, duplicate);
  assert.equal(cache.get({ href: "/playlist/ABC" }).imageUrl, "https://cdn.example/cover-small.jpg");
});

test("playlist icon cache replaces existing reference instead of appending when a better URL appears", () => {
  const cache = loadCache();

  cache.put({
    uri: "spotify:playlist:ABC",
    name: "Kale wll def like",
    imageUrl: "blob:temporary-cover"
  });
  cache.put({
    uri: "spotify:playlist:ABC",
    name: "Kale wll def like",
    imageUrl: "https://cdn.example/cover-large.jpg"
  });

  assert.equal(cache.size(), 1);
  assert.equal(cache.get({ uri: "spotify:playlist:ABC" }).imageUrl, "https://cdn.example/cover-large.jpg");
});

test("playlist icon cache rejects base64 image copies to avoid memory waste", () => {
  const cache = loadCache();

  const result = cache.put({
    uri: "spotify:playlist:ABC",
    name: "Kale wll def like",
    imageUrl: "data:image/png;base64,AAAA"
  });

  assert.equal(result, null);
  assert.equal(cache.size(), 0);
});

test("playlist icon cache can capture playlist artwork from a rendered sidebar row", () => {
  const cache = loadCache();
  const row = fakeRow({
    name: "Kale wll def like",
    href: "/playlist/ABC",
    imageUrl: "https://cdn.example/sidebar.jpg"
  });

  const icon = cache.captureElement(row);

  assert.equal(cache.size(), 1);
  assert.equal(icon.key, "spotify:playlist:abc");
  assert.equal(icon.title, "Kale wll def like");
  assert.equal(icon.imageUrl, "https://cdn.example/sidebar.jpg");
});
