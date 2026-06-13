(function installStudifyOfflinePlaylistPage(global) {
  if (!global || global.__studifyOfflinePlaylistPage && global.__studifyOfflinePlaylistPage.version === "1.0.0") {
    return;
  }

  function renderTrackRow(context) {
    const track = context.track || {};
    const escapeHtml = context.escapeHtml;
    const index = Number(context.index || 0);
    const playable = Boolean(context.playable);
    return [
      '<div class="studify-seeded-row" role="row" tabindex="0" data-studify-testid="track-row" data-studify-track-row="true" data-studify-track-index="' + index + '" data-studify-track-key="' + escapeHtml(context.trackKey || "") + '" data-studify-track-available="' + String(playable) + '" data-studify-track-metadata-available="' + String(context.metadataAvailable) + '" data-studify-track-playable="' + String(playable) + '" data-studify-hovered="' + String(context.isHovered) + '" data-studify-selected="' + String(context.isSelected) + '" data-studify-playing-visual="' + String(context.isPlayingVisual && playable) + '" data-studify-date-added-ts="' + escapeHtml(track.dateAddedTimestamp || "") + '">',
      '<div class="studify-row-index"><span class="studify-row-number">' + (index + 1) + '</span><button type="button" class="studify-row-play-affordance" data-studify-row-play-toggle="true" aria-label="Play ' + escapeHtml(track.title || "track") + '"><svg class="studify-row-play-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m7.05 3.606 13.49 7.788a.7.7 0 0 1 0 1.212L7.05 20.394A.7.7 0 0 1 6 19.788V4.212a.7.7 0 0 1 1.05-.606"></path></svg><svg class="studify-row-pause-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h2v12H9zM13 6h2v12h-2z"></path></svg></button><span class="studify-equalizer" data-studify-equalizer="true" aria-label="Playing"><span></span><span></span><span></span></span></div>',
      '<div class="studify-title-cell"><div class="studify-row-art">' + (context.image ? '<img src="' + escapeHtml(context.image) + '" alt="">' : '#') + '</div><div><div class="studify-row-title">' + escapeHtml(track.title) + '</div><div class="studify-row-artists">' + (playable ? '<span data-studify-offline-download-icon="true" data-studify-offline-download-icon-placement="artist" aria-label="Downloaded"><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false" fill-rule="evenodd"><path fill="currentColor" d="M1 12C1 5.925 5.925 1 12 1s11 4.925 11 11-4.925 11-11 11S1 18.075 1 12ZM12 6.05a1 1 0 0 1 1 1v7.486l1.793-1.793a1 1 0 1 1 1.414 1.414L12 18.364l-4.207-4.207a1 1 0 1 1 1.414-1.414L11 14.536V7.05a1 1 0 0 1 1-1Z"></path></svg></span>' : '') + '<span class="studify-row-artists-text">' + escapeHtml(track.artists || "") + '</span></div></div></div>',
      '<div class="studify-row-album">' + escapeHtml(track.album || "") + '</div>',
      '<div class="studify-row-date">' + escapeHtml(context.dateAddedDisplay || "") + '</div>',
      '<div class="studify-row-duration">' + escapeHtml(track.duration || (playable ? "OK" : "Pending")) + '</div>',
      '</div>'
    ].join("");
  }

  function renderPlaylistMarkup(context) {
    const playlist = context.playlist || {};
    const escapeHtml = context.escapeHtml;
    const snapshot = context.snapshot || {};
    const shuffleMode = String(snapshot.shuffleMode || (snapshot.shuffleEnabled ? "shuffle" : "off"));
    const shuffleEnabled = shuffleMode !== "off";
    const labelKind = shuffleMode === "smart" ? "Smart Shuffle" : "Shuffle";
    const shuffleAria = (shuffleEnabled ? "Disable" : "Enable") + " " + labelKind + " for " + (playlist.name || "playlist");
    const playLabel = context.playable ? "Play " + (playlist.name || "playlist") : "Playlist unavailable offline";
    return [
      '<section class="studify-playlist-page" data-studify-testid="playlist" data-studify-seeded-playlist="true" data-studify-layout="spotify-shaped" aria-label="' + escapeHtml(playlist.name || "Offline playlist") + '">',
      '<div class="studify-shell-topbar" data-studify-mode-host="true"></div>',
      '<div class="studify-playlist-hero"' + (context.heroStyle || "") + '>',
      '<div class="studify-playlist-cover">' + (context.playlistImage ? '<img src="' + escapeHtml(context.playlistImage) + '" alt="">' : '#') + '</div>',
      '<div class="studify-playlist-heading"><div class="studify-playlist-type">Public Playlist</div>',
      '<h1 class="studify-playlist-title" data-studify-playlist-title="true">' + escapeHtml(playlist.name || "Offline playlist") + '</h1>',
      '<div class="studify-playlist-meta" data-studify-playlist-summary="true">' + escapeHtml(context.playlistMeta || ((context.seeded ? "Offline library - " : "Offline - ") + context.durationText)) + '</div></div>',
      '</div>',
      '<div class="studify-playlist-body">',
      '<div class="studify-playlist-actionbar" data-testid="action-bar" data-studify-playlist-controls="true">',
      '<div class="studify-playlist-actionbar-row" data-testid="action-bar-row" data-studify-playlist-controls-right="true">',
      '<div class="studify-playlist-actionbar-left">',
      '<button type="button" class="studify-playlist-play" data-testid="play-button" data-studify-playlist-play="true" aria-label="' + escapeHtml(playLabel) + '"' + (context.playable ? "" : " disabled") + '><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="m7.05 3.606 13.49 7.788a.7.7 0 0 1 0 1.212L7.05 20.394A.7.7 0 0 1 6 19.788V4.212a.7.7 0 0 1 1.05-.606"></path></svg></button>',
      '<button type="button" class="studify-playlist-shuffle" data-studify-actionbar-shuffle="true" data-active="' + (shuffleEnabled ? "true" : "false") + '" data-studify-shuffle-mode="' + escapeHtml(shuffleMode) + '" aria-label="' + escapeHtml(shuffleAria) + '"><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="M17.77 5.72 15 2.95 16.06 1.9 20.63 6.47 16.06 11.04 15 9.98 17.77 7.22H15.6c-2.2 0-3.33 1.26-4.6 3.33l-.66 1.08C8.83 14.1 7.1 16.5 3.5 16.5H2v-1.5h1.5c2.63 0 3.86-1.58 5.56-4.36l.66-1.08c1.36-2.23 2.88-3.84 5.88-3.84h2.17z"></path><path d="M17.77 16.78H15.6c-1.52 0-2.5-.6-3.44-1.76l.87-1.42c.86 1.16 1.58 1.68 2.57 1.68h2.17L15 12.52 16.06 11.46 20.63 16.03 16.06 20.6 15 19.55l2.77-2.77zM3.5 7.22H2v-1.5h1.5c2.06 0 3.5.78 4.76 2.32l-.88 1.43C6.27 7.95 5.23 7.22 3.5 7.22z"></path></svg></button>',
      '<button type="button" class="studify-playlist-download" data-testid="download-button" data-studify-playlist-download="true" aria-label="Download ' + escapeHtml(playlist.name || "playlist") + ' offline" aria-pressed="' + (context.playable ? "true" : "false") + '"><svg class="studify-download-icon-outline" data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M1 12C1 5.925 5.925 1 12 1s11 4.925 11 11-4.925 11-11 11S1 18.075 1 12"></path><path d="M12 6.05a1 1 0 0 1 1 1v7.486l1.793-1.793a1 1 0 1 1 1.414 1.414L12 18.364l-4.207-4.207a1 1 0 1 1 1.414-1.414L11 14.536V7.05a1 1 0 0 1 1-1"></path></svg><svg class="studify-download-icon-filled" data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false" fill-rule="evenodd"><path fill="currentColor" d="M1 12C1 5.925 5.925 1 12 1s11 4.925 11 11-4.925 11-11 11S1 18.075 1 12ZM12 6.05a1 1 0 0 1 1 1v7.486l1.793-1.793a1 1 0 1 1 1.414 1.414L12 18.364l-4.207-4.207a1 1 0 1 1 1.414-1.414L11 14.536V7.05a1 1 0 0 1 1-1Z"></path></svg></button>',
      '<button type="button" class="studify-playlist-more" data-testid="more-button" aria-label="More options for ' + escapeHtml(playlist.name || "playlist") + '"><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><circle cx="6" cy="12" r="2"></circle><circle cx="12" cy="12" r="2"></circle><circle cx="18" cy="12" r="2"></circle></svg></button>',
      '</div>',
      '<div class="studify-playlist-actionbar-right">',
      '<div class="studify-playlist-actionbar-search" role="search"><button type="button" class="studify-playlist-expand" data-testid="expand-button" aria-label="Search in playlist"><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="M15 15.5 19.5 20 20 19.5 15.5 15H15ZM10.5 3a7.5 7.5 0 1 0 4.74 13.31l4.24 4.24 1.4-1.4-4.24-4.24A7.5 7.5 0 0 0 10.5 3Zm0 2a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11Z"></path></svg></button></div>',
      '<button type="button" class="studify-playlist-combobox" role="combobox" aria-haspopup="menu" aria-expanded="false" aria-label="Sort" data-studify-playlist-sort="true"><span class="studify-playlist-combobox-label">Custom order</span><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 16 16" focusable="false" class="studify-playlist-combobox-chevron"><path d="M15 14.5H5V13h10zm0-5.75H5v-1.5h10zM15 3H5V1.5h10z"></path></svg></button>',
      '</div>',
      '</div>',
      '</div>',
      '<div class="studify-track-header"><div style="text-align:center;">#</div><div>Title</div><div>Album</div><div>Date added</div><div class="studify-track-duration-head" aria-label="Duration"><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 16 16" focusable="false"><path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8"></path><path d="M8.75 3.25v4.389l2.947 1.474-.67 1.342L7.25 8.566V3.25z"></path></svg></div></div>',
      '<div data-studify-track-list="true">' + (context.rows || context.emptyRows || "") + '</div>',
      '</div>',
      '</section>'
    ].join("");
  }

  global.__studifyOfflinePlaylistPage = {
    version: "1.0.0",
    renderPlaylistMarkup: renderPlaylistMarkup,
    renderTrackRow: renderTrackRow
  };
})(typeof window !== "undefined" ? window : globalThis);
