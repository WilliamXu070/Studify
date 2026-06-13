(function installStudifyOfflineBottomPlayer(global) {
  if (!global || global.__studifyOfflineBottomPlayer && global.__studifyOfflineBottomPlayer.version === "1.0.0") {
    return;
  }

  function icon(path, escapeHtml) {
    const paths = Array.isArray(path) ? path : [path];
    return '<svg data-encore-id="icon" role="img" aria-hidden="true" class="e-91000-icon e-91000-baseline" viewBox="0 0 16 16">' + paths.map(function renderPath(value) {
      return '<path d="' + escapeHtml(value || "") + '"></path>';
    }).join("") + '</svg>';
  }

  function bottomButton(context, name, label, path, extraAttrs) {
    const escapeHtml = context.escapeHtml;
    return '<button type="button" class="studify-bottom-button" data-studify-bottom-control="' + escapeHtml(name) + '" data-studify-banner-control="' + escapeHtml(name) + '" aria-label="' + escapeHtml(label) + '"' + (extraAttrs || "") + '>' + icon(path, escapeHtml) + '</button>';
  }

  function disabledBottomButton(context, name, label, path) {
    return bottomButton(context, name, label, path, ' data-studify-disabled="true" aria-disabled="true" tabindex="-1"');
  }

  function renderBottomPlayerMarkup(context) {
    const track = context.track;
    const snapshot = context.snapshot || {};
    const audioNode = context.audioNode || null;
    const icons = context.icons || {};
    const escapeHtml = context.escapeHtml;
    const formatTimeMs = context.formatTimeMs;
    const parseDurationMs = context.parseDurationMs;
    const image = track && (track.imageUrl || (track.imageCandidates && track.imageCandidates[0])) || "";
    const playable = !!(track && track.localDownloadUrl && (track.localDownloadAvailable || track.downloaded || track.downloadStatus === "audio"));
    const isPlaying = Boolean(context.isPlaying);
    const repeatMode = String(snapshot && snapshot.repeatMode || "off");
    const shuffleEnabled = Boolean(snapshot && snapshot.shuffleEnabled);
    const shuffleMode = String(snapshot && snapshot.shuffleMode || (shuffleEnabled ? "shuffle" : "off"));
    const shuffleIcon = shuffleMode === "smart" ? icons.smartShuffle : icons.shuffle;
    const durationText = track && track.duration || "";
    const durationMs = Number(snapshot && snapshot.durationMs || 0) || parseDurationMs(durationText);
    const currentMs = Number(snapshot && snapshot.audioCurrentTimeMs || snapshot && snapshot.positionMs || 0);
    const progress = durationMs > 0 ? Math.max(0, Math.min(100, currentMs / durationMs * 100)) : 0;
    const muted = Boolean(audioNode && audioNode.muted);
    const volume = audioNode ? Math.max(0, Math.min(1, Number(audioNode.volume == null ? 1 : audioNode.volume))) : 1;
    const title = track ? track.title || "" : "";
    const artist = track ? track.artists || "" : "";
    const playLabel = isPlaying ? "Pause" : "Play";
    const repeatAttrs = repeatMode !== "off" ? ' data-studify-selected="true" data-active="true" data-studify-repeat-state="' + escapeHtml(repeatMode) + '"' : ' data-studify-selected="false" data-studify-repeat-state="off"';
    const shuffleAttrs = shuffleEnabled ? ' data-studify-selected="true" data-active="true" data-studify-shuffle-mode="' + escapeHtml(shuffleMode) + '"' : ' data-studify-selected="false" data-studify-shuffle-mode="off"';
    const volumeValue = (muted ? 0 : volume * 100).toFixed(0);
    const template = global.__studifyOfflineBottomPlayerTemplate;
    if (!template || typeof template.renderBottomPlayerTemplate !== "function") {
      throw new Error("Studify offline bottom player template is not loaded.");
    }
    return template.renderBottomPlayerTemplate({
      nowPlayingLabel: "Now playing: " + escapeHtml(title) + (artist ? " by " + escapeHtml(artist) : ""),
      cover: image ? '<img src="' + escapeHtml(image) + '" alt="">' : "",
      title: escapeHtml(title),
      artist: escapeHtml(artist),
      durationText: escapeHtml(durationText || formatTimeMs(durationMs)),
      downloadedStatus: playable ? '<span data-studify-bottom-player-check="true" aria-label="Downloaded">' + icon(icons.check, escapeHtml) + '</span>' : "",
      controls: [
        bottomButton(context, "shuffle", shuffleMode === "smart" ? "Smart Shuffle" : "Shuffle", shuffleIcon, shuffleAttrs),
        bottomButton(context, "previous", "Previous", icons.previous, ' data-studify-prev="true"'),
        '<button type="button" class="studify-bottom-play" data-studify-bottom-control="playpause" data-studify-banner-control="playpause" data-studify-toggle-play="true" data-studify-keyboard-focus="playpause" aria-label="' + playLabel + '">' + icon(isPlaying ? icons.pause : icons.play, escapeHtml) + '</button>',
        bottomButton(context, "next", "Next", icons.next, ' data-studify-next="true"'),
        '<button type="button" class="studify-bottom-button" data-studify-bottom-control="repeat" data-studify-banner-control="repeat" aria-label="' + escapeHtml(repeatMode === "one" ? "Repeat one" : repeatMode === "all" ? "Repeat all" : "Repeat") + '"' + repeatAttrs + '>' + icon(repeatMode === "one" ? icons.repeatOne : icons.repeat, escapeHtml) + '</button>'
      ].join(""),
      currentTimeText: escapeHtml(formatTimeMs(currentMs)),
      progressSlider: '<div class="studify-bottom-slider studify-bottom-progress-track" data-studify-bottom-control="seek" data-studify-slider="progress" role="slider" aria-label="Seek" aria-valuemin="0" aria-valuemax="' + escapeHtml(String(durationMs || 0)) + '" aria-valuenow="' + escapeHtml(String(Math.round(currentMs))) + '"><div class="studify-bottom-slider-fill" style="width:' + progress.toFixed(2) + '%"></div><span class="studify-bottom-slider-thumb" style="left:' + progress.toFixed(2) + '%"></span></div>',
      rightControlsBeforeVolume: [
        disabledBottomButton(context, "now-playing-view", "Now playing view unavailable offline", icons.nowPlayingView),
        disabledBottomButton(context, "lyrics", "Lyrics unavailable offline", icons.lyrics),
        disabledBottomButton(context, "queue", "Queue unavailable offline", icons.queue),
        disabledBottomButton(context, "devices", "Connect to a device unavailable offline", icons.devices)
      ].join(""),
      volumeControl: bottomButton(context, "volume", muted ? "Unmute" : "Mute", icons.volume, ' data-studify-volume-toggle="true"' + (muted ? ' data-studify-selected="true"' : ' data-studify-selected="false"')),
      volumeSlider: '<div class="studify-bottom-slider studify-bottom-volume-track" data-studify-bottom-control="volume-slider" data-studify-slider="volume" role="slider" aria-label="Volume" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + escapeHtml(String(volumeValue)) + '"><div class="studify-bottom-slider-fill" style="width:' + volumeValue + '%"></div><span class="studify-bottom-slider-thumb" style="left:' + volumeValue + '%"></span></div>',
      rightControlsAfterVolume: [
        disabledBottomButton(context, "miniplayer", "Mini player unavailable offline", icons.miniplayer),
        disabledBottomButton(context, "fullscreen", "Full screen unavailable offline", icons.fullscreen)
      ].join("")
    });
  }

  global.__studifyOfflineBottomPlayer = {
    version: "1.0.0",
    renderBottomPlayerMarkup: renderBottomPlayerMarkup
  };
})(typeof window !== "undefined" ? window : globalThis);
