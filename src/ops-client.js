import { resolveTheme, themeArtwork, themes } from './themes.js';
import { copyChoices } from './activity-copy.mjs';

const $ = (id) => document.getElementById(id);
for (const theme of Object.values(themes)) $('scene-theme').add(new Option(theme.name, theme.id));
for (const line of copyChoices.rules) $('rule-copy').add(new Option(line, line));

function showScenePreview() {
  const theme = resolveTheme({ theme: $('scene-theme').value || selected()?.versions[0]?.config.theme }, '');
  const art = themeArtwork(theme.id);
  const preview = $('scene-preview');
  preview.hidden = !art;
  if (art) {
    preview.src = art;
    preview.alt = theme.name + '背景预览';
  }
}
let token = '';
let model;
let draft;
let captured;
let baseline;
let busy = false;
let revision = 0;

function element(tag, text = '') {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
}

async function request(path = '', body) {
  const response = await fetch('/api/ops' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Ops-Token': token },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json();
  if (response.status === 401) $('access').hidden = false;
  if (!response.ok) throw new Error(data.error);
  return data;
}

function selected() { return model?.activities.find((item) => item.id === $('activity').value); }

function clearDraft() {
  revision++;
  draft = null;
  $('review').hidden = true;
  $('empty').hidden = false;
  $('publish').disabled = true;
}

function showSummary(target, lines) {
  target.replaceChildren(...lines.map((line) => element('li', line)));
}

function showActivity() {
  const item = selected();
  if (!item) return;
  $('scene-theme').value = '';
  $('rule-copy').value = '';
  showScenePreview();
  const list = element('ul');
  showSummary(list, item.summary);
  $('published-summary').replaceChildren(list);
  $('activate').disabled = item.id === model.active;
  $('history').replaceChildren(...item.versions.map((version, index) => {
    const row = element('li');
    row.append(element('span', `${version.reason} · ${new Date(version.at).toLocaleString('zh-CN')}`));
    if (index > 0) {
      const button = element('button', '预览回滚');
      button.onclick = () => preview({ action: 'rollback', version: version.id });
      row.append(button);
    } else row.append(element('strong', '当前'));
    return row;
  }));
}

async function load(activity) {
  const previous = $('activity').value;
  model = await request();
  $('access').hidden = true;
  $('source').textContent = model.generator;
  $('activity').replaceChildren(...model.activities.map((item) => {
    const option = element('option', `${item.region ?? '测试'} · ${item.id}`);
    option.value = item.id;
    return option;
  }));
  $('activity').value = activity ?? model.active;
  $('active').textContent = '玩家页当前活动 · ' + model.active;
  showActivity();
  if (previous && previous !== $('activity').value) clearRecords();
}

function table(headers, rows) {
  if (!rows.length) return element('p', '无');
  const output = element('table');
  const header = output.createTHead().insertRow();
  for (const label of headers) header.append(element('th', label));
  const body = output.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.append(element('td', value));
  }
  return output;
}

function print(value) {
  return value === null ? '—' : typeof value === 'string' ? value : JSON.stringify(value);
}

const fieldNames = {
  per_user_draws: '基础参与次数', per_user_wins: '整场中奖上限', reset_period: '次数重置周期', region: '站点',
  locales: '支持语言', default_locale: '默认语言', 'time_window.timezone': '活动时区',
  'time_window.start': '开始时间', 'time_window.end': '结束时间'
};

function showComparison() {
  $('compare-version').hidden = !baseline;
  if (!baseline) return;
  const id = baseline.user?.user_id;
  const ready = captured && baseline !== captured && baseline.activity === captured.activity && id === captured.user?.user_id;
  $('compare-caption').textContent = ready
    ? `${id ? '测试用户 ' + id + ' · ' : ''}${baseline.version === captured.version ? '同版本' : '不同版本'}的两次实际记录`
    : `已保存修改前记录。请在确认生效后用${id ? '相同用户 ID' : '相同条件'}重新读取。`;
  if (!ready) {
    $('compare-values').replaceChildren();
    return;
  }

  const rows = [
    ['活动成功参与', baseline.stats.total_draws, captured.stats.total_draws],
    ['参与用户数', baseline.stats.unique_users, captured.stats.unique_users]
  ];
  if (id) rows.push(['该用户已用次数', baseline.user.used, captured.user.used],
    ['该用户剩余次数', baseline.user.remaining, captured.user.remaining],
    ['该用户中奖次数', baseline.user.wins, captured.user.wins],
    ['该用户获奖档位', baseline.user.prizes.join('、') || '无', captured.user.prizes.join('、') || '无']);
  const tierIds = new Set([...baseline.stats.tiers, ...captured.stats.tiers].map((tier) => tier.prize_id));
  for (const tierId of tierIds) {
    const before = baseline.stats.tiers.find((tier) => tier.prize_id === tierId);
    const after = captured.stats.tiers.find((tier) => tier.prize_id === tierId);
    rows.push([`${tierId} 已发放 / 总库存`, before ? `${before.issued} / ${before.stock_total}` : '—',
      after ? `${after.issued} / ${after.stock_total}` : '—']);
  }
  $('compare-values').replaceChildren(table(['记录', '修改前', '当前'], rows));
}

function clearRecords() {
  captured = null;
  baseline = null;
  $('record').replaceChildren();
  $('download').disabled = true;
  $('pin-snapshot').disabled = true;
  showComparison();
}

