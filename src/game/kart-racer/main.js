// Kart Racer: input, HUD and select screen on the page's 2D canvas; the 3D view (three.js, rendered off screen
// and copied onto it) lives in world.js, the 2D screens in hud.js and the rules in logic.js. Text comes from data-strings on #game.
import { createGame, choose, startRace, step, canUse, isPaused, setPaused, feedbackEvents, goOn, timesOf, LEVELS, MODES } from './logic.js';
import { TRACKS, trackById } from './tracks.js';
import { createAudio, soundsFor } from './audio.js';
import { readMuted, writeMuted } from '../audio.js';
import { racers, GUEST_LOOK } from './racers.js';
import { setHudScale, drawSelect, drawHud, drawResults, drawMute, drawSpeedLines } from './hud.js';
import { fitCanvas, drawHint, pointOn } from '../art.js';
import { createGameRuntime } from '../runtime.js';
import { createWorld } from './world.js';
import { BAND, INVITE, RESULT, STEPS, TRIAL_RESULT, hitSelect, moveCard } from './select.js';
import { createSession } from './session.js';
import { createRoom, codeOf, linkOf } from './room.js';
import { createRoomCard } from './room-card.js';
import { RACES, keepMedal, readMedals, standingsOf } from './cups.js';
import { createPetPicker, PETS, stepPet } from '../pet-picker.js';
import { SHEETS } from '../pets/sheet.js';
import { loadDriver } from './drivers.js';
import { vehicles } from './vehicles.js';
import { getStorage, loadLooks } from '../look.js';
import { bindPause } from '../pause.js';
import { controlUnits } from '../ui.js';
import { addTrauma, decayTrauma, shakeOffset, reducedMotion } from '../feel.js';
import { createInputMode, shownStrings } from '../input-mode.js';
import { createEndGuard } from '../end-guard.js';
import { readGamepad, mergeInputs, edgePressed, readMenu, touchLayout, touchAction } from './input.js';

const W = 960;
const H = 540;
const MAX_DT = 0.05;
const PAUSE_SETTLE = 2; // seconds the camera and the shake take to come to rest behind the pause card
const BEST_KEY = 'kart-racer-best';
const GUEST_KEY = 'kart-racer-guest'; // names this tab to the room, so a reloaded page takes its place again
const NEWS_S = 4; // seconds the news that somebody left stays on the screen
const HINT_KEYS = ['racerHint'];
const LEVEL_KEY = 'kart-racer-level';
const lang = () => (typeof document !== 'undefined' && document.documentElement.lang === 'en' ? 'en' : 'es');

// Best times by mode and track ({race: {meadow, beach, ...}, trial: {...}}, seconds); anything unreadable counts as
// "no time yet". The old flat shape ({race, trial}) belonged to the only track then, the meadow.
export function readBest(storage) {
  const ok = (v) => (Number.isFinite(v) && v > 0 ? v : null);
  let raw = null;
  try {
    raw = JSON.parse(storage?.getItem(BEST_KEY) ?? 'null');
  } catch {
    raw = null;
  }
  const times = (mode) => {
    const v = raw?.[mode];
    return Object.fromEntries(TRACKS.map((t) => [t.id, ok(v !== null && typeof v === 'object' ? v[t.id] : t.id === 'meadow' ? v : null)]));
  };
  return { race: times('race'), trial: times('trial') };
}
export function writeBest(storage, best) {
  try {
    storage?.setItem(BEST_KEY, JSON.stringify(best));
  } catch {
    // Storage may be blocked; the best time then lasts for this visit only.
  }
}

// Is `time` better than what is stored? Another tab may have saved a faster one meanwhile.
export const beats = (time, stored) => time != null && (stored == null || time < stored);

// Left of the page pause/fullscreen buttons, clear of the title. Where the canvas is small it grows for the finger in a race; on the select screen,
// over the steps, only the place that answers grows.
const muteBox = (clientWidth, racing) => { const size = racing ? Math.min(72, controlUnits(clientWidth)) : 44; return { x: W - 146 - size, y: 16, w: size, h: size }; };
const MUTE_REACH = { x: W - 214, y: 0, w: 92, h: 66 };
const LAYOUT = touchLayout();
const inside = (b, p) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;

