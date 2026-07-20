(function installStudifySemanticOnlineReadiness(global) {
  global.__studifySemanticModules = global.__studifySemanticModules || {};

  function textPreview() {
    return String((global.document && global.document.body && global.document.body.innerText) || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function probe() {
    const document = global.document;
    const body = document && document.body;
    const visible = function visible(node) {
      if (!node || !node.getBoundingClientRect) return false;
      const rect = node.getBoundingClientRect();
      if (!rect || rect.width < 2 || rect.height < 2) return false;
      const style = global.getComputedStyle ? global.getComputedStyle(node) : null;
      return !style || (style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0");
    };
    const root = document && document.querySelector
      ? document.querySelector("#main, [data-testid='root'], [data-testid='global-nav-bar'], [data-testid='now-playing-bar'], .Root, main")
      : null;
    const interactiveCount = document && document.querySelectorAll
      ? document.querySelectorAll("button, [role='button'], a, [role='link'], input").length
      : 0;
    const text = textPreview();
    const spicetifyReady = typeof global.Spicetify === "object" || typeof global.__SPOTIFY_DESKTOP === "object";
    const spotifyErrorVisible = /something went wrong/i.test(text) && /reload page/i.test(text);
    const shellVisible = Boolean(document && document.querySelector && (
      visible(document.querySelector("[data-testid='Root__nav-bar'], [data-testid='left-sidebar'], #Desktop_LeftSidebar_Id")) ||
      visible(document.querySelector("[data-testid='now-playing-bar'], .Root__now-playing-bar, footer")) ||
      visible(document.querySelector("[data-testid='global-nav-bar'], header")) ||
      visible(document.querySelector("[data-testid='tracklist-row'], [role='row'][aria-rowindex]"))
    ));

    return {
      readyState: document ? document.readyState : "",
      hasBody: Boolean(body),
      hasRoot: Boolean(root),
      interactiveCount,
      bodyTextLength: text.length,
      bodyTextPreview: text.slice(0, 240),
      spotifyErrorVisible,
      shellVisible,
      spicetifyReady,
      ready: Boolean(body && document.readyState !== "loading" && root && interactiveCount >= 3 && text.length >= 20 && shellVisible && !spotifyErrorVisible)
    };
  }

  global.__studifySemanticModules.onlineReadiness = { probe };
})(window);
