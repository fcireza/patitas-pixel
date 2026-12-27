// A race with other people, from the invitation to the rematch: what the browsers tell each other and what that does to the game.
// The host keeps the list of guests and hands out the pets; a guest only talks to the host. The connection is room.js, the card
// is room-card.js and the synchronisation is live.js. No DOM here: main.js gives it all.
//   createSession({ connect, card, link, get, set, onRace, goTo, words, now }) -> session
//     connect({ code, guest, on }) -> a promise of a room (room.js). card: room-card.js. link(code) -> the address to share.
//     get() / set(state): the game state. onRace(): a race with the others begins. goTo(step): show that step of the select screen.
//     words: { pet(id), car(id), track(id), level(id) } in the language of the page.
//   session.host(code) opens a room, session.join(code) goes into one, session.show() opens the card.
//   session.view -> null, or { people, guest, taken: the pets a guest cannot choose } for the select screen. session.racing: in a race
//     with somebody. session.left -> null, or { racerId } of the last one who left the race being run (a new object each time).
//   session.step(state, drive, dt) -> the next state of a race with the others. session.quit() leaves the race, session.leave() the room.
import { choose, dropFriend, dropFriends, startRace, step, LEVELS } from './logic.js';
import { cleanChoice, createFollower, createLeader, pack, viewOf } from './live.js';
import { TRACKS } from './tracks.js';
import { PETS } from '../pet-picker.js';

const SEND_MS = 50;
const SILENCE_S = 4; // seconds of play with nothing from another browser: it is gone (a hidden page sends nothing)
const MAX_PEOPLE = 4;

// What the other browser names must be a string before it is even looked up: an object or a list can pass for one.
const known = (trackId, level) => typeof trackId === 'string' && typeof level === 'string' && TRACKS.some((t) => t.id === trackId) && Object.hasOwn(LEVELS, level);

// The people of a room or of a race as the host lists them, or null.
function cleanPeople(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_PEOPLE) return null;
  const people = raw.map((p) => {
    const choice = cleanChoice(p);
    return choice && { ...choice, ready: p.ready === true, host: p.host === true, me: p.me === true };
  });
  return people.includes(null) ? null : people;
}