// The karts ordered by place, as plain rows for the results table; a time only exists for karts that finished.
export function standings(race) {
  return [...race.karts].sort((a, b) => a.place - b.place).map((k) => ({
    place: k.place, id: k.id, racerId: k.racerId, vehicleType: k.vehicle.type, player: Boolean(k.player), finished: k.finished, time: k.finished ? k.finishTime : null,
  }));
}

// The table of a finished cup: the same rows, placed by points.
export const cupTable = (state) => {
  const rows = Object.fromEntries(standings(state.race).map((row) => [row.id, row]));
  return standingsOf(state.cup, state.race.karts).map((k, i) => ({ ...rows[k.id], place: i + 1 }));
};

// The level the player used last; easy at first, because children play here.
export function readLevel(storage) {
  try {
    const level = storage?.getItem(LEVEL_KEY);
    return Object.hasOwn(LEVELS, level ?? '') ? level : 'easy';
  } catch {
    return 'easy';
  }
}

// previousBest is the best time of this mode and track before the race began (null: none yet). As in logic.js, a
// finished race records its time in any place; one with somebody else never does.
export function resultFlags(state, previousBest) {
  const { place, time } = state.race.result;
  return { newRecord: time !== null && !state.race.shared && (previousBest === null || time < previousBest), mode: state.mode, place };
}

// Draws the screen that the state calls for over the 3D view (or the select backdrop).
function drawFrame(ctx, s, view) {
  if (s.status === 'select') return drawSelect(ctx, s, view);
  if (s.status !== 'finished') drawHud(ctx, s, view); // the results screen replaces the HUD
  if (s.status === 'finished') drawResults(ctx, s, { ...view, rows: s.cup?.done ? cupTable(s) : standings(s.race), flags: resultFlags(s, view.bestAtStart) });
}

