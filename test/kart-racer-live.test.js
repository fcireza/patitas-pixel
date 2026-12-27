import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, choose, startRace, step, aiInput, dropFriend, dropFriends } from '../src/game/kart-racer/logic.js';
import { trackById } from '../src/game/kart-racer/tracks.js';
import { viewOf, pack, unpack, cleanInput, cleanChoice, createFollower, createLeader } from '../src/game/kart-racer/live.js';

const DT = 1 / 60;
const FRIEND = { racerId: 'lula', vehicleId: 'bike' };
const MILO = { racerId: 'milo', vehicleId: 'float' };
const MICHI = { racerId: 'michi', vehicleId: 'buggy' };
const PARTY = [FRIEND, MILO, MICHI];
const viewOfFriend = (s) => viewOf(s, 'friend1');
const newRace = (patch = {}, seed = 7) => startRace(choose(createGame({ seed }), { racerId: 'barbie', vehicleId: 'kart', friends: [FRIEND], ...patch }));
const green = (s) => ({ ...s, race: { ...s.race, countdown: 0 } });
const put = (k, s, lat = 0, trackId = 'meadow') => {
  const { track } = trackById(trackId);
  const p = track.points.find((q) => q.s >= s);
  Object.assign(k, { x: p.x + p.nx * lat, z: p.z + p.nz * lat, heading: Math.atan2(p.tx, p.tz), index: track.points.indexOf(p), s: p.s, progress: p.s, speed: 0 });
};
// A race at the green light with the karts spread out along the lap and no boxes.
const spread = (at = [60, 70, 100, 140], patch = {}) => {
  const s = structuredClone(green(newRace(patch)));
  s.race.karts.forEach((k, i) => put(k, at[i]));
  s.race.boxes = [];
  return s;
};
const finishKart = (s, i, time) => {
  Object.assign(s.race.karts[i], { finished: true, finishTime: time, place: s.race.finishCount + 1, lap: 3 });
  s.race.finishCount += 1;
};
// What a person at the wheel does, as the rules' own driver would.
const driver = (s, k) => aiInput(s, k);
const near = (a, b, tol, what = '') => {
  if (typeof a === 'number' && typeof b === 'number') assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
  else if (a && typeof a === 'object') {
    assert.deepEqual(Object.keys(a).sort(), Object.keys(b ?? {}).sort(), what);
    for (const key of Object.keys(a)) near(a[key], b[key], tol, `${what}.${key}`);
  } else assert.equal(a, b, what);
};
const isPerson = (k) => k.player || k.human;
// What everybody at a wheel does in one frame, by kart id.
const wheels = (s, press) => Object.fromEntries(s.race.karts.filter(isPerson).map((k) => {
  const a = driver(s, k);
  return [k.id, { ...a, item: a.item && press }];
}));
// Everybody driving a whole race, calling `each` on every state.
const play = (s, each, frames = 60 * 240) => {
  let press = false;
  for (let i = 0; i < frames && s.status === 'racing'; i += 1) {
    press = !press;
    const inputs = wheels(s, press);
    const before = s;
    s = step(s, inputs.player, DT, inputs);
    each?.(before, s, inputs);
  }
  return s;
};

// ---- The rules with two people ----
test('createGame has no friends; choose keeps a checked list of them like its other options', () => {
  const g = createGame();
  assert.deepEqual(g.friends, []);
  const two = choose(g, { friends: [{ ...FRIEND, extra: 1 }] });
  assert.deepEqual(two.friends, [FRIEND]);
  assert.deepEqual(choose(two, { level: 'easy' }).friends, [FRIEND]);
  assert.deepEqual(choose(two, { friends: [] }).friends, []);
  assert.deepEqual(choose(g, { friends: PARTY }).friends, PARTY);
  assert.throws(() => choose(g, { friends: [{ racerId: 'nobody', vehicleId: 'kart' }] }), /unknown racer/);
  assert.throws(() => choose(g, { friends: [FRIEND, { racerId: 'milo', vehicleId: 'tank' }] }), /unknown vehicle/);
  assert.throws(() => choose(g, { friends: [...PARTY, { racerId: 'chapo', vehicleId: 'kart' }] }), /friends/);
  assert.throws(() => choose(g, { friends: [FRIEND, { ...MILO, racerId: 'lula' }] }), /same pet/);
  assert.throws(() => choose(g, { racerId: 'barbie', friends: [{ ...MILO, racerId: 'barbie' }] }), /same pet/);
});

