import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeOf, createRoom, linkOf } from '../src/game/kart-racer/room.js';
import { shareLink } from '../src/game/kart-racer/room-card.js';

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
      time = next.at;
      next.fn();
    }
    time = end;
  };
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
    const log = { states: [], messages: [], race: [] };
    const made = createRoom({
      Peer, code: CODE, now: () => time, setTimeout, clearTimeout,
      on: { state: (s) => log.states.push(s), message: (d) => log.messages.push(d), race: (d) => log.race.push(d) },
      ...options,
    });
    return Object.assign(made, { log });
  };
  return { net, advance, room, Peer, timers, peer: (guest) => net.peers.filter((p) => (p.id === ID) !== guest).at(-1) };
}

const pair = () => {
  const w = world();
  const host = w.room();
  w.advance(200);
  const guest = w.room({ guest: true });
  w.advance(500);
  return { w, host, guest };
};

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
  host.send({ a: 1 });
  guest.send({ b: 2 });
  host.sendRace({ c: 3 });
  guest.sendRace({ d: 4 });
  const big = { x: 'ñ'.repeat(2100) }; // over 4 kB in bytes, not in characters
  for (const bad of [big, 'text', 7, null, [1]]) { host.send(bad); host.sendRace(bad); }
  w.net.conns[0].other.fast.onmessage({ data: '{broken' });
  w.advance(10);
  assert.deepEqual([host.log.messages, guest.log.messages], [[{ b: 2 }], [{ a: 1 }]]);
  assert.deepEqual([host.log.race, guest.log.race], [[{ d: 4 }], [{ c: 3 }]]);
  assert.equal(host.state, 'joined');
});

test('sending drops silently while not joined, and the fast channel also when it is backed up', () => {
  const w = world();
  const alone = w.room();
  assert.doesNotThrow(() => { alone.send({ a: 1 }); alone.sendRace({ a: 1 }); });
  alone.close();
  const second = pair();
  const hostConn = second.w.net.conns.find((conn) => conn.other && second.w.peer(false).conns.includes(conn));
  hostConn.fast.bufferedAmount = 100000;
  second.host.sendRace({ a: 1 });
  assert.equal(hostConn.fast.sent.length, 0);
  hostConn.fast.bufferedAmount = 0;
  hostConn.fast.readyState = 'closing';
  second.host.sendRace({ a: 1 });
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

test('a second guest is told the race is full and stops; the first one stays', () => {
  const { w, host, guest } = pair();
  const other = w.room({ guest: true });
  w.advance(3000);
  assert.equal(other.state, 'full');
  assert.deepEqual([host.state, guest.state], ['joined', 'joined']);
  assert.deepEqual(other.log.messages, []);
  const tried = w.net.connects.length;
  other.wake();
  w.advance(30000);
  assert.equal(w.net.connects.length, tried);
  assert.equal(other.state, 'full');
  host.send({ a: 1 });
  w.advance(10);
  assert.deepEqual(guest.log.messages, [{ a: 1 }]);
});

test('the same guest coming back replaces its old connection', () => {
  const { w, host, guest } = pair();
  const [mine, theirs] = [w.peer(true).conns.at(-1), w.peer(false).conns.at(-1)];
  mine.vanish();
  w.advance(3000);
  assert.equal(guest.state, 'joined');
  assert.deepEqual(host.log.states, ['waiting', 'joined', 'waiting', 'joined']);
  assert.equal(theirs.closed, true);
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
  host.send({ a: 1 });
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
