// The connection of a race between browsers: the host and up to three guests, who only talk to the host. No DOM, and the PeerJS
// class, the clock and the timers come from the caller, so it also runs in the tests.
//   linkOf(href, code) -> the address of the invitation: this page with #carrera=<code> and no query.
//   codeOf(hash) -> the code in a hash, or null.
//   createRoom({ Peer, code, guest, token, visible, now, setTimeout, clearTimeout, on }) -> { state, send(data, to), sendRace(data, to), wake(), close() }
//     token: names a guest to the host, so one that reloads the page takes its own place again. code: a crypto.randomUUID(). visible(): is the page shown?
//     on: { state(state), message(data, from), race(data, from), joined(id), lost(id) }; from, id and to are the token of a guest, which
//     the other guests never learn. joined and lost are the host's only; a guest leaves `to` out and gets no `from`.
//     state of the host: 'opening', 'waiting', 'joined' (a guest at least), 'error'; of a guest: 'searching', 'joined', 'missing', 'blocked', 'full', 'error'.
//     send goes on the reliable channel, sendRace on the fast one; wake() is for when the page is visible again.

const RETRY_MS = 2500;
const GIVE_UP_MS = 15000; // then the guest is told why it is not in yet, and keeps trying
const ATTEMPT_MS = 10000; // longer than the 5 s the service takes to say there is nobody, and than a slow connection
const REFUSE_MS = 1000; // time for 'full' or 'out' to arrive before the connection closes
const MAX_GUESTS = 3; // a race has four karts
const PING_MS = 2000;
const SILENT_MS = 8000; // of the host's running time without a word: the guest is gone
const PROBE_MS = 3000; // a guest that woke up and hears nothing was dropped meanwhile
const MAX_BYTES = 4096;
const BACKLOG_BYTES = 16384; // more than this waiting means the link is behind: an old picture of the race is worth nothing
const FATAL = ['browser-incompatible', 'invalid-id', 'invalid-key', 'ssl-unavailable'];
const CODE = /^#carrera=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export function linkOf(href, code) {
  const url = new URL(href);
  url.search = '';
  url.hash = `carrera=${code}`;
  return url.href;
}

export const codeOf = (hash) => CODE.exec(hash)?.[1] ?? null;

