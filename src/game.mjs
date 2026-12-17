export const modes = ['timed', 'classic', 'endless'];
export const neighbors = [[1,2,3,4,5,6],[0,2,6],[0,1,3],[0,2,4],[0,3,5],[0,4,6],[0,5,1]];
// Joint weights out of 100 preserve both the shape frequencies and the item totals.
const parcels = [
  ['plain','ordinary',50], ['plain','empty',2],
  ['bulging','premium',18], ['bulging','ordinary',2],
  ['cracked','broken',5], ['cracked','ordinary',3],
  ['flat','empty',8],
  ['goal','target',12]
];
const points = { ordinary: 1, premium: 2, target: 3, empty: -1 };
const duration = { plain: 2500, bulging: 2200, cracked: 2350, flat: 2500, goal: 2400 };
export const scoreCap = 100;
export const unlockScore = 50;
export const scoreBands = [[0,6.5,37.5],[20,6.7,37.3],[40,7,37],[60,7.3,36.7],[80,7.5,36.5]];

function endlessPace(elapsed) {
  const progress = Math.min(1, Math.floor(elapsed / 3000) / 20);
  return {
    level: 1 + Math.floor(elapsed / 30000),
    interval: Math.round(1400 - 950 * progress),
    progress
  };
}

// The local 360 instrumental has a 500 ms beat and an onset near 65 ms.
function waveSpacing(game, elapsed) {
  const rush = game.limit ? elapsed >= game.limit - 10000 : game.mode === 'endless' && elapsed >= 30000;
  return rush ? 1000 : 2000;
}

export function createGame(mode, first, now, rhythm = false) {
  return {
    mode, rhythm, started: now, next: now + (rhythm ? 565 : 450), generation: 0,
    limit: mode === 'timed' ? (first ? 30000 : 60000) : null,
    slots: Array(7).fill(null), lives: 3, hits: 0, targets: 0,
    score: 0, raw: 0, combo: 0, bestCombo: 0, glove: 1, bomb: 1, energy: 0,
    clears: 0, reachedAt: null, ended: null, hint: '优先敲金框，裂口箱有风险'
  };
}

function finish(game, now) {
  game.ended = now;
  game.slots.fill(null);
}

export function advance(game, now, random = Math.random) {
  if (game.ended !== null) return;
  if (game.limit && now - game.started >= game.limit) {
    finish(game, game.started + game.limit);
    return;
  }
  for (const [index, parcel] of game.slots.entries()) {
    if (!parcel || now < parcel.expires) continue;
    game.slots[index] = null;
    if (points[parcel.kind] > 0) {
      game.combo = 0;
      if (game.mode !== 'timed') game.lives--;
    }
  }
  if (game.lives <= 0) return finish(game, now);
  if (now < game.next) return;
  const stage = Math.floor((now - game.started) / 30000);
  const pace = game.mode === 'endless' ? endlessPace(now - game.started) : null;
  const interval = pace?.interval ?? Math.max(450, 900 - stage * 150);
  if (game.rhythm) {
    const grid = game.started + 565;
    const spacing = waveSpacing(game, now - game.started);
    game.next = grid + (Math.floor((now - grid) / spacing) + 1) * spacing;
  } else {
    game.next = now + interval;
  }
  const empty = game.slots.flatMap((parcel, index) => parcel ? [] : [index]);
  const desired = random() < 0.5 ? 3 : 4;
  for (let count = 7 - empty.length; count < desired; count++) {
    const [index] = empty.splice(Math.floor(random() * empty.length), 1);
    let ticket = random() * 100;
    const [shape, kind] = parcels.find((entry) => (ticket -= entry[2]) < 0);
    const stay = pace ? Math.round(duration[shape] - (duration[shape] - 600) * pace.progress) : duration[shape];
    game.slots[index] = { shape, kind, born: now, expires: now + stay, id: ++game.generation };
  }
}

