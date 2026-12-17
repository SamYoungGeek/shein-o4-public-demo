import { audio } from './audio.js';
import { resolveTheme, themeArtwork } from './themes.js';

const $ = (selector) => document.querySelector(selector);
const board = $('#holes');
const dialog = $('#dialog');
const content = $('#dialogContent');
const moleTypes = {
  plain: { name: '素面纸箱', mark: '▮', clue: '方箱和竖胶带', rule: '通常 +1 分，偶尔是空箱 −1 分。', reveal: '这次敲出普通件，+1 分。' },
  bulging: { name: '鼓胀彩箱', mark: '◆', clue: '鼓箱和紫色菱形', rule: '九成是高价值件 +2 分，其余 +1 分。', reveal: '这次敲出高价值件，+2 分。' },
  cracked: { name: '裂口箱', mark: 'ϟ', clue: '缺角和红色闪电', rule: '可能破损，手套可挡一次。', reveal: '这次敲到破损件。有手套时可抵挡一次。' },
  flat: { name: '瘪空盒', mark: '−', clue: '扁盒和灰色横线', rule: '一定是空盒，敲中 −1 分。', reveal: '这是空盒，−1 分，并打断连击。' },
  goal: { name: '金框目标箱', mark: '★', clue: '金框和星星', rule: '一定是目标件，+3 分。', reveal: '敲中目标件，+3 分。' }
};
const kindName = { ordinary: '棉云小袋', premium: '星光饰盒', target: '目标商品', empty: '空包裹', broken: '破损包裹' };
const neighbors = [[1,2,3,4,5,6],[0,2,6],[0,1,3],[0,2,4],[0,3,5],[0,4,6],[0,5,1]];
const userId = localStorage.getItem('knock-stock-user') ?? crypto.randomUUID();
localStorage.setItem('knock-stock-user', userId);
let mode = 'timed';
let round, game, selection, timer;
let busy = false;
const hitQueue = [];
let activeHit;
let remainingChances;
let statusRequest = 0;
let firstRound;
let endlessUnlocked = false;
const tutorialKey = 'knock-stock-mole-guide-v1';
const practiceDuration = 10000;
let tutorialSeen = localStorage.getItem(tutorialKey) === 'yes';
const unavailable = { not_started: '活动尚未开始，请稍后再来。', ended: '活动已经结束，感谢参与。' };
const probabilityFormat = new Intl.NumberFormat('zh-CN', {
  style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 6
});

const art = '/assets/art/';
const effects = $('#effects');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const icon = (name) => `<svg class="icon" aria-hidden="true" focusable="false"><use href="${art}icons.svg#${name}"/></svg>`;
const labelCache = new WeakMap();
function showTheme(config) {
  const theme = resolveTheme(config);
  if (document.documentElement.dataset.theme === theme.id) return;
  document.documentElement.dataset.theme = theme.id;
  for (const [name, value] of Object.entries(theme.palette)) document.documentElement.style.setProperty(name, value);
  const artwork = themeArtwork(theme.id);
  const layers = (artwork ? [artwork] : [...theme.background, theme.decoration]).map(asset => {
    const layer = document.createElement('div');
    layer.className = 'theme-layer';
    layer.style.backgroundImage = `url("${asset}")`;
    return layer;
  });
  $('.landscape').replaceChildren(...layers);
  $('#theme-name').textContent = theme.name;
  $('#theme-name').hidden = theme.id === 'forest';
  audio.setMusic(theme.music);
}
showTheme();
audio.setPageVisible(!document.hidden);
document.addEventListener('visibilitychange', () => audio.setPageVisible(!document.hidden));
for (const eventName of ['pointerdown', 'keydown']) {
  document.addEventListener(eventName, (event) => {
    if (event.isTrusted) void audio.unlock();
  }, { once: true, capture: true });
}
function setIconLabel(element, name, label) {
  if (labelCache.get(element) === name + label) return;
  labelCache.set(element, name + label);
  element.innerHTML = icon(name);
  element.append(document.createTextNode(label));
}
function bindPress(button, press) {
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    audio.unlock();
    press();
  });
  // Native button activation for Enter/Space or assistive technology.
  button.addEventListener('click', (event) => {
    if (event.detail !== 0) return;
    audio.unlock();
    press();
  });
}
function refreshSound() {
  const button = $('#sound');
  button.setAttribute('aria-pressed', String(!audio.muted));
  button.title = audio.muted ? '音效已关闭' : '音效已开启';
  setIconLabel(button, audio.muted ? 'sound-off' : 'sound-on', '');
}
$('#sound').onclick = () => { audio.setMuted(!audio.muted); refreshSound(); };
refreshSound();

for (let index = 0; index < 7; index++) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'hole';
  bindPress(button, () => clickHole(index));
  board.append(button);
}

