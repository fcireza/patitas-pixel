// The card of the room of a race between browsers, HTML over the canvas like the pause card. No DOM at import time.
//   createRoomCard({ root, canvas, lang, onStart, onReady, onLeave, onHide, share }) -> { sync(view), open(), hide(), visible }
//     root: the .game-frame, so the card shows in fullscreen. share(link) is called inside the click and resolves as shareLink.
//     sync(view) before open(): { guest, state, link, people: [{ pet, car, ready, me, host }], free (a place is), canStart, ready, racing (without this guest),
//     track, level }, with the display strings already in the language.
//   shareLink(link, title, nav) -> Promise of 'shared' | 'copied' | 'cancelled' | 'failed'.

const TEXT = {
  es: {
    host: 'Jugar con alguien', guest: 'Te invitaron a correr',
    invite: 'Pueden correr hasta 4 personas con este enlace.', keepOpen: 'Dejá el juego abierto mientras esperás.', link: 'Enlace de la carrera',
    share: 'Compartir enlace', copied: 'Enlace copiado.', copyByHand: 'Copiá el enlace de acá arriba.',
    change: 'Cambiar pista o auto', close: 'Cerrar la sala', me: 'Vos', choosing: 'eligiendo…', start: 'Empezar la carrera',
    searching: 'Buscando la carrera…', missing: 'La carrera terminó o quien te invitó cerró el juego. Si lo vuelve a abrir, pedile otro enlace.',
    blocked: 'No se pudieron conectar estas dos redes. Probá con otra wifi o con los datos del teléfono.', full: 'La carrera ya está completa: son 4 personas.',
    pet: 'Elegir mi mascota', ready: '¡A correr!', waiting: 'Esperando que empiece la carrera…', racing: 'Están corriendo. Entrás en la próxima carrera.', leave: 'Salir',
    error: 'No se pudo abrir la sala. Revisá tu conexión e intentá otra vez.',
  },
  en: {
    host: 'Play with someone', guest: 'You are invited to race',
    invite: 'Up to 4 people can race with this link.', keepOpen: 'Keep the game open while you wait.', link: 'Link of the race',
    share: 'Share link', copied: 'Link copied.', copyByHand: 'Copy the link above.',
    change: 'Change track or car', close: 'Close the room', me: 'You', choosing: 'choosing…', start: 'Start the race',
    searching: 'Looking for the race…', missing: 'The race is over or who invited you closed the game. If they open it again, ask them for a new link.',
    blocked: 'These two networks could not connect. Try another Wi-Fi or the data of your phone.', full: 'The race is already full: 4 people are in it.',
    pet: 'Choose my pet', ready: "Let's race!", waiting: 'Waiting for the race to start…', racing: 'They are racing. You are in the next race.', leave: 'Leave',
    error: 'The room could not be opened. Check your connection and try again.',
  },
};

