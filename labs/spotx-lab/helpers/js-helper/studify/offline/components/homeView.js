(function installStudifyOfflineHomeView(global) {
  if (!global || global.__studifyOfflineHomeView && global.__studifyOfflineHomeView.version === "1.0.0") {
    return;
  }

  function renderHomeMarkup() {
    return [
      '<div class="studify-offline-home" data-studify-offline-home="true">',
      '<div class="studify-shell-topbar" data-studify-mode-host="true"></div>',
      '<div class="studify-offline-home-card">',
      '<div class="studify-offline-home-kicker">Studify Lab</div>',
      '<h1 data-studify-offline-home-title="true">OFFLINE</h1>',
      '<p data-studify-offline-home-message="true">Choose a playlist from Your Library. Seeded playlists show downloaded songs as playable; everything else stays unavailable offline.</p>',
      '</div>',
      '</div>'
    ].join("");
  }

  global.__studifyOfflineHomeView = {
    version: "1.0.0",
    renderHomeMarkup: renderHomeMarkup
  };
})(typeof window !== "undefined" ? window : globalThis);
