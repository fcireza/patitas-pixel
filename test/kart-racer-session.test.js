import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choose, createGame } from '../src/game/kart-racer/logic.js';
import { createSession } from '../src/game/kart-racer/session.js';
import { hitSelect, INVITE, STEPS } from '../src/game/kart-racer/select.js';
import { resultFlags } from '../src/game/kart-racer/main.js';

// Games joined by a pipe that delivers at once and copies like a network does: the host and its guests, as room.js joins them.
function party(pets = ['barbie', 'barbie']) {
  const sides = [];
  const clock = { now: 0 };
  const copy = (data) => JSON.parse(JSON.stringify(data));
  const make = (pet, i) => {
    const side = { id: i ? `token-${i}` : null, state: choose(createGame({ seed: i ? 90 + i : 7, level: 'easy' }), { racerId: pet }), step: 'racer', races: 0, card: { open: false, view: null }, muteRace: false, joined: false };
    side.session = createSession({
      now: () => clock.now,
      connect: async ({ on }) => {
        side.on = on;
        const to = (kind) => (data, id) => {
          if (i) { if (side.joined && !(kind === 'race' && side.muteRace)) sides[0].on[kind](copy(data), side.id); return; }
          const other = sides.find((s) => s.id === id);
          if (other?.joined) other.on[kind](copy(data));
        };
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
    sides.push(side);
    return side;
  };
  const [host, ...guests] = pets.map(make);
  const join = (guest) => {
    guest.joined = true;
    host.on.state('joined');
    guest.on.state('joined');
    host.on.joined(guest.id);
  };
  const lose = (guest) => {
    guest.joined = false;
    if (!guests.some((g) => g.joined)) host.on.state('waiting');
    host.on.lost(guest.id);
    guest.on.state('searching');
  };
  const enter = async (guest) => { await guest.session.join('c'); join(guest); };
  const open = async (who = guests) => { await host.session.host('c'); for (const g of who) await enter(g); };
  const run = (seconds, drive = { throttle: 1 }) => {
    for (let i = 0; i < seconds * 60; i += 1) {
      clock.now += 1000 / 60;
      for (const s of sides) if (s.session.racing) s.state = s.session.step(s.state, drive, 1 / 60);
    }
  };
  return { sides, host, guests, guest: guests[0], open, enter, join, lose, run };
}
const pair = ({ hostPet = 'barbie', guestPet = 'barbie' } = {}) => party([hostPet, guestPet]);
const go = async (pets) => { const p = party(pets); await p.open(); for (const g of p.guests) g.session.ready(); p.host.session.start(); return p; };
const places = (s) => Object.fromEntries(s.state.race.karts.map((k) => [k.racerId, k.place]));
const humans = (s) => s.state.race.karts.filter((k) => k.human).map((k) => k.racerId).sort();

test('the invite button answers on every step and covers no other', () => {
  for (const step of STEPS) assert.equal(hitSelect(step, { x: INVITE.x + 20, y: INVITE.y + 20 }), null, step);
});

test('the link is on the card from the moment the room opens, before any connection', () => {
  const { host } = pair();
  host.session.host('abc');
  assert.equal(host.card.open, true);
  assert.equal(host.card.view.link, 'https://site/#carrera=abc');
  assert.equal(host.card.view.state, 'opening');
  assert.deepEqual(host.session.view, { people: 1, guest: false, taken: [] });
});

test('a guest gets the track, the level and a free pet of the host', async () => {
  const p = pair();
  p.host.state = choose(p.host.state, { trackId: 'candy', level: 'hard' });
  await p.open();
  assert.equal(p.guest.state.trackId, 'candy');
  assert.equal(p.guest.state.level, 'hard');
  assert.notEqual(p.guest.state.racerId, 'barbie');
  assert.deepEqual(p.guest.session.view.taken, ['barbie']);
  assert.equal(p.host.session.view.people, 2);
});

test('the host starts only when the guest is ready, and both begin the same race', async () => {
  const p = pair();
  await p.open();
  p.host.session.start();
  assert.equal(p.host.races, 0, 'not ready yet');
  p.guest.session.ready();
  assert.equal(p.host.card.view.people[1].ready, true);
  p.host.session.start();
  assert.deepEqual([p.host.races, p.guest.races, p.host.card.open, p.guest.card.open], [1, 1, false, false]);
  const [a, b] = [p.host.state.race, p.guest.state.race];
  assert.deepEqual([b.karts[0].racerId, b.karts[1].racerId], [a.karts[1].racerId, a.karts[0].racerId], 'each one looks from its own kart');
  assert.deepEqual(a.karts.slice(2), b.karts.slice(2));
});

test('the pet of the host always wins: the guest who had it gets another and is no longer ready', async () => {
  const p = pair({ guestPet: 'lula' });
  await p.open();
  p.guest.session.ready();
  assert.equal(p.host.card.view.people[1].ready, true);
  p.host.state = choose(p.host.state, { racerId: 'lula' });
  p.host.card.open = false;
  p.host.session.show();
  assert.equal(p.host.card.open, true);
  assert.equal(p.guest.state.racerId, 'milo', 'the next free pet');
  assert.deepEqual(p.host.card.view.people.map((q) => [q.pet, q.ready]), [['lula', false], ['milo', false]]);
  p.host.session.start();
  assert.equal(p.host.races, 0);
});

test('no two people ever have the same pet: on a clash the later one gets the next free one', async () => {
  const p = party(['barbie', 'barbie', 'barbie', 'barbie']);
  await p.open();
  const pets = () => p.sides.map((s) => s.state.racerId);
  assert.equal(new Set(pets()).size, 4, String(pets()));
  assert.deepEqual(p.host.card.view.people.map((q) => q.pet), pets());
  for (const s of p.sides) assert.equal(s.card.view.people.length, 4);
  const [a, b] = p.guests;
  a.session.ready();
  b.state = choose(b.state, { racerId: a.state.racerId });
  b.session.ready(); // the later one
  assert.equal(new Set(pets()).size, 4, String(pets()));
  assert.equal(a.state.racerId, p.host.card.view.people[1].pet, 'who had it keeps it');
  assert.deepEqual(p.host.card.view.people.map((q) => q.ready), [false, true, false, false]);
  assert.deepEqual([...b.session.view.taken].sort(), pets().filter((id) => id !== b.state.racerId).sort());
  assert.deepEqual(p.host.session.view.taken, []);
});

test('the host starts only when everybody in the room is ready, and three or four see the same race', async () => {
  for (const count of [3, 4]) {
    const p = party(Array(count).fill('barbie'));
    await p.open();
    for (const g of p.guests.slice(0, -1)) g.session.ready();
    p.host.session.start();
    assert.equal(p.host.races, 0, 'one is not ready');
    p.guests.at(-1).session.ready();
    p.host.session.start();
    assert.deepEqual(p.sides.map((s) => s.races), Array(count).fill(1));
    const cast = (s) => s.state.race.karts.map((k) => k.racerId).sort();
    for (const g of p.guests) {
      assert.deepEqual(cast(g), cast(p.host));
      assert.equal(g.state.race.karts[0].racerId, g.state.racerId, 'each one looks from its own kart');
      assert.equal(humans(g).length, count - 1);
    }
    p.run(5);
    for (const g of p.guests) {
      for (const k of g.state.race.karts) {
        const there = p.host.state.race.karts.find((o) => o.racerId === k.racerId);
        assert.ok(Math.hypot(there.x - k.x, there.z - k.z) < 3, `${count}: ${k.racerId}`);
      }
    }
    p.run(300);
    for (const s of p.sides) {
      assert.equal(s.state.status, 'finished');
      assert.equal(s.session.racing, false);
      assert.deepEqual(places(s), places(p.host));
      assert.equal(s.state.best.race.meadow, null);
    }
  }
});

test('one guest of three leaves: its kart goes to the computer, everybody is told its pet, and the rest go on together', async () => {
  for (const how of ['quit', 'lost', 'silent']) {
    const p = await go(['barbie', 'lula', 'milo', 'michi']);
    p.run(4);
    const [a, b, c] = p.guests;
    if (how === 'quit') b.session.quit();
    else if (how === 'lost') p.lose(b);
    else { b.muteRace = true; p.run(4.5); }
    p.run(1);
    assert.equal(b.session.racing, false, how);
    for (const s of [p.host, a, c]) {
      assert.equal(s.session.racing, true, how);
      assert.deepEqual(s.session.left, { racerId: 'milo' }, how);
      assert.ok(!humans(s).includes('milo'), how);
      assert.equal(humans(s).length, 2, how);
    }
    assert.deepEqual(b.session.left, { racerId: 'barbie' }, `${how}: the one who is out goes on alone`);
    assert.deepEqual(humans(b), []);
    p.run(300);
    for (const s of [p.host, a, c]) {
      assert.equal(s.state.status, 'finished', how);
      assert.deepEqual(places(s), places(p.host), how);
    }
  }
});

test('without the host each guest goes on alone', async () => {
  const p = await go(['barbie', 'lula', 'milo', 'michi']);
  p.run(4);
  p.host.session.leave();
  for (const g of p.guests) g.on.state('searching');
  for (const g of p.guests) {
    assert.deepEqual([g.session.racing, g.session.left, g.state.status], [false, { racerId: 'barbie' }, 'racing']);
    assert.deepEqual(humans(g), []);
  }
});

test('who comes in during a race waits in the room for the next one', async () => {
  const p = party(['barbie', 'lula', 'milo']);
  const [a, late] = p.guests;
  await p.open([a]);
  a.session.ready();
  p.host.session.start();
  p.run(4);
  await p.enter(late);
  assert.equal(late.card.view.racing, true);
  assert.equal(late.session.racing, false);
  late.session.ready();
  p.run(1);
  assert.equal(late.races, 0);
  assert.equal(p.host.state.race.karts.length, 4);
  assert.deepEqual(humans(p.host), ['lula']);
  p.run(300);
  assert.equal(late.card.view.racing, false);
  for (const s of [p.host, a]) { s.state = choose(s.state, {}); s.session.show(); }
  a.session.ready();
  p.host.session.start();
  assert.equal(p.host.races, 1, 'the new one is not ready');
  late.session.ready();
  p.host.session.start();
  assert.deepEqual([p.host.races, a.races, late.races], [2, 2, 1]);
});

test('the card says how many places are free', async () => {
  const p = party(['barbie', 'lula', 'milo', 'michi']);
  await p.open(p.guests.slice(0, 2));
  assert.deepEqual([p.host.card.view.free, p.host.session.view.people], [true, 3]);
  await p.enter(p.guests[2]);
  assert.deepEqual([p.host.card.view.free, p.host.session.view.people, p.guests[0].session.view.people], [false, 4, 4]);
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
    assert.deepEqual(s.state.friends, []);
    assert.equal(resultFlags(s.state, null).newRecord, false);
    assert.equal(s.state.best.race.meadow, null);
  }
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
  p.lose(p.guest);
  for (const s of [p.host, p.guest]) {
    assert.deepEqual([s.session.racing, Boolean(s.session.left), s.state.status], [false, true, 'racing']);
    assert.ok(!s.state.race.karts.some((k) => k.human));
  }
  assert.equal(p.host.session.view.people, 1);
  p.join(p.guest);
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
  assert.deepEqual([p.host.session.racing, Boolean(p.host.session.left)], [false, true]);
  p.guest.session.leave();
  assert.deepEqual([p.guest.session.view, p.guest.closed, p.guest.card.open], [null, true, false]);
});

test('broken messages from the other browser change nothing', async () => {
  const p = pair();
  await p.open();
  p.guest.session.ready();
  const before = structuredClone(p.guest.state);
  const choice = { racerId: 'milo', vehicleId: 'kart' };
  const who = [{ ...choice, host: true }, { racerId: 'lula', vehicleId: 'kart', me: true }];
  const room = (patch) => ({ t: 'room', trackId: 'meadow', level: 'easy', racing: false, people: who, ...patch });
  const start = (patch) => ({ t: 'start', seed: 1, trackId: 'meadow', level: 'easy', people: who, you: 1, ...patch });
  // a level or a track that is not a string must not even be asked whether it is one of ours
  const odd = [{ toString: 1, valueOf: 1 }, ['hard'], ['meadow'], 3, null];
  for (const bad of [{}, { t: 'room' }, room({ people: [{ racerId: 'coco', vehicleId: 'kart' }] }), room({ people: 'x' }), room({ people: Array(5).fill(who[0]) }), room({ trackId: 'x' }),
    ...odd.flatMap((v) => [room({ level: v }), room({ trackId: v }), start({ level: v }), start({ trackId: v })]),
    start({ seed: 'x' }), start({ level: 'toString' }), start({ you: 0 }), start({ you: 2 }), start({ people: [who[0]] }), start({ people: [who[0], who[0]] }), { t: 'end' }, { t: 'gone' }]) p.guest.on.message(bad);
  assert.deepEqual(p.guest.state, before);
  assert.equal(p.guest.session.racing, false);
  p.host.on.message({ t: 'choice', choice: { racerId: '__proto__' }, ready: true }, p.guest.id);
  p.host.on.message({ t: 'choice', choice, ready: true }, 'a stranger');
  assert.deepEqual(p.host.card.view.people.map((q) => q.pet), ['barbie', p.guest.state.racerId]);
});

test('a ready the host ignored during a race is not shown as given', async () => {
  const p = await go(['barbie', 'lula', 'milo']);
  const [a] = p.guests;
  const person = (s, host, me) => ({ racerId: s.state.racerId, vehicleId: s.state.vehicleId, ready: false, host, me });
  const stale = { t: 'room', trackId: p.host.state.trackId, level: 'easy', racing: false, people: [person(p.host, true, false), person(a, false, true)] };
  a.session.quit();
  a.state = choose(a.state, {});
  a.session.show();
  a.on.message(stale); // pressed before the host's news of the race arrives
  a.session.ready();
  assert.equal(a.card.view.ready, false);
  assert.equal(a.card.view.racing, true);
});