test('with a friend the grid is the player, the friend, Coco and a pet that is neither of the two', () => {
  for (let seed = 1; seed < 40; seed += 1) {
    const { karts } = newRace({}, seed).race;
    assert.deepEqual(karts.map((k) => k.id), ['player', 'friend1', 'rival1', 'rival2']);
    assert.deepEqual(karts.map((k) => [k.player, k.human]), [[true, undefined], [undefined, true], [undefined, undefined], [undefined, undefined]]);
    assert.deepEqual(karts.slice(0, 3).map((k) => k.racerId), ['barbie', 'lula', 'coco']);
    assert.ok(!['barbie', 'lula', 'coco'].includes(karts[3].racerId), karts[3].racerId);
    assert.equal(karts[1].vehicle.type, 'bike');
    assert.notEqual(karts[2].vehicle.type, karts[3].vehicle.type);
  }
  const solo = newRace({ friends: [] }).race.karts;
  const two = newRace().race.karts;
  assert.deepEqual([two[0].x, two[0].z], [solo[0].x, solo[0].z], 'the player keeps its grid slot');
  assert.deepEqual([two[1].x, two[1].z], [solo[3].x, solo[3].z], 'the friend takes the slot beside it');
});

test('three and four people: four karts, Coco first of the rivals, people behind and rivals in front', () => {
  for (let seed = 1; seed < 40; seed += 1) {
    const three = newRace({ friends: PARTY.slice(0, 2) }, seed).race.karts;
    assert.deepEqual(three.map((k) => [k.id, k.racerId, k.human ?? false]), [['player', 'barbie', false], ['friend1', 'lula', true], ['friend2', 'milo', true], ['rival1', 'coco', false]]);
    const four = newRace({ friends: PARTY }, seed).race.karts;
    assert.deepEqual(four.map((k) => [k.id, k.racerId, k.human ?? false]), [['player', 'barbie', false], ['friend1', 'lula', true], ['friend2', 'milo', true], ['friend3', 'michi', true]]);
    // the front row is the further one along the lap
    const rows = (karts) => karts.map((k) => (k.s > karts[0].s + 1 ? 'front' : 'back'));
    assert.deepEqual(rows(three), ['back', 'back', 'front', 'front']);
    assert.equal(new Set(three.map((k) => `${k.x},${k.z}`)).size, 4);
    assert.equal(new Set(four.map((k) => `${k.x},${k.z}`)).size, 4);
  }
});

test('outside a race, a friend changes nothing', () => {
  for (const mode of ['cup', 'trial']) {
    const a = newRace({ mode, friends: [] });
    const b = newRace({ mode });
    assert.deepEqual(b.race, a.race, mode);
    assert.equal(b.seed, a.seed, mode);
    assert.deepEqual(step(green(b), { throttle: 1 }, DT, { friend1: { steer: 1 } }).race, step(green(a), { throttle: 1 }, DT).race, mode);
  }
});

test('a solo race is as before: player plus three rivals, no human friend, and the best time is kept', () => {
  const s = newRace({ friends: [] });
  assert.deepEqual(s.race.karts.map((k) => k.id), ['player', 'rival1', 'rival2', 'rival3']);
  assert.equal(s.race.karts.at(-1).racerId, 'coco');
  assert.deepEqual(Object.keys(s.race), ['trackId', 'karts', 'boxes', 'shells', 'obstacles', 'countdown', 'time', 'finishCount', 'result']);
  const t = structuredClone(green(s));
  t.race.time = 70;
  Object.assign(t.race.karts[0], { lap: 3 });
  const over = step(t, {}, 0.05);
  assert.equal(over.status, 'finished');
  assert.equal(over.best.race.meadow, over.race.result.time);
});

test('the friend is driven by its own input, items included', () => {
  const s = spread();
  s.race.karts[1].item = 'turbo';
  s.race.karts[1].uses = 1;
  s.race.karts[1].speed = 10;
  const t = step(s, {}, 0.05, { friend1: { throttle: 1, steer: 1, item: true } });
  const idle = step(s, {}, 0.05);
  const [me, friend] = t.race.karts;
  assert.equal(friend.item, null);
  assert.ok(friend.boost > 1);
  assert.ok(friend.speed > idle.race.karts[1].speed);
  assert.ok(friend.heading < s.race.karts[1].heading, 'steer +1 turns right');
  assert.equal(me.heading, s.race.karts[0].heading, 'the other wheel does not turn the player');
  assert.equal(me.speed, 0);
});

test('a friend off the road gets the same help as the player, at full skill', () => {
  const s = spread();
  for (const k of s.race.karts.slice(0, 2)) {
    put(k, 60, 9);
    Object.assign(k, { offTrack: true, speed: 10, heading: k.heading + 1 });
  }
  const t = step(s, { throttle: 1 }, 0.05, { friend1: { throttle: 1 } });
  const [me, friend] = t.race.karts;
  assert.ok(friend.heading < s.race.karts[1].heading, 'turned back towards the road');
  near(friend.heading - s.race.karts[1].heading, me.heading - s.race.karts[0].heading, 0.05, 'turn');
  assert.equal(friend.skill, 1);
});

