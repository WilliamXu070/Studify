(function installStudifyPlaylistIconCache(global) {
  if (!global || global.__studifyPlaylistIconCache && global.__studifyPlaylistIconCache.version === "1.0.0") {
    return;
  }

  const icons = new Map();
  const maxEntries = 1000;
  let observer = null;
  let scheduled = false;

  function now() {
    return Date.now ? Date.now() : new Date().getTime();
  }

  function normalizeText(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function cleanPlaylistName(value) {
    return String(value || "")
      .replace(/^Play\s+/i, "")
      .replace(/\s+Playlist\s*(?:\u2022|by).*/i, "")
      .trim();
  }

  function playlistIdFrom(value) {
    const text = String(value || "").trim();
    if (!text) return "";
    let match = text.match(/spotify:playlist:([^/?#\s]+)/i);
    if (match) return match[1];
    match = text.match(/playlist[/:]([^/?#\s]+)/i);
    if (match) return match[1];
    return "";
  }

  function keyFrom(entry) {
    const source = entry || {};
    const id = playlistIdFrom(source.key) ||
      playlistIdFrom(source.uri) ||
      playlistIdFrom(source.href) ||
      playlistIdFrom(source.url) ||
      playlistIdFrom(source.playlistUri) ||
      playlistIdFrom(source.playlistId) ||
      playlistIdFrom(source.id);
    if (id) return "spotify:playlist:" + String(id).toLowerCase();
    const title = normalizeText(source.name || source.title || source.label);
    return title ? "title:" + title : "";
  }

  function cleanImageUrl(value) {
    const text = String(value || "").trim();
    if (!text || /^data:/i.test(text)) return "";
    return text;
  }

  function imageScore(value) {
    const text = String(value || "");
    if (/^https?:/i.test(text)) return 100;
    if (/^blob:/i.test(text)) return 70;
    if (/^\//.test(text)) return 60;
    return text ? 40 : 0;
  }

  function evictOldestIfNeeded() {
    if (icons.size < maxEntries) return;
    let oldestKey = "";
    let oldestTime = Infinity;
    icons.forEach(function inspect(entry, key) {
      const time = Number(entry && entry.updatedAt || 0);
      if (time < oldestTime) {
        oldestTime = time;
        oldestKey = key;
      }
    });
    if (oldestKey) icons.delete(oldestKey);
  }

  function put(entry) {
    const source = entry || {};
    const imageUrl = cleanImageUrl(source.imageUrl || source.image || source.src);
    const key = keyFrom(source);
    if (!key || !imageUrl) return null;

    const existing = icons.get(key);
    if (existing) {
      if (existing.imageUrl === imageUrl) return existing;
      if (imageScore(imageUrl) < imageScore(existing.imageUrl)) return existing;
      const replacement = {
        key: key,
        title: String(source.name || source.title || existing.title || ""),
        imageUrl: imageUrl,
        href: String(source.href || existing.href || ""),
        uri: String(source.uri || existing.uri || ""),
        source: String(source.source || existing.source || "spotify-dom"),
        updatedAt: now()
      };
      icons.set(key, replacement);
      return replacement;
    }

    evictOldestIfNeeded();
    const next = {
      key: key,
      title: String(source.name || source.title || ""),
      imageUrl: imageUrl,
      href: String(source.href || ""),
      uri: String(source.uri || ""),
      source: String(source.source || "spotify-dom"),
      updatedAt: now()
    };
    icons.set(key, next);
    return next;
  }

  function get(entry) {
    const key = keyFrom(entry || {});
    return key ? icons.get(key) || null : null;
  }

  function attribute(node, name) {
    return node && typeof node.getAttribute === "function" ? node.getAttribute(name) || "" : "";
  }

  function first(node, selector) {
    return node && typeof node.querySelector === "function" ? node.querySelector(selector) : null;
  }

  function firstAll(root, selector) {
    try {
      return root && typeof root.querySelectorAll === "function" ? Array.prototype.slice.call(root.querySelectorAll(selector)) : [];
    }
    catch (error) {
      return [];
    }
  }

  function readBackgroundImageUrl(node) {
    const styleValue = attribute(node, "style") || node && node.style && node.style.backgroundImage || "";
    const match = String(styleValue).match(/url\((['"]?)(.*?)\1\)/i);
    return match ? cleanImageUrl(match[2]) : "";
  }

  function readImageUrl(row) {
    const img = first(row, "img[src]") || first(row, "img[data-src]");
    return cleanImageUrl(attribute(img, "src") || attribute(img, "data-src")) ||
      readBackgroundImageUrl(first(row, "[style*='background-image']")) ||
      readBackgroundImageUrl(row);
  }

  function readHref(row) {
    return attribute(row, "href") ||
      attribute(first(row, "a[href*='playlist']"), "href") ||
      attribute(first(row, "a[href*='/playlist/']"), "href") ||
      "";
  }

  function readName(row, fallback) {
    const explicit = fallback && (fallback.name || fallback.title || fallback.label);
    if (explicit) return cleanPlaylistName(explicit);
    const aria = attribute(row, "aria-label");
    if (aria && !/Your Library|Main|Create|Recents|Custom order|Search in/i.test(aria)) {
      return cleanPlaylistName(aria);
    }
    const text = String(row && (row.innerText || row.textContent) || "").trim();
    const line = text.split(/\n+/).map(function trim(value) { return value.trim(); }).filter(Boolean)[0] || "";
    return cleanPlaylistName(line);
  }

  function captureElement(row, fallback) {
    if (!row) return null;
    const seed = fallback || {};
    const href = seed.href || readHref(row);
    const name = readName(row, seed);
    const imageUrl = seed.imageUrl || readImageUrl(row);
    return put({
      key: seed.key,
      uri: seed.uri || href,
      href: href,
      name: name,
      title: name,
      imageUrl: imageUrl,
      source: "spotify-sidebar"
    });
  }

  function captureFromDocument(root) {
    const searchRoot = root || global.document;
    const selectors = [
      "#Desktop_LeftSidebar_Id [role='row']",
      "[data-testid='Root__nav-bar'] [role='row']",
      "[data-testid='left-sidebar'] [role='row']",
      "[data-testid='rootlist-link']",
      "a[href*='/playlist/']",
      "a[href*='playlist']"
    ];
    const seen = [];
    selectors.forEach(function collect(selector) {
      firstAll(searchRoot, selector).forEach(function add(node) {
        if (seen.indexOf(node) === -1) seen.push(node);
      });
    });
    seen.forEach(function capture(node) { captureElement(node); });
    return icons.size;
  }

  function scheduleCapture() {
    if (scheduled) return;
    scheduled = true;
    global.setTimeout(function runCapture() {
      scheduled = false;
      captureFromDocument();
    }, 250);
  }

  function start() {
    if (!global.document || !global.document.body) return;
    captureFromDocument();
    if (observer || typeof global.MutationObserver !== "function") return;
    observer = new global.MutationObserver(scheduleCapture);
    observer.observe(global.document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "style", "href", "aria-label"]
    });
  }

  function stop() {
    if (observer && typeof observer.disconnect === "function") observer.disconnect();
    observer = null;
    scheduled = false;
  }

  global.__studifyPlaylistIconCache = {
    version: "1.0.0",
    start: start,
    stop: stop,
    put: put,
    get: get,
    captureElement: captureElement,
    captureFromDocument: captureFromDocument,
    keyFrom: keyFrom,
    entries: function entries() { return Array.from(icons.values()); },
    size: function size() { return icons.size; },
    clear: function clear() { icons.clear(); }
  };

  if (global.document && global.document.readyState === "loading") {
    global.document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})(window);
