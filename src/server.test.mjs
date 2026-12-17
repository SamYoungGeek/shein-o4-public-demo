import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { act, advance, createGame, publicGame, scoreBands, scoreCap, unlockScore } from './game.mjs';

test('the server reveals package contents only when hit', () => {
  for (const mode of ['timed', 'classic', 'endless']) {
    const game = createGame(mode, true, 0);
    advance(game, 450, () => 0);
    const visible = publicGame(game, 450);
    assert.equal(visible.slots.filter(Boolean).length, 3);
    assert.equal(visible.slots[0].kind, undefined);
    const [hit] = act(game, { type: 'hit', index: 0, id: visible.slots[0].id }, 450);
    assert.equal(hit.kind, 'ordinary');
    assert.equal(hit.delta, mode === 'classic' ? 1.5 : 1);
    assert.deepEqual(act(game, { type: 'hit', index: 0, id: visible.slots[0].id }, 450), []);
  }
});

test('visible timers follow each parcel and stop at its server-side expiry', () => {
  const game = createGame('timed', true, 0);
  advance(game, 450, () => 0);
  const original = publicGame(game, 450).slots[0];
  assert.equal(original.duration, 2500);
  assert.equal(original.remaining, original.duration);
  assert.equal(publicGame(game, 2000).slots[0].remaining, 950);
  advance(game, 2950, () => 0);
  const replacement = publicGame(game, 2950).slots[0];
  assert.notEqual(replacement.id, original.id);
  assert.equal(replacement.remaining, replacement.duration);
  assert.deepEqual(act(game, { type: 'hit', index: 0, id: original.id }, 2950), []);
});

test('endless rounds shorten spawn intervals and package timers in the first stage', () => {
  const snapshots = [450, 3000, 9000, 30000, 60000].map((now) => {
    const game = createGame('endless', true, 0);
    advance(game, now, () => 0);
    const view = publicGame(game, now);
    return [game.next - now, view.slots[0].duration, view.pace.level];
  });
  assert.deepEqual(snapshots, [
    [1400, 2500, 1], [1353, 2405, 1], [1258, 2215, 1], [925, 1550, 2], [450, 600, 3]
  ]);
  const timed = createGame('timed', false, 0);
  advance(timed, 9000, () => 0);
  assert.equal(publicGame(timed, 9000).slots[0].duration, 2500);
});

test('parcel generation matches the published shape and item weights', () => {
  const game = {
    mode: 'timed', started: 0, next: 0, generation: 0, limit: null,
    slots: Array(7).fill(null), lives: 3, hits: 0, targets: 0, score: 0, raw: 0,
    combo: 0, bestCombo: 0, glove: 1, bomb: 1, energy: 0, clears: 0, reachedAt: null, ended: null
  };
  const shapes = {}, kinds = {};
  let total = 0;
  for (let round = 0; round < 8000; round++) {
    game.slots.fill(null);
    game.next = round * 1000;
    advance(game, game.next);
    for (const slot of game.slots.filter(Boolean)) {
      shapes[slot.shape] = (shapes[slot.shape] ?? 0) + 1;
      kinds[slot.kind] = (kinds[slot.kind] ?? 0) + 1;
      total++;
    }
  }
  const share = (table, key) => (table[key] ?? 0) * 100 / total;
  assert.ok(Math.abs(share(shapes, 'plain') - 52) < 1.5, `plain ${share(shapes, 'plain')}`);
  assert.ok(Math.abs(share(shapes, 'bulging') - 20) < 1.5, `bulging ${share(shapes, 'bulging')}`);
  assert.ok(Math.abs(share(shapes, 'cracked') - 8) < 1.2, `cracked ${share(shapes, 'cracked')}`);
  assert.ok(Math.abs(share(shapes, 'flat') - 8) < 1.2, `flat ${share(shapes, 'flat')}`);
  assert.ok(Math.abs(share(shapes, 'goal') - 12) < 1.2, `goal ${share(shapes, 'goal')}`);
  assert.ok(Math.abs(share(kinds, 'ordinary') - 55) < 1.5, `ordinary ${share(kinds, 'ordinary')}`);
  assert.ok(Math.abs(share(kinds, 'premium') - 18) < 1.2, `premium ${share(kinds, 'premium')}`);
  assert.ok(Math.abs(share(kinds, 'target') - 12) < 1.2, `target ${share(kinds, 'target')}`);
  assert.ok(Math.abs(share(kinds, 'empty') - 10) < 1.2, `empty ${share(kinds, 'empty')}`);
  assert.ok(Math.abs(share(kinds, 'broken') - 5) < 1.0, `broken ${share(kinds, 'broken')}`);
});

test('score caps at 100, five bands cover the range, and endless unlocks at 50', () => {
  assert.equal(scoreCap, 100);
  assert.equal(unlockScore, 50);
  assert.deepEqual(scoreBands.map(([minimum]) => minimum), [0, 20, 40, 60, 80]);
  const game = createGame('timed', false, 0);
  game.next = Infinity;
  let id = 0;
  let unlockedAt = null;
  for (let count = 0; count < 80; count++) {
    game.slots[0] = { shape: 'bulging', kind: 'premium', born: 0, expires: 1e9, id: ++id };
    act(game, { type: 'hit', index: 0, id }, 1000 + count * 10);
    if (game.reachedAt !== null && unlockedAt === null) unlockedAt = game.score;
  }
  assert.ok(unlockedAt >= 50 && unlockedAt <= 50 + 3 * 1.3, `unlocked at ${unlockedAt}`);
  assert.equal(game.score, 100);
  assert.ok(game.raw > 100, `raw ${game.raw}`);
});