function hit(game, index, now, safe) {
  const parcel = game.slots[index];
  if (!parcel) return null;
  game.slots[index] = null;
  const { kind } = parcel;
  const before = game.score;
  if (points[kind] > 0) {
    game.hits++;
    if (kind === 'target') game.targets++;
    if (!safe) game.combo++;
    game.bestCombo = Math.max(game.bestCombo, game.combo);
    const multiplier = safe ? 1 : game.combo >= 9 ? 1.3 : game.combo >= 6 ? 1.2 : game.combo >= 3 ? 1.1 : 1;
    game.raw += points[kind] * multiplier;
    game.energy = Math.min(100, game.energy + (kind === 'target' ? 3 : 2));
    if (game.mode === 'endless' && game.hits % 20 === 0) game.lives = Math.min(3, game.lives + 1);
  } else if (!safe) {
    game.combo = 0;
    if (kind === 'empty') {
      game.raw = Math.max(0, game.raw - 1);
      game.energy = Math.max(0, game.energy - 5);
    } else if (game.glove) game.glove--;
    else if (game.mode === 'timed') game.raw = Math.max(0, game.raw - 3);
    else if (game.mode === 'classic') game.lives = 0;
    else game.lives--;
  }
  game.score = Math.min(scoreCap, Math.round(game.raw * (game.mode === 'classic' ? 1.5 : 1) * 10) / 10);
  if (game.score >= unlockScore && game.reachedAt === null) game.reachedAt = now - game.started;
  if (game.lives <= 0) finish(game, now);
  return { index, kind, delta: Math.round((game.score - before) * 10) / 10 };
}

export function act(game, action, now) {
  advance(game, now);
  if (game.ended !== null) return [];
  const { type, index, id, selected } = action;
  if (type === 'hit' && Number.isInteger(index) && game.slots[index]?.id === id && Number.isInteger(id)) {
    return [hit(game, index, now, false)];
  }
  if (type === 'bomb' && game.bomb && Number.isInteger(index) && neighbors[index] &&
      Array.isArray(selected) && selected.length === 3 && new Set(selected).size === 3 &&
      selected.every((slot) => neighbors[index].includes(slot))) {
    game.bomb--;
    return [index, ...selected].map((slot) => hit(game, slot, now, true)).filter(Boolean);
  }
  if (type === 'clear' && game.mode === 'endless' && game.energy >= 100 && game.clears < 3) {
    const before = game.score;
    const previousRaw = game.raw;
    const previousReach = game.reachedAt;
    let earned = 0;
    const revealed = game.slots.map((_, slot) => hit(game, slot, now, true)).filter(Boolean);
    game.raw = Math.min(game.raw, previousRaw + 10);
    game.score = Math.min(game.score, before + 10);
    if (game.score < unlockScore) game.reachedAt = previousReach;
    for (const result of revealed) {
      result.delta = Math.min(result.delta, Math.round((10 - earned) * 10) / 10);
      earned += result.delta;
    }
    game.energy = 0;
    game.clears++;
    return revealed;
  }
  return [];
}

export function publicGame(game, now) {
  const { mode, limit, started, slots, score, combo, lives, glove, bomb, energy, clears, hits, targets, ended } = game;
  const elapsed = (ended ?? now) - started;
  const pace = mode === 'endless' ? endlessPace(elapsed) : null;
  return {
    mode, limit, elapsed, score, combo, lives, glove, bomb, energy, clears, hits, targets,
    nextWaveIn: Math.max(0, game.next - now),
    pace: pace && { level: pace.level, interval: game.rhythm ? waveSpacing(game, elapsed) : pace.interval },
    ended: ended !== null,
    slots: slots.map((item) => item && ({
      shape: item.shape, target: item.kind === 'target',
      remaining: Math.max(0, item.expires - now), duration: item.expires - item.born,
      warning: item.kind === 'broken' && now - item.born < 300, id: item.id
    }))
  };
}