function point(element, vertical = .5) {
  const b = effects.getBoundingClientRect();
  const r = element.getBoundingClientRect();
  return [r.left - b.left + r.width / 2, r.top - b.top + r.height * vertical];
}
function makeEffect(className, x, y, parent = effects) {
  const node = document.createElement('span');
  node.className = className;
  if (x !== undefined) {
    node.style.left = x + 'px';
    node.style.top = y + 'px';
  }
  parent.append(node);
  return node;
}
function animate(node, frames, options) {
  if (node && !reducedMotion.matches) {
    // Don't stack transforms from successive rapid presses.
    node.getAnimations().filter((animation) => !animation.animationName).forEach((animation) => animation.cancel());
    node.animate(frames, options);
  }
}
function animateEffect(node, frames, duration, easing = 'ease-out') {
  animate(node, frames, { duration, easing });
  setTimeout(() => node.remove(), reducedMotion.matches ? Math.min(duration, 400) : duration);
}
function swing(button, layer = effects) {
  if (reducedMotion.matches) return;
  const mole = button.querySelector('.mole');
  if (!mole) return;
  let x, y;
  if (layer === effects) [x, y] = point(button, .56);
  const hammer = makeEffect('effect impact-hammer', x, y, layer);
  if (layer !== effects) Object.assign(hammer.style, { left: '50%', top: '56%' });
  const image = document.createElement('img');
  image.src = art + 'hammer.svg';
  image.alt = '';
  image.width = image.height = 61;
  hammer.append(image);
  animateEffect(hammer, [
    { transform: 'rotate(-35deg) translate(10px,-12px)', opacity: .65 },
    { transform: 'rotate(26deg)', opacity: 1, offset: .28 },
    { transform: 'rotate(10deg) translateY(-6px)', opacity: 1, offset: .65 },
    { transform: 'rotate(-7deg) translateY(-12px)', opacity: 0 }
  ], 230);
  animate(mole, [
    { transform: 'scale(1.10,.69)' },
    { transform: 'scale(.92,1.11)', offset: .57 },
    { transform: 'scale(1)' }
  ], { duration: 240, easing: 'ease-out' });
}
const dizzyGroups = new Map();
const positiveKinds = new Set(['ordinary', 'premium', 'target']);

function snapshotMole(index) {
  const hole = board.children[index];
  const mole = hole.querySelector('.mole');
  if (!mole) return null;
  return { hole: hole.getBoundingClientRect(), mole: mole.getBoundingClientRect(), copy: mole.cloneNode(true) };
}

function showDizzy(index, kind, snapshot) {
  if (!snapshot || reducedMotion.matches) return;
  const previous = dizzyGroups.get(index);
  previous?.remove();
  dizzyGroups.delete(index);
  // Five groups × (five stars + at most one target ring).
  if (dizzyGroups.size === 5) {
    const oldest = dizzyGroups.keys().next().value;
    dizzyGroups.get(oldest).remove();
    dizzyGroups.delete(oldest);
  }
  const { hole, mole, copy } = snapshot;
  const layer = effects.getBoundingClientRect();
  const x = mole.left - layer.left;
  const y = mole.top - layer.top;
  const group = makeEffect('effect dizzy-group', 0, 0);
  dizzyGroups.set(index, group);

  const clip = makeEffect('effect dizzy-clip', hole.left - layer.left, y, group);
  clip.style.width = hole.width + 'px';
  clip.style.height = Math.max(1, hole.bottom - mole.top - hole.height * .08) + 'px';
  copy.classList.add('dizzy-copy', 'dizzy-mole-art');
  Object.assign(copy.style, {
    left: mole.left - hole.left + 'px', top: '0', bottom: 'auto',
    width: mole.width + 'px', height: mole.height + 'px'
  });
  clip.append(copy);
  copy.animate([
    { transform: 'rotate(-7deg)' },
    { transform: 'rotate(5deg)', offset: .17 },
    { transform: 'none', offset: 400 / 580 },
    { transform: 'translateY(' + mole.height + 'px)', opacity: .12 }
  ], { duration: 580, fill: 'forwards' });

  const stars = makeEffect('dizzy-stars', undefined, undefined, group);
  const radius = Math.max(17, mole.width * .29);
  for (let star = 0; star < 5; star++) {
    const element = makeEffect('star', x + mole.width / 2, y + mole.height * .18, stars);
    element.innerHTML = icon('star');
    const orbit = Array.from({ length: 13 }, (_, step) => {
      const angle = (star / 5 + step / 12) * 2 * Math.PI;
      const scale = .88 + .14 * Math.sin(angle);
      return {
        offset: step / 12 * (400 / 580),
        transform: `translate(${Math.cos(angle) * radius}px,${Math.sin(angle) * radius * .34}px) scale(${scale})`,
        opacity: .91
      };
    });
    orbit.push({ offset: 1, transform: `translate(${(star - 2) * 19}px,-39px) scale(.3)`, opacity: 0 });
    element.animate(orbit, { duration: 580, fill: 'forwards' });
  }
  if (kind === 'target') {
    const ring = makeEffect('effect ring', hole.left - layer.left + hole.width / 2, hole.bottom - layer.top - 10, group);
    animateEffect(ring, [{ transform: 'scale(.8)', opacity: 1 }, { transform: 'scale(1.5)', opacity: 0 }], 430);
  }
  setTimeout(() => {
    group.remove();
    if (dizzyGroups.get(index) === group) dizzyGroups.delete(index);
  }, 590);
}

