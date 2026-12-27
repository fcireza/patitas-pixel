import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeOf, createRoom, linkOf } from '../src/game/kart-racer/room.js';
import { createRoomCard, shareLink } from '../src/game/kart-racer/room-card.js';

const CODE = '0b9f6c2e-4a1d-4f7b-9c3a-5e8d2f1a7b64';
const ID = `patitas-karts-${CODE}`;

// A clock, the signalling service and the part of PeerJS the room uses. Everything that would take time waits for advance().
function world() {
  let time = 0;
  let order = 0;
  const timers = new Map();
  const setTimeout = (fn, ms = 0) => { timers.set(++order, { at: time + ms, fn }); return order; };
  const clearTimeout = (id) => { timers.delete(id); };
  const advance = (ms) => {
    const end = time + ms;
    for (;;) {
      const [id, next] = [...timers].filter(([, timer]) => timer.at <= end).sort(([i, a], [k, b]) => a.at - b.at || i - k)[0] ?? [];
      if (!next) break;
      timers.delete(id);
      time = Math.max(time, next.at);
      next.fn();
    }
    time = end;
  };
  const sleep = (ms) => { time += ms; }; // the machine sleeps: no timer runs, and the late ones run once on waking
  const net = { online: true, blocked: false, holdFast: false, registry: new Map(), peers: [], conns: [], connects: [] };

  const emitter = () => {
    const listeners = {};
    return { on(type, fn) { (listeners[type] ??= []).push(fn); }, emit(type, value) { for (const fn of listeners[type] ?? []) fn(value); } };
  };

  const channel = (conn, options) => {
    const made = {
      options, readyState: 'connecting', bufferedAmount: 0, sent: [],
      send(text) { made.sent.push(text); setTimeout(() => conn.other?.fast?.onmessage?.({ data: text }), 1); },
    };
    const open = () => { if (net.holdFast) return setTimeout(open, 10); if (conn.open) { made.readyState = 'open'; made.onopen?.(); } };
    setTimeout(open, 10);
    return made;
  };

  function connection(metadata) {
    const conn = Object.assign(emitter(), { metadata, open: false, closed: false, other: null, fast: null, sent: [] });
    conn.peerConnection = { remoteDescription: null, createDataChannel: (label, options) => (conn.fast = channel(conn, options)) };
    conn.send = (data) => { conn.sent.push(data); const copy = structuredClone(data); setTimeout(() => conn.other?.open && conn.other.emit('data', copy), 1); };
    const end = () => {
      if (conn.closed) return false;
      conn.closed = true;
      if (conn.fast) conn.fast.readyState = 'closed';
      if (conn.open) { conn.open = false; conn.emit('close'); }
      return true;
    };
    conn.close = () => { if (end()) setTimeout(() => conn.other?.close(), 1); };
    conn.vanish = end; // this side is gone and the other one has not noticed
    net.conns.push(conn);
    return conn;
  }

  class Peer {
    constructor(id) {
      Object.assign(this, emitter(), { id: id ?? `random-${net.peers.length}`, open: false, disconnected: false, destroyed: false, reconnects: 0, conns: [] });
      net.peers.push(this);
      this.register();
    }
    register() {
      setTimeout(() => {
        if (this.destroyed) return;
        const taken = net.registry.get(this.id);
        if (!net.online) this.fail('network');
        else if (taken && taken !== this) this.fail('unavailable-id');
        else { net.registry.set(this.id, this); this.open = true; this.everOpen = true; this.emit('open', this.id); }
      }, 100);
    }
    fail(type) { this.emit('error', { type }); if (this.everOpen) this.disconnect(); else this.destroy(); }
    disconnect() {
      if (this.disconnected) return;
      this.disconnected = true;
      this.open = false;
      if (net.registry.get(this.id) === this) net.registry.delete(this.id);
      this.emit('disconnected');
    }
    reconnect() { this.reconnects += 1; this.disconnected = false; this.register(); }
    destroy() {
      if (this.destroyed) return;
      this.disconnect();
      for (const conn of this.conns) conn.close();
      this.destroyed = true;
      this.emit('close');
    }
    connect(id, options) {
      net.connects.push({ at: time, id, options });
      const mine = connection(options.metadata);
      this.conns.push(mine);
      setTimeout(() => {
        const host = net.registry.get(id);
        if (mine.closed) return;
        if (!host) return void setTimeout(() => this.emit('error', { type: 'peer-unavailable' }), 5000);
        mine.peerConnection.remoteDescription = { type: 'answer' };
        if (net.blocked) return;
        const theirs = connection(options.metadata);
        theirs.other = mine;
        mine.other = theirs;
        host.conns.push(theirs);
        host.emit('connection', theirs);
        setTimeout(() => { for (const conn of [theirs, mine]) if (!conn.closed) { conn.open = true; conn.emit('open'); } }, 10);
      }, 100);
      return mine;
    }
  }

  const room = (options = {}) => {
    const log = { states: [], messages: [], race: [], joined: [], lost: [], from: [] };
    const made = createRoom({
      Peer, code: CODE, now: () => time, setTimeout, clearTimeout,
      on: {
        state: (s) => log.states.push(s), message: (d, from) => { log.messages.push(d); log.from.push(from); }, race: (d) => log.race.push(d),
        joined: (id) => log.joined.push(id), lost: (id) => log.lost.push(id),
      },
      ...options,
    });
    return Object.assign(made, { log });
  };
  return { net, advance, sleep, room, Peer, timers, peer: (guest) => net.peers.filter((p) => (p.id === ID) !== guest).at(-1) };
}

