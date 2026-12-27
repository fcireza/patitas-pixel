// A race with somebody else, from the invitation to the rematch: what the two browsers tell each other and what that does to the
// game. The connection is room.js, the card is room-card.js and the synchronisation is live.js. No DOM here: main.js gives it all.
//   createSession({ connect, card, link, get, set, onRace, goTo, words, now }) -> session
//     connect({ code, guest, on }) -> a promise of a room (room.js). card: room-card.js. link(code) -> the address to share.
//     get() / set(state): the game state. onRace(): a race with the other person begins. goTo(step): show that step of the select screen.
//     words: { pet(id), car(id), track(id), level(id) } in the language of the page.
//   session.host(code) opens a room, session.join(code) goes into one, session.show() opens the card (or the pets when ours is taken).
//   session.view -> null, or { people, guest, taken } for the select screen. session.racing: both are in the race.
//   session.step(state, drive, dt) -> the next state of a race with the other person. session.quit() leaves the race, session.leave() the room.
import { choose, dropFriend, startRace, step, LEVELS } from './logic.js';
import { cleanChoice, createFollower, createLeader, pack, viewOfFriend } from './live.js';
import { TRACKS } from './tracks.js';
import { PETS } from '../pet-picker.js';

const SEND_MS = 50;
const SILENCE_S = 4; // seconds of play with nothing from the other browser: it is gone (a hidden page sends nothing)

