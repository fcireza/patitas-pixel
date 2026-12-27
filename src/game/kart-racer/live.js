// Kart Racer between devices (pure, no DOM): the host runs the rules and sends snapshots, each guest runs the same rules
// ahead of them with its own wheel and corrects itself. What arrives comes from another browser and is checked here.
// Exports: viewOf(state, id), pack(state, id, ack, wheels?), unpack(base, message), cleanInput(raw), cleanChoice(raw),
// createFollower(state) -> { frame(input, dt), outgoing(), receive(message), alone() }, createLeader() -> { receive(raw), take() }.
import { ITEMS, MAX_DT, dropFriend, dropFriends, step } from './logic.js';
import { racers } from './racers.js';
import { vehicles } from './vehicles.js';
import { trackById } from './tracks.js';

const STATUSES = ['racing', 'finished'];
const SHELLS = ['shell', 'winged'];
const MAX_SHELLS = 16; // with the bananas, the most that keeps a message under the 4 kB the room carries
const MAX_OBSTACLES = 48;
const MAX_REPLAY = 0.5; // seconds of its own wheel the guest runs ahead of the host at most
const MAX_PRESSES = 3;
const EASE = 0.05; // time constant: a correction is all but gone from the picture in 0.15 s
const SNAP = 12; // further off than this, easing would only show a kart sliding across the road

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const round = (v) => Math.round(v * 1000) / 1000;

// ---- The race seen from one person's kart: it comes first as `player`, the other people follow as friends in their order ----
const resultOf = (k) => ({ place: k.place, time: k.finishTime });
const seat = (i) => (i ? `friend${i}` : 'player');
const isFriend = (k) => k.id.startsWith('friend'); // a person's kart, also once the computer drives it

// id: the kart of a person, by its name in `state`, which may itself be a view.
export function viewOf(state, id) {
  const karts = [...(state.race?.karts ?? [])];
  if (!karts.some((k) => k.id === id && (k.player || k.human))) return state;
  const { turned = 0, ...race } = state.race;
  if (turned) karts.splice(turned, 0, karts.shift()); // back in the host's order
  const at = karts.findIndex((k) => k.id === id);
  const people = karts.filter((k) => k.id === 'player' || isFriend(k)).length;
  const order = [at, ...[...Array(people).keys()].filter((i) => i !== at)];
  const names = new Map(order.map((from, i) => [karts[from].id, seat(i)]));
  const seated = order.map((from, i) => {
    const { player, human, ...k } = karts[from];
    return i ? { ...k, id: seat(i), human: player ? true : human } : { ...k, id: seat(i), player: true };
  });
  const renamed = (name) => names.get(name) ?? name;
  race.karts = [...seated, ...karts.slice(people)];
  race.shells = race.shells.map((sh) => ({ ...sh, owner: renamed(sh.owner), target: renamed(sh.target) }));
  race.obstacles = race.obstacles.map((o) => ({ ...o, owner: renamed(o.owner) }));
  if (at) race.turned = at; // step() then keeps the host's order
  if (race.result) race.result = resultOf(race.karts[0]);
  const [own, ...others] = seated.map((k) => ({ racerId: k.racerId, vehicleId: k.vehicle.type }));
  return { ...state, ...own, friends: others, race };
}

// ---- Snapshots: compact arrays of what changes; the rest comes from the guest's own copy of the race ----
let sent = 0; // numbers the snapshots of this page, also across rematches

const packKart = (k) => [
  round(k.x), round(k.z), round(k.heading), round(k.speed), k.lap, k.index, k.place, round(k.boost), k.drift, round(k.driftCharge),
  round(k.spin), round(k.invuln), ITEMS.indexOf(k.item), k.uses, round(k.itemHold), Number(k.offTrack), round(k.star), round(k.bubble),
  round(k.shrink), round(k.paint), k.finished ? round(k.finishTime) : null,
];
const KART_LENGTH = 21;

