const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { pathToFileURL } = require("node:url");

const root = process.cwd();
const moduleUrl = (relativePath) =>
  pathToFileURL(path.resolve(root, relativePath)).href;

const likedSongsLookupUri =
  "spotify:playlist:37i9dQZF1F5p3rmiWPIYgZ";
const likedSongsUri = "spotify:collection:tracks";

function likedSongsLibraryFixture() {
  let libraryRoot;
  const link = {
    href: "https://xpui.app.spotify.com/collection/tracks",
    parentElement: null,
    textContent: "Liked Songs",
    getAttribute(name) {
      return name === "href" ? "/collection/tracks" : null;
    },
    querySelector() {
      return null;
    }
  };
  const row = {
    href: "",
    parentElement: null,
    textContent: "Liked Songs Pinned Playlist • William",
    getAttribute(name) {
      const attributes = {
        "data-encore-id": "listRow",
        "aria-labelledby":
          `listrow-title-${likedSongsLookupUri}`,
        "aria-setsize": "1",
        "aria-posinset": "1"
      };
      return attributes[name] || null;
    },
    querySelector(selector) {
      return selector === "a[href]" ? link : null;
    },
    scrollIntoView() {}
  };
  libraryRoot = {
    clientHeight: 0,
    scrollHeight: 0,
    parentElement: null,
    querySelectorAll(selector) {
      if (selector === "*") return [];
      return [row];
    }
  };
  row.parentElement = libraryRoot;
  link.parentElement = row;
  return {
    document: {
      querySelector() {
        return libraryRoot;
      }
    },
    Event: class Event {},
    setTimeout(callback) {
      callback();
      return 1;
    }
  };
}

test("Mac complete-library catalog canonicalizes Spotify's Liked Songs lookup identity from its real link route", async () => {
  const {
    buildMacNativeLibraryCatalogExpression
  } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const result = await vm.runInNewContext(
    buildMacNativeLibraryCatalogExpression({
      settleMs: 0
    }),
    likedSongsLibraryFixture()
  );

  assert.equal(result.complete, true);
  assert.deepEqual(
    Array.from(result.uris),
    [likedSongsUri]
  );
  assert.equal(
    result.uris.includes(likedSongsLookupUri),
    false
  );
});

test("Offline complete-library exercise targets the real Liked Songs link and verifies its canonical route", async () => {
  const {
    createActionRegistry
  } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  let route = "/";
  const pointerEvents = [];
  const context = {
    session: {
      async evaluate(expression) {
        if (expression.includes(
          "studify-macos-native-library-reveal-v1"
        )) {
          return {
            success: true,
            source:
              "studify-macos-native-library-reveal-v1",
            uri: likedSongsUri,
            passes: 0
          };
        }
        if (expression.includes("document.querySelectorAll")) {
          const usesCanonicalLink =
            expression.includes("/collection/tracks") &&
            expression.includes("a[href");
          return usesCanonicalLink
            ? {
                found: true,
                hitInsideTarget: true,
                center: { x: 180, y: 240 },
                target: { tagName: "a", role: "link" },
                hitTarget: { tagName: "span" }
              }
            : {
                found: false,
                visibleCount: 0
              };
        }
        if (expression.includes(
          "Platform.History.location"
        )) return route;
        throw new Error(
          `Unexpected evaluation: ${expression.slice(0, 120)}`
        );
      },
      async send(method, params) {
        pointerEvents.push({ method, params });
        if (
          method === "Input.dispatchMouseEvent" &&
          params.type === "mouseReleased"
        ) route = "/collection/tracks";
        return {};
      }
    },
    librarySelectionSnapshots: {
      "before-offline": {
        scope: "all-playlist-identities",
        visibleUris: [likedSongsUri]
      }
    }
  };

  const result = await createActionRegistry(context)
    .get("exercisePreservedLibraryEntriesWithRealPointer")({
      beforeLabel: "before-offline",
      strictTarget: true,
      requireExactRoute: true,
      timeoutMs: 5,
      intervalMs: 0
    });

  assert.equal(result.success, true);
  assert.equal(result.result.exercise.selectedCount, 1);
  assert.equal(
    result.result.exercise.records[0].expectedRoute,
    "/collection/tracks"
  );
  assert.equal(
    result.result.exercise.records[0].input,
    "cdp-coordinate-pointer"
  );
  assert.equal(
    pointerEvents.some((event) =>
      event.method === "Page.bringToFront"
    ),
    false
  );
});
