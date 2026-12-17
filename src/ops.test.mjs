import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspectConfig, localDraft, opsDefaults } from './ops-config.mjs';
import { copyChoices } from './activity-copy.mjs';

const seed = opsDefaults(JSON.parse(readFileSync(new URL('activity_config.json', import.meta.url), 'utf8')));

test('cross-site reuse changes currency, locale and timezone without mutating the source', () => {
  const source = localDraft('美国站做转盘，10 美元券 100 张和免邮 300 份，每人每天 3 次，活动从 11 月 27 日到 11 月 30 日。', seed, 'create');
  const copy = localDraft('复制一份给日本站', source, 'copy');
  assert.deepEqual(inspectConfig(source), []);
  assert.deepEqual(inspectConfig(copy), []);
  assert.equal(source.tiers[0].reward.currency, 'USD');
  assert.equal(copy.tiers[0].reward.currency, 'JPY');
  assert.equal(copy.time_window.timezone, 'Asia/Tokyo');
  assert.equal(copy.time_window.start, '2026-11-27T00:00:00+09:00');
  assert.deepEqual(copy.locales, ['ja']);
  assert.ok(copy.assumptions.some(({ path, value }) => path === 'time_window.timezone' && value === 'Asia/Tokyo'));
  assert.equal(copy.per_user_draws, source.per_user_draws);
});

test('local rules preserve unrelated limits, language and the original timezone', () => {
  const source = { ...seed, locales: ['en', 'fr'], default_locale: 'fr' };
  assert.throws(() => localDraft('日本站做咚咚有货，10 美元券 100 张', source, 'create'), /目标站点使用 JPY/);
  const edit = localDraft('把中奖上限从 1 次调整为 2 次，活动从 12 月 8 日到 12 月 10 日', source, 'edit');
  assert.equal(edit.per_user_draws, source.per_user_draws);
  assert.equal(edit.per_user_wins, 2);
  assert.equal(edit.default_locale, 'fr');
  assert.equal(edit.time_window.timezone, 'Asia/Shanghai');
  assert.deepEqual(inspectConfig(edit), []);
});

