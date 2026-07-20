import argparse
import json
import sys
import time

from playwright.sync_api import sync_playwright


def fail(reason, **extra):
    payload = {"success": False, "reason": reason}
    payload.update(extra)
    print(json.dumps(payload, separators=(",", ":")))
    return 1


def visible_box(node, page=None):
    try:
        box = node.bounding_box()
    except Exception:
        return None
    if not box or box.get("width", 0) < 2 or box.get("height", 0) < 2:
        return None
    if page is not None:
        try:
            viewport = page.evaluate("() => ({ width: window.innerWidth || 0, height: window.innerHeight || 0 })")
        except Exception:
            viewport = page.viewport_size or {}
        width = viewport.get("width") or 0
        height = viewport.get("height") or 0
        if width > 0 and height > 0:
            right = box.get("x", 0) + box.get("width", 0)
            bottom = box.get("y", 0) + box.get("height", 0)
            if right <= 0 or bottom <= 0 or box.get("x", 0) >= width or box.get("y", 0) >= height:
                return None
    return box


def center(box):
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def choose_spotify_page(browser):
    pages = []
    for context in browser.contexts:
        pages.extend(context.pages)
    for page in pages:
        title = ""
        try:
            title = page.title()
        except Exception:
            title = ""
        url = getattr(page, "url", "") or ""
        if "spotify" in url.lower() or "xpui" in url.lower() or "spotify" in title.lower():
            return page
    if pages:
        return pages[0]
    raise RuntimeError("No pages available from CDP session.")


def page_state(page):
    return page.evaluate(
        """
        () => ({
          href: location.href,
          title: document.title,
          heading: (() => {
            const visible = (node) => {
              if (!node || !node.getBoundingClientRect) return false;
              const rect = node.getBoundingClientRect();
              if (!rect || rect.width < 2 || rect.height < 2) return false;
              const style = getComputedStyle(node);
              return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity || 1) > 0;
            };
            const normalize = (value) => String(value || '').replace(/\\s+/g, ' ').trim().toLowerCase();
            const headings = Array.from(document.querySelectorAll("h1"))
              .filter(visible)
              .map((node, index) => {
                const rect = node.getBoundingClientRect();
                return {
                  text: String(node.textContent || '').trim(),
                  area: Math.max(1, rect.width || 1) * Math.max(1, rect.height || 1),
                  x: rect.left,
                  index
                };
              })
              .filter((entry) => entry.text && normalize(entry.text) !== 'your library')
              .sort((a, b) => b.area - a.area || a.x - b.x || a.index - b.index);
            if (headings[0]) return headings[0].text;
            const node = document.querySelector("h1");
            return node ? String(node.textContent || '').trim() : '';
          })(),
          playPauseAria: (() => {
            const node = document.querySelector("[data-testid='control-button-playpause'],[data-testid='play-pause-button']");
            return node ? String(node.getAttribute('aria-label') || node.getAttribute('title') || '') : '';
          })(),
          rowCount: (() => {
            const visible = (node) => {
              if (!node || !node.getBoundingClientRect) return false;
              const rect = node.getBoundingClientRect();
              if (!rect || rect.width < 2 || rect.height < 2) return false;
              const style = getComputedStyle(node);
              return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity || 1) > 0;
            };
            return Array.from(document.querySelectorAll("[role='row'][aria-rowindex],[data-testid='tracklist-row']"))
              .filter(visible)
              .filter((row) => {
                const text = String(row.textContent || '');
                return row.querySelector("a[href*='/track/'],button[aria-label^='Play'],button[aria-label^='Pause']") || /\\d+:\\d{2}/.test(text);
              }).length;
          })()
        })
        """
    )


def wait_until(page, predicate, timeout_ms, interval_ms=250):
    deadline = time.time() + (timeout_ms / 1000)
    last = None
    while time.time() < deadline:
        last = predicate()
        if last:
            return last
        time.sleep(interval_ms / 1000)
    return last