const pair = (options = {}) => {
  const w = world();
  const host = w.room(options);
  w.advance(200);
  const guest = w.room({ guest: true, token: 'ana' });
  w.advance(500);
  return { w, host, guest };
};
// The host's side of the newest connection, and the guest's end of it.
const ends = (w) => [w.peer(false).conns.at(-1), w.peer(true).conns.at(-1)];

test('linkOf is the page with the code in the hash and no query, and codeOf reads back only a UUID', () => {
  assert.equal(linkOf('https://a.invalid/games/play/kart-racer/?x=1&y=2#old', CODE), `https://a.invalid/games/play/kart-racer/#carrera=${CODE}`);
  assert.equal(codeOf(`#carrera=${CODE}`), CODE);
  for (const bad of ['', '#', '#carrera=', '#carrera=abc', `#carrera=${CODE}x`, `#carrera=${CODE}&a=1`, `#otra=${CODE}`, CODE, `#carrera=${CODE.replaceAll('-', '')}`, undefined]) assert.equal(codeOf(bad), null, String(bad));
});

test('the host opens its room under the code and waits', () => {
  const w = world();
  const host = w.room();
  assert.equal(host.state, 'opening');
  w.advance(200);
  assert.equal(host.state, 'waiting');
  assert.equal(w.net.peers[0].id, ID);
  assert.deepEqual(host.log.states, ['waiting']);
});

test('a race is joined only when the reliable and the fast channel are open, the fast one unordered and without retries', () => {
  const w = world();
  const host = w.room();
  w.advance(200);
  w.net.holdFast = true;
  const guest = w.room({ guest: true });
  assert.equal(guest.state, 'searching');
  w.advance(1000);
  assert.deepEqual([host.state, guest.state], ['waiting', 'searching']);
  w.net.holdFast = false;
  w.advance(20);
  assert.deepEqual([host.state, guest.state], ['joined', 'joined']);
  const [{ id, options }] = w.net.connects;
  assert.equal(id, ID);
  assert.deepEqual([options.reliable, options.serialization, typeof options.metadata.token], [true, 'json', 'string']);
  for (const conn of w.net.conns) assert.deepEqual(conn.fast.options, { negotiated: true, id: 100, ordered: false, maxRetransmits: 0 });
});

test('both channels carry plain objects both ways; anything else or over 4 kB is dropped', () => {
  const { w, host, guest } = pair();
  host.send({ a: 1 }, 'ana');
  guest.send({ b: 2 });
  host.sendRace({ c: 3 }, 'ana');
  guest.sendRace({ d: 4 });
  const big = { x: 'ñ'.repeat(2100) }; // over 4 kB in bytes, not in characters
  for (const bad of [big, 'text', 7, null, [1]]) { host.send(bad, 'ana'); host.sendRace(bad, 'ana'); }
  w.net.conns[0].other.fast.onmessage({ data: '{broken' });
  w.advance(10);
  assert.deepEqual([host.log.messages, guest.log.messages], [[{ b: 2 }], [{ a: 1 }]]);
  assert.deepEqual([host.log.race, guest.log.race], [[{ d: 4 }], [{ c: 3 }]]);
  assert.equal(host.state, 'joined');
});

