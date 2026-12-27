import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choose, createGame } from '../src/game/kart-racer/logic.js';
import { createSession } from '../src/game/kart-racer/session.js';
import { hitSelect, INVITE, STEPS } from '../src/game/kart-racer/select.js';
import { resultFlags } from '../src/game/kart-racer/main.js';

// Two games joined by a pipe that delivers at once and copies like a network does.
function pair({ hostPet = 'barbie', guestPet = 'barbie' } = {}) {
  const sides = {};
  const clock = { now: 0 };
  const make = (name, pet, seed) => {
    const side = { state: choose(createGame({ seed, level: 'easy' }), { racerId: pet }), step: 'racer', races: 0, card: { open: false, view: null }, muteRace: false };
    side.session = createSession({
      now: () => clock.now,
      connect: async ({ on }) => {
        side.on = on;
        const to = (kind) => (data) => { const other = sides[name === 'host' ? 'guest' : 'host']; if (side.joined && !(kind === 'race' && side.muteRace)) other.on[kind](JSON.parse(JSON.stringify(data))); };
        return { send: to('message'), sendRace: to('race'), wake() {}, close() { side.closed = true; } };
      },
      card: { sync: (view) => { side.card.view = view; }, open: () => { side.card.open = true; }, hide: () => { side.card.open = false; } },
      link: (code) => `https://site/#carrera=${code}`,
      get: () => side.state,
      set: (next) => { side.state = next; },
      onRace: () => { side.races += 1; },
      goTo: (step) => { side.step = step; },
      words: { pet: (id) => id, car: (id) => id, track: (id) => id, level: (id) => id },
    });
    sides[name] = side;
    return side;
  };
  const host = make('host', hostPet, 7);
  const guest = make('guest', guestPet, 99);
  const status = (next) => { for (const s of [host, guest]) s.joined = next === 'joined'; host.on.state(next === 'joined' ? next : 'waiting'); guest.on.state(next === 'joined' ? next : 'searching'); };
  const open = async () => { await Promise.all([host.session.host('c'), guest.session.join('c')]); status('joined'); };
  const run = (seconds, drive = { throttle: 1 }) => {
    for (let i = 0; i < seconds * 60; i += 1) {
      clock.now += 1000 / 60;
      for (const s of [host, guest]) if (s.session.racing) s.state = s.session.step(s.state, drive, 1 / 60);
    }
  };
  return { host, guest, open, status, run };
}
const go = async (options) => { const p = pair(options); await p.open(); p.guest.session.ready(); p.host.session.start(); return p; };

test('the invite button answers on every step and covers no other', () => {
  for (const step of STEPS) assert.equal(hitSelect(step, { x: INVITE.x + 20, y: INVITE.y + 20 }), null, step);
});

test('the link is on the card from the moment the room opens, before any connection', () => {
  const { host } = pair();
  host.session.host('abc');
  assert.equal(host.card.open, true);
  assert.equal(host.card.view.link, 'https://site/#carrera=abc');
  assert.equal(host.card.view.state, 'opening');
  assert.deepEqual(host.session.view, { people: 1, guest: false, taken: null });
});

test('a guest gets the track, the level and a free pet of the host', async () => {
  const p = pair();
  p.host.state = choose(p.host.state, { trackId: 'candy', level: 'hard' });
  await p.open();
  assert.equal(p.guest.state.trackId, 'candy');
  assert.equal(p.guest.state.level, 'hard');
  assert.notEqual(p.guest.state.racerId, 'barbie');
  assert.equal(p.guest.session.view.taken, 'barbie');
  assert.equal(p.host.session.view.people, 2);
});

test('the host starts only when the guest is ready, and both begin the same race', async () => {
  const p = pair();
  await p.open();
  p.host.session.start();
  assert.equal(p.host.races, 0, 'not ready yet');
  p.guest.session.ready();
  assert.equal(p.host.card.view.friendReady, true);
  p.host.session.start();
  assert.deepEqual([p.host.races, p.guest.races, p.host.card.open, p.guest.card.open], [1, 1, false, false]);
  const [a, b] = [p.host.state.race, p.guest.state.race];
  assert.deepEqual([b.karts[0].racerId, b.karts[1].racerId], [a.karts[1].racerId, a.karts[0].racerId], 'each one looks from its own kart');
  assert.deepEqual(a.karts.slice(2), b.karts.slice(2));
});