def track_rows(page):
    return page.evaluate(
        """
        () => {
          const visible = (node) => {
            if (!node || !node.getBoundingClientRect) return false;
            const rect = node.getBoundingClientRect();
            if (!rect || rect.width < 2 || rect.height < 2) return false;
            const style = getComputedStyle(node);
            return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity || 1) > 0;
          };
          return Array.from(document.querySelectorAll("[role='row'][aria-rowindex],[data-testid='tracklist-row']"))
            .filter(visible)
            .map((row) => {
              const rect = row.getBoundingClientRect();
              const playButton = Array.from(row.querySelectorAll("button")).find((button) => {
                if (!visible(button)) return false;
                const label = String(button.getAttribute('aria-label') || button.getAttribute('title') || '').toLowerCase();
                return label.startsWith('play') || label.startsWith('pause');
              });
              const playRect = playButton ? playButton.getBoundingClientRect() : null;
              const text = String(row.textContent || '').trim();
              const isTrack = Boolean(row.querySelector("a[href*='/track/']")) ||
                Boolean(playButton) ||
                /\\d+:\\d{2}/.test(text);
              return {
                text: text.slice(0, 260),
                ariaRowIndex: row.getAttribute('aria-rowindex') || '',
                isTrack,
                x: rect.left,
                y: rect.top,
                width: rect.width,
                height: rect.height,
                playButton: playRect ? {
                  x: playRect.left,
                  y: playRect.top,
                  width: playRect.width,
                  height: playRect.height,
                  label: playButton.getAttribute('aria-label') || playButton.getAttribute('title') || ''
                } : null
              };
            })
            .filter((row) => row.isTrack)
            .sort((a, b) => a.y - b.y);
        }
        """
    )


def open_playlist(page, payload):
    playlist = str(payload.get("playlist") or "").strip()
    if not playlist:
        return {"success": False, "action": "openPlaylist", "reason": "resolved-playlist-required"}
    playlist_id = str(payload.get("playlistId") or "")
    timeout_ms = int(payload.get("timeoutMs") or 20000)

    existing = page_state(page)
    if (playlist.lower() in existing.get("heading", "").lower() or playlist.lower() in existing.get("title", "").lower()) and existing.get("rowCount", 0) > 0:
        return {"success": True, "action": "openPlaylist", "alreadyOpen": True, "state": existing}

    selector_parts = []
    if playlist_id:
        selector_parts.extend([f"a[href='/playlist/{playlist_id}']", f"a[href*='/playlist/{playlist_id}']"])
    selector_parts.extend([
        "[data-testid='Root__nav-bar'] a[href^='/playlist/']",
        "[data-testid='left-sidebar'] a[href^='/playlist/']",
        "#Desktop_LeftSidebar_Id a[href^='/playlist/']",
        "a[href^='/playlist/']",
        "a[href*='/playlist/']",
    ])

    candidates = []
    for selector in selector_parts:
        for node in page.locator(selector).all():
            box = visible_box(node)
            if not box:
                continue
            try:
                text = (node.inner_text(timeout=500) or "").strip()
            except Exception:
                text = ""
            try:
                title = node.get_attribute("title") or ""
                href = node.get_attribute("href") or ""
            except Exception:
                title = ""
                href = ""
            haystack = f"{text} {title} {href}".lower()
            score = 0
            if playlist_id and playlist_id.lower() in href.lower():
                score += 20
            if playlist.lower() in haystack:
                score += 10
            if score <= 0:
                continue
            candidates.append({"node": node, "box": box, "text": text, "title": title, "href": href, "score": score})

    if not candidates:
        return {"success": False, "action": "openPlaylist", "reason": "playlist-link-not-visible", "state": existing}

    candidates.sort(key=lambda item: (-item["score"], item["box"]["y"], item["box"]["x"]))
    target = candidates[0]
    try:
        target["node"].scroll_into_view_if_needed(timeout=2000)
        time.sleep(0.2)
        scrolled_box = visible_box(target["node"], page)
        if scrolled_box:
            target["box"] = scrolled_box
    except Exception:
        pass
    if not visible_box(target["node"], page):
        return {
            "success": False,
            "action": "openPlaylist",
            "reason": "playlist-link-not-in-viewport-after-scroll",
            "clicked": {"href": target["href"], "text": target["text"][:120]},
            "state": page_state(page),
        }
    x, y = center(target["box"])
    page.mouse.click(x, y)

    opened = wait_until(
        page,
        lambda: page_state(page)
        if (playlist.lower() in page_state(page).get("heading", "").lower() or playlist.lower() in page_state(page).get("title", "").lower()) and page_state(page).get("rowCount", 0) > 0
        else None,
        timeout_ms,
    )

    if not opened:
        return {
            "success": False,
            "action": "openPlaylist",
            "reason": "playlist-did-not-load-rows",
            "clicked": {"x": x, "y": y, "href": target["href"], "text": target["text"][:120]},
            "state": page_state(page),
        }

    page.evaluate(
        """
        ({ name, href }) => {
          window.__studifyLastOpenedPlaylist = {
            name,
            label: name,
            href,
            capturedAt: Date.now(),
            source: 'playwright-open-playlist'
          };
        }
        """,
        {"name": playlist, "href": target["href"] or (f"/playlist/{playlist_id}" if playlist_id else "")},
    )

    return {
        "success": True,
        "action": "openPlaylist",
        "clicked": {"x": x, "y": y, "href": target["href"], "text": target["text"][:120]},
        "state": opened,
    }