function showReveal({ index, kind, delta }, snapshot) {
  const button = board.children[index];
  const [x, y] = point(button, .65);
  const label = makeEffect('reveal', x, y - 17);
  label.dataset.kind = kind;
  label.textContent = kindName[kind] + (delta > 0 ? ' +' + delta : delta < 0 ? ' ' + delta : '');
  animateEffect(label, [
    { transform: 'translate(-50%,-85%)', opacity: 1 },
    { transform: 'translate(-50%,-140%)', opacity: 1, offset: .65 },
    { transform: 'translate(-50%,-175%)', opacity: 0 }
  ], 640);
  if (reducedMotion.matches) return;
  if (kind === 'broken') {
    animateEffect(makeEffect('effect damage'), [{ opacity: .95 }, { opacity: 0 }], 260);
    animate($('.scene'), [
      { transform: 'translateX(-2px)' }, { transform: 'translateX(2px)' }, { transform: 'translateX(-1px)' }, { transform: 'none' }
    ], { duration: 155 });
  } else if (kind === 'empty') {
    animateEffect(makeEffect('effect dust', x, y), [{ transform: 'scale(.5)', opacity: .9 }, { transform: 'translateY(-14px) scale(1.25)', opacity: 0 }], 410);
  } else showDizzy(index, kind, snapshot);
}

function openDialog(focus) {
  content.querySelector('h2')?.setAttribute('id', 'dialogTitle');
  if (!dialog.open) dialog.showModal();
  if (focus) $(focus)?.focus({ preventScroll: true });
}

async function request(path, payload, headers = {}) {
  const options = payload === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ user_id: userId, ...payload })
  };
  const response = await fetch(path, { ...options, signal: AbortSignal.timeout(8000) });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { activityState: data.activity_state });
  return data;
}

async function syncPlayer() {
  if (round || busy) return;
  const revision = ++statusRequest;
  try {
    const status = await request('/api/player/status', {});
    if (revision !== statusRequest || round || busy) return;
    remainingChances = status.remaining_chances;
    firstRound = status.first_round;
    endlessUnlocked = status.unlimited_unlocked;
    if (unavailable[status.activity_state]) $('#hint').textContent = unavailable[status.activity_state];
    else if (Object.values(unavailable).includes($('#hint').textContent)) $('#hint').textContent = '';
    render();
  } catch {
    if (revision !== statusRequest || round || busy) return;
    remainingChances = undefined;
    render();
  }
}

function parcelMarkup(item, timed = true) {
  const { shape, warning } = item;
  return `<span class="mole" aria-hidden="true"><img class="parcel ${shape}${warning ? ' warning' : ''}" alt="" draggable="false" src="${art}${shape}.svg"><span class="mole-mark ${shape}">${moleTypes[shape].mark}</span></span>${timed ? '<span class="parcel-clock" aria-hidden="true"></span>' : ''}`;
}

function showTime(button, item) {
  const urgent = item && item.remaining > 0 && item.remaining <= 650;
  button.classList.toggle('urgent', Boolean(urgent));
  if (item) {
    button.querySelector('.parcel-clock')?.style.setProperty('--parcel-time', (100 * item.remaining / item.duration) + '%');
  }
  return urgent;
}

function renderItem(selector, name, label, count) {
  const element = $(selector);
  if (labelCache.get(element) === name + count) return;
  labelCache.set(element, name + count);
  element.innerHTML = icon(name);
  element.append(document.createTextNode(label));
  const badge = document.createElement('span');
  badge.className = 'item-count';
  badge.textContent = count;
  element.append(badge);
}

