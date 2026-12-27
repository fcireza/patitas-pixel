// The card of the room of a race between two browsers, HTML over the canvas like the pause card. No DOM at import time.
//   createRoomCard({ root, canvas, lang, onStart, onReady, onLeave, onHide, share }) -> { sync(view), open(), hide(), visible }
//     root: the .game-frame, so the card shows in fullscreen. share(link) is called inside the click and resolves as shareLink.
//     sync(view) before open(): { guest, state, link, me: { pet, car }, friend: { pet, car } | null, friendReady, ready, track, level },
//     with the display strings already in the language.
//   shareLink(link, title, nav) -> Promise of 'shared' | 'copied' | 'cancelled' | 'failed'.

const TEXT = {
  es: {
    host: 'Jugar con alguien', guest: 'Te invitaron a correr',
    invite: 'Mandale este enlace a la otra persona. Dejá el juego abierto mientras la esperás.', link: 'Enlace de la carrera',
    share: 'Compartir enlace', copied: 'Enlace copiado.', copyByHand: 'Copiá el enlace de acá arriba.',
    change: 'Cambiar pista o auto', close: 'Cerrar la sala', me: 'Vos', friend: 'La otra persona', choosing: 'Está eligiendo…', start: 'Empezar la carrera',
    searching: 'Buscando la carrera…', missing: 'La carrera terminó o la otra persona cerró el juego. Si lo vuelve a abrir, pedile otro enlace.',
    blocked: 'No se pudieron conectar estas dos redes. Probá con otra wifi o con los datos del teléfono.', full: 'Ya hay dos personas en esta carrera.',
    pet: 'Elegir mi mascota', ready: '¡A correr!', waiting: 'Esperando que empiece la otra persona…', leave: 'Salir',
    error: 'No se pudo abrir la sala. Revisá tu conexión e intentá otra vez.',
  },
  en: {
    host: 'Play with someone', guest: 'You are invited to race',
    invite: 'Send this link to the other person. Keep the game open while you wait for them.', link: 'Link of the race',
    share: 'Share link', copied: 'Link copied.', copyByHand: 'Copy the link above.',
    change: 'Change track or car', close: 'Close the room', me: 'You', friend: 'The other person', choosing: 'Choosing…', start: 'Start the race',
    searching: 'Looking for the race…', missing: 'The race is over or the other person closed the game. If they open it again, ask them for a new link.',
    blocked: 'These two networks could not connect. Try another Wi-Fi or the data of your phone.', full: 'There are already two people in this race.',
    pet: 'Choose my pet', ready: "Let's race!", waiting: 'Waiting for the other person to start…', leave: 'Leave',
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
  const intro = element('p', 'card-text');
  const link = element('input', 'room-link', { type: 'text', readOnly: true, ariaLabel: text.link });
  const race = element('p', 'card-text room-race');
  const status = element('p', 'card-text');
  status.setAttribute('role', 'status'); // never hidden, or its first words are not said
  const button = (className, onclick) => element('button', className, { type: 'button', onclick });
  const main = button('card-button', () => act?.());
  const change = button('card-button card-button-secondary', () => onHide?.());
  const leave = button('card-button card-button-secondary', () => onLeave?.());
  const buttons = element('div', 'card-buttons');
  buttons.append(main, change, leave);
  box.append(title, intro, link, race, status, buttons);
  veil.append(box);
  root.append(veil);

  const invite = () => {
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
  };

  function render() {
    const { guest, state, me, friend, friendReady, ready, track, level } = view;
    const joined = state === 'joined';
    const inviting = !guest && (state === 'opening' || state === 'waiting');
    const who = (label, choice) => `${label}: ${choice.pet} · ${choice.car}`;
    const name = guest ? text.guest : text.host;
    write(title, name);
    box.setAttribute('aria-label', name);

    const lines = [];
    if (inviting) lines.push(text.invite);
    else if (joined && !guest) lines.push(who(text.me, me), ...(friend ? [who(text.friend, friend)] : []));
    else if (joined && !ready && friend) lines.push(who(text.friend, friend), who(text.me, me));
    write(intro, lines.join('\n'));
    link.hidden = !inviting;
    if (link.value !== view.link) link.value = view.link;
    write(race, state !== 'error' && (!guest || (joined && !ready)) ? `${track} · ${level}` : '');

    let message = '';
    if (state === 'error') message = text.error;
    else if (inviting) message = note;
    else if (guest && !joined) message = text[state] ?? '';
    else if (guest && ready) message = text.waiting;
    else if (!guest && !friendReady) message = text.choosing;
    if (status.textContent !== message) status.textContent = message;

    let label = '';
    act = null;
    if (inviting) [label, act] = [text.share, invite];
    else if (joined && !guest) [label, act] = [text.start, () => onStart?.()];
    else if (joined && !ready && friend) [label, act] = [text.ready, () => onReady?.()];
    write(main, label);
    main.disabled = joined && !guest && !friendReady;
    write(change, guest ? (joined && !ready ? text.pet : '') : (state === 'error' ? '' : text.change));
    write(leave, guest ? text.leave : text.close);
  }

  const focus = () => [main, change, leave].find((b) => !b.hidden && !b.disabled)?.focus({ preventScroll: true });

  return {
    sync(next) {
      if (view?.state !== next.state) note = '';
      view = next;
      const had = document.activeElement;
      render();
      if (!veil.hidden && (had === main || had === change) && (had.hidden || had.disabled)) focus();
    },
    open() {
      note = '';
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