async function start() {
  const root = document.getElementById('game');
  const canvas = document.getElementById('game-canvas');
  if (!root || !canvas) return;
  const strings = JSON.parse(root.dataset.strings);
  const ctx = canvas.getContext('2d');
  const input = createInputMode(document);
  const storage = getStorage();
  const looks = { ...loadLooks(storage), coco: GUEST_LOOK };
  let medals = readMedals(storage);
  const lg = lang();
  let state = createGame({ seed: Math.floor(Math.random() * 2 ** 31), best: readBest(storage), level: readLevel(storage) });
  let world = null;
  let muted = readMuted(storage);
  const audio = createAudio(globalThis.AudioContext ?? globalThis.webkitAudioContext);
  audio.setMuted(muted);
  audio.resume(); // start() runs after the Play click, a user gesture
  const toggleMute = () => { muted = !muted; audio.setMuted(muted); writeMuted(storage, muted); };
  let lastBeep = null;
  let selectStep = 0; // the choice on the select screen: a place in STEPS
  let lastStatus = 'select';
  const keys = new Set();
  const touches = new Map(); // pointerId -> 'left' | 'right' (steer zones), 'drift' | 'brake' (held buttons)
  let prevPad = null;
  let prevMenu = {};
  let pausePressed = false;
  let itemPressed = false;

  const card = createRoomCard({
    root, canvas, lang: lg, onStart: () => session.start(), onReady: () => session.ready(), onHide: () => session.pick(),
    onLeave: () => { session.leave(); history.replaceState(null, '', location.pathname + location.search); state = { ...state, level: readLevel(storage) }; },
  });
  const guestToken = () => {
    try {
      const token = sessionStorage.getItem(GUEST_KEY) ?? crypto.randomUUID();
      sessionStorage.setItem(GUEST_KEY, token);
      return token;
    } catch {
      return crypto.randomUUID();
    }
  };
  const session = createSession({
    card,
    connect: async (options) => { const { Peer } = await import('peerjs'); return createRoom({ Peer, token: guestToken(), visible: () => document.visibilityState === 'visible', ...options }); }, // loaded only by who races with somebody
    link: (code) => (code ? linkOf(location.href, code) : ''),
    get: () => state,
    set: (next) => { state = next; },
    onRace: () => { over = false; lastStatus = 'select'; lastBeep = null; bestCaptured = false; },
    goTo: (step) => { selectStep = STEPS.indexOf(step); },
    words: {
      pet: (id) => racers.get(id).name[lg], car: (id) => vehicles.get(id).name[lg], track: (id) => trackById(id).name[lg], level: (id) => strings.levels[id],
    },
  });
  let over = false; // the pause card is open over a race with somebody else, which does not stop
  let lastLeft = null; // the news of who left, and for how long it has been on the screen
  let leftFor = 0;
  const cardOpen = () => isPaused(state) || (over && session.racing);

  const quiet = () => { audio.stopMusic(); audio.engineOff(); };
  const binding = bindPause({
    container: root,
    isPaused: cardOpen,
    running: () => (session.racing ? strings.noPause : null),
    pause: () => { // here too: a hidden tab draws no frame
      if (session.racing) over = true;
      else { state = setPaused(state, true); quiet(); }
      binding.sync();
    },
    resume: () => { over = false; state = setPaused(state, false); binding.sync(); },
    restart: () => { state = startRace(state); lastStatus = 'select'; lastBeep = null; }, // as from the menu: the music waits for the green light
    menu: () => { session.quit(); toSelect(); },
    sound: { muted: () => muted, toggle: toggleMute },
  });
  let reported = false;
  let bestAtStart = null; // best time of this mode and track when the race began, so the new-record mark can compare
  let bestCaptured = false;

  const sheets = {}; // the pictures of the pets as drivers, as they come; a pet without its picture is the drawn one
  // Outside the try: when the download fails the import of this game fails too, and the page offers Retry.
  const T = await import('../vendor/three/three.module.js'); // loaded on Play: it is the heaviest part of the game
  try {
    const off = document.createElement('canvas');
    off.width = W;
    off.height = H;
    world = createWorld(T, off, { looks, sheets, light: globalThis.matchMedia?.('(pointer: coarse)').matches === true });
    world.canvas = off;
  } catch {
    fitCanvas(canvas, ctx);
    ctx.fillStyle = '#ffd0e6';
    ctx.fillRect(0, 0, W, H);
    drawHint(ctx, strings.noWebgl, W / 2, H / 2, { size: 24 });
    return;
  }

  // Nobody waits for the pictures of the drivers: they come while the player chooses.
  for (const { characterId: id } of [...racers.guests(), ...racers.list()]) loadDriver(id, looks[id]).then((image) => { if (image) sheets[id] = image; });

  const guard = createEndGuard(); // the press that ended the race must not skip the results
  const begin = () => { state = startRace(state); };
  const toSelect = () => { state = choose(state, {}); selectStep = session.view?.guest ? 0 : STEPS.length - 1; }; // the driver and the car stay, the track is asked
  // The main button of the results (logic.js goOn). The table of a cup is an end screen of its own, so the guard starts again.
  const proceed = () => {
    if (session.view) { toSelect(); session.show(); return; } // the next race with the same people starts in the room
    state = goOn(state);
    if (state.status === 'select') toSelect();
    else if (state.status === 'racing') { lastStatus = 'select'; lastBeep = null; bestCaptured = false; } else guard.update(false, 0);
  };
  const confirm = () => {
    if (state.status === 'select') {
      const room = session.view;
      if (STEPS[selectStep] === 'racer' && room?.taken.includes(state.racerId)) return; // somebody else has this pet
      if (selectStep < STEPS.length - (room?.guest ? 2 : 1)) selectStep += 1; // the host chooses the track
      else if (room) session.show();
      else begin();
    }
    else if (state.status === 'finished') { if (guard.ready()) proceed(); }
  };
  const invite = () => { if (session.view) session.show(); else session.host(crypto.randomUUID()); };
  const cycle = (list, current, d) => list[(list.findIndex((x) => x === current) + d + list.length) % list.length];
  const ids = { vehicle: vehicles.list().map((v) => v.id), track: TRACKS.map((t) => t.id) };
  const toCanvas = (e) => pointOn(canvas, e);

  // The choices of the select screen, one step at a time (select.js).
  const ARROWS = { a: 'arrowleft', d: 'arrowright', w: 'arrowup', s: 'arrowdown' };
  const cardNow = () => (STEPS[selectStep] === 'vehicle' ? ids.vehicle.indexOf(state.vehicleId) : ids.track.indexOf(state.trackId));
  const setCard = (i) => { state = choose(state, STEPS[selectStep] === 'vehicle' ? { vehicleId: ids.vehicle[i] } : { trackId: ids.track[i] }); };
  const picker = createPetPicker({
    root, canvas, turns: Object.keys(SHEETS), verb: 'choose',
    onChange: (i) => { audio.resume(); state = choose(state, { racerId: PETS[i] }); },
    onPick: () => { audio.resume(); confirm(); },
  });
  const browse = (k) => {
    if (k === 'escape') selectStep = Math.max(0, selectStep - 1);
    else if (STEPS[selectStep] === 'racer') {
      if (k === 'arrowleft') state = choose(state, { racerId: PETS[stepPet(PETS.indexOf(state.racerId), -1)] });
      else if (k === 'arrowright') state = choose(state, { racerId: PETS[stepPet(PETS.indexOf(state.racerId), 1)] });
    } else if (k === 'l') {
      if (STEPS[selectStep] !== 'track') return;
      state = choose(state, { level: cycle(Object.keys(LEVELS), state.level, 1) });
      try { storage?.setItem(LEVEL_KEY, state.level); } catch { /* the level then lasts for this visit only */ }
    } else if (k === 'm') { if (STEPS[selectStep] === 'track' && !session.view) state = choose(state, { mode: cycle(MODES, state.mode, 1) }); } else if (state.mode === 'cup' && STEPS[selectStep] === 'track') { // the cards are three cups, one per row
      const d = { arrowleft: -1, arrowup: -1, arrowright: 1, arrowdown: 1 }[k] ?? 0;
      setCard((Math.floor(cardNow() / RACES) * RACES + d * RACES + ids.track.length) % ids.track.length);
    } else setCard(moveCard(cardNow(), k, STEPS[selectStep] === 'vehicle' ? ids.vehicle.length : ids.track.length));
  };

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || card.visible) return;
    const k = e.key.toLowerCase();
    if ((k === 'enter' || k === ' ') && e.target.closest?.('a, button')) return;
    if (!['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'a', 'd', 'w', 's', 'm', 'l', 'n', 'i', 'x', 'shift', 'p', 'escape', 'enter', ' '].includes(k)) return;
    e.preventDefault();
    if (e.repeat) return;
    const live = state.status === 'racing' || state.status === 'paused';
    if (k === 'n') toggleMute();
    else if (k === 'i') { if (state.status === 'select') invite(); }
    else if (k === 'escape' && state.status === 'select') browse(k);
    else if (k === 'p' || k === 'escape') { if (live) pausePressed = true; }
    else if (state.status === 'paused') pausePressed = true;
    else if (state.status === 'select') {
      if (k === 'enter' || k === ' ') confirm();
      else browse(ARROWS[k] ?? k);
    } else if (state.status === 'finished') { if (k === 'enter' || k === ' ') confirm(); }
    else if (k === ' ') itemPressed = true;
    else keys.add(k);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  const releaseInput = () => { keys.clear(); touches.clear(); };
  window.addEventListener('blur', releaseInput);
  document.addEventListener('visibilitychange', releaseInput);

  canvas.addEventListener('pointerdown', (e) => {
    const p = toCanvas(e);
    audio.resume();
    if (inside(state.status === 'select' ? MUTE_REACH : muteBox(canvas.clientWidth, true), p)) { toggleMute(); return; }
    if (state.status === 'select') {
      if (inside(INVITE, p)) { invite(); return; }
      const hit = hitSelect(STEPS[selectStep], p);
      if (hit?.kind === 'card') { const cup = state.mode === 'cup' && STEPS[selectStep] === 'track'; if (cup ? Math.floor(hit.i / RACES) === Math.floor(cardNow() / RACES) : hit.i === cardNow()) confirm(); else setCard(hit.i); } // a second tap on a card goes on
      else if (hit?.kind === 'step') { if (!(session.view?.guest && STEPS[hit.i] === 'track')) selectStep = hit.i; }
      else if (hit?.kind === 'back') selectStep -= 1;
      else if (hit?.kind === 'mode') browse('m');
      else if (hit?.kind === 'level') browse('l');
      else if (hit?.kind === 'next') confirm();
    } else if (state.status === 'racing') {
      const action = touchAction(p, LAYOUT);
      if (action === 'item') { if (state.race.boxes.length) itemPressed = true; }
      else if (action) { touches.set(e.pointerId, action); canvas.setPointerCapture?.(e.pointerId); }
    } else if (state.status === 'paused') pausePressed = true;
    else if (state.status === 'finished' && guard.ready()) {
      const at = state.mode === 'trial' ? TRIAL_RESULT : RESULT;
      if (inside(at.again, p)) proceed();
      else if (!state.cup?.done && inside(at.choose, p)) toSelect();
    }
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, (e) => touches.delete(e.pointerId));

  let trauma = 0;
  const reduced = () => reducedMotion();
  let clock = performance.now() / 1000; // animation time in seconds, held while paused so waking up never jumps
  let pausedFor = 0;
  const gamepad = () => [...(navigator.getGamepads?.() ?? [])].find((g) => g?.connected);
  const frame = (dt, now, page) => {
    const held = new Set(touches.values());
    const right = keys.has('arrowright') || keys.has('d') || held.has('right');
    const left = keys.has('arrowleft') || keys.has('a') || held.has('left');
    const padNow = readGamepad(gamepad());
    const edge = edgePressed(prevPad, padNow);
    prevPad = padNow;
    if (edge.item) itemPressed = true;
    if (edge.pause && (state.status === 'racing' || state.status === 'paused')) pausePressed = true;
    const menuNow = readMenu(gamepad());
    if (state.status === 'select' && !card.visible) for (const k of Object.keys(menuNow)) if (menuNow[k] && !prevMenu[k]) browse(k);
    prevMenu = menuNow;
    if (edge.confirm && !card.visible) confirm();
    if (session.racing && pausePressed) { over = !over; pausePressed = false; }
    const typed = {
      steer: (right ? 1 : 0) - (left ? 1 : 0),
      throttle: keys.has('arrowup') || keys.has('w') || input.touch() ? 1 : 0,
      brake: keys.has('arrowdown') || keys.has('s') || held.has('brake'),
      drift: keys.has('shift') || keys.has('x') || held.has('drift'),
    };
    const drive = { ...mergeInputs(typed, { ...padNow, item: false, pause: false, confirm: false }), item: itemPressed, pause: pausePressed };
    if (state.status === 'select') bestCaptured = false;
    else if (!bestCaptured && state.race) { bestAtStart = state.best[timesOf(state.mode)][state.race.trackId]; bestCaptured = true; }
    const before = state;
    state = session.racing ? session.step(state, drive, dt) : step(state, drive, dt);
    leftFor = session.left === lastLeft ? leftFor + dt : 0;
    lastLeft = session.left;
    guard.update(state.status === 'finished', dt);
    pausePressed = false;
    itemPressed = false;
    if (state !== before && state.race) {
      const fx = feedbackEvents(before, state);
      if ((fx.hit || fx.shrunk) && !reduced()) trauma = addTrauma(trauma, 0.5);
      for (const name of soundsFor(fx)) audio.play(name);
    }
    if (state.race) {
      const me = state.race.karts[0];
      const cd = Math.ceil(state.race.countdown);
      if (state.status === 'racing' && state.race.countdown > 0 && cd !== lastBeep) { lastBeep = cd; audio.play('beep'); }
      else if (state.status === 'racing' && state.race.countdown === 0 && lastBeep !== 0) { lastBeep = 0; audio.play('go'); audio.startMusic(); }
      if (state.status === 'racing') audio.engine(Math.max(0, me.speed) / (me.vehicle.stats.topSpeed * 1.5), me.boost > 0);
    }
    if (state.status !== lastStatus) {
      if (state.status === 'finished') { audio.play('finish'); quiet(); }
      else if (state.status === 'paused' || state.status === 'select') { quiet(); if (state.status === 'select') lastBeep = null; }
      else if (state.status === 'racing' && lastStatus === 'paused') audio.startMusic({ rewind: false });
      lastStatus = state.status;
    }
    trauma = decayTrauma(trauma, dt, 2);
    if (isPaused(state)) pausedFor += dt;
    else { pausedFor = 0; clock += dt; }
    if (cardOpen() !== reported) { reported = cardOpen(); binding.sync(); }
    if (state.status === 'finished' && state.race.result) {
      if (state.cup?.race === RACES - 1) medals = keepMedal(storage, medals, state.cup.id, state.level, cupTable(state).find((row) => row.player).place);
      const saved = readBest(storage);
      const mode = timesOf(state.mode);
      const { trackId } = state.race;
      if (beats(state.best[mode][trackId], saved[mode][trackId])) writeBest(storage, { ...saved, [mode]: { ...saved[mode], [trackId]: state.best[mode][trackId] } });
    }
    setHudScale(page.scale);
    world.resize(page.scale);
    ctx.clearRect(0, 0, W, H);
    const still = reduced();
    if (state.status !== 'select') {
      world.render(state, clock, dt, still);
      const sh = shakeOffset(trauma, clock, 8);
      const pad = trauma > 0 ? 10 : 0; // overscan so the shake never shows an edge
      ctx.drawImage(world.canvas, sh.x - pad, sh.y - pad, W + pad * 2, H + pad * 2);
      if (!still && state.status === 'racing' && state.race.karts[0].boost > 0) drawSpeedLines(ctx, clock);
    }
    const waiting = state.status === 'racing' && state.race.karts[0].finished; // for the others to come in
    drawFrame(ctx, state, {
      room: session.view, note: waiting ? strings.waitFriend : session.left && leftFor < NEWS_S ? strings.friendLeft.replace('{pet}', racers.get(session.left.racerId).name[lg]) : '',
      step: selectStep, strings: shownStrings(strings, input, HINT_KEYS), lg, looks, sheets, time: clock, reduced: still,
      portrait: world.portrait, medals, touch: input.touch(), layout: LAYOUT, bestAtStart,
      floor: H - page.reserveBottom,
      usable: Boolean(state.race) && canUse(state.race, state.race.karts[0]),
      best: state.race ? state.best[timesOf(state.mode)][state.race.trackId] : null,
    });
    drawMute(ctx, muteBox(page.clientWidth, state.status !== 'select'), muted);
    picker.sync({ visible: state.status === 'select' && STEPS[selectStep] === 'racer', index: PETS.indexOf(state.racerId), ...BAND });
  };
  // A gamepad has no events for its buttons: with one connected the loop keeps polling, so a press can resume the race.
  const idle = () => isPaused(state) && pausedFor > PAUSE_SETTLE && !gamepad();
  createGameRuntime({ canvas, ctx, container: root, update: frame, render: () => {}, idle, maxDt: MAX_DT }).start();

  let hushed = false; // a race with somebody does not pause, so hiding the page has to silence it by itself
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      session.wake();
      if (hushed && state.status === 'racing' && state.race.countdown === 0) audio.startMusic({ rewind: false }); // during the countdown the green light starts it
      hushed = false;
    } else if (session.racing) {
      quiet();
      hushed = true;
    }
  });
  window.addEventListener('pagehide', () => session.leave()); // the others know at once
  window.addEventListener('hashchange', () => { if (codeOf(location.hash)) location.reload(); }); // another invitation in the same tab
  const code = codeOf(location.hash);
  if (code) session.join(code);
}

if (typeof document !== 'undefined') await start();