test('result reasons, inventory, round retries and playtest stats', async (t) => {
  const token = 'local-test-only';
  const server = spawn(process.execPath, [fileURLToPath(new URL('server.mjs', import.meta.url))], {
    env: { ...process.env, PORT: '0', O4_RESET_TOKEN: token },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  t.after(() => server.kill());
  const [started] = await once(server.stdout, 'data');
  const origin = started.toString().trim();
  async function post(path, body, headers = {}) {
    const response = await fetch(origin + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body)
    });
    return [response.status, await response.json()];
  }
  async function reset(probability, stock) {
    const now = Date.now();
    const [status] = await post('/api/reset', {
      activity_id: 'test', per_user_draws: 3, per_user_wins: 1,
      time_window: { start: new Date(now - 60000), end: new Date(now + 60000) },
      tiers: [{ prize_id: 'TEST', probability, stock_total: stock, name: '满 199 减 40',
        reward: { type: 'coupon', value: 40, currency: 'USD', min_spend: 199 } }]
    }, { 'X-Reset-Token': token });
    assert.equal(status, 200);
  }
  assert.match(await fetch(origin).then((response) => response.text()), /client\.js/);
  assert.equal((await fetch(origin + '/client.js')).status, 200);
  const player = { user_id: 'quitting-player', mode: 'timed' };
  const [, startedRound] = await post('/api/game/start', player);
  const quit = { user_id: player.user_id, round: startedRound.round };
  assert.ok(quit.round);
  assert.deepEqual(await post('/api/game/quit', quit), [200, { ok: true }]);
  const [, newRound] = await post('/api/game/start', player);
  assert.notEqual(newRound.round, quit.round);
  assert.equal(newRound.remaining_chances, startedRound.remaining_chances);
  assert.deepEqual(await post('/api/game/quit', quit), [200, { ok: true }]);
  assert.equal((await post('/api/game/step', { ...quit, round: newRound.round, type: 'view' }))[0], 200);
  await reset(0, 1);
  assert.equal((await post('/api/draw', { user_id: 'miss' }))[1].reason, 'random_miss');
  await reset(1, 1);
  assert.deepEqual(await post('/api/player/status', { user_id: 'winner' }), [200, {
    remaining_chances: 3, activity_state: 'open', unlimited_unlocked: false, first_round: true
  }]);
  const [, won] = await post('/api/draw', { user_id: 'winner' });
  assert.equal(won.reason, 'won');
  assert.equal(won.prize_name, '满 199 减 40');
  assert.match(won.prize_terms, /满 199 USD 可减 40 USD.*仅用于活动演示/);
  assert.equal((await post('/api/player/status', { user_id: 'winner' }))[1].remaining_chances, won.remaining_chances);
  const [, limited] = await post('/api/draw', { user_id: 'winner' });
  assert.equal(limited.reason, 'win_limit');
  assert.equal(limited.prize_terms, undefined);
  const [, soldOut] = await post('/api/draw', { user_id: 'late' });
  assert.equal(soldOut.reason, 'sold_out');
  assert.equal(soldOut.prize_terms, undefined);
  assert.equal((await post('/api/draw', { user_id: 'winner' }))[0], 200);
  assert.equal((await post('/api/draw', { user_id: 'winner' }))[0], 429);
  const stats = await fetch(origin + '/api/stats').then((response) => response.json());
  assert.equal(stats.total_draws, 4);
  assert.equal(stats.tiers[0].issued, 1);
  await reset(0, 1);

  const user_id = 'player';
  const [, { round }] = await post('/api/game/start', { user_id, mode: 'classic' });
  let game;
  for (let step = 0; step < 50 && !game?.ended; step++) {
    await pause(200);
    [, { game }] = await post('/api/game/step', { user_id, round, type: 'view' });
  }
  assert.equal(game.ended, true);
  assert.equal(game.score, 0);
  assert.equal((await post('/api/game/finish', { user_id, round, elapsed: game.elapsed }))[0], 200);
  assert.equal((await post('/api/game/finish', { user_id, round, elapsed: game.elapsed }))[0], 200);
  assert.equal((await post('/api/game/quit', { user_id, round }))[0], 409);
  const [, standalone] = await post('/api/draw', { user_id });
  assert.equal(standalone.remaining_chances, 2);
  assert.equal(standalone.coins, undefined);
  const headers = { 'X-Game-Round': round };
  const results = await Promise.all(Array.from({ length: 4 }, () => post('/api/draw', { user_id }, headers)));
  const [first] = results;
  for (const result of results) assert.deepEqual(result, first);
  assert.equal(first[0], 200);
  assert.equal(first[1].reason, 'random_miss');
  assert.equal(first[1].coins, 1);
  assert.equal(first[1].balance, 1);
  assert.equal(first[1].remaining_chances, 1);
  assert.deepEqual(await post('/api/draw', { user_id }, headers), first);
  assert.deepEqual(await post('/api/player/status', { user_id }), [200, {
    remaining_chances: 1, activity_state: 'open', unlimited_unlocked: false, first_round: false
  }]);
  const metrics = await fetch(origin + '/api/playtest').then((response) => response.json());
  assert.equal(metrics.modes.classic.rounds, 1);
  assert.equal(metrics.invalid_rounds, 0);
});
