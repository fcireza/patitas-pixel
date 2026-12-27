// The connection of a race between two browsers. No DOM, and the PeerJS class, the clock and the timers come from the caller,
// so it also runs in the tests.
//   linkOf(href, code) -> the address of the invitation: this page with #carrera=<code> and no query.
//   codeOf(hash) -> the code in a hash, or null.
//   createRoom({ Peer, code, guest, token, now, setTimeout, clearTimeout, on }) -> { state, send(data), sendRace(data), wake(), close() }
//     token: names a guest, so one that reloads the page takes its own place again. code: a crypto.randomUUID(). on: { state(state), message(data), race(data) }.
//     state of the host: 'opening', 'waiting', 'joined', 'error'; of the guest: 'searching', 'joined', 'missing', 'blocked', 'full', 'error'.
//     send goes on the reliable channel, sendRace on the fast one; wake() is for when the page is visible again.

const RETRY_MS = 2500;
const GIVE_UP_MS = 15000; // then the guest is told why it is not in yet, and keeps trying
const ATTEMPT_MS = 10000; // longer than the 5 s the service takes to say there is nobody, and than a slow connection
const REFUSE_MS = 1000; // time for 'full' to arrive before the connection closes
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
  Peer, code, guest = false, token = crypto.randomUUID(), now = () => Date.now(), on = {},
  setTimeout: later = (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: cancel = (id) => globalThis.clearTimeout(id),
}) {
  const hostId = `patitas-karts-${code}`;
  let state = guest ? 'searching' : 'opening';
  let peer;
  let conn = null; // the other browser, once its reliable channel is open
  let fast = null;
  let pending = null; // the guest's attempt that is not open yet
  let pendingAt = 0;
  let answer = null; // what the last attempts said: 'blocked' or 'missing'
  let since = now();
  let reached = false; // the signalling service has answered at least once
  let ended = false;
  let timer;

  const set = (next) => {
    if (next === state) return;
    state = next;
    on.state?.(next);
  };
  const deliver = (handler, data) => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    if (new TextEncoder().encode(JSON.stringify(data)).length <= MAX_BYTES) handler?.(data);
  };
  const answered = () => Boolean(pending?.peerConnection?.remoteDescription); // the other peer was found
  const drop = () => {
    const attemptMade = pending;
    pending = null;
    attemptMade?.close();
  };
  const stop = () => {
    ended = true;
    cancel(timer);
    drop();
    conn?.close();
    peer.destroy();
  };

  function lose(c) {
    if (ended || c !== conn) return;
    conn = null;
    fast = null;
    since = now();
    answer = null;
    c.close();
    set(guest ? 'searching' : peer.open ? 'waiting' : 'opening');
  }

  // Negotiated on both sides, so no message is needed to create it.
  function openFast(c) {
    fast = c.peerConnection.createDataChannel('race', { negotiated: true, id: 100, ordered: false, maxRetransmits: 0 });
    fast.onopen = () => { if (!ended && c === conn) set('joined'); };
    fast.onclose = () => lose(c);
    fast.onmessage = ({ data }) => {
      if (ended || c !== conn || typeof data !== 'string' || data.length > MAX_BYTES) return;
      let parsed;
      try { parsed = JSON.parse(data); } catch { return; }
      deliver(on.race, parsed);
    };
  }

  function listen(c) {
    c.on('open', () => {
      if (ended) return;
      if (!guest && conn && c.metadata?.token !== conn.metadata?.token) {
        c.send({ $room: 'full' });
        later(() => c.close(), REFUSE_MS);
        return;
      }
      if (c === pending) pending = null;
      const old = conn;
      conn = c;
      if (old) { // the same guest came back: 'joined' is said again, so the caller sends its things again
        old.close();
        set('waiting');
      }
      openFast(c);
    });
    c.on('data', (data) => {
      if (ended || c !== conn) return;
      if (guest && data?.$room === 'full') {
        stop();
        set('full');
        return;
      }
      deliver(on.message, data);
    });
    c.on('close', () => lose(c));
    c.on('error', () => { // an attempt that never opened says so here, not with 'close'
      if (ended || c !== pending) return;
      if (answered()) answer = 'blocked';
      drop();
    });
  }

  function attempt() {
    if (ended || conn) return;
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
      else if (!conn) set('waiting');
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
    if (!late || conn || state === 'joined') return;
    if (guest) set(answer ?? (reached ? 'missing' : 'error'));
    else if (!reached) set('error');
  }

  peer = makePeer();
  timer = later(tick, RETRY_MS);

  return {
    get state() { return state; },
    send(data) {
      if (state === 'joined') conn.send(data);
    },
    sendRace(data) {
      if (state === 'joined' && fast.readyState === 'open' && fast.bufferedAmount <= BACKLOG_BYTES) fast.send(JSON.stringify(data));
    },
    wake() {
      if (!ended) tick();
    },
    close() {
      if (!ended) stop();
    },
  };
}
