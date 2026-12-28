// The Flash page inside a player frame: plays the movie of ?game=<Archive item> with Ruffle and tells the page around it
// (game-launcher.js) when the movie is ready or cannot play. A movie is code from someone else, so it gets no access to
// the page, opens no links and reaches only the addresses of the page's CSP.
import { swfUrl } from '../catalog/flash.js';
import { download, forget } from './download.js';
import { PLAYER_FAILED, PLAYER_READY, connect } from './player-messages.js';

// ruffle.js runs after this script, so that the movie is asked for first.
const ruffleOf = (win) => new Promise((resolve) => {
  const now = () => resolve(win.RufflePlayer?.newest?.());
  const script = win.document.getElementById?.('ruffle');
  if (!script || win.RufflePlayer?.newest) return now();
  script.addEventListener('load', now);
  script.addEventListener('error', () => resolve(null));
});

// Ruffle opens the keyboard of a phone by giving the focus to a hidden field when the finger goes down on a text. Safari then takes the
// end of that same touch for a click on the game, which moves the focus and closes the keyboard at once. While the field has the focus the
// touch ends there, and the field asks again: only the end of a touch lets a page open the keyboard. Ruffle itself listens to the pointer.
export function keepKeyboard(player) {
  const field = () => (player.shadowRoot?.activeElement?.id === 'virtual-keyboard' ? player.shadowRoot.activeElement : null);
  player.addEventListener('touchend', (event) => {
    const input = field();
    if (!input) return;
    if (event.cancelable) event.preventDefault();
    input.style.setProperty('-webkit-user-select', 'text'); // Safari does not write in a field that cannot be selected
    input.style.setProperty('font-size', '16px'); // and zooms into a smaller one
    input.focus({ preventScroll: true });
  });
}

export async function playFlash(win) {
  const { tell, play } = connect(win);
  const url = swfUrl(new URLSearchParams(win.location.search).get('game'));
  if (!url) return tell(PLAYER_FAILED);
  const movie = download(url, win, (progress) => tell({ progress }));
  movie.catch(() => {}); // awaited below, once Ruffle is ready
  const ruffle = await ruffleOf(win);
  if (!ruffle) return tell(PLAYER_FAILED);
  try {
    const data = await movie;
    await play;
    const player = ruffle.createPlayer();
    player.addEventListener('loadeddata', () => tell(PLAYER_READY), { once: true });
    win.addEventListener('focus', () => { if (win.document.activeElement !== player) player.focus(); }); // not from its own text field
    keepKeyboard(player);
    win.document.body.append(player);
    // `base`: the other movies and data of a game sit next to its main movie, not next to this page.
    await player.ruffle().load({
      data, swfFileName: decodeURIComponent(url.split('/').at(-1)), base: new URL('.', url).href, autoplay: 'on', unmuteOverlay: 'hidden', splashScreen: false, letterbox: 'on', backgroundColor: '#000000',
      warnOnUnsupportedContent: false, allowScriptAccess: false, allowNetworking: 'internal', openUrlMode: 'deny',
    });
  } catch {
    forget(url, win);
    tell(PLAYER_FAILED);
  }
}

if (typeof document !== 'undefined') playFlash(window);
