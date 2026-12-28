// Fullscreen toggle of every game (S5). Pure decisions first (unit-tested), then the page wiring.
// Native: the Fullscreen API on the container (the .game-frame or the figure.player), so the button stays visible.
// Simulated (iPhone Safari has no element fullscreen): the container is fixed over the viewport by CSS (.is-fullscreen)
// and the page scroll is locked (html.fs-lock). Where the screen cannot be turned either, a game on a phone held upright is laid on its
// side with CSS (.is-turned); src/game/turned.js keeps what the games read from the page true.

import { PHONE } from './turn-card.js';

export const chooseMode = ({ hasApi }) => (hasApi ? 'native' : 'simulated');
// S6: one Esc = one action. In simulated fullscreen Esc only exits it; the game's own Esc/pause never sees it.
export const shouldSwallowEscape = ({ key, mode, active }) => key === 'Escape' && mode === 'simulated' && Boolean(active);
export const shouldLockOrientation = ({ coarse, canLock }) => Boolean(coarse && canLock);

// A phone held upright, in a browser that cannot turn the screen: no lock, or no real fullscreen, which the lock needs.
export const shouldTurn = ({ coarse, canLock, mode, upright, width }) => Boolean(coarse && upright && width < PHONE && (mode === 'simulated' || !canLock));

const requestOf = (el) => el.requestFullscreen?.bind(el) ?? el.webkitRequestFullscreen?.bind(el);
const exitOf = (doc) => (doc.exitFullscreen ?? doc.webkitExitFullscreen)?.bind(doc);
const currentOf = (doc) => doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
const ignore = () => {};

// `onChange` runs after every enter or exit (app.js measures the game offset again there).
export function initFullscreen(doc, win, onChange = ignore) {
  const root = doc.documentElement;
  let active = null; // the container in fullscreen, real or simulated
  let mode = null;

  const orientation = win.screen?.orientation;
  const lock = () => {
    const coarse = win.matchMedia?.('(pointer: coarse)').matches;
    if (!shouldLockOrientation({ coarse, canLock: typeof orientation?.lock === 'function' })) return;
    try {
      Promise.resolve(orientation.lock('landscape')).catch(ignore);
    } catch {
      // not allowed here: the phone keeps its orientation
    }
  };
  const unlock = () => {
    try {
      orientation?.unlock?.();
    } catch {
      // nothing was locked
    }
  };

  // Only what is wide: the games that ask to turn the phone (they carry the turn card) and the catalog players, but not the console games,
  // whose touch controls go under the picture. It follows the phone: turned for real, it needs no help.
  const turn = () => {
    if (!active?.querySelector('.turn-card') && !active?.matches(".player:not([data-own='retro'])")) return;
    const coarse = win.matchMedia?.('(pointer: coarse)').matches;
    const upright = win.matchMedia?.('(orientation: portrait)').matches; // not from the height, which the keyboard takes
    active.classList.toggle('is-turned', shouldTurn({ coarse, canLock: typeof orientation?.lock === 'function', mode, upright, width: win.innerWidth }));
  };

  function show(container, on) {
    container.classList.toggle('is-fullscreen', on);
    if (!on) container.classList.remove('is-turned');
    root.classList.toggle('fs-lock', on && mode === 'simulated');
    const button = container.querySelector(':scope > .fs-toggle');
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', on ? button.dataset.exit : button.dataset.enter);
    active = on ? container : null;
    if (!on) mode = null;
    turn();
    onChange();
  }

  function enter(container) {
    const request = requestOf(container);
    mode = chooseMode({ hasApi: Boolean(request) });
    if (mode === 'simulated') return show(container, true);
    // The state follows the fullscreenchange event. A refused request (the phone was turned with no tap) fills the window instead.
    Promise.resolve(request()).then(lock, () => {
      mode = 'simulated';
      show(container, true);
    });
  }

  function exit() {
    if (mode === 'native') Promise.resolve(exitOf(doc)?.()).catch(ignore);
    else if (active) show(active, false);
  }

  // Real fullscreen changed, by our button, Esc or the browser UI: the button state follows the document.
  function sync() {
    const el = currentOf(doc);
    if (active && el !== active) {
      show(active, false);
      unlock();
    }
    if (el?.querySelector?.(':scope > .fs-toggle')) show(el, true);
  }

  doc.addEventListener('click', (event) => {
    const button = event.target.closest?.('.fs-toggle');
    if (!button) return;
    const container = button.parentElement;
    if (active === container) exit();
    else enter(container);
  });
  doc.addEventListener('fullscreenchange', sync);
  doc.addEventListener('webkitfullscreenchange', sync);
  win.addEventListener('resize', turn);
  // Capture phase: runs before the game's own keydown handlers.
  doc.addEventListener(
    'keydown',
    (event) => {
      if (!shouldSwallowEscape({ key: event.key, mode, active })) return;
      exit();
      event.stopImmediatePropagation();
    },
    true,
  );
}
