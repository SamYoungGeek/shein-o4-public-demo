import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./audio.js', import.meta.url), 'utf8');
const load = async (id) => (await import('data:text/javascript;base64,' + Buffer.from(source + '\n// ' + id).toString('base64'))).audio;

function stubGlobal(t, name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  });
}

function mockWebAudio(t) {
  const contexts = [];
  const param = () => ({
    value: 0,
    changes: [],
    setValueAtTime(...args) { this.changes.push(args); },
    exponentialRampToValueAtTime(...args) { this.changes.push(args); },
    setTargetAtTime(...args) { this.changes.push(args); }
  });
  stubGlobal(t, 'AudioContext', class {
    state = 'suspended';
    currentTime = 1;
    resumeCount = 0;
    voices = [];
    gains = [];
    destination = {};
    constructor() { contexts.push(this); }
    async resume() { this.resumeCount++; this.state = 'running'; }
    createGain() {
      const gain = { gain: param(), connect() {}, disconnect() {} };
      this.gains.push(gain);
      return gain;
    }
    createOscillator() {
      const oscillator = {
        frequency: param(),
        start(time) { this.started = time; },
        // Fake scheduling: the test manually calls onended after checking scheduled times.
        stop(time) { this.stopped = time; },
        connect() {},
        disconnect() { this.disconnected = true; }
      };
      this.voices.push(oscillator);
      return oscillator;
    }
  });
  return contexts;
}

test('distinct and bounded synth cues after user unlock, rapid repeats suppressed', async (t) => {
  const contexts = mockWebAudio(t);
  stubGlobal(t, 'localStorage', { getItem: () => 'no' });
  const audio = await load('tones');
  audio.play('hit');
  assert.equal(contexts.length, 0);
  assert.equal(await audio.unlock(), true);
  const [ctx] = contexts;
  assert.equal(ctx.resumeCount, 1);
  for (const [kind, expected] of Object.entries({ hit: 2, dizzy: 1, target: 3, empty: 2, broken: 2, combo: 4, settle: 4 })) {
    const before = ctx.voices.length;
    audio.play(kind);
    assert.equal(ctx.voices.length, before + expected, kind);
    audio.play(kind);
    assert.equal(ctx.voices.length, before + expected, kind + ' spam capped');
    const burst = ctx.voices.slice(before);
    assert.ok(burst.every((v) => v.stopped > v.started && v.stopped < ctx.currentTime + .5));
    burst.forEach((v) => v.onended());
    assert.ok(burst.every((v) => v.disconnected));
  }
  const total = ctx.voices.length;
  audio.play('constructor');
  assert.equal(ctx.voices.length, total);
});

test('mute state persists across loads and ramps existing sound out', async (t) => {
  const contexts = mockWebAudio(t);
  const values = new Map();
  stubGlobal(t, 'localStorage', { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) });
  const audio = await load('mute');
  await audio.unlock();
  const [ctx] = contexts;
  audio.setMuted(true);
  assert.equal(audio.muted, true);
  assert.equal(ctx.gains[0].gain.changes.at(-1)[0], 0);
  audio.play('hit');
  assert.equal(ctx.voices.length, 0);
  const freshAudio = await load('reload');
  assert.equal(freshAudio.muted, true);
  assert.equal(await freshAudio.unlock(), false);
  assert.equal(contexts.length, 1);
  audio.setMuted(false);
  assert.equal(audio.muted, false);
  assert.ok(ctx.gains[0].gain.changes.at(-1)[0] > 0);
  audio.play('hit');
  assert.equal(ctx.voices.length, 2);
});

test('unsupported or storage-blocked browsers play silently without throwing', async (t) => {
  stubGlobal(t, 'AudioContext', undefined);
  stubGlobal(t, 'webkitAudioContext', undefined);
  stubGlobal(t, 'localStorage', {
    getItem() { throw new Error('disabled'); },
    setItem() { throw new Error('disabled'); }
  });
  const audio = await load('no-context');
  assert.equal(await audio.unlock(), false);
  assert.doesNotThrow(() => audio.play('target'));
  assert.doesNotThrow(() => audio.setMuted(true));
  assert.equal(audio.muted, true);
});

test('theme music starts on unlock, loops on the beat and stops when hidden or muted', async (t) => {
  const contexts = mockWebAudio(t);
  const clock = new Map();
  let nextTimer = 0;
  stubGlobal(t, 'setInterval', (fn) => { clock.set(++nextTimer, fn); return nextTimer; });
  stubGlobal(t, 'clearInterval', (id) => clock.delete(id));
  stubGlobal(t, 'localStorage', { getItem: () => 'no', setItem() {} });
  const audio = await load('theme-music');
  audio.setMusic({ bpm: 120, waveform: 'triangle', chords: [[60,64,67]], melody: [72,76,79,76] });
  assert.equal(contexts.length, 0);
  await audio.unlock();
  const [ctx] = contexts;
  assert.equal(ctx.voices.length, 4);
  assert.ok(ctx.gains[1].gain.value < ctx.gains[0].gain.value);
  for (let beat = 1; beat <= 8; beat++) {
    ctx.currentTime = 1 + beat * .5;
    clock.values().next().value();
  }
  assert.equal(ctx.voices.length, 18);
  audio.setPageVisible(false);
  assert.equal(clock.size, 0);
  assert.ok(ctx.voices.every((note) => note.stopped === ctx.currentTime));
  const previous = ctx.voices.length;
  audio.setPageVisible(true);
  assert.equal(clock.size, 1);
  assert.ok(ctx.voices.length > previous);
  audio.setMuted(true);
  assert.equal(clock.size, 0);
  assert.equal(ctx.gains[0].gain.changes.at(-1)[0], 0);
});

test('round starts a local synth backing, follows elapsed phase and restores the theme on settlement', async (t) => {
  const contexts = mockWebAudio(t);
  const clock = new Map();
  let nextTimer = 0;
  stubGlobal(t, 'setInterval', (fn) => { clock.set(++nextTimer, fn); return nextTimer; });
  stubGlobal(t, 'clearInterval', (id) => clock.delete(id));
  stubGlobal(t, 'localStorage', { getItem: () => 'no', setItem() {} });
  stubGlobal(t, 'fetch', () => { throw new Error('audio must not make network requests'); });
  const audio = await load('round-synth');
  audio.setMusic({ bpm: 88, waveform: 'sine', chords: [[60,64,67]], melody: [72] });
  await audio.unlock();
  const [ctx] = contexts;
  const themeCount = ctx.voices.length;
  audio.setRoundMusic(1, 550);
  assert.equal(clock.size, 1);
  assert.equal(ctx.voices.length, themeCount);
  const before = ctx.voices.length;
  ctx.currentTime += .5;
  clock.values().next().value();
  assert.ok(ctx.voices.length > before);
  const during = ctx.voices.length;
  audio.setRoundMusic(1, 600);
  assert.equal(ctx.voices.length, during);
  audio.setRoundMusic(0);
  assert.equal(clock.size, 1);
  assert.ok(ctx.voices.length > during);
  audio.setPageVisible(false);
  assert.equal(clock.size, 0);
});
