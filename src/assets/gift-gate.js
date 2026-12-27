// Every page but the gift loads this: without the session cookie that gift.js leaves when the gift opens, the visitor goes to the gift
// page before the first paint. Classic script on purpose, like theme-init.js. The cookie holds the hash, so another key asks everyone again.
(function () {
  var data = document.currentScript.dataset;
  if (document.cookie.split('; ').indexOf('patitas-pixel-gift=' + data.hash) !== -1) return;
  // The gift goes on to this page once it opens (gift.js); a player frame is not a page to go to.
  try {
    if (window === window.top) sessionStorage.setItem('patitas-pixel-goal', window.location.href);
  } catch (e) { /* without storage the gift goes to the home page */ }
  document.documentElement.hidden = true;
  window.location.replace(data.gift);
})();