function render() {
  const active = Boolean(game && !game.ended);
  $('#stage').dataset.state = round ? 'playing' : 'ready';
  $('#exit-game').hidden = !active;
  $('#rulesBtn').hidden = active;
  $('#ready-panel').hidden = Boolean(round);
  $('#play-status').hidden = !round;
  const chances = Number.isInteger(remainingChances) ? `剩余 ${remainingChances} 次` : '剩余次数待确认';
  if ($('#chances').textContent !== chances) $('#chances').textContent = chances;
  const clock = game?.limit ? Math.ceil((game.limit - game.elapsed) / 1000) : Math.floor((game?.elapsed ?? 0) / 1000);
  audio.setRoundMusic(active ? 1 : 0);
  const openingTime = (firstRound ?? !localStorage.getItem('knock-stock-played')) ? 30 : 60;
  $('#time').innerHTML = `${game ? clock : mode === 'timed' ? openingTime : 0}<span> 秒</span>`;
  $('#score').innerHTML = `${game?.score ?? 0}<span> 分</span>`;
  const combo = game?.combo ?? 0;
  $('#combo').textContent = `连击 ${combo}`;
  $('#combo').dataset.tier = combo >= 9 ? 9 : combo >= 6 ? 6 : combo >= 3 ? 3 : 0;
  let pace = mode === 'timed' ? '' : `机会 ${game?.lives ?? 3}`;
  if (mode === 'endless' && game?.pace) {
    pace += ` · 难度 ${game.pace.level} · 波间隔 ${(game.pace.interval / 1000).toFixed(2)} 秒`;
  }
  $('#pace').hidden = !round || !pace;
  $('#pace').textContent = pace;
  renderItem('#life', 'glove', '手套', game?.glove ?? 1);
  $('#bomb').disabled = !active || !game.bomb || Boolean(selection);
  renderItem('#bomb', 'bomb', '炸弹包', game?.bomb ?? 1);
  $('#clear').hidden = mode !== 'endless';
  $('#clear').disabled = !active || mode !== 'endless' || game.energy < 100 || game.clears >= 3 || Boolean(selection);
  renderItem('#clear', 'clear', '清场', `${game?.energy ?? 0}/100`);
  $('#start').disabled = active || busy || Boolean(round);
  $('#tutorial-entry').disabled = active || busy || Boolean(round);
  $('#resume-settlement').hidden = !round || !game?.ended || busy;
  $('#unlock-info').textContent = endlessUnlocked ? '越玩越快' : '单局 50 分解锁';
  const startLabel = active ? '寻货进行中…' : round ? '等待本局结算…' : '开始寻货';
  if (active || round) $('#start').textContent = startLabel;
  else setIconLabel($('#start'), 'arrow', startLabel);
  if (active || round) labelCache.delete($('#start'));
  $('#rulesBtn').disabled = Boolean(round) || busy;
  $('#modes').querySelectorAll('button').forEach((button) => {
    button.disabled = active || Boolean(round);
    button.classList.toggle('selected', button.dataset.mode === mode);
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  });
  [...board.children].forEach((button, index) => {
    const item = game?.slots[index];
    const selected = selection?.neighbors.includes(index) || selection?.index === index;
    button.classList.toggle('chosen', Boolean(selected));
    button.classList.toggle('neighbor', !selected && Boolean(neighbors[selection?.index]?.includes(index)));
    const key = item ? `${item.id}:${item.warning}` : '';
    if (button.dataset.item !== key) {
      button.dataset.item = key;
      button.innerHTML = item ? parcelMarkup(item) : '';
    }
    const urgent = showTime(button, item);
    button.setAttribute('aria-label', `洞口 ${index + 1}${item ? '，' + moleTypes[item.shape].name + (item.warning ? '，危险预警' : '') + (urgent ? '，快缩回' : '') : '，空洞'}`);
  });
}

function showTutorial() {
  content.innerHTML = `<h2>认识地鼠</h2><p>看包裹的形状和标记，判断值不值得敲。</p>
    <ul class="mole-guide">${Object.entries(moleTypes).map(([shape, type]) =>
      `<li><span class="mole-guide-art">${parcelMarkup({ shape }, false)}</span>
        <span><strong>${type.name}</strong><small>${type.clue} · ${type.rule}</small></span></li>`
    ).join('')}</ul>
    <button class="primary" id="practice-start">开始免费试玩</button>`;
  $('#practice-start').onclick = showPractice;
  openDialog('#practice-start');
}

function showPractice() {
  content.innerHTML = '<h2>动手练习</h2><p>试着先敲金框或鼓箱。每只地鼠停留 10 秒，练习不扣参与次数。</p><p id="practice-countdown">剩余 10 秒</p><div class="tutorial" aria-label="练习地鼠"></div><p id="lesson" role="status">点一只看看它带了什么。</p><button class="primary" id="practice-retry" hidden>再练一次</button><button class="primary" id="practice-next" hidden>进入正式局</button>';
  const examplesBoard = content.querySelector('.tutorial');
  const countdown = $('#practice-countdown');
  const lesson = $('#lesson');
  const retry = $('#practice-retry');
  const next = $('#practice-next');
  const buttons = [];
  let timer;
  let expiresAt;
  let remainingMoles = Object.keys(moleTypes).length;

  function stopPractice() {
    clearInterval(timer);
    dialog.removeEventListener('close', stopPractice);
  }

  function finish() {
    stopPractice();
    countdown.textContent = '练习结束';
    retry.hidden = false;
    next.hidden = false;
    retry.focus();
  }

  function tick() {
    const remaining = Math.max(0, expiresAt - performance.now());
    countdown.textContent = `剩余 ${Math.ceil(remaining / 1000)} 秒`;
    for (const button of buttons) {
      if (button.disabled) continue;
      showTime(button, { remaining, duration: practiceDuration });
      if (!remaining) {
        button.disabled = true;
        button.classList.remove('urgent');
        button.textContent = '已缩回';
      }
    }
    if (!remaining) {
      lesson.textContent = '时间到。可以再练一次，或进入正式局。';
      finish();
    }
  }

  for (const [shape, type] of Object.entries(moleTypes)) {
    const button = document.createElement('button');
    button.setAttribute('aria-label', type.name);
    button.innerHTML = parcelMarkup({ shape });
    bindPress(button, () => {
      if (button.disabled) return;
      if (performance.now() >= expiresAt) return tick();
      swing(button, button);
      audio.play({ goal: 'target', cracked: 'broken', flat: 'empty' }[shape] ?? 'hit');
      button.disabled = true;
      button.classList.remove('urgent');
      button.querySelector('.mole').remove();
      button.querySelector('.parcel-clock').remove();
      const result = document.createElement('span');
      result.className = 'practice-result';
      result.textContent = '已揭晓';
      button.append(result);
      button.setAttribute('aria-label', type.name + '，已揭晓');
      lesson.textContent = type.reveal;
      if (--remainingMoles === 0) finish();
      else buttons.find((mole) => !mole.disabled)?.focus();
    });
    buttons.push(button);
    examplesBoard.append(button);
  }

  retry.onclick = showPractice;
  next.onclick = () => {
    tutorialSeen = true;
    localStorage.setItem(tutorialKey, 'yes');
    dialog.close();
    start();
  };
  expiresAt = performance.now() + practiceDuration;
  timer = setInterval(tick, 50);
  dialog.addEventListener('close', stopPractice);
  openDialog();
  buttons[0].focus();
}