def play_first_track(page, payload):
    index = int(payload.get("index") or 0)
    timeout_ms = int(payload.get("timeoutMs") or 15000)

    rows = wait_until(page, lambda: track_rows(page) or None, timeout_ms)
    if not rows:
        return {"success": False, "action": "playFirstTrack", "reason": "track-rows-not-visible", "state": page_state(page)}

    row = rows[index] if index < len(rows) else rows[0]
    row_y = row["y"] + row["height"] / 2
    page.mouse.move(row["x"] + 24, row_y)
    time.sleep(0.2)

    rows_after_hover = track_rows(page)
    row = rows_after_hover[index] if rows_after_hover and index < len(rows_after_hover) else row
    if row.get("playButton"):
        box = row["playButton"]
        x = box["x"] + box["width"] / 2
        y = box["y"] + box["height"] / 2
    else:
        x = row["x"] + min(28, max(12, row["width"] * 0.03))
        y = row["y"] + row["height"] / 2

    before = page_state(page)
    page.mouse.click(x, y)
    after = wait_until(
        page,
        lambda: page_state(page)
        if "pause" in page_state(page).get("playPauseAria", "").lower()
        else None,
        timeout_ms,
    )

    return {
        "success": bool(after),
        "action": "playFirstTrack",
        "clicked": {"x": x, "y": y, "rowText": row.get("text", "")[:180]},
        "before": before,
        "after": after or page_state(page),
        "reason": "" if after else "bottom-playpause-did-not-enter-pause-state",
    }


def click_bottom_play_pause(page, payload):
    timeout_ms = int(payload.get("timeoutMs") or 5000)
    selector = "[data-testid='control-button-playpause'],[data-testid='play-pause-button']"
    button = page.locator(selector).first
    try:
        button.wait_for(state="visible", timeout=timeout_ms)
    except Exception:
        return {"success": False, "action": "clickBottomPlayPause", "reason": "bottom-playpause-not-visible", "state": page_state(page)}
    box = visible_box(button, page)
    if not box:
        return {"success": False, "action": "clickBottomPlayPause", "reason": "bottom-playpause-has-no-box", "state": page_state(page)}
    before = page_state(page)
    x, y = center(box)
    page.mouse.click(x, y)
    time.sleep(0.35)
    after = page_state(page)
    return {
        "success": True,
        "action": "clickBottomPlayPause",
        "clicked": {"x": x, "y": y},
        "before": before,
        "after": after,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--remote-debug-port", type=int, required=True)
    parser.add_argument("--payload-file", required=True)
    args = parser.parse_args()

    with open(args.payload_file, "r", encoding="utf-8-sig") as handle:
        payload = json.load(handle)

    action = str(payload.get("action") or "")
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.connect_over_cdp(f"http://127.0.0.1:{args.remote_debug_port}")
            page = choose_spotify_page(browser)
            page.bring_to_front()
            if action == "openPlaylist":
                result = open_playlist(page, payload)
            elif action == "playFirstTrack":
                result = play_first_track(page, payload)
            elif action == "clickBottomPlayPause":
                result = click_bottom_play_pause(page, payload)
            else:
                return fail("unknown-action", action=action)
            print(json.dumps(result, separators=(",", ":")))
            return 0 if result.get("success") else 1
    except Exception as error:
        return fail("playwright-action-error", action=action, message=str(error))


if __name__ == "__main__":
    sys.exit(main())
