import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initGameLauncher } from '../src/assets/game-launcher.js';

// The page of an original game, not yet clicked.
function gamePage({ connection, idle = true, readyState = 'loading' } = {}) {
  const added = [];
  const tasks = [];
  const win = Object.assign(new EventTarget(), { navigator: { connection }, setTimeout: (fn) => tasks.push(fn) });
  if (idle) win.requestIdleCallback = (fn) => tasks.push(fn);
  const button = new EventTarget();
  const poster = { dataset: {}, querySelector: (s) => (s === '.poster-play' ? button : {}) };
  const frame = { dataset: { gameModule: 'game.js', gamePreload: 'a.js b.js' }, querySelector: () => poster };
  initGameLauncher({
    defaultView: win, readyState, querySelectorAll: () => [], getElementById: () => frame,
    head: { append: (el) => added.push(`${el.rel} ${el.href}`) }, createElement: () => ({}),
  });
  return { added, button, load: () => win.dispatchEvent(new Event('load')), idle: () => tasks.splice(0).forEach((fn) => fn()) };
}

const BOTH = ['modulepreload a.js', 'modulepreload b.js'];

test('the files of a game are asked for when the page is idle after load, once', () => {
  for (const idle of [true, false]) {
    const page = gamePage({ idle });
    page.idle();
    assert.deepEqual(page.added, [], 'not before load');
    page.load();
    assert.deepEqual(page.added, [], 'not before the page is idle');
    page.idle();
    assert.deepEqual(page.added, BOTH);
    page.button.dispatchEvent(new Event('pointerenter'));
    assert.deepEqual(page.added, BOTH);
  }
});

test('a page that already loaded does not wait for load again', () => {
  const page = gamePage({ readyState: 'complete' });
  page.idle();
  assert.deepEqual(page.added, BOTH);
});

test('with data saving or a slow network, only reaching for Play asks for the files', () => {
  for (const connection of [{ saveData: true }, { effectiveType: '2g' }]) {
    for (const event of ['pointerenter', 'focus']) {
      const page = gamePage({ connection });
      page.load();
      page.idle();
      assert.deepEqual(page.added, []);
      page.button.dispatchEvent(new Event(event));
      assert.deepEqual(page.added, BOTH);
    }
  }
});

// A catalog page with one player. `fallback`: it is one of ours, with the Archive's player behind.
function playerPage({ fallback } = {}) {
  const timers = [];
  const node = (extra = {}) => Object.assign(new EventTarget(), { dataset: {}, style: {}, hidden: false, textContent: '', setAttribute() {}, removeAttribute() {}, focus() {}, ...extra });
  const parts = Object.fromEntries(['.poster-play', '.poster-status', '.poster-slow', '.poster-open'].map((k) => [k, node()]));
  parts['.poster-progress'] = node({ firstElementChild: node() });
  const poster = node({ querySelector: (q) => parts[q] });
  const iframe = node({ dataset: { src: 'player', ...(fallback && { fallback: 'archive' }) } });
  const power = node({ dataset: { text: 'press it' } });
  const stop = node();
  const figure = { querySelector: (q) => (q.includes('power-hint') ? power : q.includes('player-stop') ? stop : q.includes('iframe') ? iframe : poster) };
  let near = null;
  class IntersectionObserver { constructor(seen) { near = () => seen([{ isIntersecting: true }]); } observe() {} disconnect() {} }
  const win = Object.assign(new EventTarget(), { navigator: {}, IntersectionObserver, location: { origin: 'https://site.test' }, setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout() {}, document: { activeElement: null } });
  iframe.contentWindow = { postMessage() {} };
  initGameLauncher({ defaultView: win, readyState: 'loading', querySelectorAll: () => [figure], getElementById: () => null });
  return {
    win, iframe, stop, power, near: () => near(), play: () => parts['.poster-play'].dispatchEvent(new Event('click')), loaded: () => iframe.dispatchEvent(new Event('load')),
    later: (ms) => timers.filter((t) => t.ms <= ms).forEach((t) => t.fn()),
    say: (data) => win.dispatchEvent(Object.assign(new Event('message'), { data, source: iframe.contentWindow, origin: 'https://site.test' })),
  };
}

test("the Archive's player says to press its own button, for a while after Play and until the game stops", () => {
  const page = playerPage();
  assert.equal(page.power.textContent, '');
  page.play();
  assert.equal(page.power.textContent, '', 'not while it loads');
  page.loaded();
  assert.equal(page.power.textContent, 'press it');
  page.later(12000);
  assert.equal(page.power.textContent, '');
  const other = playerPage();
  other.play();
  other.loaded();
  other.stop.dispatchEvent(new Event('click'));
  assert.equal(other.power.textContent, '');
});

test('a player that got ready by itself keeps the hint until somebody presses inside it', () => {
  const page = playerPage();
  page.near();
  page.loaded();
  page.later(12000);
  assert.equal(page.power.textContent, 'press it');
  page.win.dispatchEvent(new Event('blur'));
  assert.equal(page.power.textContent, 'press it', 'another window took the focus');
  page.win.document.activeElement = page.iframe;
  page.win.dispatchEvent(new Event('blur'));
  assert.equal(page.power.textContent, '');
});

test('our own players need no second press, unless the Archive takes their place', () => {
  const page = playerPage({ fallback: true });
  page.play();
  page.say('player:hello');
  page.say('player:ready');
  assert.equal(page.power.textContent, '');
  const failed = playerPage({ fallback: true });
  failed.play();
  failed.say('player:failed');
  failed.loaded();
  assert.equal(failed.power.textContent, 'press it');
});
