import { createServer } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { act, advance, createGame, modes, publicGame, scoreBands, scoreCap } from './game.mjs';
import { opsDefaults, rewardLabel } from './ops-config.mjs';
import { createOps } from './ops.mjs';

const demo = JSON.parse(readFileSync(new URL('activity_config.json', import.meta.url), 'utf8'));
const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/client.js', ['client.js', 'text/javascript']],
  ['/ops', ['ops.html', 'text/html']],
  ['/ops.js', ['ops-client.js', 'text/javascript']],
  ['/audio.js', ['audio.js', 'text/javascript']],
  ['/themes.js', ['themes.js', 'text/javascript']],
  ['/activity-copy.mjs', ['activity-copy.mjs', 'text/javascript']],
  ['/game.css', ['game.css', 'text/css']],
  ...['forest', 'plain', 'bulging', 'cracked', 'flat', 'goal', 'hammer', 'mole', 'mole-dizzy', 'icons'].map((name) =>
    ['/assets/art/' + name + '.svg', ['assets/art/' + name + '.svg', 'image/svg+xml']]),
  ...['forest', 'anniversary', 'yearend', 'countdown'].flatMap((theme) =>
    ['sky', 'distance', 'trees', 'ground', 'decorations'].map((layer) => {
      const path = `assets/art/themes/${theme}/${layer}.svg`;
      return ['/' + path, [path, 'image/svg+xml']];
    }))
]);
const resetToken = process.env.O4_RESET_TOKEN;
let config, users, sessions, issued, total, anomalies, samples;

function configure(next) {
  config = next;
  users = new Map();
  sessions = new Map();
  issued = new Map(next.tiers.map(({ prize_id }) => [prize_id, 0]));
  total = 0;
  anomalies = 0;
  samples = new Map(modes.map((mode) => [mode, []]));
}

const dayFormats = new Map();
function currentDay(activity) {
  const timezone = activity.time_window?.timezone ?? activity.timezone ?? 'Asia/Shanghai';
  if (!dayFormats.has(timezone)) dayFormats.set(timezone, new Intl.DateTimeFormat('en-CA', { timeZone: timezone }));
  return dayFormats.get(timezone).format();
}

const activityStates = new Map();
const capture = () => ({ config, users, sessions, issued, total, anomalies, samples });
function restore(state) {
  ({ config, users, sessions, issued, total, anomalies, samples } = state);
}

function stats(state = capture()) {
  return {
    tiers: state.config.tiers.map(({ prize_id, stock_total }) => ({ prize_id, stock_total, issued: state.issued.get(prize_id) })),
    total_draws: state.total, unique_users: [...state.users.values()].filter((user) => user.draws).length
  };
}

configure(opsDefaults(demo));
const ops = createOps({
  active: () => config.activity_id,
  publish(next, newActivity) {
    if (newActivity) {
      const previous = capture();
      configure(next);
      activityStates.set(next.activity_id, capture());
      restore(previous);
      return;
    }
    const active = next.activity_id === config.activity_id;
    const state = active ? capture() : activityStates.get(next.activity_id);
    for (const { prize_id } of next.tiers) {
      if (!state.issued.has(prize_id)) state.issued.set(prize_id, 0);
    }
    state.config = next;
    if (active) restore(state);
  },
  activate(id) {
    if (config.activity_id === id) return;
    activityStates.set(config.activity_id, capture());
    restore(activityStates.get(id));
  },
  snapshot(id, userId) {
    const state = id === config.activity_id ? capture() : activityStates.get(id);
    const user = userId ? state.users.get(userId) : null;
    const count = used(user, state.config);
    return {
      stats: stats(state),
      user: userId ? {
        user_id: userId, used: count, total_used: user?.draws ?? 0, wins: user?.wins ?? 0,
        prizes: user?.prizes ?? [],
        remaining: Math.max(0, state.config.per_user_draws - count)
      } : null
    };
  }
});
ops.reset(config);

function player(id) {
  if (!users.has(id)) users.set(id, { draws: 0, wins: 0, today: '', daily: 0, coins: 0, games: 0, prizes: [] });
  const user = users.get(id);
  const today = currentDay(config);
  if (user.today !== today) {
    user.today = today;
    user.daily = 0;
  }
  return user;
}