test('rivals measure themselves against the mean of the people still racing', () => {
  const rivalSpeed = (s) => {
    s.level = 'easy'; // the widest rubber band
    for (const k of s.race.karts.slice(2)) k.speed = 22; // close to the cap, so the cap shows
    return step(s, {}, 0.05).race.karts.slice(2).map((k) => k.speed);
  };
  assert.deepEqual(rivalSpeed(spread([100, 500, 250, 260])), rivalSpeed(spread([300, 300, 250, 260])));
  assert.notDeepEqual(rivalSpeed(spread([100, 500, 250, 260])), rivalSpeed(spread([100, 100, 250, 260])));
  const gone = spread([60, 500, 250, 260]);
  finishKart(gone, 0, 50);
  const alone = spread([500, 500, 250, 260]);
  finishKart(alone, 0, 50);
  assert.deepEqual(rivalSpeed(gone), rivalSpeed(alone), 'a person who is in no longer counts');
});

test('with a friend the race ends when both people are in, or when one kart is left, and keeps no best time', () => {
  const over = (indices) => {
    const s = spread();
    s.race.time = 90;
    indices.forEach((i, n) => finishKart(s, i, 80 + n));
    return step(s, {}, 0.01);
  };
  for (const going of [[0], [1], [0, 2], [1, 3]]) assert.equal(over(going).status, 'racing', `${going}`);
  const both = over([1, 0]);
  assert.equal(both.status, 'finished');
  assert.deepEqual(both.race.result, { place: 2, time: 81 });
  assert.equal(both.best.race.meadow, null);
  const last = over([1, 2, 3]);
  assert.equal(last.status, 'finished');
  assert.deepEqual(last.race.result, { place: 4, time: null });
  const otherOut = over([0, 2, 3]);
  assert.equal(otherOut.status, 'finished');
  assert.deepEqual(otherOut.race.result, { place: 1, time: 80 });
});

test('dropFriend hands the kart to the computer and the race ends as a usual one, still with no best time', () => {
  const s = spread();
  const copy = structuredClone(s);
  const d = dropFriend(s, 'friend1');
  assert.deepEqual(s, copy, 'the state given is not changed');
  const k = d.race.karts[1];
  assert.equal(k.human, false);
  assert.ok(k.skill < 1 && k.skill > 0.7, `${k.skill}`);
  assert.equal(typeof k.lane, 'number');
  assert.ok(step(d, {}, 0.05).race.karts[1].speed > 0, 'it drives itself');
  d.race.time = 90;
  finishKart(d, 0, 80);
  const over = step(d, {}, 0.01);
  assert.equal(over.status, 'finished');
  assert.equal(over.best.race.meadow, null);
  const solo = newRace({ friends: [] });
  assert.equal(dropFriend(solo, 'friend1'), solo);
  assert.equal(dropFriend(d, 'friend1'), d);
  const menu = createGame();
  assert.equal(dropFriend(menu, 'friend1'), menu);
  assert.equal(dropFriends(menu), menu);
  assert.equal(dropFriends(solo), solo);
});

test('with four people the race waits for everybody still human, and one who is dropped does not hold it', () => {
  const s = spread([60, 70, 100, 140], { friends: PARTY });
  s.race.time = 90;
  finishKart(s, 0, 80);
  finishKart(s, 1, 81);
  assert.equal(step(s, {}, 0.01).status, 'racing');
  const one = dropFriend(s, 'friend2');
  assert.deepEqual(one.race.karts.map((k) => k.human ?? null), [null, true, false, true]);
  assert.equal(step(one, {}, 0.01).status, 'racing');
  finishKart(one, 3, 82);
  assert.equal(step(one, {}, 0.01).status, 'finished', 'three of four are in: one kart is left');
  assert.deepEqual(dropFriends(s).race.karts.map((k) => k.human ?? null), [null, false, false, false]);
  assert.equal(step(dropFriends(s), {}, 0.01).status, 'finished', 'nobody else is a person: the player is in');
});