async function start() {
  audio.unlock();
  if (busy || round) return;
  if (remainingChances === 0) {
    await syncPlayer();
    if (busy || round) return;
    if (remainingChances === 0) return showExhausted();
  }
  if (!tutorialSeen) return showTutorial();
  statusRequest++;
  busy = true;
  render();
  try {
    const result = await request('/api/game/start', { mode, rhythm: true });
    round = result.round;
    game = result.game;
    audio.setRoundMusic(game.ended ? 0 : 1, game.elapsed);
    mode = game.mode;
    remainingChances = result.remaining_chances;
    $('#hint').textContent = '金框是目标，先抢快消失的包裹';
    scheduleView();
  } catch (error) {
    if (error.message === 'no_chances_left') showExhausted();
    if (error.message === 'activity_closed') {
      $('#hint').textContent = unavailable[error.activityState] ?? '活动当前未开放';
    } else {
      $('#hint').textContent = ({ endless_locked:'单局达到 50 分可解锁无限场', no_chances_left:'参与次数已用完' })[error.message] ?? '暂时无法开局，请重试';
    }
  } finally {
    busy = false;
    render();
  }
}

function scheduleView() {
  clearTimeout(timer);
  if (round && !game?.ended && !$('#confirm-exit')) timer = setTimeout(() => step({ type: 'view' }), Math.max(5, Math.min(140, game.nextWaveIn + 1)));
}

async function step(action) {
  if (!round || busy) return;
  busy = true;
  if (action.type === 'hit') activeHit = action.id;
  const previousCombo = game.combo;
  try {
    const result = await request('/api/game/step', { round, ...action });
    audio.setRoundMusic(result.game.ended ? 0 : 1, result.game.elapsed);
    const snapshots = reducedMotion.matches ? [] : result.reveals.map(({ index, kind }) =>
      positiveKinds.has(kind) ? snapshotMole(index) : null);
    game = result.game;
    if (result.reveals.length) {
      $('#hint').textContent = result.reveals.map(({ kind, delta }) =>
        `${kindName[kind]}${kind === 'broken' && !delta ? '' : ' ' + (delta >= 0 ? '+' : '') + delta}`).join(' · ');
    }
    render();
    result.reveals.forEach((reveal, index) => showReveal(reveal, snapshots[index]));
    if (result.reveals.length) {
      const kinds = result.reveals.map((reveal) => reveal.kind);
      audio.play(['broken', 'target', 'empty'].find((kind) => kinds.includes(kind)) ?? 'hit');
      if (kinds.some((kind) => positiveKinds.has(kind))) audio.play('dizzy');
    }
    if ([3, 6, 9].some((threshold) => previousCombo < threshold && game.combo >= threshold)) {
      animate($('#combo'), [{ transform: 'scale(1)' }, { transform: 'scale(1.19)', offset: .4 }, { transform: 'scale(1)' }], { duration: 300 });
      audio.play('combo');
    }
    if (game.ended) {
      clearInterval(timer);
      clearSelection();
      await settle();
    }
  } catch (error) {
    if (error.message === 'round_not_found') {
      clearInterval(timer);
      clearSelection();
      round = null;
      game = null;
      remainingChances = undefined;
      $('#hint').textContent = '本局已经关闭，请重新选择场次。';
    } else {
      $('#hint').textContent = '连接中断，正在重试…';
    }
  } finally {
    busy = false;
    render();
    scheduleView();
    activeHit = undefined;
    if (!round || game?.ended || selection) hitQueue.length = 0;
    while (hitQueue.length) {
      const hit = hitQueue.shift();
      if (game.slots[hit.index]?.id === hit.id) {
        step(hit);
        break;
      }
    }
  }
}

function showExhausted() {
  remainingChances = 0;
  content.innerHTML = `<section class="result" data-state="no_chances_left"><div class="result-head"><h2>参与次数已用完</h2></div><p>本次未扣次数，参与次数及刷新安排以活动规则为准。</p><button class="primary" id="done">返回场次 ${icon('arrow')}</button></section>`;
  $('#done').onclick = () => dialog.close();
  openDialog('#done');
}