export function createSession({ connect, card, link, get, set, onRace, goTo, words, now = () => performance.now() }) {
  let room = null; // null: no room, or its connection is still being made
  let code = null;
  let guest = false;
  let state = '';
  let friend = null; // what the other person chose
  let friendReady = false;
  let ready = false;
  let race = null; // { id, leader } on the host's side, { id, follower } on the guest's
  let quiet = 0;
  let sentAt = 0;
  let left = false; // the other person left the race that is being run

  const own = () => ({ racerId: get().racerId, vehicleId: get().vehicleId });
  const names = (choice) => ({ pet: words.pet(choice.racerId), car: words.car(choice.vehicleId) });
  const sync = () => card.sync({
    guest, state, link: link(code), me: names(own()), friend: friend && names(friend), friendReady, ready, track: words.track(get().trackId), level: words.level(get().level),
  });
  const tell = () => { if (!guest) room?.send({ t: 'room', choice: own(), trackId: get().trackId, level: get().level }); };
  const taken = () => friend?.racerId === get().racerId;

  // The race goes on without the other person, whose kart the computer drives.
  function alone() {
    if (!race) return;
    const from = race.follower ? race.follower.alone() : dropFriend(get());
    race = null;
    left = true;
    set({ ...from, friend: null });
  }
  const quit = () => {
    if (!race) return;
    room?.send({ t: 'gone', id: race.id });
    alone();
  };

  // Both sides build the same race from the same plan; the guest then looks at it from its own kart.
  function run(plan) {
    const base = { ...get(), mode: 'race', cup: null, seed: plan.seed, trackId: plan.trackId, level: plan.level, ...plan.host, friend: plan.guest };
    const first = startRace(base);
    const mine = guest ? viewOfFriend(first) : first;
    race = guest ? { id: plan.seed, follower: createFollower(mine) } : { id: plan.seed, leader: createLeader() };
    quiet = 0;
    ready = false;
    friendReady = false;
    left = false;
    card.hide();
    set(mine);
    onRace();
  }
  const cleanPlan = (raw) => {
    const [host, other] = [cleanChoice(raw.host), cleanChoice(raw.guest)];
    const known = host && other && Number.isInteger(raw.seed) && TRACKS.some((t) => t.id === raw.trackId) && Object.hasOwn(LEVELS, raw.level);
    return known ? { seed: raw.seed, trackId: raw.trackId, level: raw.level, host, guest: other } : null;
  };

  // The host's choices rule: a guest with the same pet gets the next one, before or after it was ready.
  function followHost({ choice, trackId, level }) {
    const theirs = cleanChoice(choice);
    if (!theirs || !TRACKS.some((t) => t.id === trackId) || !Object.hasOwn(LEVELS, level)) return;
    friend = theirs;
    if (get().status !== 'select') return; // still in the last race: show() catches up
    set(choose(get(), { mode: 'race', trackId, level }));
    if (!taken()) return;
    set(choose(get(), { racerId: PETS[(PETS.indexOf(theirs.racerId) + 1) % PETS.length] }));
    ready = false;
  }

  function hear(message) {
    if (message.t === 'gone' && race && message.id === race.id) alone();
    else if (guest && message.t === 'room') { hostSays = message; followHost(message); }
    else if (guest && message.t === 'start') {
      const plan = cleanPlan(message);
      if (plan && ready) run(plan);
      else room.send({ t: 'gone', id: message.seed });
    } else if (guest && message.t === 'end' && race && message.id === race.id) {
      if (!race.follower.receive(message.snap)) return;
      set({ ...race.follower.frame({}, 0), friend: null });
      race = null;
    } else if (!guest && message.t === 'choice') {
      const theirs = cleanChoice(message.choice);
      if (!theirs) return;
      friend = theirs;
      friendReady = message.ready === true && theirs.racerId !== get().racerId;
      if (!friendReady) tell();
    }
    sync();
  }
  let hostSays = null;

  function hearRace(message) {
    if (!race || message.id !== race.id) return;
    quiet = 0;
    if (guest) race.follower.receive(message);
    else race.leader.receive(message);
  }

  function changed(next) {
    state = next;
    if (next !== 'joined') {
      alone();
      friend = null;
      friendReady = false;
      ready = false;
    } else tell();
    sync();
  }

  async function open(at, asGuest) {
    code = at;
    guest = asGuest;
    state = guest ? 'searching' : 'opening';
    if (get().status === 'select') set(choose(get(), { mode: 'race' }));
    show();
    const mine = at;
    try {
      const made = await connect({ code, guest, on: { state: (s) => { if (code === mine) changed(s); }, message: (m) => { if (code === mine) hear(m); }, race: (m) => { if (code === mine) hearRace(m); } } });
      if (code === mine) room = made;
      else made.close(); // left while it was being made
    } catch {
      if (code === mine) changed('error');
    }
  }

  function show() {
    if (guest && hostSays) followHost(hostSays);
    if (!guest && taken()) { goTo('racer'); return; }
    tell();
    sync();
    card.open();
  }

  return {
    host: (at) => open(at, false),
    join: (at) => open(at, true),
    show,
    // From the card.
    start() {
      if (guest || !friend || !friendReady || taken() || state !== 'joined') return;
      const plan = { seed: get().seed, trackId: get().trackId, level: get().level, host: own(), guest: friend };
      room.send({ t: 'start', ...plan });
      run(plan);
    },
    ready() {
      if (!guest || !friend || state !== 'joined') return;
      ready = true;
      room.send({ t: 'choice', choice: own(), ready });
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
      friend = null;
      friendReady = false;
      ready = false;
      hostSays = null;
      guest = false;
      card.hide();
    },
    wake: () => room?.wake(),
    get racing() { return Boolean(race); },
    get left() { return left; },
    get view() { return code ? { people: state === 'joined' ? 2 : 1, guest, taken: friend?.racerId ?? null } : null; },
    step(from, drive, dt) {
      quiet += dt;
      if (quiet > SILENCE_S) { quit(); return get(); }
      const due = now() - sentAt >= SEND_MS;
      if (due) sentAt = now();
      const { id } = race;
      if (guest) {
        const next = race.follower.frame(drive, dt);
        if (due) room.sendRace({ id, ...race.follower.outgoing() });
        return next;
      }
      const { input, ack } = race.leader.take();
      const next = step(from, drive, dt, input);
      if (next.status === 'finished') {
        room.send({ t: 'end', id, snap: pack(next, ack, drive) }); // on the channel that loses nothing
        race = null;
        return { ...next, friend: null };
      }
      if (due) room.sendRace({ id, ...pack(next, ack, drive) });
      return next;
    },
  };
}