// state: the host's; id: the guest's kart there; ack: the last input message of that guest the host used; wheels: what every
// person holds, by kart id, for the guest to predict with.
export function pack(state, id, ack, wheels = {}) {
  const { race } = viewOf(state, id);
  const ids = race.karts.map((k) => k.id);
  const friends = race.karts.filter(isFriend);
  sent += 1;
  return {
    n: sent,
    ack,
    s: STATUSES.indexOf(state.status),
    q: state.seed,
    t: [round(race.countdown), round(race.time), race.finishCount],
    k: race.karts.map(packKart),
    b: race.boxes.map((box) => round(box.timer)),
    h: race.shells.slice(-MAX_SHELLS).map((sh) => [SHELLS.indexOf(sh.kind), round(sh.x), round(sh.z), round(sh.heading), ids.indexOf(sh.owner), ids.indexOf(sh.target), round(sh.ttl), round(sh.grace)]),
    o: race.obstacles.slice(-MAX_OBSTACLES).map((o) => [round(o.x), round(o.z), ids.indexOf(o.owner), round(o.armed)]),
    p: friends.map((k) => Number(k.human)), // who is still a person
    w: friends.map((k) => {
      const w = cleanInput(wheels[state.race.karts.find((o) => o.racerId === k.racerId).id]); // no two karts share a pet
      return [round(w.steer), round(w.throttle), Number(w.brake), Number(w.drift)];
    }),
  };
}

const num = (v) => Number.isFinite(v) && Math.abs(v) <= 1e10;
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const list = (v, length) => Array.isArray(v) && v.length === length;
const rows = (v, max, length, check) => Array.isArray(v) && v.length <= max && v.every((row) => list(row, length) && row.every(num) && check(row));

function unpackKart(from, a, track, karts) {
  if (!list(a, KART_LENGTH) || !a.slice(0, -1).every(num) || !(a[20] === null || num(a[20]))) return null;
  const [x, z, heading, speed, lap, index, place, boost, drift, driftCharge, spin, invuln, item, uses, itemHold, offTrack, star, bubble, shrink, paint, finishTime] = a;
  if (!int(lap, -1000, 1000) || !int(index, 0, track.points.length - 1) || !int(place, 1, karts) || !int(item, -1, ITEMS.length - 1)) return null;
  const s = track.points[index].s;
  return {
    ...from, x, z, heading, speed, lap, index, s, progress: lap * track.length + s, place, boost, drift, driftCharge, spin, invuln,
    item: ITEMS[item] ?? null, uses, itemHold, offTrack: offTrack === 1, star, bubble, shrink, paint, finished: finishTime !== null, finishTime,
  };
}

// base: the guest's own view of this race. Returns the state the message describes, or null.
export function unpack(base, message) {
  const { n, ack, s, q, t, k, b, h, o, p, w } = message ?? {};
  const { karts, boxes, trackId } = base.race;
  const friends = karts.filter(isFriend);
  const { track } = trackById(trackId);
  const who = (i) => int(i, 0, karts.length - 1);
  if (!count(n) || !count(ack) || !int(s, 0, STATUSES.length - 1) || !num(q)) return null;
  if (!list(t, 3) || !t.every(num) || !int(t[2], 0, karts.length)) return null;
  // Who is gone stays gone.
  if (!list(p, friends.length) || !p.every((human, i) => int(human, 0, 1) && (!human || friends[i].human))) return null;
  if (!list(w, friends.length) || !w.every((wheel) => list(wheel, 4) && wheel.every(num))) return null;
  if (!list(k, karts.length) || !list(b, boxes.length) || !b.every(num)) return null;
  if (!rows(h, MAX_SHELLS, 8, (sh) => int(sh[0], 0, SHELLS.length - 1) && who(sh[4]) && int(sh[5], -1, karts.length - 1))) return null;
  if (!rows(o, MAX_OBSTACLES, 4, (ob) => who(ob[2]))) return null;
  const kept = friends.reduce((from, friend, i) => (p[i] ? from : dropFriend(from, friend.id)), base).race.karts;
  const next = kept.map((from, i) => unpackKart(from, k[i], track, karts.length));
  if (next.includes(null)) return null;
  const status = STATUSES[s];
  return {
    ...base,
    status,
    seed: q,
    race: {
      ...base.race,
      karts: next,
      countdown: t[0],
      time: t[1],
      finishCount: t[2],
      boxes: boxes.map((box, i) => ({ ...box, timer: b[i] })),
      shells: h.map(([kind, x, z, heading, owner, target, ttl, grace]) => ({ kind: SHELLS[kind], x, z, heading, owner: karts[owner].id, target: karts[target]?.id ?? null, ttl, grace })),
      obstacles: o.map(([x, z, owner, armed]) => ({ x, z, owner: karts[owner].id, armed })),
      result: status === 'finished' ? resultOf(next[0]) : null,
    },
  };
}