test('viewOf shows a race from any kart and maps back', () => {
  const s = spread([60, 70, 100, 140], { friends: PARTY });
  s.race.shells = [{ kind: 'shell', x: 1, z: 2, heading: 0, owner: 'player', target: 'friend2', ttl: 3, grace: 0 }, { kind: 'shell', x: 1, z: 2, heading: 0, owner: 'friend1', target: 'friend3', ttl: 3, grace: 0 }];
  s.race.obstacles = [{ x: 3, z: 4, owner: 'friend2', armed: 0 }];
  const v = viewOf(s, 'friend2');
  assert.deepEqual(v.race.karts.map((k) => [k.id, k.racerId, k.player ?? false, k.human ?? false]), [
    ['player', 'milo', true, false], ['friend1', 'barbie', false, true], ['friend2', 'lula', false, true], ['friend3', 'michi', false, true],
  ]);
  assert.deepEqual(v.race.shells.map((sh) => [sh.owner, sh.target]), [['friend1', 'player'], ['friend2', 'friend3']]);
  assert.equal(v.race.obstacles[0].owner, 'player');
  assert.deepEqual([v.racerId, v.vehicleId, v.friends.map((f) => f.racerId)], ['milo', 'float', ['barbie', 'lula', 'michi']]);
  for (const id of ['friend1', 'friend2', 'friend3']) assert.deepEqual(viewOf(viewOf(s, id), 'friend1'), s, id);
  assert.deepEqual(viewOf(v, 'player'), v);
  assert.equal(viewOf(s, 'rival1'), s);
  const dropped = viewOf(dropFriend(s, 'friend1'), 'friend2');
  assert.deepEqual(dropped.race.karts.map((k) => k.human ?? false), [false, true, false, true]);
});

test('three and four people: the rules give the same race and the same places seen from every kart', () => {
  for (const [count, seed] of [[2, 3], [3, 11]]) {
    const first = newRace({ friends: PARTY.slice(0, count) }, seed);
    const ids = first.race.karts.slice(1, count + 1).map((k) => k.id);
    const views = ids.map((id) => viewOf(first, id));
    let frames = 0;
    const end = play(first, (before, after, inputs) => {
      frames += 1;
      ids.forEach((id, n) => {
        const v = views[n];
        // the same wheels, under the names this view gives the karts
        const named = Object.fromEntries(v.race.karts.filter(isPerson).map((k) => [k.id, inputs[before.race.karts.find((o) => o.racerId === k.racerId).id]]));
        views[n] = step(v, named.player, DT, named);
        if (frames % 60 === 0 || after.status === 'finished') assert.deepEqual(viewOf(views[n], 'friend1'), after, `${count + 1} people, ${id}, frame ${frames}`);
      });
    });
    assert.equal(end.status, 'finished');
  }
});

// ---- The race turned round for the guest ----
test('viewOfFriend puts the friend first as the player, and twice gives the original', () => {
  const s = spread();
  s.race.shells = [{ kind: 'shell', x: 1, z: 2, heading: 0, owner: 'player', target: 'friend1', ttl: 3, grace: 0 }, { kind: 'shell', x: 1, z: 2, heading: 0, owner: 'rival1', target: null, ttl: 3, grace: 0 }];
  s.race.obstacles = [{ x: 3, z: 4, owner: 'friend1', armed: 0 }];
  finishKart(s, 0, 50);
  finishKart(s, 1, 60);
  s.status = 'finished';
  s.race.result = { place: 1, time: 50 };
  const v = viewOfFriend(s);
  assert.deepEqual(v.race.karts.map((k) => [k.id, k.racerId, k.player, k.human]).slice(0, 2), [['player', 'lula', true, undefined], ['friend1', 'barbie', undefined, true]]);
  assert.deepEqual([v.racerId, v.vehicleId, v.friends], ['lula', 'bike', [{ racerId: 'barbie', vehicleId: 'kart' }]]);
  assert.deepEqual(v.race.shells.map((sh) => [sh.owner, sh.target]), [['friend1', 'player'], ['rival1', null]]);
  assert.equal(v.race.obstacles[0].owner, 'player');
  assert.deepEqual(v.race.result, { place: 2, time: 60 });
  assert.deepEqual(viewOfFriend(v), s);
});

test('the rules give the same race seen from either side', () => {
  for (const [seed, trackId] of [[3, 'meadow'], [11, 'meadow'], [5, 'beach']]) {
    const first = newRace({ trackId: trackById(trackId).id }, seed);
    let view = viewOfFriend(first);
    let frames = 0;
    const end = play(first, (before, after, inputs) => {
      view = step(view, inputs.friend1, DT, { friend1: inputs.player });
      frames += 1;
      if (frames % 30 === 0 || after.status === 'finished') assert.deepEqual(viewOfFriend(view), after, `seed ${seed} frame ${frames}`);
    });
    assert.equal(end.status, 'finished');
  }
});