function showResult(record, result) {
  remainingChances = result.remaining_chances;
  endlessUnlocked = record.unlock;
  const won = result.reason === 'won' && Boolean(result.prize_id);
  const messages = {
    random_miss: ['本次未获得抽奖奖品', '这局的分数和已获得的包裹币不受抽奖结果影响。'],
    win_limit: ['已达活动中奖上限', '本局未发放奖品，消耗 1 次机会。'],
    sold_out: ['抽中的档位已售罄', '本局未发放奖品，其他档位概率不变。']
  };
  const [title, description] = won ? ['本次获得奖品', ''] :
    (messages[result.reason] ?? messages.random_miss);
  const prizeName = won && typeof result.prize_name === 'string' ? result.prize_name : '';
  const bandText = { 0:'0–19',20:'20–39',40:'40–59',60:'60–79',80:'80–100' };
  const band = bandText[result.band] ?? '基准';
  const probability = typeof result.t2 === 'number' ? ` · T2 ${probabilityFormat.format(result.t2)}` : '';
  const canReplay = ['random_miss', 'sold_out'].includes(result.reason) && result.remaining_chances > 0;
  content.innerHTML = `<section class="result">
    <div class="result-head"><span class="eyebrow">ROUND COMPLETE</span><h2>${title}</h2></div>
    ${won ? `<div class="result-ticket">${icon('trophy')}<div><strong id="prizeName"></strong><p id="prizeTerms"></p></div><span class="stamp">已抽中</span></div>` : '<p id="result-description"></p>'}
    <dl class="result-stats"><div><dt>本局分数</dt><dd>${game.score}</dd></div><div><dt>敲中好物</dt><dd>${game.hits}</dd></div><div><dt>${icon('coin')} 包裹币</dt><dd>+${result.coins ?? 0}</dd></div></dl>
    <p class="result-detail">累计 ${result.balance ?? 0} 枚包裹币 · 剩余 ${result.remaining_chances} 次<br>抽奖分段 ${band}${probability}</p>
    ${record.unlock ? '<p class="result-detail">无限场已解锁</p>' : ''}
    <button class="primary" id="done">${canReplay ? '再玩一局' : '返回场次'} ${icon('arrow')}</button>
    <button class="secondary" id="share-score" type="button">分享本局成绩</button>
    <p id="share-score-status" role="status"></p>
    <input id="share-score-text" aria-label="复制本局成绩" readonly hidden>
  </section>`;
  content.firstElementChild.dataset.state = result.reason;
  if (won) {
    $('#prizeName').textContent = prizeName || result.prize_id;
    $('#prizeTerms').textContent = typeof result.prize_terms === 'string' ? result.prize_terms : '';
    $('#prizeTerms').hidden = !$('#prizeTerms').textContent;
  } else {
    $('#result-description').textContent = result.reason === 'random_miss' && typeof result.no_prize_text === 'string'
      ? result.no_prize_text : description;
  }
  $('#done').onclick = () => {
    dialog.close();
    if (canReplay) start();
  };
  const shareText = `我在《咚咚有货》拿到 ${game.score} 分，敲中 ${game.hits} 件好物。来试试你能敲多少！`;
  $('#share-score').onclick = async () => {
    const url = new URL('/', location.href).href;
    const shareStatus = $('#share-score-status');
    const shareInput = $('#share-score-text');
    if (navigator.share) {
      try {
        await navigator.share({ title: '咚咚有货', text: shareText, url });
        return;
      } catch (error) {
        if (error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(`${shareText} ${url}`);
      shareStatus.textContent = '成绩与游戏链接已复制。';
    } catch {
      shareInput.value = `${shareText} ${url}`;
      shareInput.hidden = false;
      shareInput.select();
      shareStatus.textContent = '可手动复制下方的成绩与游戏链接。';
    }
  };
  round = null;
  game = null;
  audio.setRoundMusic(0);
  audio.play('settle');
  openDialog('#done');
}

async function settle() {
  $('#hint').textContent = '正在结算，请稍候…';
  try {
    const record = await request('/api/game/finish', { round, elapsed: game.elapsed });
    const result = await request('/api/draw', {}, { 'X-Game-Round': round });
    localStorage.setItem('knock-stock-played', 'yes');
    firstRound = false;
    $('#hint').textContent = '';
    showResult(record, result);
  } catch (error) {
    $('#hint').textContent = '';
    if (error.message === 'no_chances_left') {
      round = null;
      game = null;
      showExhausted();
      return;
    }
    if (['activity_closed', 'round_not_found'].includes(error.message)) {
      round = null;
      game = null;
      dialog.close();
      $('#hint').textContent = error.message === 'activity_closed'
        ? unavailable[error.activityState] ?? '活动当前未开放' : '本局已无法继续结算，请返回场次刷新参与记录。';
      return;
    }
    content.innerHTML = '<h2>结算暂未确认</h2><p>重试会查询本局结果，不会重复扣次数。</p><button class="primary" id="retry">重试结算</button>';
    $('#retry').onclick = async () => {
      if (busy) return;
      audio.unlock();
      busy = true;
      $('#retry').disabled = true;
      $('#retry').textContent = '正在查询结算…';
      await settle();
      busy = false;
      render();
    };
    openDialog('#retry');
  }
}

function clearSelection() {
  selection = null;
  $('#bombActions').hidden = true;
}

function clickHole(index) {
  if (selection) {
    if (selection.index === null) {
      selection.index = index;
      if (neighbors[index].length === 3) selection.neighbors = [...neighbors[index]];
    } else if (neighbors[selection.index].includes(index)) {
      const queue = selection.neighbors;
      if (queue.includes(index)) queue.splice(queue.indexOf(index), 1);
      else if (queue.length < 3) queue.push(index);
    }
    $('#bombHint').textContent = `相邻洞口 ${selection.neighbors.length}/3`;
    $('#bombConfirm').disabled = selection.neighbors.length !== 3;
    render();
    return;
  }
  const id = game?.slots[index]?.id;
  if (!round || game.ended || id === undefined || activeHit === id || hitQueue.some((hit) => hit.id === id)) return;
  if (busy && hitQueue.length >= 3) return;
  swing(board.children[index]);
  const action = { type: 'hit', index, id };
  if (busy) hitQueue.push(action);
  else step(action);
}
$('#bomb').onclick = () => {
  audio.unlock();
  hitQueue.length = 0;
  selection = { index: null, neighbors: [] };
  $('#bombActions').hidden = false;
  $('#bombHint').textContent = '先选择目标洞口';
  $('#bombConfirm').disabled = true;
  render();
};
$('#bombCancel').onclick = () => { clearSelection(); render(); };
$('#bombConfirm').onclick = () => {
  if (busy) return;
  const { index, neighbors: selected } = selection;
  clearSelection();
  step({ type: 'bomb', index, selected });
};
$('#clear').onclick = () => { audio.unlock(); step({ type: 'clear' }); };
$('#start').onclick = start;
$('#tutorial-entry').onclick = showTutorial;
$('#modes').onclick = (event) => {
  const button = event.target.closest('button');
  if (button && !round) { mode = button.dataset.mode; render(); }
};
$('.close').onclick = () => dialog.close();
$('#resume-settlement').onclick = async () => {
  if (!round || !game?.ended || busy) return;
  busy = true;
  render();
  await settle();
  busy = false;
  render();
};
function showActivityCopy(rules) {
  showTheme(rules);
  const title = rules.copy?.title ?? '咚咚有货';
  $('#activity-title').textContent = document.title = title;
}

async function openRules(guideToPractice = false) {
  try {
    const rules = await request('/api/rules');
    if (dialog.open || round || busy) return;
    const percent = (value) => probabilityFormat.format(value);
    const tiers = rules.tiers.map((tier) => {
      const li = document.createElement('li');
      const stock = tier.remaining > 0 ? `剩余 ${tier.remaining}/${tier.stock_total}` : `已售罄 · 0/${tier.stock_total}`;
      const name = document.createElement('strong');
      name.textContent = tier.name ?? tier.prize_id;
      const details = document.createElement('small');
      details.textContent = `基准 ${percent(tier.probability)} · ${stock}`;
      li.append(name, details);
      return li;
    });
    showActivityCopy(rules);
    content.innerHTML = `<div class="player-rules">
      <div class="rule-actions"><button type="button" id="skip-rules">跳过</button><button type="button" id="exit-rules">退出</button></div>
      <h2 id="dialogTitle">寻货规则</h2>
      <nav class="rule-tabs" aria-label="规则章节">
        <button type="button" aria-pressed="true">包裹与分数</button>
        <button type="button" aria-pressed="false">场次与道具</button>
        <button type="button" aria-pressed="false">奖池与次数</button>
      </nav>
      <section class="rule-chapter">
        <div class="rule-lead"><strong>先敲金框，避开扁盒</strong><p id="rule-subtitle"></p></div>
        <ul class="parcel-key" aria-label="五种包裹">
          <li class="key-gold"><img src="${art}goal.svg" alt=""><strong>金框</strong><small>固定 +3</small></li>
          <li><img src="${art}bulging.svg" alt=""><strong>鼓箱</strong><small>多为 +2</small></li>
          <li><img src="${art}plain.svg" alt=""><strong>素面</strong><small>通常 +1</small></li>
          <li class="key-risk"><img src="${art}flat.svg" alt=""><strong>扁盒</strong><small>固定 −1</small></li>
          <li class="key-risk"><img src="${art}cracked.svg" alt=""><strong>裂口</strong><small>可能破损</small></li>
        </ul>
        <p class="rule-note"><strong>连击 3／6／9 次</strong> · 分别 ×1.1／×1.2／×1.3 · 100 分封顶</p>
      </section>
      <section class="rule-chapter" hidden>
        <ul class="rule-grid">
          <li><strong>限时场</strong><small>首局 30 秒，之后 60 秒</small></li>
          <li><strong>经典场</strong><small>开局有 3 次机会</small></li>
          <li><strong>无限场</strong><small>单局 50 分解锁</small></li>
        </ul>
        <div class="rule-grid tools-key">
          <p>${icon('glove')} <strong>手套</strong><small>抵挡一次破损惩罚</small></p>
          <p>${icon('bomb')} <strong>炸弹包</strong><small>选中心洞和三个相邻洞</small></p>
        </div>
        <p class="rule-note">手套和炸弹包每局各 1 个。无限场蓄满能量可清场。</p>
      </section>
      <section class="rule-chapter" id="reward-rules" hidden>
        <div class="rule-lead"><strong>结算消耗 1 次参与机会</strong><p id="activity-rules" hidden></p></div>
        <ul class="rules-data" aria-label="奖品、概率与库存"></ul>
      </section>
    </div>`;
    const rewardRules = $('#reward-rules');
    $('#rule-subtitle').textContent = rules.copy?.subtitle ?? '敲一下冒头的地鼠，敲中包裹得分。';
    $('#activity-rules').textContent = rules.copy?.rules ?? '';
    $('#activity-rules').hidden = !rules.copy?.rules;
    rewardRules.querySelector('ul').append(...tiers);
    const participation = document.createElement('p');
    participation.className = 'rule-note';
    const cycle = rules.reset_period === 'daily' ? '每天' : '整场';
    const wins = rules.per_user_wins === null ? '不限中奖次数' : '整场最多中奖 ' + rules.per_user_wins + ' 次';
    participation.textContent = '每人' + cycle + ' ' + rules.per_user_draws + ' 次基础机会，' + wins + '。';
    rewardRules.querySelector('ul').before(participation);
    const note = document.createElement('p');
    note.textContent = `随机未中奖 ${percent(rules.misses)}。抽中的档位售罄后返回无奖，其他档概率保持原值。分享不改变概率。`;
    rewardRules.append(note);
    const coins = document.createElement('p');
    coins.textContent = '完成有效对局获得 1 枚包裹币，每满 20 分再加 1 枚。包裹币按游戏成绩结算，独立于抽奖结果。';
    rewardRules.append(coins);
    if (rules.bands.length) {
      const list = document.createElement('ul');
      const labels = ['0–19','20–39','40–59','60–79','80–100'];
      const baseT2 = rules.tiers.find((tier) => tier.prize_id === 'T2').probability;
      const baseT5 = rules.tiers.find((tier) => tier.prize_id === 'T5').probability;
      rules.bands.forEach(([, t2, t5], index) => {
        const li = document.createElement('li');
        const nextT2 = baseT2 + (t2 - 7) / 100;
        const nextT5 = baseT5 + (t5 - 37) / 100;
        li.textContent = `${labels[index]} 分 · T2 ${percent(nextT2 < 0 || nextT5 < 0 ? baseT2 : nextT2)} · T5 ${percent(nextT2 < 0 || nextT5 < 0 ? baseT5 : nextT5)}`;
        list.append(li);
      });
      const heading = document.createElement('p');
      heading.textContent = '体验分层仅调整 T2 和 T5。无有效分数按基准。';
      const scoreDetails = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = '查看分数档位与概率';
      scoreDetails.append(summary, heading, list);
      rewardRules.append(scoreDetails);
    }
    const tabs = [...content.querySelectorAll('.rule-tabs button')];
    const chapters = [...content.querySelectorAll('.rule-chapter')];
    tabs.forEach((tab, selected) => {
      tab.onclick = () => {
        tabs.forEach((button, index) => button.setAttribute('aria-pressed', String(index === selected)));
        chapters.forEach((chapter, index) => { chapter.hidden = index !== selected; });
      };
    });
    function finishRules() {
      dialog.oncancel = null;
      if (guideToPractice) showTutorial();
      else {
        dialog.close();
        $('#start').focus();
      }
    }
    $('#skip-rules').onclick = finishRules;
    $('#exit-rules').onclick = finishRules;
    if (guideToPractice) {
      dialog.oncancel = event => {
        event.preventDefault();
        finishRules();
      };
      const next = document.createElement('button');
      next.type = 'button';
      next.className = 'primary';
      next.textContent = '去试玩';
      next.onclick = finishRules;
      content.querySelector('.player-rules').append(next);
    }
    if (!dialog.open) dialog.showModal();
  } catch { $('#hint').textContent = '暂时无法读取规则，请重试'; }
}
$('#rulesBtn').onclick = () => void openRules();
$('#exit-game').onclick = () => {
  if (!round || busy || game.ended || dialog.open) return;
  clearTimeout(timer);
  hitQueue.length = 0;
  content.innerHTML = '<h2>退出本局？</h2><p>本局成绩将不计入结算，参与次数保留。</p><button type="button" class="primary" id="confirm-exit">退出本局</button> <button type="button" id="resume-play">继续游戏</button><p id="exit-status" role="status"></p>';
  dialog.addEventListener('close', () => {
    content.querySelector('#confirm-exit')?.remove();
    scheduleView();
  }, { once: true });
  $('#resume-play').onclick = () => dialog.close();
  $('#confirm-exit').onclick = async (event) => {
    event.currentTarget.disabled = true;
    const leavingRound = round;
    busy = true;
    try {
      await request('/api/game/quit', { round: leavingRound });
      round = game = null;
      clearSelection();
      effects.replaceChildren();
      $('#hint').textContent = '已退出本局';
      dialog.close();
    } catch {
      if (dialog.open) {
        $('#exit-status').textContent = '暂时无法退出，请重试。';
        $('#confirm-exit').disabled = false;
      }
    } finally {
      busy = false;
      render();
      if (round && !dialog.open) scheduleView();
      if (!round) void syncPlayer();
    }
  };
  openDialog('#resume-play');
};
void openRules(true);
void syncPlayer();
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void syncPlayer();
});
render();