function used(user, activity = config) {
  if (!user) return 0;
  if (activity.reset_period !== 'daily') return user.draws;
  return user.today === currentDay(activity) ? user.daily : 0;
}

function activityState(now) {
  if (config.time_window && now < Date.parse(config.time_window.start)) return 'not_started';
  if (config.time_window && now >= Date.parse(config.time_window.end)) return 'ended';
  return 'open';
}

function validate(game, elapsed) {
  const unscaled = game.score / (game.mode === 'classic' ? 1.5 : 1);
  return game.hits <= (elapsed / 450) * 4 &&
    unscaled <= Math.round(game.hits * 3 * 1.3 * 10) / 10 + 0.04 &&
    game.score <= scoreCap && game.targets <= game.hits &&
    Math.abs(elapsed - game.reported) <= 2000;
}

function probabilities(game) {
  const configured = config.tiers.map((tier) => ({ ...tier }));
  const t2 = configured.find((tier) => tier.prize_id === 'T2');
  const t5 = configured.find((tier) => tier.prize_id === 'T5');
  const band = game?.valid && t2 && t5 ? scoreBands.findLast(([minimum]) => game.score >= minimum) : null;
  if (band) {
    const adjustment = (band[1] - 7) / 100;
    if (t2.probability + adjustment >= 0 && t5.probability - adjustment >= 0) {
      t2.probability += adjustment;
      t5.probability -= adjustment;
      return { configured, band: band[0], t2: t2.probability };
    }
  }
  return { configured, band: null, t2: t2?.probability ?? null };
}

function prizeTerms(tier) {
  const { type, value, currency, min_spend: minimum } = tier.reward ?? {};
  const demoNote = '本奖品仅用于活动演示，不可真实兑换。';
  const money = Number.isFinite(value) && typeof currency === 'string' && /^[A-Z]{3}$/.test(currency);
  if (type === 'coupon' && money) {
    const threshold = Number.isFinite(minimum) && minimum > 0 ? `订单满 ${minimum} ${currency} ` : '下单结算时';
    return `使用方式：${threshold}可减 ${value} ${currency}。${demoNote}`;
  }
  if (type === 'product' && money) return `使用方式：以 ${value} ${currency} 的演示价购买指定虚构商品。${demoNote}`;
  if (type === 'points' && Number.isFinite(value)) return `权益：为演示账户增加 ${value} 积分。${demoNote}`;
  if (type === 'free_shipping') return `使用方式：在下单时选择免运费权益。${demoNote}`;
  if (type === 'gift') return `权益：可领取本档对应的虚构奖品。${demoNote}`;
  return demoNote;
}

function draw(user, game) {
  const { configured, band, t2 } = probabilities(game);
  let prize = null;
  let reason = 'random_miss';
  if (config.per_user_wins !== null && user.wins >= config.per_user_wins) reason = 'win_limit';
  else {
    let ticket = Math.random();
    const tier = configured.find((entry) => (ticket -= entry.probability) < 0);
    if (tier && issued.get(tier.prize_id) >= tier.stock_total) reason = 'sold_out';
    else if (tier) {
      prize = tier;
      issued.set(prize.prize_id, issued.get(prize.prize_id) + 1);
      user.wins++;
      user.prizes.push(prize.prize_id);
      reason = 'won';
    }
  }
  user.draws++;
  user.daily++;
  total++;
  return { prize_id: prize?.prize_id ?? null, prize_name: prize ? rewardLabel(prize) : null,
    reason, remaining_chances: config.per_user_draws - used(user), band, t2,
    ...(prize ? { prize_terms: prizeTerms(prize) } : {}),
    ...(reason === 'random_miss' && config.copy ? { no_prize_text: config.copy.no_prize } : {}) };
}

function validId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 128;
}