test('operator preview, invalid configuration, live update, stale drafts, copying and rollback', async (t) => {
  const server = spawn(process.execPath, [fileURLToPath(new URL('server.mjs', import.meta.url))], {
    env: { ...process.env, PORT: '0', O4_MODEL_URL: '', O4_OPS_TOKEN: 'ops-test', O4_RESET_TOKEN: 'reset-test' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  t.after(() => server.kill());
  const [output] = await once(server.stdout, 'data');
  const origin = output.toString().trim();
  async function request(path, payload, headers = {}) {
    const response = await fetch(origin + path, {
      method: payload ? 'POST' : 'GET', body: payload && JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json', 'X-Ops-Token': 'ops-test', ...headers }
    });
    return { status: response.status, ...await response.json() };
  }
  assert.equal((await request('/api/ops', undefined, { 'X-Ops-Token': 'wrong' })).status, 401);
  const initial = await request('/api/ops');
  const activity = initial.active;
  const firstVersion = initial.activities[0].versions[0].id;
  const invalid = await request('/api/ops/preview', { activity, action: 'create', prompt: '德国站做转盘，中奖率 60%、30%、20%，每人 3 次' });
  assert.ok(invalid.issues.some((issue) => issue.includes('110%')));
  assert.equal(invalid.draftId, undefined);
  const before = await request('/api/ops/snapshot', { activity, user_id: 'player-ops' });
  for (let index = 0; index < 100; index++) {
    assert.equal((await request('/api/draw', { user_id: 'participant-' + index })).status, 200);
  }
  const operatorUser = await request('/api/draw', { user_id: 'player-ops' });
  assert.equal(operatorUser.remaining_chances, 2);
  const populated = await request('/api/ops/snapshot', { activity, user_id: 'player-ops' });
  assert.equal(before.stats.total_draws, 0);
  assert.equal(populated.stats.total_draws, 101);
  const payload = { activity, action: 'edit', prompt: '把每人基础参与机会从 3 次改为 4 次' };
  const preview = await request('/api/ops/preview', payload);
  const stale = await request('/api/ops/preview', payload);
  assert.ok(preview.draftId);
  assert.deepEqual(preview.changes, [{ path: 'per_user_draws', before: 3, after: 4 }]);
  assert.equal((await request('/api/rules')).per_user_draws, 3);
  assert.equal((await request('/api/ops/publish', { activity, draftId: preview.draftId })).status, 200);
  assert.equal((await request('/api/ops/publish', { activity, draftId: stale.draftId })).status, 409);
  const after = await request('/api/ops/snapshot', { activity, user_id: 'player-ops' });
  assert.deepEqual(after.stats, populated.stats);
  assert.deepEqual(after.user, { ...populated.user, remaining: 3 });
  assert.equal(after.activity, populated.activity);
  assert.notEqual(after.version, populated.version);
  assert.ok(Number.isFinite(Date.parse(after.taken_at)));

  const rollback = await request('/api/ops/preview', { activity, action: 'rollback', version: firstVersion });
  assert.ok(rollback.draftId);
  assert.equal((await request('/api/ops/publish', { activity, draftId: rollback.draftId })).status, 200);
  assert.equal((await request('/api/rules')).per_user_draws, 3);
  assert.deepEqual((await request('/api/ops/snapshot', { activity, user_id: 'player-ops' })).stats, populated.stats);
  const copy = await request('/api/ops/preview', { activity, action: 'copy', prompt: '复制到日本站' });
  assert.ok(copy.draftId);
  const copied = await request('/api/ops/publish', { activity, draftId: copy.draftId });
  assert.equal((await request('/api/ops')).active, activity);
  assert.equal((await request('/api/ops/activate', { activity: copied.activity })).status, 200);
  assert.equal((await request('/api/stats')).total_draws, 0);
  assert.equal((await request('/api/ops/activate', { activity })).status, 200);
  assert.equal((await request('/api/stats')).total_draws, 101);

  const ruleCopy = copyChoices.rules[1];
  const presentation = { activity, action: 'presentation', theme: 'anniversary', ruleCopy };
  assert.equal((await request('/api/ops/preview', { ...presentation, theme: 'invalid' })).status, 400);
  assert.equal((await request('/api/ops/preview', { ...presentation, ruleCopy: '保证中奖' })).status, 400);
  const visualDraft = await request('/api/ops/preview', presentation);
  assert.ok(visualDraft.draftId);
  assert.equal((await request('/api/rules')).theme, 'forest');
  assert.equal((await request('/api/ops/publish', { activity, draftId: visualDraft.draftId })).status, 200);
  const published = await request('/api/rules');
  assert.equal(published.theme, 'anniversary');
  assert.equal(published.copy.rules, ruleCopy);
  assert.deepEqual((await request('/api/stats')).tiers, populated.stats.tiers);
  assert.equal((await request('/api/stats')).total_draws, 101);
});

test('model copy is checked against the configured rewards and displayed only after publish and activation', async (t) => {
  const model = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { messages } = JSON.parse(body);
    const { prompt, source, copy_choices: choices } = JSON.parse(messages[1].content);
    const copy = { title: choices.title[2], subtitle: choices.subtitle[1],
      rules: choices.rules[0] + ' 奖池包含「免运费」、「100 积分」。', no_prize: choices.no_prize[1] };
    const tiers = (source.tiers.length > 2 ? source.tiers.slice(2, 4) : source.tiers)
      .map((tier, index) => ({ ...tier, probability: prompt === '新建发奖测试' && index === 0 ? 1 : 0 }));
    const now = Date.now();
    const iso = (time) => new Date(time).toISOString().replace(/\.\d+Z$/, 'Z');
    const result = { ...source, tiers, copy, time_window: { start: iso(now - 3600000), end: iso(now + 3600000), timezone: 'UTC' } };
    if (prompt === '缺字段') delete copy.no_prize;
    if (prompt === '金额不符') copy.rules = choices.rules[0] + ' 奖池包含「200 积分」。';
    if (prompt === '伪造奖品名') {
      tiers[1].name = '虚构星光礼包';
      copy.rules = choices.rules[0] + ' 奖池包含「虚构星光礼包」。';
    }
    if (prompt === '未中奖提奖') copy.no_prize = '下次来领「100 积分」。';
    if (prompt === '修改已发奖品') {
      tiers[0].reward = { type: 'points', value: 50 };
      copy.rules = choices.rules[0] + ' 奖池包含「50 积分」、「100 积分」。';
    }
    if (prompt === '减少已发奖品库存') tiers[0].stock_total = 0;
    if (prompt.startsWith('禁词')) copy.subtitle = prompt.slice(2);
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
  });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  t.after(() => model.close());
  const server = spawn(process.execPath, [fileURLToPath(new URL('server.mjs', import.meta.url))], {
    env: { ...process.env, PORT: '0', O4_OPS_TOKEN: '', O4_MODEL_KEY: '', O4_MODEL_NAME: 'test-model',
      O4_MODEL_URL: 'http://127.0.0.1:' + model.address().port },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  t.after(() => server.kill());
  const [output] = await once(server.stdout, 'data');
  const origin = output.toString().trim();
  async function request(path, body) {
    const response = await fetch(origin + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body) });
    assert.equal(response.status, 200);
    return response.json();
  }
  const { active: activity } = await request('/api/ops');
  const preview = (prompt) => request('/api/ops/preview', { activity, action: 'create', prompt });
  for (const [prompt, message] of Object.entries({ 缺字段: '未中奖提示缺失', 金额不符: '200 积分', 伪造奖品名: '虚构星光礼包',
    未中奖提奖: '未中奖提示包含未审核', 禁词必中: '必中', 禁词必得: '必得', '禁词１ ０ ０％': '100%', 禁词保底: '保底', 禁词人人有: '人人有' })) {
    const rejected = await preview(prompt);
    assert.equal(rejected.draftId, undefined, prompt);
    assert.ok(rejected.issues.some((issue) => issue.includes(message)), prompt);
  }
  const approved = await preview('新建周年活动');
  assert.equal(approved.aiCopy, true);
  assert.deepEqual(approved.issues, []);
  assert.ok(approved.draftId);
  assert.equal((await request('/api/rules')).copy, null);
  const published = await request('/api/ops/publish', { activity, draftId: approved.draftId });
  assert.equal((await request('/api/rules')).copy, null);
  await request('/api/ops/activate', { activity: published.activity });
  assert.deepEqual((await request('/api/rules')).copy, approved.config.copy);
  const missed = await request('/api/draw', { user_id: 'copy-test' });
  assert.equal(missed.reason, 'random_miss');
  assert.equal(missed.prize_id, null);
  assert.equal(missed.band, null);
  assert.equal(missed.no_prize_text, approved.config.copy.no_prize);

  const winPreview = await preview('新建发奖测试');
  assert.deepEqual(winPreview.issues, []);
  const winActivity = (await request('/api/ops/publish', { activity, draftId: winPreview.draftId })).activity;
  await request('/api/ops/activate', { activity: winActivity });
  assert.equal((await request('/api/draw', { user_id: 'copy-test-winner' })).prize_id, 'T3');
  for (const [prompt, message] of [['修改已发奖品', '须沿用原奖品权益'], ['减少已发奖品库存', '总库存不得低于此数量']]) {
    const rejected = await request('/api/ops/preview', { activity: winActivity, action: 'edit', prompt });
    assert.equal(rejected.draftId, undefined);
    assert.ok(rejected.issues.some((issue) => issue.includes(message)), prompt);
  }
});