async function run(operation, waiting) {
  if (busy) return;
  busy = true;
  $('status').className = '';
  if (waiting) $('status').textContent = waiting;
  try { await operation(); }
  catch (error) {
    $('status').textContent = error.message;
    $('status').className = 'error';
  } finally { busy = false; }
}

function preview(payload) {
  const activity = selected()?.id;
  if (!activity) return;
  run(async () => {
    clearDraft();
    const started = revision;
    const result = await request('/preview', { activity, ...payload });
    if (started !== revision || selected()?.id !== activity) {
      $('status').textContent = '需求或配置来源已变化，请重新生成预览。';
      return;
    }
    draft = result;
    $('empty').hidden = true;
    $('review').hidden = false;
    $('review-source').textContent = result.generator + ' · 尚未发布';
    $('issues').replaceChildren(...result.issues.map((issue) => {
      const line = element('p', issue);
      line.className = 'error';
      return line;
    }));
    const copy = result.config.copy;
    $('copy-preview').hidden = !result.aiCopy && !copy;
    $('copy-title').textContent = result.aiCopy ? 'AI 生成文案' : '活动文案';
    $('copy-check').textContent = result.issues.length ? '校验未通过，无法发布' : '校验通过 · 待确认发布';
    $('copy-check').className = result.issues.length ? '' : 'copy-pass';
    $('copy-fields').replaceChildren(...Object.entries({ title: '标题', subtitle: '副标题', rules: '规则说明', no_prize: '未中奖提示' })
      .flatMap(([key, label]) => [element('dt', label), element('dd', typeof copy?.[key] === 'string' ? copy[key] : '未生成')]));
    $('details').hidden = result.issues.length > 0;
    showSummary($('summary'), result.summary);
    $('assumptions').replaceChildren(table(['字段', '补全值', '依据'],
      (Array.isArray(result.config.assumptions) ? result.config.assumptions : []).map((item) => [item?.path, item?.value, item?.reason])));
    $('changes').replaceChildren(table(['字段', '修改前', '修改后'],
      result.changes.map((item) => [fieldNames[item.path] ? `${fieldNames[item.path]}（${item.path}）` : item.path || '活动配置',
        print(item.before), print(item.after)])));
    $('json').textContent = JSON.stringify(result.config, null, 2);
    $('publish').disabled = !result.draftId;
    $('status').textContent = result.issues.length ? '校验未通过，发布已禁用。' : '校验通过，可审阅后确认。';
  }, '正在生成配置…');
}

$('form').onsubmit = (event) => {
  event.preventDefault();
  preview({ action: new FormData(event.currentTarget).get('action'), prompt: $('prompt').value, ...presentation() });
};
function presentation() {
  return { theme: $('scene-theme').value || undefined, ruleCopy: $('rule-copy').value || undefined };
}
$('scene-theme').onchange = showScenePreview;
$('preview-presentation').onclick = () => {
  const fields = presentation();
  if (fields.theme || fields.ruleCopy) preview({ action: 'presentation', ...fields });
  else $('scene-theme').focus();
};
$('form').addEventListener('input', clearDraft);
$('publish').onclick = () => run(async () => {
  const { activity } = await request('/publish', { activity: selected().id, draftId: draft.draftId });
  clearDraft();
  await load(activity);
  $('status').textContent = activity === model.active ? '已生效。' : '已发布到独立活动，可切换玩家页进行验证。';
}, '正在发布…');
$('discard').onclick = clearDraft;
$('activity').onchange = () => {
  clearDraft();
  showActivity();
  clearRecords();
};
$('activate').onclick = () => run(async () => {
  const activity = selected().id;
  await request('/activate', { activity });
  await load(activity);
  $('status').textContent = '已切换玩家页活动。';
});
$('snapshot').onclick = () => run(async () => {
  const activity = selected().id;
  const result = await request('/snapshot', { activity, user_id: $('user').value });
  if (selected()?.id !== activity) return;
  captured = result;
  const { total_draws, unique_users, tiers } = result.stats;
  const headline = element('p', `成功参与 ${total_draws} 次 · ${unique_users} 位用户`);
  const inventory = table(['档位', '总库存', '已发放'], tiers.map((tier) => [tier.prize_id, tier.stock_total, tier.issued]));
  $('record').replaceChildren(headline, inventory);
  if (result.user) {
    const user = result.user;
    $('record').append(element('p', `${user.user_id} · 已用 ${user.used} 次 · 剩余 ${user.remaining} 次 · 中奖 ${user.wins} 次`),
      element('p', '获奖档位 · ' + (user.prizes.join(' / ') || '无')));
  }
  $('download').disabled = false;
  $('pin-snapshot').disabled = false;
  showComparison();
  $('status').textContent = '已读取配置与统计。';
});
$('pin-snapshot').onclick = () => {
  baseline = captured;
  showComparison();
};
$('clear-comparison').onclick = () => {
  baseline = null;
  showComparison();
};
$('download').onclick = () => {
  const link = element('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(captured, null, 2)], { type: 'application/json' }));
  link.download = 'activity-snapshot.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
$('connect').onclick = () => run(async () => {
  token = $('token').value;
  await load();
  $('status').textContent = '已连接运营服务。';
});
run(() => load(), '正在读取活动…').then(() => { if (model) $('status').textContent = ''; });