test('sending drops silently while not joined, and the fast channel also when it is backed up', () => {
  const w = world();
  const alone = w.room();
  assert.doesNotThrow(() => { alone.send({ a: 1 }, 'ana'); alone.sendRace({ a: 1 }, 'ana'); });
  alone.close();
  const second = pair();
  const hostConn = second.w.net.conns.find((conn) => conn.other && second.w.peer(false).conns.includes(conn));
  hostConn.fast.bufferedAmount = 100000;
  second.host.sendRace({ a: 1 }, 'ana');
  assert.equal(hostConn.fast.sent.length, 0);
  hostConn.fast.bufferedAmount = 0;
  hostConn.fast.readyState = 'closing';
  second.host.sendRace({ a: 1 }, 'ana');
  assert.equal(hostConn.fast.sent.length, 0);
});

test('with no room the guest says missing after 15 s, keeps trying every 2.5 s and joins when it appears', () => {
  const w = world();
  const guest = w.room({ guest: true });
  w.advance(14900);
  assert.equal(guest.state, 'searching');
  w.advance(200);
  assert.equal(guest.state, 'missing');
  const tried = w.net.connects.length;
  w.advance(15000);
  const gaps = w.net.connects.slice(tried).map((c, i) => c.at - w.net.connects[tried + i - 1].at);
  assert.ok(gaps.length >= 2 && gaps.every((gap) => gap >= 2500 && gap <= 7500), String(gaps));
  assert.equal(guest.state, 'missing');
  const host = w.room();
  w.advance(10000);
  assert.deepEqual([host.state, guest.state], ['joined', 'joined']);
  assert.deepEqual(guest.log.states, ['missing', 'joined']);
});

test('a room that answers but cannot be reached is blocked after 15 s, and the guest keeps trying', () => {
  const w = world();
  w.room();
  w.advance(200);
  w.net.blocked = true;
  const guest = w.room({ guest: true });
  w.advance(14900);
  assert.equal(guest.state, 'searching');
  w.advance(200);
  assert.equal(guest.state, 'blocked');
  assert.ok(w.net.connects.length >= 2);
  w.net.blocked = false;
  w.advance(12500);
  assert.equal(guest.state, 'joined');
});

test('the host lets in three guests, knows which one speaks and talks to each on its own', () => {
  const w = world();
  const host = w.room();
  w.advance(200);
  const guests = ['ana', 'beto', 'cata'].map((token) => w.room({ guest: true, token }));
  w.advance(500);
  assert.deepEqual([host.state, ...guests.map((g) => g.state)], ['joined', 'joined', 'joined', 'joined']);
  assert.deepEqual(host.log.joined, ['ana', 'beto', 'cata']);
  assert.deepEqual(host.log.states, ['waiting', 'joined']);
  guests[1].send({ b: 1 });
  host.send({ c: 1 }, 'cata');
  host.sendRace({ d: 1 }, 'ana');
  host.send({ e: 1 }, 'nobody');
  w.advance(10);
  assert.deepEqual([host.log.messages, host.log.from], [[{ b: 1 }], ['beto']]);
  assert.deepEqual(guests.map((g) => [g.log.messages, g.log.race, g.log.from]), [[[], [{ d: 1 }], []], [[], [], []], [[{ c: 1 }], [], [undefined]]]);
  guests[0].close();
  w.advance(10);
  assert.deepEqual([host.state, host.log.lost, guests[1].state], ['joined', ['ana'], 'joined'], 'a lost guest is only itself');
});

test('a fourth guest is told the race is full, keeps trying without flickering and gets in when a place frees', () => {
  const w = world();
  const host = w.room();
  w.advance(200);
  const guests = ['ana', 'beto', 'cata'].map((token) => w.room({ guest: true, token }));
  w.advance(500);
  const fourth = w.room({ guest: true, token: 'dani' });
  w.advance(3000);
  assert.equal(fourth.state, 'full');
  assert.deepEqual(fourth.log.messages, []);
  const tried = w.net.connects.length;
  w.advance(30000);
  assert.ok(w.net.connects.length >= tried + 4, `${w.net.connects.length - tried}`);
  assert.deepEqual(fourth.log.states, ['full'], 'neither joined nor anything else in between');
  assert.deepEqual(host.log.joined, ['ana', 'beto', 'cata']);
  guests[2].close();
  w.advance(6000);
  assert.equal(fourth.state, 'joined');
  assert.deepEqual(host.log.joined.at(-1), 'dani');
});