// ---- Snapshots ----
test('a snapshot carries everything the rules need to go on, already turned round', () => {
  const base = viewOfFriend(newRace());
  let host = newRace();
  let checked = 0;
  let frames = 0;
  play(host, (before, after) => {
    frames += 1;
    if (frames % 97 && after.status !== 'finished') return;
    const got = unpack(base, JSON.parse(JSON.stringify(pack(after, 'friend1', frames))));
    near(got, viewOfFriend(after), 0.002, `frame ${frames}`);
    if (after.status === 'racing') {
      const where = (s) => s.race.karts.map(({ x, z, speed, progress, item, place }) => ({ x, z, speed, progress, item, place }));
      // to the rounding: a timer on its last frame may last one more, a frame more of spin
      near(where(step(got, { throttle: 1 }, DT)), where(step(viewOfFriend(after), { throttle: 1 }, DT)), 0.2, `next ${frames}`);
    }
    checked += 1;
  });
  assert.ok(checked > 20, `${checked}`);
  assert.deepEqual(base, viewOfFriend(newRace()), 'base is not changed');
});

test('a snapshot at the start of a race is small and numbered', () => {
  const s = newRace();
  const a = pack(s, 'friend1', 0);
  const b = pack(s, 'friend1', 0);
  assert.ok(b.n > a.n);
  assert.ok(JSON.stringify(a).length <= 900, `${JSON.stringify(a).length} bytes`);
});

test('a snapshot with a long list of shells and bananas stays readable and under 4 kB', () => {
  const s = spread();
  s.race.boxes = newRace().race.boxes;
  s.race.shells = Array.from({ length: 200 }, () => ({ kind: 'winged', x: -123.456, z: -123.456, heading: -123.456, owner: 'rival1', target: 'rival2', ttl: 12.345, grace: 0.123 }));
  s.race.obstacles = Array.from({ length: 200 }, () => ({ x: -123.456, z: -123.456, owner: 'rival1', armed: 0.123 }));
  const message = pack(s, 'friend1', 123456);
  assert.ok(JSON.stringify(message).length <= 4096, `${JSON.stringify(message).length}`);
  assert.ok(unpack(viewOfFriend(newRace()), message));
});

test('a broken snapshot gives null, never a throw', () => {
  const base = viewOfFriend(newRace());
  const s = spread();
  s.race.boxes = newRace().race.boxes;
  s.race.shells = [{ kind: 'shell', x: 1, z: 2, heading: 0, owner: 'player', target: 'friend1', ttl: 3, grace: 0 }];
  s.race.obstacles = [{ x: 3, z: 4, owner: 'friend1', armed: 0 }];
  const good = pack(s, 'friend1', 1, { player: { steer: 0.5, throttle: 1 } });
  assert.ok(unpack(base, good));
  const broken = [
    ['status', (m) => { m.s = 7; }], ['no number', (m) => { delete m.n; }], ['ack', (m) => { m.ack = -1; }], ['seed', (m) => { m.q = 'x'; }],
    ['time', (m) => { m.t[1] = NaN; }], ['time length', (m) => { m.t.pop(); }], ['finishCount', (m) => { m.t[2] = 9; }],
    ['karts', (m) => { m.k.pop(); }], ['kart length', (m) => { m.k[0].push(1); }], ['kart', (m) => { m.k[2] = null; }],
    ['x', (m) => { m.k[1][0] = Infinity; }], ['x text', (m) => { m.k[1][0] = '1'; }], ['x null', (m) => { m.k[1][0] = null; }], ['x huge', (m) => { m.k[1][0] = 1e300; }],
    ['index', (m) => { m.k[0][5] = 100000; }], ['index part', (m) => { m.k[0][5] = 1.5; }], ['place', (m) => { m.k[0][6] = 5; }],
    ['item', (m) => { m.k[0][12] = 99; }], ['finish time', (m) => { m.k[0][20] = 'soon'; }],
    ['boxes', (m) => { m.b.push(0); }], ['box', (m) => { m.b[0] = {}; }],
    ['shells', (m) => { m.h = Array(500).fill(m.h[0]); }], ['shell', (m) => { m.h[0] = [1]; }], ['kind', (m) => { m.h[0][0] = 2; }],
    ['owner', (m) => { m.h[0][4] = 4; }], ['target', (m) => { m.h[0][5] = 9; }],
    ['obstacles', (m) => { m.o = Array(500).fill(m.o[0]); }], ['obstacle owner', (m) => { m.o[0][2] = -1; }],
    ['wheel', (m) => { m.w[0][0] = NaN; }], ['wheel length', (m) => { m.w[0] = [0]; }], ['wheels', (m) => { m.w.push([0, 0, 0, 0]); }], ['no wheels', (m) => { delete m.w; }],
    ['people', (m) => { m.p.push(1); }], ['person', (m) => { m.p[0] = 2; }], ['no people', (m) => { delete m.p; }],
  ];
  for (const [name, spoil] of broken) {
    const message = structuredClone(good);
    spoil(message);
    assert.equal(unpack(base, message), null, name);
  }
  for (const message of [null, undefined, 4, 'x', [], {}]) assert.equal(unpack(base, message), null, String(message));
});

