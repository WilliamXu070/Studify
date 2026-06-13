(function installStudifyOfflineBottomPlayerTemplate(global) {
  if (!global || global.__studifyOfflineBottomPlayerTemplate && global.__studifyOfflineBottomPlayerTemplate.version === "1.0.0") {
    return;
  }

  function renderBottomPlayerTemplate(parts) {
    parts = parts || {};
    return [
      '<div class="studify-npb-left" data-studify-bottom-left="true">',
      '<div class="studify-npb-now-playing" data-testid="now-playing-widget" role="region" aria-label="' + (parts.nowPlayingLabel || "Now playing") + '">',
      '<div class="studify-npb-cover" data-studify-bottom-player-art="true">' + (parts.cover || "") + '</div>',
      '<div class="studify-npb-copy">',
      '<div class="studify-npb-title" data-studify-bottom-player-title="true">' + (parts.title || "") + '</div>',
      '<div class="studify-npb-artist" data-studify-bottom-player-artist="true">' + (parts.artist || "") + '</div>',
      '<span data-studify-now-playing-duration="true" hidden>' + (parts.durationText || "") + '</span>',
      '</div>',
      parts.downloadedStatus || '<span data-studify-now-playing-status="true"></span>',
      '</div>',
      '</div>',
      '<div class="studify-npb-center" data-studify-bottom-center="true">',
      '<input data-studify-keyboard-trap="true" aria-hidden="true" readonly tabindex="0" value="" style="position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:auto;">',
      '<div class="studify-npb-controls" data-testid="player-controls" data-studify-bottom-player-controls="true" aria-label="Player controls">',
      parts.controls || "",
      '</div>',
      '<div class="studify-npb-progress" data-studify-bottom-progress="true">',
      '<span data-studify-bottom-progress-current="true">' + (parts.currentTimeText || "") + '</span>',
      parts.progressSlider || "",
      '<span data-studify-bottom-progress-duration="true">' + (parts.durationText || "") + '</span>',
      '</div>',
      '</div>',
      '<div class="studify-npb-right" data-studify-bottom-right="true">',
      '<div class="studify-npb-extra-controls" data-studify-bottom-extra-controls="true">',
      parts.rightControlsBeforeVolume || "",
      '<div class="studify-npb-volume" data-testid="volume-bar" data-studify-bottom-volume="true">',
      parts.volumeControl || "",
      parts.volumeSlider || "",
      '</div>',
      parts.rightControlsAfterVolume || "",
      '</div>',
      '</div>'
    ].join("");
  }

  global.__studifyOfflineBottomPlayerTemplate = {
    version: "1.0.0",
    renderBottomPlayerTemplate: renderBottomPlayerTemplate
  };
})(typeof window !== "undefined" ? window : globalThis);