// ---- What the guest sends ----
export function cleanInput(raw) {
  const share = (v, lo) => (Number.isFinite(v) ? clamp(v, lo, 1) : 0);
  return { steer: share(raw?.steer, -1), throttle: share(raw?.throttle, 0), brake: raw?.brake === true, drift: raw?.drift === true };
}

export function cleanChoice(raw) {
  const { racerId, vehicleId } = raw ?? {};
  const known = racers.list().some((r) => r.id === racerId) && vehicles.list().some((v) => v.id === vehicleId);
  return known ? { racerId, vehicleId } : null;
}

// The host's side of the wheel. Presses are counted by the guest, so one that rode a lost message is in the next.
export function createLeader() {
  let wheel = cleanInput();
  let ack = 0;
  let uses = 0;
  let queued = 0;
  return {
    receive(raw) {
      const { seq, uses: total, steer, throttle, brake, drift } = raw ?? {};
      if (!count(seq) || seq <= ack || !count(total) || !num(steer) || !num(throttle) || typeof brake !== 'boolean' || typeof drift !== 'boolean') return;
      queued = Math.min(MAX_PRESSES, queued + Math.max(0, total - uses));
      uses = Math.max(uses, total);
      ack = seq;
      wheel = cleanInput(raw);
    },
    take() {
      const item = queued > 0;
      if (item) queued -= 1;
      return { input: { ...wheel, item }, ack };
    },
  };
}

// A guest's side. `state` is its own view of the race: viewOf() of the one the host starts with.
export function createFollower(state) {
  let sim = state;
  let pending = []; // frames of its own wheel the host has not used yet
  let others = {}; // the wheels of the other people, by kart id
  let seq = 0;
  let uses = 0;
  let last = 0;
  let wheel = cleanInput();
  let off = state.race.karts.map(() => ({ x: 0, z: 0, heading: 0 })); // what is still to be eased out of the picture

  // Only the host says that the race is over.
  const predict = (from, input, dt) => {
    const next = step(from, input, dt, others);
    if (next.status !== 'finished' || from.status === 'finished') return next;
    return { ...next, status: from.status, race: { ...next.race, result: null } };
  };
  const drawn = () => ({
    ...sim,
    race: { ...sim.race, karts: sim.race.karts.map((k, i) => ({ ...k, x: k.x + off[i].x, z: k.z + off[i].z, heading: k.heading + off[i].heading })) },
  });

  return {
    frame(input = {}, dt = 0) {
      // step() cuts a longer frame short, so that is all the time it stands for.
      const span = clamp(dt, 0, MAX_DT);
      wheel = cleanInput(input);
      if (input.item) uses += 1;
      if (span > 0) {
        seq += 1;
        pending.push({ seq, input: { ...wheel, item: Boolean(input.item) }, dt: span });
        let total = pending.reduce((sum, f) => sum + f.dt, 0);
        while (total > MAX_REPLAY) total -= pending.shift().dt;
        sim = predict(sim, pending.at(-1).input, span);
        const keep = Math.exp(-span / EASE);
        off = off.map((o) => ({ x: o.x * keep, z: o.z * keep, heading: o.heading * keep }));
      }
      return drawn();
    },
    outgoing: () => ({ seq, uses, ...wheel }),
    receive(message) {
      const next = unpack(sim, message);
      if (!next || message.n <= last) return false;
      last = message.n;
      const seen = drawn().race.karts;
      const friends = next.race.karts.filter(isFriend);
      others = Object.fromEntries(message.w.map(([steer, throttle, brake, drift], i) => [friends[i].id, cleanInput({ steer, throttle, brake: brake === 1, drift: drift === 1 })]));
      pending = pending.filter((f) => f.seq > message.ack);
      sim = pending.reduce((from, f) => predict(from, f.input, f.dt), next);
      off = sim.race.karts.map((k, i) => {
        const x = seen[i].x - k.x;
        const z = seen[i].z - k.z;
        return Math.hypot(x, z) > SNAP ? { x: 0, z: 0, heading: 0 } : { x, z, heading: wrap(seen[i].heading - k.heading) };
      });
      return true;
    },
    alone: () => dropFriends(sim),
  };
}