test('each guest of four gets the race from its kart, with everybody\'s wheel and who is still a person', () => {
  const host = green(newRace({ friends: PARTY }));
  const drive = { player: { steer: 0.1, throttle: 1 }, friend1: { steer: 0.2 }, friend2: { steer: 0.3 }, friend3: { steer: 0.4, drift: true } };
  const message = pack(host, 'friend2', 4, drive);
  assert.deepEqual(message.w.map((w) => w[0]), [0.1, 0.2, 0.4], 'the host, then the others as the view has them');
  assert.deepEqual(message.p, [1, 1, 1]);
  const base = viewOf(host, 'friend2');
  near(unpack(base, message), base, 0.002, 'four');
  const gone = pack(dropFriend(host, 'friend1'), 'friend2', 5, drive);
  assert.deepEqual(gone.p, [1, 0, 1]);
  const got = unpack(base, gone);
  near(got.race.karts, viewOf(dropFriend(host, 'friend1'), 'friend2').race.karts, 0.002, 'gone');
  assert.equal(unpack(got, pack(host, 'friend2', 6, drive)), null, 'who is gone does not come back in the same race');
  assert.equal(base.race.karts[2].human, true, 'base is not changed');
});

test('a snapshot with four people and the longest lists stays under 4 kB', () => {
  const s = spread([60, 70, 100, 140], { friends: PARTY });
  s.race.boxes = newRace().race.boxes.map(() => ({ x: 0, z: 0, timer: 5.999 }));
  s.race.shells = Array.from({ length: 200 }, () => ({ kind: 'winged', x: -123.456, z: -123.456, heading: -123.456, owner: 'friend3', target: 'friend2', ttl: 12.345, grace: 0.123 }));
  s.race.obstacles = Array.from({ length: 200 }, () => ({ x: -123.456, z: -123.456, owner: 'friend3', armed: 0.123 }));
  for (const k of s.race.karts) Object.assign(k, { x: -123.456, z: -123.456, heading: -123.456, speed: -12.345, boost: 1.234, driftCharge: 12.345, spin: 1.234, invuln: 1.234, itemHold: 123.456, finishTime: 123.456, finished: true });
  const wheel = { steer: -0.123, throttle: 0.123, brake: true, drift: true };
  const message = pack(s, 'friend1', 123456, { player: wheel, friend2: wheel, friend3: wheel });
  assert.ok(JSON.stringify(message).length <= 4096, `${JSON.stringify(message).length}`);
});

test('cleanInput always gives a safe wheel', () => {
  const none = { steer: 0, throttle: 0, brake: false, drift: false };
  for (const raw of [null, undefined, 3, 'x', [], {}, { steer: NaN, throttle: Infinity, brake: 'yes', drift: 1 }]) assert.deepEqual(cleanInput(raw), none);
  assert.deepEqual(cleanInput({ steer: -9, throttle: 9, brake: true, drift: true, item: true, pause: true }), { steer: -1, throttle: 1, brake: true, drift: true });
});

test('cleanChoice only lets through a pet that can be chosen and a known car', () => {
  assert.deepEqual(cleanChoice({ ...FRIEND, extra: 1 }), FRIEND);
  for (const raw of [null, 3, 'x', {}, [], { racerId: 'coco', vehicleId: 'kart' }, { racerId: 'lula', vehicleId: 'tank' }, { racerId: '__proto__', vehicleId: 'kart' }, { racerId: ['lula'], vehicleId: 'kart' }]) {
    assert.equal(cleanChoice(raw), null, JSON.stringify(raw));
  }
});

// ---- The host's side of the wheel ----
test('the leader keeps the newest wheel and gives each press once, one a frame, three at most', () => {
  const leader = createLeader();
  assert.deepEqual(leader.take(), { input: { steer: 0, throttle: 0, brake: false, drift: false, item: false }, ack: 0 });
  const msg = (seq, uses, steer = 0) => ({ seq, uses, steer, throttle: 1, brake: false, drift: false });
  leader.receive(msg(5, 2, 0.5));
  leader.receive(msg(4, 2, -1)); // late
  for (const broken of [null, 7, {}, msg(6.5, 9), msg(7, -1), msg(8, 9, NaN), { ...msg(9, 9), brake: 'x' }]) leader.receive(broken);
  const taken = [leader.take(), leader.take(), leader.take()];
  assert.deepEqual(taken.map((t) => t.input.item), [true, true, false]);
  assert.deepEqual(taken.map((t) => [t.input.steer, t.ack]), [[0.5, 5], [0.5, 5], [0.5, 5]]);
  leader.receive(msg(20, 50));
  assert.equal([1, 2, 3, 4, 5].filter(() => leader.take().input.item).length, 3);
});