test('the same guest coming back replaces its old connection', () => {
  const { w, host, guest } = pair();
  const [theirs, mine] = ends(w);
  mine.vanish();
  w.advance(3000);
  assert.equal(guest.state, 'joined');
  assert.deepEqual(host.log.states, ['waiting', 'joined', 'waiting', 'joined']);
  assert.equal(theirs.closed, true);
  assert.deepEqual([host.log.joined, host.log.lost], [['ana', 'ana'], ['ana']]);
  guest.send({ a: 1 });
  w.advance(10);
  assert.deepEqual(host.log.messages, [{ a: 1 }]);
});

test('when the connection closes the host waits again and the guest searches, and another guest can use the link', () => {
  const { w, host, guest } = pair();
  w.peer(false).conns.at(-1).close();
  assert.equal(host.state, 'waiting');
  w.advance(10);
  assert.equal(guest.state, 'searching');
  w.advance(3000);
  assert.deepEqual([host.state, guest.state], ['joined', 'joined']);
  guest.close();
  w.advance(10);
  assert.equal(host.state, 'waiting');
  const next = w.room({ guest: true });
  w.advance(500);
  assert.deepEqual([host.state, next.state], ['joined', 'joined']);
});

test('a lost signalling socket is reconnected by a retry, or at once on wake', () => {
  const w = world();
  const host = w.room();
  w.advance(200);
  const peer = w.net.peers[0];
  peer.fail('network');
  assert.equal(host.state, 'opening');
  assert.equal(peer.reconnects, 0);
  w.advance(2700);
  assert.deepEqual([host.state, peer.reconnects], ['waiting', 1]);
  peer.disconnect();
  host.wake();
  assert.equal(peer.reconnects, 2);
  w.advance(100);
  assert.equal(host.state, 'waiting');
  assert.equal(w.net.peers.length, 1);
});

test('while joined, trouble with the signalling service changes nothing', () => {
  const { w, host, guest } = pair();
  w.net.online = false;
  for (const peer of w.net.peers) peer.fail('network');
  w.advance(30000);
  assert.deepEqual([host.state, guest.state], ['joined', 'joined']);
  host.send({ a: 1 }, 'ana');
  guest.sendRace({ b: 2 });
  w.advance(10);
  assert.deepEqual([guest.log.messages, host.log.race], [[{ a: 1 }], [{ b: 2 }]]);
  w.net.online = true;
  w.advance(5000);
  assert.ok(w.net.peers.every((peer) => peer.open));
});

test('a destroyed peer is made again with the same id, also while the service still holds the id', () => {
  const w = world();
  const host = w.room();
  w.advance(200);
  w.net.peers[0].destroy();
  w.net.registry.set(ID, {});
  w.advance(10000);
  assert.ok(w.net.peers.length >= 3);
  assert.ok(w.net.peers.every((peer) => peer.id === ID));
  assert.equal(host.state, 'opening');
  w.net.registry.delete(ID);
  w.advance(3000);
  assert.equal(host.state, 'waiting');
});

test('an unreachable service is an error after 15 s that heals by itself; an unusable browser is one for good', () => {
  for (const guest of [false, true]) {
    const w = world();
    w.net.online = false;
    const room = w.room({ guest });
    w.advance(14900);
    assert.equal(room.state, guest ? 'searching' : 'opening');
    w.advance(200);
    assert.equal(room.state, 'error');
    w.net.online = true;
    w.advance(10000);
    assert.equal(room.state, guest ? 'missing' : 'waiting');
  }
  const w = world();
  const room = w.room();
  w.net.peers[0].fail('browser-incompatible');
  assert.equal(room.state, 'error');
  w.advance(30000);
  assert.deepEqual([w.net.peers.length, room.state], [1, 'error']);
});

test('close leaves no retry behind and tells the other side', () => {
  const { w, host, guest } = pair();
  host.close();
  w.advance(10);
  assert.equal(guest.state, 'searching');
  guest.close();
  w.advance(2000);
  const [peers, connects] = [w.net.peers.length, w.net.connects.length];
  host.wake();
  guest.wake();
  w.advance(60000);
  assert.deepEqual([w.net.peers.length, w.net.connects.length, w.timers.size], [peers, connects, 0]);
  assert.ok(w.net.peers.every((peer) => peer.destroyed));
});

// The guest is gone and nobody has noticed: nothing comes from it, and nothing reaches it.
const fade = (w) => { const [, mine] = ends(w); Object.assign(mine, { open: false, send() {} }); };