// The share menu only opens from a click, so nothing is awaited before asking for it.
export async function shareLink(link, title, nav = navigator) {
  if (nav.share) {
    try {
      await nav.share({ title, url: link });
      return 'shared';
    } catch (error) {
      if (error?.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await nav.clipboard.writeText(link);
    return 'copied';
  } catch {
    return 'failed';
  }
}

const element = (tag, className, props = {}) => Object.assign(document.createElement(tag), { className, ...props });
// Only real changes are written: a screen reader says a status again when it is rewritten.
const write = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
  node.hidden = !text;
};

export function createRoomCard({ root, canvas, lang, onStart, onReady, onLeave, onHide, share }) {
  const text = TEXT[lang] ?? TEXT.es;
  const send = share ?? ((link) => shareLink(link, text.host));
  let view = null;
  let note = ''; // what the last share said, until the state changes
  let act = null; // what the main button does now

  const veil = element('div', 'room-card', { hidden: true });
  const box = element('div', 'card-box');
  box.setAttribute('role', 'dialog');
  const title = element('p', 'card-title');
  const list = element('p', 'card-text');
  const intro = element('p', 'card-text');
  const link = element('input', 'room-link', { type: 'text', readOnly: true, ariaLabel: text.link });
  const race = element('p', 'card-text room-race');
  const status = element('p', 'card-text');
  status.setAttribute('role', 'status'); // never hidden, or its first words are not said
  // The card can open under a finger that is still down on the game, and lifting it clicks whatever is there: only a press that
  // began on the card counts. A click from the keyboard has no detail.
  let pressed = false;
  veil.addEventListener('pointerdown', () => { pressed = true; });
  const button = (className, onclick) => element('button', className, { type: 'button', onclick: (e) => { if (pressed || !e.detail) onclick(); } });
  const main = button('card-button', () => act?.());
  const invitation = button('card-button', () => invite());
  const change = button('card-button card-button-secondary', () => onHide?.());
  const leave = button('card-button card-button-secondary', () => onLeave?.());
  const buttons = element('div', 'card-buttons');
  buttons.append(main, invitation, change, leave);
  box.append(title, list, intro, link, race, status, buttons);
  veil.append(box);
  root.append(veil);

  function invite() {
    const shown = view.state;
    send(view.link).then((result) => {
      if (view.state !== shown) return;
      if (result === 'copied') note = text.copied;
      else if (result === 'failed') {
        note = text.copyByHand;
        link.focus();
        link.select();
      } else return;
      render();
    });
  }

  // The host has no "ready" to say.
  const line = ({ pet, car, ready, me, host }) => `${me ? `${text.me}: ` : ''}${pet} · ${car}${host ? '' : ready ? ' ✓' : ` · ${text.choosing}`}`;

  function render() {
    const { guest, state, people, free, canStart, ready, racing, track, level } = view;
    const joined = state === 'joined';
    const inviting = !guest && (state === 'opening' || state === 'waiting');
    const sharing = !guest && free && (inviting || joined);
    const name = guest ? text.guest : text.host;
    write(title, name);
    box.setAttribute('aria-label', name);

    write(list, joined ? people.map(line).join('\n') : '');
    write(intro, sharing ? [text.invite, ...(inviting ? [text.keepOpen] : [])].join('\n') : '');
    link.hidden = !sharing;
    if (link.value !== view.link) link.value = view.link;
    write(race, state !== 'error' && (!guest || (joined && !ready)) ? `${track} · ${level}` : '');

    let message = '';
    if (state === 'error') message = text.error;
    else if (!guest) message = sharing ? note : '';
    else if (!joined) message = text[state] ?? '';
    else if (racing) message = text.racing;
    else if (ready) message = text.waiting;
    if (status.textContent !== message) status.textContent = message;

    let label = '';
    act = null;
    if (joined && !guest) [label, act] = [text.start, () => onStart?.()];
    else if (joined && !ready && !racing && people.some((p) => p.host)) [label, act] = [text.ready, () => onReady?.()];
    write(main, label);
    main.disabled = joined && !guest && !canStart;
    write(invitation, sharing ? text.share : '');
    invitation.className = joined ? 'card-button card-button-secondary' : 'card-button';
    write(change, guest ? (joined && !ready ? text.pet : '') : (state === 'error' ? '' : text.change));
    write(leave, guest ? text.leave : text.close);
  }

  const focus = () => [main, invitation, change, leave].find((b) => !b.hidden && !b.disabled)?.focus({ preventScroll: true });

  return {
    sync(next) {
      if (view?.state !== next.state) note = '';
      view = next;
      const had = document.activeElement;
      render();
      if (!veil.hidden && [main, invitation, change].includes(had) && (had.hidden || had.disabled)) focus();
    },
    open() {
      note = '';
      pressed = false;
      veil.hidden = false;
      if (view) render();
      focus();
    },
    hide() {
      if (veil.hidden) return;
      veil.hidden = true;
      canvas.focus({ preventScroll: true });
    },
    get visible() { return !veil.hidden; },
  };
}