// ---- The guest's side ----
const guestStart = () => viewOfFriend(green(newRace()));
const hostStart = () => green(newRace());
const kart = (state, id) => state.race.karts.find((k) => k.id === id);

test('the follower answers its own wheel at once and counts the presses', () => {
  const f = createFollower(guestStart());
  assert.deepEqual(f.outgoing(), { seq: 0, uses: 0, steer: 0, throttle: 0, brake: false, drift: false });
  let drawn = f.frame({ throttle: 1, steer: 0.5, item: true }, DT);
  assert.ok(kart(drawn, 'player').speed > 0);
  drawn = f.frame({ throttle: 1 }, DT);
  assert.deepEqual(f.outgoing(), { seq: 2, uses: 1, steer: 0, throttle: 1, brake: false, drift: false });
});

test('a press acts once, also when the frame is replayed', () => {
  let host = hostStart();
  Object.assign(host.race.karts[1], { item: 'triple', uses: 3 });
  const view = viewOfFriend(host);
  const f = createFollower(view);
  const leader = createLeader();
  assert.equal(kart(f.frame({ item: true }, DT), 'player').uses, 2);
  assert.equal(f.receive(pack(host, 'friend1', 0)), true); // the host has not seen the press
  assert.equal(kart(f.frame({}, 0), 'player').uses, 2);
  leader.receive(f.outgoing());
  const { input, ack } = leader.take();
  host = step(host, {}, DT, { friend1: input });
  f.receive(pack(host, 'friend1', ack));
  assert.equal(kart(f.frame({}, 0), 'player').uses, 2);
});

test('the follower ignores old and broken snapshots', () => {
  const host = hostStart();
  const f = createFollower(viewOfFriend(host));
  const older = pack(host, 'friend1', 0);
  const moved = step(host, { throttle: 1 }, 0.05);
  const newer = pack(moved, 'friend1', 0);
  assert.equal(f.receive(newer), true);
  assert.equal(f.receive(older), false);
  assert.equal(f.receive(newer), false);
  assert.equal(f.receive({ ...pack(moved, 'friend1', 0), s: 9 }), false);
  assert.ok(kart(f.frame({}, 0), 'friend1').speed > 0);
});

test('a small correction is eased into the picture and a big one snaps', () => {
  const corrected = (by) => {
    const host = hostStart();
    const f = createFollower(viewOfFriend(host));
    const start = kart(f.frame({}, 0), 'friend1').x;
    const moved = structuredClone(host);
    moved.race.karts[0].x += by;
    moved.race.karts[0].heading += 0.2;
    f.receive(pack(moved, 'friend1', 0));
    const at = kart(f.frame({}, 0), 'friend1');
    for (let i = 0; i < 9; i += 1) f.frame({}, DT);
    const later = kart(f.frame({}, 0), 'friend1');
    return { start, at, later, sim: kart(f.alone(), 'friend1') };
  };
  const small = corrected(4);
  near(small.at.x, small.start, 0.01, 'nothing jumps when the snapshot lands');
  near(small.sim.x, small.start + 4, 0.01, 'the simulated kart is not eased');
  assert.ok(small.later.x - small.start > 3.5, `${small.later.x - small.start}`);
  const big = corrected(30);
  near(big.at.x, big.start + 30, 0.01, 'snap');
});

test('only a snapshot ends the race for the follower', () => {
  const host = hostStart();
  host.race.time = 90;
  finishKart(host, 0, 80);
  Object.assign(host.race.karts[1], { lap: 3 });
  const view = viewOfFriend(host);
  const f = createFollower(view);
  const drawn = f.frame({ throttle: 1 }, DT);
  assert.equal(drawn.status, 'racing');
  assert.equal(drawn.race.result, null);
  const over = step(host, {}, DT);
  assert.equal(over.status, 'finished');
  f.receive(pack(over, 'friend1', 0));
  const last = f.frame({ throttle: 1 }, DT);
  assert.equal(last.status, 'finished');
  assert.equal(last.race.result.place, 2);
  near(last.race.result.time, kart(over, 'friend1').finishTime, 0.001, 'time');
});

test('alone() gives the last state with the host dropped', () => {
  const f = createFollower(guestStart());
  f.frame({ throttle: 1 }, DT);
  const s = f.alone();
  assert.equal(kart(s, 'friend1').human, false);
  assert.ok(step(s, {}, 0.05).race.karts[1].speed > 0);
});