test('a host cannot open the room or start with the pet the other person has', async () => {
  const p = pair({ guestPet: 'lula' });
  await p.open();
  p.guest.session.ready();
  assert.equal(p.host.card.view.friendReady, true);
  p.host.state = choose(p.host.state, { racerId: 'lula' });
  p.host.card.open = false;
  p.host.session.show();
  assert.deepEqual([p.host.card.open, p.host.step], [false, 'racer'], 'the host is sent to the pets instead');
  p.host.session.start();
  assert.equal(p.host.races, 0);
});

test('a race with somebody ends for both, with places that agree and no record, and the rematch needs no other link', async () => {
  const p = await go();
  p.run(5);
  const near = p.host.state.race.karts[1];
  assert.ok(Math.hypot(near.x - p.guest.state.race.karts[0].x, near.z - p.guest.state.race.karts[0].z) < 3, 'both see the same');
  p.run(300);
  for (const s of [p.host, p.guest]) {
    assert.equal(s.state.status, 'finished');
    assert.equal(s.session.racing, false);
    assert.equal(s.state.friend, null);
    assert.equal(resultFlags(s.state, null).newRecord, false);
    assert.equal(s.state.best.race.meadow, null);
  }
  const places = (s) => Object.fromEntries(s.state.race.karts.map((k) => [k.racerId, k.place]));
  assert.deepEqual(places(p.host), places(p.guest));
  for (const s of [p.host, p.guest]) { s.state = choose(s.state, {}); s.session.show(); }
  p.guest.session.ready();
  p.host.session.start();
  assert.deepEqual([p.host.races, p.guest.races], [2, 2]);
  assert.equal(p.guest.session.racing, true);
});

test('who loses the connection leaves the other one racing against the computer, and the room waits for both', async () => {
  const p = await go();
  p.run(4);
  p.status('lost');
  for (const s of [p.host, p.guest]) {
    assert.deepEqual([s.session.racing, s.session.left, s.state.status], [false, true, 'racing']);
    assert.ok(!s.state.race.karts.some((k) => k.human));
  }
  assert.equal(p.host.session.view.people, 1);
  p.status('joined');
  assert.equal(p.host.session.view.people, 2);
});

test('four seconds of play with nothing from the other browser count as gone, on both sides', async () => {
  const p = await go();
  p.guest.muteRace = true;
  p.run(3.5);
  assert.equal(p.host.session.racing, true);
  p.run(1);
  assert.deepEqual([p.host.session.racing, p.guest.session.racing], [false, false]);
});

test('leaving the race tells the other person at once; leaving the room closes it', async () => {
  const p = await go();
  p.run(4);
  p.guest.session.quit();
  assert.deepEqual([p.host.session.racing, p.host.session.left], [false, true]);
  p.guest.session.leave();
  assert.deepEqual([p.guest.session.view, p.guest.closed, p.guest.card.open], [null, true, false]);
});

test('broken messages from the other browser change nothing', async () => {
  const p = pair();
  await p.open();
  p.guest.session.ready();
  const before = structuredClone(p.guest.state);
  for (const bad of [{}, { t: 'room' }, { t: 'room', choice: { racerId: 'coco', vehicleId: 'kart' }, trackId: 'meadow', level: 'easy' }, { t: 'room', choice: { racerId: 'milo', vehicleId: 'kart' }, trackId: 'x', level: 'easy' },
    { t: 'start', seed: 'x' }, { t: 'start', seed: 1, trackId: 'meadow', level: 'toString', host: { racerId: 'milo', vehicleId: 'kart' }, guest: { racerId: 'lula', vehicleId: 'kart' } }, { t: 'end' }, { t: 'gone' }]) p.guest.on.message(bad);
  assert.deepEqual(p.guest.state, before);
  p.host.on.message({ t: 'choice', choice: { racerId: '__proto__' }, ready: true });
  assert.equal(p.host.card.view.friend.pet, p.guest.state.racerId);
});