function validConfig(data) {
  const tiers = data?.tiers;
  const window = data?.time_window;
  return validId(data?.activity_id) && Number.isSafeInteger(data.per_user_draws) && data.per_user_draws > 0 &&
    (data.per_user_wins === null || (Number.isSafeInteger(data.per_user_wins) && data.per_user_wins > 0)) &&
    Array.isArray(tiers) && tiers.length > 0 && tiers.every((tier) => validId(tier?.prize_id) &&
      typeof tier.probability === 'number' && tier.probability >= 0 &&
      Number.isSafeInteger(tier.stock_total) && tier.stock_total >= 0) &&
    new Set(tiers.map((tier) => tier.prize_id)).size === tiers.length &&
    tiers.reduce((sum, tier) => sum + tier.probability, 0) <= 1 + 1e-12 &&
    Date.parse(window?.start) < Date.parse(window?.end);
}

async function readBody(req, limit = 8192) {
  let body = '';
  for await (const part of req) {
    body += part;
    if (body.length > limit) return null;
  }
  try { return JSON.parse(body); } catch { return null; }
}

function authorized(provided) {
  const expected = Buffer.from(resetToken ?? '');
  const actual = Buffer.from(provided ?? '');
  return expected.length > 0 && expected.length === actual.length && timingSafeEqual(expected, actual);
}