export function createSession({ connect, card, link, get, set, onRace, goTo, words, now = () => performance.now() }) {
  let room = null; // null: no room, or its connection is still being made
  let code = null;
  let guest = false;
  let state = '';
  const guests = new Map(); // the host's: id -> { choice: what it has, or null, ready }, in the order they came
  let people = []; // the guest's: who is in, as the host says
  let hostSays = null;
  let ready = false;
  let running = false; // the host is racing without this guest
  let race = null; // the host's: { id, drivers: Map(id -> { kart, leader, ack, quiet }) }; a guest's: { id, follower, quiet }
  let sentAt = 0;
  let left = null;

  const own = () => ({ racerId: get().racerId, vehicleId: get().vehicleId });
  const others = () => (guest ? people.filter((p) => !p.me) : [...guests.values()].map((g) => g.choice).filter(Boolean));
  // Who is in the room, the reader first among equals: its own line shows what it holds now.
  const roster = () => {
    if (!guest) return [{ ...own(), ready: false, me: true, host: true }, ...[...guests.values()].filter((g) => g.choice).map((g) => ({ ...g.choice, ready: g.ready, me: false, host: false }))];
    const mine = { ...own(), ready, me: true, host: false };
    return people.some((p) => p.me) ? people.map((p) => (p.me ? mine : p)) : [...people, mine];
  };
  const canStart = () => guests.size > 0 && [...guests.values()].every((g) => g.choice && g.ready);
  const sync = () => card.sync({
    guest, state, link: link(code), ready, racing: running && !race, free: !guest && guests.size < MAX_PEOPLE - 1, canStart: !guest && canStart(),
    people: roster().map((p) => ({ pet: words.pet(p.racerId), car: words.car(p.vehicleId), ready: p.ready, me: p.me, host: p.host })),
    track: words.track(get().trackId), level: words.level(get().level),
  });
  const nextPet = (from, taken) => PETS.map((_, i) => PETS[(PETS.indexOf(from) + i + 1) % PETS.length]).find((pet) => !taken.includes(pet));

  // No two people have the same pet: the host's always stays, and of two guests the one who asks later moves on.
  function settle(who) {
    if (!who.choice) return;
    const taken = [own().racerId, ...[...guests.values()].filter((g) => g !== who).map((g) => g.choice?.racerId)];
    if (!taken.includes(who.choice.racerId)) return;
    who.choice = { ...who.choice, racerId: nextPet(who.choice.racerId, taken) };
    who.ready = false;
  }

  // The host tells each guest who is in; the ids stay with the host.
  function broadcast() {
    if (guest) return;
    guests.forEach(settle);
    const all = [[null, { ...own(), host: true }], ...[...guests].filter(([, g]) => g.choice).map(([id, g]) => [id, { ...g.choice, ready: g.ready }])];
    for (const to of guests.keys()) room?.send({ t: 'room', trackId: get().trackId, level: get().level, racing: Boolean(race), people: all.map(([id, p]) => ({ ...p, me: id === to })) }, to);
  }
  const tell = () => { if (guest) room?.send({ t: 'choice', choice: own(), ready }); else broadcast(); };

  // Somebody who was a person in `before` and drives no more: its pet goes on the screen.
  function news(before, after) {
    const gone = after.race.karts.find((k, i) => before.race.karts[i].human && !k.human);
    if (gone) left = { racerId: gone.racerId };
  }

  // A guest goes on without the host: the computer drives everybody else.
  function alone() {
    if (!race) return;
    const host = get().race.karts.find((k) => k.id === 'friend1').racerId;
    const from = race.follower.alone();
    race = null;
    left = { racerId: host };
    set({ ...from, friends: [] });
  }

  // The host hands the kart of one guest to the computer; the others go on.
  function drop(id) {
    const driver = race?.drivers.get(id);
    if (!driver) return;
    race.drivers.delete(id);
    const before = get();
    const after = dropFriend(before, driver.kart);
    news(before, after);
    if (!race.drivers.size) race = null;
    set(race ? after : { ...after, friends: [] });
    broadcast(); // one who is out but still in the room waits for the next race
  }

  function quit() {
    if (!race) return;
    if (guest) {
      room?.send({ t: 'gone', id: race.id });
      alone();
      return;
    }
    for (const id of race.drivers.keys()) room?.send({ t: 'gone', id: race.id }, id);
    race = null;
    set({ ...dropFriends(get()), friends: [] });
    broadcast();
  }

  // Everybody builds the same race from the same plan; a guest then looks at it from its own kart.
  function run(plan) {
    const [host, ...friends] = plan.people.map(({ racerId, vehicleId }) => ({ racerId, vehicleId }));
    const first = startRace({ ...get(), mode: 'race', cup: null, seed: plan.seed, trackId: plan.trackId, level: plan.level, ...host, friends });
    const mine = guest ? viewOf(first, `friend${plan.you}`) : first;
    race = guest
      ? { id: plan.seed, follower: createFollower(mine), quiet: 0 }
      : { id: plan.seed, drivers: new Map([...guests.keys()].map((id, i) => [id, { kart: `friend${i + 1}`, leader: createLeader(), ack: 0, quiet: 0 }])) };
    ready = false;
    for (const g of guests.values()) g.ready = false;
    left = null;
    card.hide();
    set(mine);
    onRace();
  }
  const cleanPlan = ({ seed, trackId, level, people: raw, you }) => {
    const list = cleanPeople(raw);
    const fine = list && list.length > 1 && new Set(list.map((p) => p.racerId)).size === list.length
      && Number.isInteger(seed) && known(trackId, level) && Number.isInteger(you) && you > 0 && you < list.length;
    return fine ? { seed, trackId, level, you, people: list } : null;
  };

  // The host's choices rule: a guest whose pet is taken gets another, before or after it was ready.
  function followHost({ trackId, level, racing, people: raw }) {
    const list = cleanPeople(raw);
    if (!list || !known(trackId, level)) return;
    people = list;
    running = racing === true;
    if (running) ready = false; // the host takes no ready during a race
    if (get().status !== 'select') return; // still in the last race: show() catches up
    set(choose(get(), { mode: 'race', trackId, level }));
    const taken = others().map((p) => p.racerId);
    const me = list.find((p) => p.me);
    if (taken.includes(get().racerId)) {
      set(choose(get(), { racerId: me && !taken.includes(me.racerId) ? me.racerId : nextPet(get().racerId, taken) }));
      ready = false;
      tell();
    } else if (!me) tell(); // the host does not know this pet yet
  }

  function hear(message, from) {
    if (message.t === 'gone' && race && message.id === race.id) {
      if (guest) alone();
      else drop(from);
    } else if (guest && message.t === 'room') {
      hostSays = message;
      followHost(message);
    } else if (guest && message.t === 'start') {
      const plan = cleanPlan(message);
      if (plan && ready) run(plan);
      else room.send({ t: 'gone', id: message.seed });
    } else if (guest && message.t === 'end' && race && message.id === race.id) {
      if (!race.follower.receive(message.snap)) return;
      const last = race.follower.frame({}, 0);
      news(get(), last);
      set({ ...last, friends: [] });
      race = null;
    } else if (!guest && message.t === 'choice') {
      const who = guests.get(from);
      const choice = cleanChoice(message.choice);
      if (!who || !choice) return;
      who.choice = choice;
      who.ready = message.ready === true && !race;
      settle(who);
      broadcast();
    }
    sync();
  }

  function hearRace(message, from) {
    if (!race || message.id !== race.id) return;
    const sender = guest ? race : race.drivers.get(from);
    if (!sender) return;
    sender.quiet = 0;
    (guest ? sender.follower : sender.leader).receive(message);
  }

  function changed(next) {
    state = next;
    if (guest) {
      if (next !== 'joined') {
        alone();
        people = [];
        hostSays = null;
        ready = false;
        running = false;
      } else tell();
    }
    sync();
  }

  function joined(id) {
    guests.set(id, { choice: null, ready: false });
    broadcast();
    sync();
  }

  function lost(id) {
    guests.delete(id);
    drop(id);
    broadcast();
    sync();
  }

  async function open(at, asGuest) {
    code = at;
    guest = asGuest;
    state = guest ? 'searching' : 'opening';
    if (get().status === 'select') set(choose(get(), { mode: 'race' }));
    show();
    const mine = at;
    const heard = (handler) => (...args) => { if (code === mine) handler(...args); };
    try {
      const made = await connect({ code, guest, on: { state: heard(changed), message: heard(hear), race: heard(hearRace), joined: heard(joined), lost: heard(lost) } });
      if (code === mine) room = made;
      else made.close(); // left while it was being made
    } catch {
      if (code === mine) changed('error');
    }
  }

  function show() {
    if (guest && hostSays) followHost(hostSays);
    tell();
    sync();
    card.open();
  }

  function hostStep(from, drive, dt) {
    for (const [id, driver] of [...race.drivers]) {
      driver.quiet += dt;
      if (driver.quiet <= SILENCE_S) continue;
      room.send({ t: 'gone', id: race.id }, id);
      drop(id);
      if (!race) return get();
      from = get();
    }
    const due = now() - sentAt >= SEND_MS;
    if (due) sentAt = now();
    const { id, drivers } = race;
    const wheels = { player: drive };
    for (const driver of drivers.values()) {
      const { input, ack } = driver.leader.take();
      wheels[driver.kart] = input;
      driver.ack = ack;
    }
    const next = step(from, drive, dt, wheels);
    if (next.status === 'finished') {
      for (const [to, driver] of drivers) room.send({ t: 'end', id, snap: pack(next, driver.kart, driver.ack, wheels) }, to); // on the channel that loses nothing
      race = null;
      broadcast();
      return { ...next, friends: [] };
    }
    if (due) for (const [to, driver] of drivers) room.sendRace({ id, ...pack(next, driver.kart, driver.ack, wheels) }, to);
    return next;
  }

  function guestStep(from, drive, dt) {
    race.quiet += dt;
    if (race.quiet > SILENCE_S) { quit(); return get(); }
    const due = now() - sentAt >= SEND_MS;
    if (due) sentAt = now();
    const next = race.follower.frame(drive, dt);
    news(from, next);
    if (due) room.sendRace({ id: race.id, ...race.follower.outgoing() });
    return next;
  }

  return {
    host: (at) => open(at, false),
    join: (at) => open(at, true),
    show,
    // From the card.
    start() {
      if (guest || race || state !== 'joined') return;
      broadcast(); // the host may have taken the pet of somebody since
      if (!canStart()) { sync(); return; }
      const list = [own(), ...[...guests.values()].map((g) => g.choice)];
      const plan = { seed: get().seed, trackId: get().trackId, level: get().level, people: list };
      const to = [...guests.keys()];
      run(plan);
      to.forEach((id, i) => room.send({ t: 'start', ...plan, you: i + 1 }, id));
    },
    ready() {
      if (!guest || running || state !== 'joined' || !people.some((p) => p.host)) return;
      ready = true;
      tell();
      sync();
    },
    // Back to the pets, the cars or the tracks with the room open.
    pick() {
      card.hide();
      goTo(guest ? 'racer' : 'track');
    },
    quit,
    leave() {
      quit();
      room?.close();
      room = null;
      code = null;
      guests.clear();
      people = [];
      ready = false;
      running = false;
      hostSays = null;
      guest = false;
      card.hide();
    },
    wake: () => room?.wake(),
    get racing() { return Boolean(race); },
    get left() { return left; },
    get view() {
      if (!code) return null;
      const count = guest ? (state === 'joined' ? others().length + 1 : 1) : guests.size + 1;
      return { people: count, guest, taken: guest ? others().map((p) => p.racerId) : [] };
    },
    step: (from, drive, dt) => (guest ? guestStep : hostStep)(from, drive, dt),
  };
}