// ---- Over a bad network ----
// Host and guests joined by lines that take 100 ms with jitter and lose one message in twenty. `drop` = { at, id }: that guest goes.
function network(friends, drop) {
  let n = 1;
  const rand = () => { n = (n * 16807) % 2147483647; return n / 2147483647; };
  const line = () => {
    let queue = [];
    return {
      send: (now, message) => { if (rand() >= 0.05) queue.push({ at: now + 0.1 + rand() * 0.03, text: JSON.stringify(message) }); },
      read: (now) => {
        const due = queue.filter((m) => m.at <= now).sort((a, b) => a.at - b.at);
        queue = queue.filter((m) => m.at > now);
        return due.map((m) => JSON.parse(m.text));
      },
    };
  };
  let host = newRace({ friends });
  let guests = host.race.karts.slice(1, friends.length + 1).map(({ id }) => ({
    id, up: line(), down: line(), leader: createLeader(), follower: createFollower(viewOf(host, id)), drawn: viewOf(host, id), pressed: false, predicted: [], truth: [],
  }));
  let pressed = false;
  let settle = 60;
  for (let i = 0; i < 60 * 240 && settle > 0; i += 1) {
    const now = i * DT;
    if (drop && i === drop.at) {
      guests = guests.filter((g) => g.id !== drop.id);
      host = dropFriend(host, drop.id);
    }
    const a = driver(host, host.race.karts[0]);
    const inputs = { player: { ...a, item: a.item && !pressed } };
    pressed = a.item;
    const acks = {};
    for (const g of guests) {
      for (const message of g.up.read(now)) g.leader.receive(message);
      const { input, ack } = g.leader.take();
      inputs[g.id] = input;
      acks[g.id] = ack;
    }
    host = step(host, inputs.player, DT, inputs);
    for (const g of guests) {
      if (i % 3 === 0) g.down.send(now, pack(host, g.id, acks[g.id], inputs));
      for (const message of g.down.read(now)) g.follower.receive(message);
      const b = driver(g.drawn, g.drawn.race.karts[0]);
      g.drawn = g.follower.frame({ ...b, item: b.item && !g.pressed }, DT);
      g.pressed = b.item;
      if (i % 3 === 0) g.up.send(now, g.follower.outgoing());
      g.predicted.push(g.drawn.race.karts[0]);
      g.truth.push(kart(host, g.id));
    }
    if (host.status === 'finished' && guests.every((g) => g.drawn.status === 'finished')) settle -= 1;
  }
  return { host, guests };
}

test('over 100 ms each way with jitter and loss two, three and four stay together and agree on the places', () => {
  const places = (s) => Object.fromEntries(s.race.karts.map((k) => [k.racerId, k.place]));
  for (const count of [1, 2, 3]) {
    const { host, guests } = network(PARTY.slice(0, count));
    assert.equal(host.status, 'finished');
    for (const g of guests) {
      const what = `${count + 1} people, ${g.id}`;
      assert.equal(g.drawn.status, 'finished', what);
      // What the guest sees of itself is what the host works out one trip later.
      const gaps = [];
      for (let i = 0; i + 6 < g.predicted.length; i += 1) {
        if (g.truth[i + 6].finished) break;
        gaps.push(Math.hypot(g.predicted[i].x - g.truth[i + 6].x, g.predicted[i].z - g.truth[i + 6].z));
      }
      const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      assert.ok(mean < 3, `${what}: mean gap ${mean}`);
      const mine = g.drawn.race.karts[0];
      const theirs = kart(host, g.id);
      assert.ok(Math.hypot(mine.x - theirs.x, mine.z - theirs.z) < 1, `${what}: own kart ends where the host has it`);
      assert.deepEqual(places(g.drawn), places(host), what);
      assert.equal(g.drawn.race.result.place, theirs.place, what);
      near(g.drawn.race.result.time, theirs.finishTime, 0.001, what);
    }
  }
});

test('one guest of three leaves and the others go on together to the same places', () => {
  const { host, guests } = network(PARTY, { at: 60 * 20, id: 'friend2' });
  assert.equal(host.status, 'finished');
  assert.deepEqual(guests.map((g) => g.id), ['friend1', 'friend3']);
  for (const g of guests) {
    assert.deepEqual(g.drawn.race.karts.map((k) => k.human ?? null).filter((h) => h === false).length, 1, g.id);
    assert.equal(g.drawn.race.karts.find((k) => k.racerId === 'milo').human, false);
    for (const k of g.drawn.race.karts) assert.equal(k.place, host.race.karts.find((o) => o.racerId === k.racerId).place, g.id);
  }
});