function metrics() {
  return Object.fromEntries([...samples].map(([mode, rows]) => {
    const scores = rows.map((row) => row.score).sort((a, b) => a - b);
    const unlock = rows.flatMap((row) => row.unlock === null ? [] : [row.unlock]).sort((a, b) => a - b);
    return [mode, {
      rounds: rows.length,
      score_bands: scoreBands.map(([minimum], index) => scores.filter((score) =>
        score >= minimum && score < (scoreBands[index + 1]?.[0] ?? Infinity)).length),
      capped: scores.filter((score) => score === scoreCap).length,
      reached_unlock: unlock.length,
      median_seconds_to_unlock: unlock.length ? unlock[Math.floor((unlock.length - 1) / 2)] / 1000 : null
    }];
  }));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  };
  const asset = files.get(path);
  if (req.method === 'GET' && asset) {
    res.writeHead(200, { 'Content-Type': asset[1].startsWith('text/') ? asset[1] + '; charset=utf-8' : asset[1] });
    return res.end(readFileSync(new URL(asset[0], import.meta.url)));
  }
  if (path === '/api/ops' || path.startsWith('/api/ops/')) {
    const body = req.method === 'POST' ? await readBody(req).catch(() => null) : null;
    try {
      const [status, payload] = await ops.handle(path, req.method, body, req.headers['x-ops-token']);
      return send(status, payload);
    } catch {
      return send(500, { error: '运营服务暂时无法处理此请求' });
    }
  }
  if (req.method === 'GET') {
    if (path === '/api/stats') return send(200, stats());
    if (path === '/api/playtest') return send(200, { modes: metrics(), invalid_rounds: anomalies });
    if (path === '/api/rules') return send(200, {
      theme: config.theme ?? 'forest',
      copy: config.copy ?? null,
      tiers: config.tiers.map((tier) => ({ ...tier, name: rewardLabel(tier), remaining: tier.stock_total - issued.get(tier.prize_id) })),
      per_user_draws: config.per_user_draws, per_user_wins: config.per_user_wins, reset_period: config.reset_period,
      bands: config.tiers.some((tier) => tier.prize_id === 'T2') && config.tiers.some((tier) => tier.prize_id === 'T5') ? scoreBands : [],
      misses: Math.max(0, 1 - config.tiers.reduce((sum, tier) => sum + tier.probability, 0))
    });
    return send(404, { error: 'not_found' });
  }
  if (req.method !== 'POST') return send(405, { error: 'method' });
  if (path === '/api/config/generate') {
    if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) return send(415, { error: 'expected_json' });
    const origin = req.headers.origin;
    if (origin && origin !== 'http://' + req.headers.host) return send(403, { error: 'origin' });
    const input = await readBody(req, 128 * 1024).catch(() => null);
    if (typeof input?.input_text !== 'string' || !input.input_text.trim() || input.input_text.length > 6000 ||
        (input.base_config != null && (typeof input.base_config !== 'object' || Array.isArray(input.base_config)))) {
      return send(400, { error: 'invalid_generation_input' });
    }
    return send(503, { error: 'ai_not_configured' });
  }
  const data = await readBody(req).catch(() => null);
  if (path === '/api/reset') {
    if (!authorized(req.headers['x-reset-token'])) return send(401, { error: 'unauthorized' });
    if (!validConfig(data)) return send(400, { error: 'invalid_config' });
    // Player-facing copy is installed only through validated operator drafts.
    configure({ ...data, reset_period: 'none', copy: undefined });
    activityStates.clear();
    ops.reset(config);
    return send(200, { ok: true });
  }
  if (!validId(data?.user_id)) return send(400, { error: 'invalid_user' });
  const id = data.user_id;
  const now = Date.now();
  const state = activityState(now);
  if (path === '/api/player/status') {
    const current = users.get(id);
    return send(200, {
      remaining_chances: Math.max(0, config.per_user_draws - used(current)),
      activity_state: state,
      unlimited_unlocked: Boolean(current?.unlocked),
      first_round: !current?.games
    });
  }
  const session = sessions.get(id);
  if (path === '/api/draw') {
    const round = req.headers['x-game-round'];
    if (round && session?.id !== round) return send(409, { error: 'round_not_found' });
    if (round && session.result) return send(200, session.result);
    if (round && !session.recorded) return send(409, { error: 'round_not_ready' });
    if (state !== 'open') return send(403, { error: 'activity_closed', activity_state: state });
    if (used(users.get(id)) >= config.per_user_draws) return send(429, { error: 'no_chances_left', remaining_chances: 0 });
    const user = player(id);
    const result = draw(user, round ? session.game : null);
    if (!round) return send(200, result);
    session.result = { ...result, coins: session.coins ?? 0, balance: user.coins };
    return send(200, session.result);
  }
  if (path === '/api/game/start') {
    if (state !== 'open') return send(403, { error: 'activity_closed', activity_state: state });
    const current = users.get(id);
    const remaining = config.per_user_draws - used(current);
    if (remaining <= 0) return send(429, { error: 'no_chances_left', remaining_chances: 0 });
    if (!modes.includes(data.mode)) return send(400, { error: 'invalid_mode' });
    if (data.mode === 'endless' && !current?.unlocked) return send(403, { error: 'endless_locked' });
    if (session && !session.result) {
      advance(session.game, now);
      return send(200, { round: session.id, game: publicGame(session.game, now), remaining_chances: remaining });
    }
    const game = createGame(data.mode, !current?.games, now, data.rhythm === true);
    sessions.set(id, { id: randomUUID(), game });
    return send(200, { round: sessions.get(id).id, game: publicGame(game, now), remaining_chances: remaining });
  }
  if (path === '/api/game/quit') {
    if (!validId(data.round)) return send(400, { error: 'invalid_round' });
    if (!session || session.id !== data.round) return send(200, { ok: true });
    if (session.recorded || session.result) return send(409, { error: 'round_already_settled' });
    sessions.delete(id);
    return send(200, { ok: true });
  }
  if (!session || data.round !== session.id) return send(409, { error: 'round_not_found' });
  const { game } = session;
  advance(game, now);
  if (path === '/api/game/step') {
    const reveals = act(game, data, now);
    return send(200, { game: publicGame(game, now), reveals });
  }
  if (path === '/api/game/finish' && game.ended !== null) {
    const user = player(id);
    if (!session.recorded) {
      const elapsed = game.ended - game.started;
      game.reported = data.elapsed;
      game.valid = Number.isFinite(data.elapsed) && validate(game, elapsed);
      if (!game.valid) anomalies++;
      else {
        session.coins = 1 + Math.floor(game.score / 20);
        user.coins += session.coins;
        user.unlocked ||= game.reachedAt !== null;
        samples.get(game.mode).push({ score: game.score, unlock: game.reachedAt });
      }
      user.games++;
      session.recorded = true;
    }
    return send(200, { unlock: Boolean(user.unlocked), elapsed: game.ended - game.started });
  }
  return send(409, { error: 'round_not_ready' });
});
server.listen(Number(process.env.PORT ?? 8000), '127.0.0.1', () => {
  process.stdout.write('http://127.0.0.1:' + server.address().port + '\n');
});
