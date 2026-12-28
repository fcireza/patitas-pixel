// Writing in a Flash game on an iPhone or iPad. Ruffle opens the keyboard by giving the focus to a hidden field when the finger goes down; there
// the keyboard closes again at once, and with it the text of the game loses its focus and takes no more letters. So the hidden field never
// asks for the keyboard: a box of our own opens, a field that is really there, and its text goes into the game all together.
//   needsBox(navigator) -> is this one of those browsers? writeInBox(win, player, lang) -> wires a Ruffle player that is on the page.
const TEXT = {
  es: { label: 'Escribí acá', done: 'Listo' },
  en: { label: 'Write here', done: 'Done' },
};
const TAP_MS = 500; // Ruffle asks for the keyboard with the finger down, or right after when the game did not have the focus
const SETTLE_MS = 80; // for the game to take the touch, or the letters, before what comes next

export const needsBox = (nav) => /Apple/.test(nav?.vendor ?? '') && nav.maxTouchPoints > 0;

export function writeInBox(win, player, lang) {
  const doc = win.document;
  const field = player.shadowRoot.getElementById('virtual-keyboard');
  const text = TEXT[lang] ?? TEXT.es;
  const form = Object.assign(doc.createElement('form'), { className: 'write', hidden: true });
  const input = Object.assign(doc.createElement('input'), { type: 'text', autocomplete: 'off', placeholder: text.label, ariaLabel: text.label });
  const done = Object.assign(doc.createElement('button'), { type: 'submit', textContent: text.done });
  form.append(input, done);
  doc.body.append(form);

  let tap = null; // the last touch on the game: { canvas, x, y, at, up, asked }
  let typing = false; // our own touch and letters are on their way to the game
  field.readOnly = true; // no keyboard for this one
  const focus = field.focus.bind(field);
  const open = () => {
    form.hidden = false;
    input.value = '';
    input.focus();
  };
  field.focus = (options) => { // Ruffle calls it for each touch on a text
    focus(options);
    if (typing || !tap || win.performance.now() - tap.at > TAP_MS) return;
    if (tap.up) open();
    else tap.asked = true;
  };
  player.addEventListener('pointerdown', (event) => {
    if (!typing) tap = { canvas: event.composedPath()[0], x: event.clientX, y: event.clientY, at: win.performance.now(), up: false, asked: false };
  }, true);
  // Only the end of a touch may open the keyboard, and its click must not take it away.
  player.addEventListener('touchend', (event) => {
    if (!tap) return;
    tap.up = true;
    if (!tap.asked) return;
    if (event.cancelable) event.preventDefault();
    open();
  });

  // The game forgot its text when the box took the focus: touch it again, choose all that it has and write over it.
  const send = async (value) => {
    const wait = (ms) => new Promise((resolve) => win.setTimeout(resolve, ms));
    const touch = (type, buttons) => tap.canvas.dispatchEvent(new win.PointerEvent(type, { clientX: tap.x, clientY: tap.y, button: 0, buttons, pointerId: 1, isPrimary: true, bubbles: true, composed: true, cancelable: true }));
    typing = true;
    player.focus();
    for (const type of ['pointerover', 'pointerenter']) touch(type, 0); // a finger that was lifted is out of the game, and what is out touches nothing
    touch('pointerdown', 1);
    touch('pointerup', 0);
    await wait(SETTLE_MS);
    for (const type of ['keydown', 'keyup']) player.dispatchEvent(new win.KeyboardEvent(type, { key: 'a', code: 'KeyA', ctrlKey: true, bubbles: true }));
    field.value = value;
    field.dispatchEvent(new win.Event('input'));
    await wait(SETTLE_MS);
    typing = false;
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    form.hidden = true;
    input.blur();
    if (input.value) send(input.value);
  });
  form.addEventListener('click', (event) => { // a touch outside the box: nothing to write
    if (event.target !== form) return;
    form.hidden = true;
    input.blur();
  });
}
