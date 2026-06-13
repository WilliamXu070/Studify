(function installStudifyOfflineRightPanel(global) {
  if (!global || global.__studifyOfflineRightPanel && global.__studifyOfflineRightPanel.version === "1.0.0") {
    return;
  }

  function renderRightPanelMarkup(context) {
    const track = context.track || {};
    const escapeHtml = context.escapeHtml;
    const image = context.image || "";
    const playable = Boolean(context.playable);
    return [
      '<div data-studify-right-panel-cover="true">' + (image ? '<img src="' + escapeHtml(image) + '" alt="">' : '#') + '</div>',
      '<div data-studify-right-panel-title="true">' + escapeHtml(track.title || "") + '</div>',
      '<div data-studify-right-panel-artist="true">' + escapeHtml(track.artists || "") + '</div>',
      '<div data-studify-right-panel-card="true">',
      '<div><strong>Album</strong><br>' + escapeHtml(track.album || "Unknown album") + '</div>',
      '<div data-studify-right-panel-status="true"><span data-studify-offline-download-icon="true" aria-label="Downloaded"><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false" fill-rule="evenodd"><path fill="currentColor" d="M1 12C1 5.925 5.925 1 12 1s11 4.925 11 11-4.925 11-11 11S1 18.075 1 12ZM12 6.05a1 1 0 0 1 1 1v7.486l1.793-1.793a1 1 0 1 1 1.414 1.414L12 18.364l-4.207-4.207a1 1 0 1 1 1.414-1.414L11 14.536V7.05a1 1 0 0 1 1-1Z"></path></svg></span>' + (playable ? 'Available offline' : 'Unavailable offline') + '</div>',
      '</div>'
    ].join("");
  }

  global.__studifyOfflineRightPanel = {
    version: "1.0.0",
    renderRightPanelMarkup: renderRightPanelMarkup
  };
})(typeof window !== "undefined" ? window : globalThis);