export function createRoom({
  Peer, code, guest = false, token = crypto.randomUUID(), visible = () => true, now = () => Date.now(), on = {},
  setTimeout: later = (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: cancel = (id) => globalThis.clearTimeout(id),
}) {
  const hostId = `patitas-karts-${code}`;
  let state = guest ? 'searching' : 'opening';
  let peer;
  // A link is the other browser, once its reliable channel is open: { id, conn, fast, open, joined, heard, silent }.
  const guests = new Map(); // the host's, by the token of each
  let up = null; // the guest's, to the host
  let pending = null; // the guest's attempt that is not open yet
  let pendingAt = 0;
  let answer = null; // what the last attempts said: 'blocked', 'missing' or 'full'
  let since = now();
  let reached = false; // the signalling service has answered at least once
  let ended = false;
  let timer;
  let pinger;

  const set = (next) => {
    if (next === state) return;
    state = next;
    on.state?.(next);
  };
  const deliver = (handler, data, from) => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    if (new TextEncoder().encode(JSON.stringify(data)).length <= MAX_BYTES) handler?.(data, from);
  };
  const linkTo = (id) => (guest ? up : guests.get(id));
  const live = (link) => !ended && link === linkTo(link.id);
  const answered = () => Boolean(pending?.peerConnection?.remoteDescription); // the other peer was found
  const drop = () => {
    const attemptMade = pending;
    pending = null;
    attemptMade?.close();
  };
  const stop = () => {
    ended = true;
    cancel(timer);
    cancel(pinger);
    drop();
    up?.conn.close();
    for (const link of guests.values()) link.conn.close();
    peer.destroy();
  };

  // after: time for a last message to arrive before the connection closes.
  function lose(link, after = 0) {
    if (!live(link)) return;
    if (guest) up = null;
    else guests.delete(link.id);
    if (after) later(() => link.conn.close(), after);
    else link.conn.close();
    if (guest) {
      since = now();
      answer = null;
      set('searching');
      return;
    }
    if (![...guests.values()].some((l) => l.joined)) set(peer.open ? 'waiting' : 'opening');
    if (link.joined) on.lost?.(link.id);
  }

  // Joined once the fast channel is open. A guest also waits to be let in: that channel opens even on a connection the host refuses.
  function join(link) {
    if (!live(link) || link.joined || !link.open || (guest && !link.in)) return;
    link.joined = true;
    set('joined');
    if (!guest) on.joined?.(link.id);
  }

  // Negotiated on both sides, so no message is needed to create it.
  function openFast(link) {
    link.fast = link.conn.peerConnection.createDataChannel('race', { negotiated: true, id: 100, ordered: false, maxRetransmits: 0 });
    link.fast.onopen = () => { link.open = true; join(link); };
    link.fast.onclose = () => lose(link);
    link.fast.onmessage = ({ data }) => {
      if (!live(link) || typeof data !== 'string' || data.length > MAX_BYTES) return;
      link.heard = true;
      let parsed;
      try { parsed = JSON.parse(data); } catch { return; }
      deliver(on.race, parsed, link.id);
    };
  }

  // What the two rooms say to each other, under $room so it never reaches the game.
  function control(link, word) {
    if (word === 'ping') link.conn.send({ $room: 'pong' });
    else if (!guest) return;
    else if (word === 'in') {
      link.in = true;
      join(link);
    } else if (word === 'out') lose(link);
    else if (word === 'full') { // not for good: a place may free, so the attempts go on
      up = null;
      link.conn.close();
      answer = 'full';
      set('full');
    }
  }

  function welcome(c) {
    const id = c.metadata?.token;
    if (typeof id !== 'string' || !id || id.length > 64) { c.close(); return; }
    const old = guests.get(id);
    if (old) lose(old); // the same guest came back: lost and joined again, so the caller sends its things again
    if (guests.size >= MAX_GUESTS) {
      c.send({ $room: 'full' });
      later(() => c.close(), REFUSE_MS);
      return;
    }
    const link = { id, conn: c, heard: true, silent: 0 };
    guests.set(id, link);
    c.send({ $room: 'in' });
    openFast(link);
  }

  function listen(c) {
    const mine = () => {
      const link = linkTo(c.metadata?.token);
      return link?.conn === c ? link : null;
    };
    c.on('open', () => {
      if (ended) return;
      if (!guest) { welcome(c); return; }
      if (c === pending) pending = null;
      up = { conn: c };
      openFast(up);
    });
    c.on('data', (data) => {
      const link = !ended && mine();
      if (!link) return;
      link.heard = true;
      if (typeof data?.$room === 'string') control(link, data.$room);
      else deliver(on.message, data, link.id);
    });
    c.on('close', () => { const link = mine(); if (link) lose(link); });
    c.on('error', () => { // an attempt that never opened says so here, not with 'close'
      if (ended || c !== pending) return;
      if (answered()) answer = 'blocked';
      drop();
    });
  }

  function attempt() {
    if (ended || up) return;
    if (answered()) answer = 'blocked';
    if (pending && now() - pendingAt >= ATTEMPT_MS) drop();
    if (pending || !peer.open) return;
    pending = peer.connect(hostId, { reliable: true, serialization: 'json', metadata: { token } });
    pendingAt = now();
    listen(pending);
  }

  function makePeer() {
    const made = guest ? new Peer() : new Peer(hostId);
    const current = () => !ended && made === peer;
    made.on('open', () => {
      if (!current()) return;
      reached = true;
      if (guest) attempt();
      else if (state !== 'joined') set('waiting');
    });
    made.on('connection', (c) => { if (current() && !guest) listen(c); });
    made.on('disconnected', () => { if (current() && state === 'waiting') set('opening'); });
    made.on('error', (error) => {
      if (!current()) return;
      if (FATAL.includes(error.type)) {
        stop();
        set('error');
      } else if (guest && error.type === 'peer-unavailable' && !answered()) {
        answer = 'missing';
        drop();
      }
    });
    return made;
  }

  // Runs all the life of the room: it mends the signalling socket, tries again and says why it takes so long.
  function tick() {
    cancel(timer);
    timer = later(tick, RETRY_MS);
    if (peer.destroyed) peer = makePeer();
    else if (peer.disconnected) peer.reconnect();
    if (guest) attempt();
    const late = now() - since >= GIVE_UP_MS;
    if (!late || up || state === 'joined') return;
    if (guest) set(answer ?? (reached ? 'missing' : 'error'));
    else if (!reached) set('error');
  }

  // The host's: a connection can die without a word. The silence is counted in turns of this timer, not on the clock, so the
  // time the host slept or was hidden is nobody's fault.
  function ping() {
    pinger = later(ping, PING_MS);
    if (!visible()) return;
    for (const link of guests.values()) {
      if (link.heard) {
        link.heard = false;
        link.silent = 0;
        continue;
      }
      link.silent += PING_MS;
      if (link.silent < SILENT_MS) link.conn.send({ $room: 'ping' });
      else {
        link.conn.send({ $room: 'out' });
        lose(link, REFUSE_MS);
      }
    }
  }

  // A guest that was away may have been dropped without hearing of it.
  function probe() {
    const link = up;
    link.heard = false;
    link.conn.send({ $room: 'ping' });
    later(() => { if (!link.heard) lose(link); }, PROBE_MS);
  }

  peer = makePeer();
  timer = later(tick, RETRY_MS);
  if (!guest) pinger = later(ping, PING_MS);

  return {
    get state() { return state; },
    send(data, to) {
      const link = linkTo(to);
      if (link?.joined) link.conn.send(data);
    },
    sendRace(data, to) {
      const link = linkTo(to);
      if (link?.joined && link.fast.readyState === 'open' && link.fast.bufferedAmount <= BACKLOG_BYTES) link.fast.send(JSON.stringify(data));
    },
    wake() {
      if (ended) return;
      for (const link of guests.values()) link.silent = 0;
      if (up?.joined) probe();
      tick();
    },
    close() {
      if (!ended) stop();
    },
  };
}