test('the host pings a quiet guest every 2 s and drops it after 8 s without an answer; one who answers stays', () => {
  const { w, host, guest } = pair();
  w.advance(60000);
  assert.deepEqual([host.state, guest.state, host.log.lost], ['joined', 'joined', []]);
  assert.deepEqual([host.log.messages, guest.log.messages], [[], []], 'the pings are the business of the room');
  fade(w);
  w.advance(5000);
  assert.equal(host.state, 'joined');
  w.advance(7000);
  assert.deepEqual([host.state, host.log.lost], ['waiting', ['ana']]);
});

test('the host drops nobody while its page is hidden, nor for the time it was asleep', () => {
  let shown = true;
  const { w, host } = pair({ visible: () => shown });
  fade(w);
  shown = false;
  w.advance(60000);
  assert.deepEqual(host.log.lost, []);
  shown = true;
  host.wake();
  w.sleep(600000);
  w.advance(4000);
  assert.deepEqual(host.log.lost, []);
  w.advance(8000);
  assert.deepEqual(host.log.lost, ['ana']);
});

test('a guest that was dropped while its page was hidden comes back by itself on wake', () => {
  const { w, host, guest } = pair();
  const [theirs] = ends(w);
  theirs.vanish(); // the host closed it and the guest never heard of it
  assert.equal(guest.state, 'joined');
  guest.wake();
  w.advance(8000);
  assert.deepEqual([host.state, guest.state], ['joined', 'joined']);
  assert.deepEqual(guest.log.states, ['joined', 'searching', 'joined']);
  guest.send({ a: 1 });
  w.advance(10);
  assert.deepEqual(host.log.messages, [{ a: 1 }]);
  guest.wake();
  w.advance(8000);
  assert.deepEqual(guest.log.states, ['joined', 'searching', 'joined'], 'a live connection is left alone');
});

test('shareLink uses the share menu, and copies when there is none or it fails', async () => {
  const calls = [];
  const clipboard = { writeText: async (text) => { calls.push(['copy', text]); } };
  const sharing = (error) => ({ clipboard, share: async (data) => { calls.push(['share', data]); if (error) throw Object.assign(new Error(), { name: error }); } });
  assert.equal(await shareLink('L', 'T', sharing()), 'shared');
  assert.deepEqual(calls.splice(0), [['share', { title: 'T', url: 'L' }]]);
  assert.equal(await shareLink('L', 'T', sharing('AbortError')), 'cancelled');
  assert.equal(calls.splice(0).length, 1);
  assert.equal(await shareLink('L', 'T', sharing('NotAllowedError')), 'copied');
  assert.deepEqual(calls.splice(0)[1], ['copy', 'L']);
  assert.equal(await shareLink('L', 'T', { clipboard }), 'copied');
  assert.equal(await shareLink('L', 'T', { clipboard: { writeText: async () => { throw new Error(); } } }), 'failed');
  assert.equal(await shareLink('L', 'T', {}), 'failed');
});

test('shareLink asks for the share menu inside the click', () => {
  let asked = false;
  shareLink('L', 'T', { share: () => { asked = true; return Promise.resolve(); } });
  assert.equal(asked, true);
});

test('a tap that opened the card does not press the button under the finger', () => {
  const made = [];
  const element = () => {
    const node = { on: {}, hidden: false, textContent: '', append() {}, setAttribute() {}, focus() {}, addEventListener(type, fn) { node.on[type] = fn; } };
    made.push(node);
    return node;
  };
  const had = globalThis.document;
  globalThis.document = { createElement: element, activeElement: null };
  try {
    let left = 0;
    const card = createRoomCard({ root: element(), canvas: element(), lang: 'es', onLeave: () => { left += 1; } });
    card.sync({ guest: false, state: 'joined', link: 'L', people: [], free: false, canStart: false, ready: false, racing: false, track: 't', level: 'l' });
    card.open();
    const leave = made.find((node) => node.textContent === 'Cerrar la sala');
    leave.onclick({ detail: 1 }); // the finger went down on the game and came up on the button
    assert.equal(left, 0);
    made.find((node) => node.on.pointerdown).on.pointerdown();
    leave.onclick({ detail: 1 });
    assert.equal(left, 1);
    card.open();
    leave.onclick({ detail: 0 }); // the keyboard
    assert.equal(left, 2);
  } finally {
    globalThis.document = had;
  }
});
