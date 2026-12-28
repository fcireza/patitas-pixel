import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsBox, writeInBox } from '../src/assets/writing.js';

test('only the browsers of the iPhone and the iPad write in a box', () => {
  assert.equal(needsBox({ vendor: 'Apple Computer, Inc.', maxTouchPoints: 5 }), true);
  assert.equal(needsBox({ vendor: 'Apple Computer, Inc.', maxTouchPoints: 0 }), false, 'Safari on a Mac');
  assert.equal(needsBox({ vendor: 'Google Inc.', maxTouchPoints: 5 }), false, 'Android keeps its own keyboard');
  assert.equal(needsBox(undefined), false);
});

// A Ruffle player as this module sees it: it asks its hidden field for the keyboard when a touch falls on a text.
function setup() {
  const log = [];
  const node = (props = {}) => Object.assign(new EventTarget(), { append(...els) { this.children = els; }, focus() { log.push(`focus ${this.name}`); }, blur() {} }, props);
  const field = node({ name: 'hidden field' });
  const canvas = node({ name: 'canvas' });
  const player = node({ name: 'player', shadowRoot: { getElementById: () => field } });
  const doc = { createElement: (tag) => node({ name: tag }), body: { append: (form) => { doc.form = form; } } };
  class Fake extends Event { constructor(type, init) { super(type, init); Object.assign(this, { key: init?.key, ctrlKey: init?.ctrlKey, clientX: init?.clientX }); } }
  const clock = { now: 0 };
  const win = { document: doc, performance: clock, PointerEvent: Fake, KeyboardEvent: Fake, Event, setTimeout: (fn) => setTimeout(fn) };
  clock.now = () => clock.at ?? 0;
  for (const type of ['pointerover', 'pointerenter', 'pointerdown', 'pointerup']) canvas.addEventListener(type, (e) => log.push(`${type} ${e.clientX}`));
  player.addEventListener('keydown', (e) => log.push(`key ${e.ctrlKey ? 'ctrl+' : ''}${e.key}`));
  field.addEventListener('input', () => log.push(`text ${field.value}`));
  writeInBox(win, player, 'en');
  const down = (onText) => {
    player.dispatchEvent(Object.assign(new Event('pointerdown'), { composedPath: () => [canvas], clientX: 7, clientY: 9 }));
    if (onText) field.focus();
  };
  const lift = () => { const e = new Event('touchend', { cancelable: true }); player.dispatchEvent(e); return e.defaultPrevented; };
  return { log, field, player, doc, clock, down, lift, input: () => doc.form.children[0], submit: () => doc.form.dispatchEvent(new Event('submit', { cancelable: true })) };
}

test('a touch on a text opens the box when the finger is lifted, and a touch elsewhere does not', () => {
  const s = setup();
  assert.equal(s.field.readOnly, true, 'the hidden field never asks for the keyboard');
  s.down(false);
  assert.equal(s.lift(), false);
  assert.equal(s.doc.form.hidden, true);
  s.down(true);
  assert.equal(s.doc.form.hidden, true, 'the finger is still down');
  assert.equal(s.lift(), true, 'its click would take the keyboard away');
  assert.equal(s.doc.form.hidden, false);
  assert.equal(s.log.at(-1), 'focus input');
});

test('a game that chooses a text by itself, with no touch, opens nothing', () => {
  const s = setup();
  s.field.focus();
  s.down(false);
  s.lift();
  s.clock.at = 5000;
  s.field.focus();
  assert.equal(s.doc.form.hidden, true);
});

test('what is written replaces the text of the game, through the same touch, and an empty box changes nothing', async () => {
  const s = setup();
  s.down(true);
  s.lift();
  s.log.length = 0;
  s.submit();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(s.log, []);
  s.down(true);
  s.lift();
  s.log.length = 0;
  s.input().value = 'Ana';
  s.submit();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(s.doc.form.hidden, true);
  assert.deepEqual(s.log, ['focus player', 'pointerover 7', 'pointerenter 7', 'pointerdown 7', 'pointerup 7', 'key ctrl+a', 'text Ana']);
});
