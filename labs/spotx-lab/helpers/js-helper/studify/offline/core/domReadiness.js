(function installStudifyOfflineDomReadiness(global) {
  global.__studifyOfflineCore = global.__studifyOfflineCore || {};

  function isVisibleElement(node) {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    const style = global.getComputedStyle ? global.getComputedStyle(node) : null;
    return !style || (style.display !== "none" && style.visibility !== "hidden");
  }

  global.__studifyOfflineCore.domReadiness = {
    isVisibleElement,
    nativePlaylistSelector: "[data-studify-native-playlist-rows='true'],[data-testid='playlist-page']",
    nativeBottomPlayerSelector: "[data-studify-native-bottom-player='true'],[data-testid='now-playing-bar'],.Root__now-playing-bar,footer"
  };
})(window);
