// Where Safari on the iPhone cannot turn the screen, the page lays the game on its side with CSS (.is-turned, src/assets/fullscreen.js):
// a quarter turn to the right. The browser still measures in the upright page, so what a game reads from it is turned back here.
//   isTurned(el) -> is this node inside a turned game? uprightPoint(el, event) -> { x, y } as the player sees it.
//   uprightRect(el) -> { left, top, right, bottom, width, height } in those same coordinates.
export const isTurned = (el) => Boolean(el.closest?.('.is-turned'));

export const uprightPoint = (el, { clientX, clientY }) => (isTurned(el) ? { x: clientY, y: -clientX } : { x: clientX, y: clientY });

export function uprightRect(el) {
  const r = el.getBoundingClientRect();
  return isTurned(el) ? { left: r.top, right: r.bottom, top: -r.right, bottom: -r.left, width: r.height, height: r.width } : r;
}
