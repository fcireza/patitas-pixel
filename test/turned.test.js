import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { pointOn } from '../src/game/art.js';
import { measureReserve, measureReserveBottom } from '../src/game/safe-area.js';
import { shouldTurn } from '../src/assets/fullscreen.js';

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
const node = (rect, turned) => ({ getBoundingClientRect: () => rect, closest: (s) => (turned && s === '.is-turned' ? {} : null) });
// An upright box of a game 664 x 390, as the browser reports it on a screen 390 x 664 after the quarter turn to the right.
const turn = (r) => box(390 - r.bottom, r.left, r.height, r.width);

test('a finger falls on the same place of the game upright and turned', () => {
  const upright = box(10, 8, 640, 360);
  const [x, y] = [330, 98]; // on the screen of a phone on its side
  const plain = pointOn(node(upright, false), { clientX: x, clientY: y });
  const turned = pointOn(node(turn(upright), true), { clientX: 390 - y, clientY: x });
  assert.deepEqual(turned, plain);
  assert.deepEqual(plain, { x: 480, y: 135 });
});

test('the strips under the page controls measure the same turned', () => {
  const reserve = (turned) => {
    const at = (r) => node(turned ? turn(r) : r, turned);
    const parts = { '.pause-toggle': at(box(556, 8, 44, 44)), '.fs-toggle': at(box(612, 8, 44, 44)), '.game-controls': at(box(0, 340, 664, 50)) };
    const canvas = Object.assign(at(box(10, 8, 640, 360)), { logicalWidth: 960, logicalHeight: 540 });
    const container = { querySelector: (s) => parts[s] ?? null };
    return [measureReserve(container, canvas), measureReserveBottom(container, canvas)];
  };
  assert.ok(reserve(false).every((v) => v > 0));
  assert.deepEqual(reserve(true), reserve(false));
});

test('the game is laid on its side only on a phone held upright whose browser cannot turn the screen', () => {
  const iphone = { coarse: true, canLock: false, mode: 'simulated', width: 390, height: 664 };
  assert.equal(shouldTurn(iphone), true);
  assert.equal(shouldTurn({ ...iphone, mode: 'native' }), true, 'fullscreen, but no lock');
  assert.equal(shouldTurn({ ...iphone, canLock: true }), true, 'the lock needs the real fullscreen');
  assert.equal(shouldTurn({ ...iphone, canLock: true, mode: 'native' }), false, 'Android turns the screen itself');
  assert.equal(shouldTurn({ ...iphone, width: 750, height: 340 }), false, 'already on its side');
  assert.equal(shouldTurn({ ...iphone, width: 820, height: 1180 }), false, 'a tablet');
  assert.equal(shouldTurn({ ...iphone, coarse: false }), false, 'a narrow window on a computer');
});

test('no game reads the finger or a box from the page by itself', async () => {
  const dir = new URL('../src/game/', import.meta.url);
  for (const file of await readdir(dir, { recursive: true })) {
    if (!file.endsWith('.js') || file.includes('vendor') || file === 'turned.js') continue;
    assert.doesNotMatch(await readFile(new URL(file, dir), 'utf8'), /getBoundingClientRect|\b[ce]\w*\.client[XY]|offset[XY]\b/, file);
  }
});
