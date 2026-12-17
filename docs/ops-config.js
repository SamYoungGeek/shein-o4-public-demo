const randomUUID = () => crypto.randomUUID();



export const sites = Object.fromEntries("region,name_zh,currency,main_locale,locales,default_timezone,multi_timezone,aliases\r\nAE,阿联酋站,AED,ar,ar|en,Asia/Dubai,false,\r\nAU,澳大利亚站,AUD,en,en,Australia/Sydney,true,\r\nBR,巴西站,BRL,pt,pt,America/Sao_Paulo,true,\r\nCA,加拿大站,CAD,en,en|fr,America/Toronto,true,\r\nDE,德国站,EUR,de,de,Europe/Berlin,false,\r\nES,西班牙站,EUR,es,es,Europe/Madrid,true,\r\nFR,法国站,EUR,fr,fr,Europe/Paris,false,\r\nGB,英国站,GBP,en,en,Europe/London,false,UK\r\nID,印度尼西亚站,IDR,id,id,Asia/Jakarta,true,\r\nIE,爱尔兰站,EUR,en,en,Europe/Dublin,false,\r\nIN,印度站,INR,hi,hi|en,Asia/Kolkata,false,\r\nIT,意大利站,EUR,it,it,Europe/Rome,false,\r\nJP,日本站,JPY,ja,ja,Asia/Tokyo,false,\r\nKR,韩国站,KRW,ko,ko,Asia/Seoul,false,\r\nMENA,中东与北非站（跨国站点）,USD,ar,ar|en|fr,Asia/Riyadh,true,\r\nMX,墨西哥站,MXN,es,es,America/Mexico_City,true,\r\nNL,荷兰站,EUR,nl,nl,Europe/Amsterdam,false,\r\nPL,波兰站,PLN,pl,pl,Europe/Warsaw,false,\r\nSA,沙特阿拉伯站,SAR,ar,ar|en,Asia/Riyadh,false,KSA\r\nSE,瑞典站,SEK,sv,sv,Europe/Stockholm,false,\r\nSG,新加坡站,SGD,en,en,Asia/Singapore,false,\r\nTH,泰国站,THB,th,th,Asia/Bangkok,false,\r\nUS,美国站,USD,en,en,America/New_York,true,\r\n"
  .trim().split(/\r?\n/).slice(1).map((row) => {
    const [code, name, currency, locale, locales, timezone, , alias] = row.split(',');
    return [code, { name, currency, locale, locales: locales.split('|'), timezone, alias }];
  }));
const languages = { '英语':'en', '阿拉伯语':'ar', '日语':'ja', '葡萄牙语':'pt', '西班牙语':'es', '法语':'fr', '德语':'de' };
const namedCurrencies = { 美元:'USD', 澳元:'AUD', 新加坡元:'SGD', 加拿大元:'CAD', 巴西雷亚尔:'BRL',
  墨西哥比索:'MXN', 比索:'MXN', 沙特里亚尔:'SAR', 英镑:'GBP', 日元:'JPY', 欧元:'EUR' };
const games = { '咚咚有货':'knock_stock', '转盘':'wheel', '刮刮卡':'scratch', '签到':'checkin', '拼团':'group_buy', '导购测试':'quiz', '盲盒':'mystery_box', '倒数日历':'calendar', '助力':'assist' };
export const gameLabels = Object.fromEntries(Object.entries(games).map(([label, id]) => [id, label]));
const rewardTypes = ['coupon', 'free_shipping', 'points', 'gift', 'product'];
const pct = (p) => new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 2 }).format(p);

function normalizeNumbers(input) {
  const digits = '零一二三四五六七八九';
  return input.replace(/[零一二三四五六七八九十两]+(?=\s*(?:档|次|天|道|个好友|人拼团|份|张|月|日))/g, (value) => {
    value = value.replaceAll('两', '二');
    if (!value.includes('十')) return digits.indexOf(value) < 0 ? value : String(digits.indexOf(value));
    const [tens, units] = value.split('十');
    return String((tens ? digits.indexOf(tens) : 1) * 10 + (units ? digits.indexOf(units) : 0));
  });
}

function zoned(local, timezone) {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, timeZoneName: 'longOffset' });
  const wall = Date.parse(local + 'Z');
  let guess = wall;
  for (let pass = 0; pass < 3; pass++) {
    const offset = format.formatToParts(guess).find((part) => part.type === 'timeZoneName').value.slice(3) || '+00:00';
    const proposed = Date.parse(local + offset);
    if (proposed === guess) return local + offset;
    guess = proposed;
  }
  throw new Error('所选当地时间不存在，请明确时间');
}

function dateWindow(text, timezone, previous) {
  const dates = [...text.matchAll(/(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日/g)];
  if (dates.length && dates.length !== 2) throw new Error('请同时写明活动开始和结束日期');
  if (dates.length === 2) {
    const local = ([, year, month, day], time) => {
      const date = (year || '2026') + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0');
      if (new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw new Error('活动日期无效');
      return zoned(date + 'T' + time, timezone);
    };
    return { start: local(dates[0], '00:00:00'), end: local(dates[1], '23:59:59'), timezone };
  }
  if (previous) return {
    start: zoned(previous.start.slice(0, 19), timezone),
    end: zoned(previous.end.slice(0, 19), timezone), timezone
  };
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const now = Date.now();
  return {
    start: zoned(local.format(now) + 'T00:00:00', timezone),
    end: zoned(local.format(now + 6 * 86400000) + 'T23:59:59', timezone), timezone
  };
}

function eachPrize(text, currency, assumptions) {
  const pattern = /(?:到手价\s*)?(\d+(?:\.\d+)?)\s*(美元|澳元|新加坡元|加拿大元|巴西雷亚尔|墨西哥比索|比索|沙特里亚尔|英镑|日元|欧元|元)?\s*([购券]|(?<=日元)(?=[）)]))|免邮券?|免运费|(?:(\d+)\s*积分|积分\s*(\d+)\s*点?)/g;
  const matches = [...text.matchAll(pattern)].filter((match) => match[3] !== '购' || !text.slice(match.index + match[0].length, match.index + match[0].length + 30).includes('到手价'));
  const probabilities = [...text.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((match) => Number(match[1]) / 100);
  if (probabilities.length && !matches.length) {
    assumptions.push({ path: 'tiers[*].reward', value: '虚构礼品', reason: '需求只给了各档概率' },
      { path: 'tiers[*].stock_total', value: '每档 100', reason: '需求未指定库存' });
    return probabilities.map((probability, index) => ({
      prize_id: 'T' + (index + 1), probability, stock_total: 100, reward: { type: 'gift', value: 1 }
    }));
  }
  if (!matches.length) return [];
  if (probabilities.length !== 0 && probabilities.length !== matches.length) throw new Error('各档概率数量与奖品档位不一致');
  return matches.map((match, index) => {
    const [, amount, currencyName, kind, points, alternatePoints] = match;
    const explicitCurrency = namedCurrencies[currencyName];
    if (explicitCurrency && explicitCurrency !== currency) {
      throw new Error(`第 ${index + 1} 档写明币种 ${explicitCurrency}，目标站点使用 ${currency}，请确认后重试`);
    }
    const after = text.slice(match.index + match[0].length, matches[index + 1]?.index);
    const givenStock = after.match(/(\d+)\s*[份张]/)?.[1];
    const stock = givenStock === undefined ? [100, 500, 1500, 3000][Math.min(index, 3)] : Number(givenStock);
    const probability = probabilities[index] ?? [0.01, 0.07, 0.2, 0.3][Math.min(index, 3)] / Math.max(1, matches.length / 4);
    if (givenStock === undefined) assumptions.push({ path: `tiers[${index}].stock_total`, value: String(stock), reason: '未指定库存' });
    if (!probabilities.length) assumptions.push({ path: `tiers[${index}].probability`, value: String(probability), reason: '未指定档位概率' });
    const reward = amount ? { type: kind === '购' || match[0].startsWith('到手价') ? 'product' : 'coupon', value: Number(amount), currency }
      : points || alternatePoints ? { type: 'points', value: Number(points || alternatePoints) } : { type: 'free_shipping', value: 1 };
    return { prize_id: 'T' + (index + 1), probability, stock_total: stock, reward };
  });
}

export function localDraft(input, base, mode) {
  const prompt = normalizeNumbers(input);
  const destination = mode === 'copy' ? prompt.match(/(?:复制|复用)[^，。；]*?(?:到|给|至)([^，。；]+)/)?.[1] ?? prompt : prompt;
  const matchingSites = Object.entries(sites).filter(([code, site]) =>
    new RegExp('(?:^|[^A-Z])' + code + '(?:$|[^A-Z])').test(destination) ||
    (site.alias && new RegExp('(?:^|[^A-Z])' + site.alias + '(?:$|[^A-Z])').test(destination)) ||
    new RegExp(site.name.split('站')[0] + '(?!元|雷亚尔|比索|里亚尔)').test(destination));
  if (matchingSites.length > 1) throw new Error('一个活动只对应一个站点，请明确要创建或复用到哪个站点');
  if (mode === 'copy' && !matchingSites.length) throw new Error('请明确复制目标站点');
  const region = matchingSites[0]?.[0] || base.region;
  if (!Object.hasOwn(sites, region)) throw new Error('请明确有效的目标站点');
  const site = sites[region];
  const assumptions = [];
  const add = (path, value, reason) => assumptions.push({ path, value: String(value), reason });
  const existing = mode === 'create' ? null : base;
  const mentionedLocales = Object.entries(languages).filter(([label]) => prompt.includes(label)).map(([, code]) => code);
  const locales = mentionedLocales.length ? mentionedLocales : (mode === 'edit' ? existing.locales : site.locales);
  const defaultLocale = mode === 'edit' && !mentionedLocales.length ? existing.default_locale
    : locales.includes(site.locale) ? site.locale : locales[0];
  if (!mentionedLocales.length && mode !== 'edit') add('locales', locales.join(' / '), '使用目标站点常用语言');
  if (mode !== 'edit' || mentionedLocales.length) {
    add('default_locale', defaultLocale, locales.includes(site.locale) ? '优先采用站点主语言' : '采用需求中第一种支持语言');
  }
  const dateInput = prompt.includes('月') && prompt.includes('日');
  const timezone = mode === 'edit' ? base.time_window?.timezone ?? base.timezone ?? site.timezone : site.timezone;
  const timeWindow = mode === 'edit' && !dateInput ? base.time_window
    : dateWindow(prompt, timezone, mode === 'copy' ? base.time_window : null);
  if (!dateInput && mode !== 'edit') add('time_window', timeWindow.start + ' 至 ' + timeWindow.end,
    mode === 'copy' && base.time_window ? '沿用源活动当地钟表时间并转换到目标时区' : '未指定日期，使用站点当地今天起七天');
  if (mode !== 'edit') add('time_window.timezone', timezone, '采用目标站点默认时区');
  if (mode === 'copy') {
    add('tiers[*].reward.currency', site.currency, '货币类奖品使用目标站点币种，面值数字保持不变');
  }
  const resetPeriod = /每天|每日/.test(prompt) ? 'daily' : /整场/.test(prompt) ? 'none' : existing?.reset_period ?? 'none';
  const changeAfter = (text) => text?.match(/(?:改为|调整为|设为)\s*(\d+)\s*次/)?.[1];
  const drawClause = prompt.match(/(?:基础参与(?:机会|次数)?|参与(?:机会|次数)|(?:每人|每位用户)(?:每天|每日|全场)?(?=\s*\d))[^，。；,;]{0,32}/)?.[0];
  const winClause = prompt.match(/(?:中奖(?:上限|次数)|最多(?:中奖|中))[^，。；,;]{0,20}/)?.[0];
  const drawLimit = changeAfter(drawClause) ?? drawClause?.match(/(\d+)\s*次/)?.[1] ??
    prompt.match(/^\s*(?:改为|调整为|设为)\s*(\d+)\s*次[。.]?\s*$/)?.[1];
  const winLimit = changeAfter(winClause) ?? winClause?.match(/(\d+)\s*次/)?.[1];
  const wins = /不限中奖/.test(prompt) ? null : winLimit !== undefined ? Number(winLimit) : existing ? existing.per_user_wins : 1;
  const draws = drawLimit === undefined ? existing?.per_user_draws ?? 3 : Number(drawLimit);
  if (!existing && drawLimit === undefined) add('limits.per_user_draws', draws, '未指定次数，默认 3 次');
  if (!existing && winLimit === undefined && !/不限中奖/.test(prompt)) add('limits.per_user_wins', wins, '未指定中奖上限，默认 1 次');
  if (!existing && !/每天|每日|整场/.test(prompt)) add('limits.reset_period', resetPeriod, '未指定重置周期，按整场累计');
  const gameplay = Object.entries(games).find(([label]) => prompt.includes(label))?.[1] || existing?.gameplay || 'knock_stock';
  let tiers = mode === 'create' ? eachPrize(prompt, site.currency, assumptions) : structuredClone(base.tiers);
  if (!tiers.length) {
    tiers = structuredClone(base.tiers);
    add('tiers[*].reward', '沿用当前活动奖品', '需求未指定奖品');
    add('tiers[*].stock_total', tiers.map((tier) => tier.stock_total).join(' / '), '沿用当前活动库存');
    add('tiers[*].probability', tiers.map((tier) => tier.probability).join(' / '), '沿用当前活动概率');
  }
  if (mode === 'edit') {
    const inventory = prompt.match(/(头奖|一等奖|第\s*\d+\s*档|T\d+)[^，。；]{0,25}?(追加|增加|改为|设为)\s*(\d+)\s*(?:份|张|件)/i);
    const chance = prompt.match(/(头奖|一等奖|第\s*\d+\s*档|T\d+)[^，。；]{0,25}?(?:概率|中奖率)[^，。；\d]{0,8}(\d+(?:\.\d+)?)\s*%/i);
    for (const change of [inventory, chance].filter(Boolean)) {
      const pos = Number(change[1].match(/\d+/)?.[0] ?? 1) - 1;
      if (!tiers[pos]) throw new Error('找不到要修改的奖品档位');
      if (change === inventory) tiers[pos].stock_total = (/追加|增加/.test(change[2]) ? tiers[pos].stock_total : 0) + Number(change[3]);
      else tiers[pos].probability = Number(change[2]) / 100;
    }
    if (!inventory && !chance && drawLimit === undefined && winLimit === undefined && !/不限中奖/.test(prompt) && !dateInput) {
      throw new Error('未识别修改值，请写明参与次数、中奖上限、活动日期，或指定档位的库存／概率');
    }
  }
  tiers = tiers.map((tier) => {
    if (!tier.reward?.currency || tier.reward.currency === site.currency) return tier;
    const { name, i18n, ...rest } = tier;
    return { ...rest, reward: { ...rest.reward, currency: site.currency } };
  });
  const rules = { ...(existing?.gameplay_rules ?? {}) };
  for (const [key, regex] of Object.entries({
    group_size: /(\d+)\s*人拼团/, checkin_days_required: /签到\s*(\d+)\s*天/,
    invite_required: /(\d+)\s*个好友/, quiz_questions: /(\d+)\s*道/,
    leader_bonus_draws: /团长多\s*(\d+)\s*次/, share_bonus_draws: /分享[^，。；\d]*?(\d+)\s*次/
  })) {
    const match = prompt.match(regex);
    if (match) rules[key] = Number(match[1]);
  }
  return {
    ...(mode === 'edit' ? base : {}),
    activity_id: mode === 'edit' ? base.activity_id : region.toLowerCase() + '-' + randomUUID().slice(0, 8),
    source_prompt: input, gameplay, region, locales, default_locale: defaultLocale,
    time_window: timeWindow, reset_period: resetPeriod, per_user_draws: draws, per_user_wins: wins,
    tiers, gameplay_rules: rules, assumptions
  };
}

export function rewardLabel(tier) {
  const reward = tier.reward;
  if (tier.name) return tier.name;
  if (!reward) return tier.prize_id;
  if (reward.type === 'coupon') return `${reward.currency} ${reward.value} 优惠券${reward.min_spend ? '（满 ' + reward.min_spend + ' 可用）' : ''}`;
  if (reward.type === 'product') return `${reward.currency} ${reward.value} 指定商品优惠购`;
  if (reward.type === 'points') return `${reward.value} 积分`;
  return reward.type === 'free_shipping' ? '免运费' : '虚构礼品';
}

export function inspectConfig(config) {
  const issues = [];
  const site = Object.hasOwn(sites, config.region) ? sites[config.region] : null;
  if (!site) issues.push('缺少有效站点');
  if (!Object.hasOwn(gameLabels, config.gameplay)) issues.push('请选择有效玩法');
  if (!Array.isArray(config.locales) || !config.locales.length || !config.locales.includes(config.default_locale) ||
      config.locales.some((locale) => typeof locale !== 'string' || !/^[a-z]{2}(?:-[A-Za-z0-9]{2,8})*$/.test(locale))) issues.push('默认语言必须属于有效的支持语言');
  if (!['daily', 'none'].includes(config.reset_period)) issues.push('参与周期无效');
  if (!Number.isSafeInteger(config.per_user_draws) || config.per_user_draws < 1) issues.push('参与次数必须是正整数');
  if (config.per_user_wins !== null && (!Number.isSafeInteger(config.per_user_wins) || config.per_user_wins < 0)) issues.push('中奖上限必须为非负整数或不限');
  const window = config.time_window;
  if (window) {
    try {
      if (!window.timezone || !(Date.parse(window.start) < Date.parse(window.end)) ||
          [window.start, window.end].some((value) => !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:[+-]\d\d:\d\d|Z)$/.test(value) ||
            Date.parse(zoned(value.slice(0, 19), window.timezone)) !== Date.parse(value))) {
        issues.push('活动结束时间须晚于开始，且时间偏移须对应站点时区');
      }
    } catch { issues.push('活动时间或时区无效'); }
  }
  if (!Array.isArray(config.tiers) || !config.tiers.length) return [...issues, '至少需要一个奖品档位'];
  const ids = new Set();
  let sum = 0;
  for (const [index, tier] of config.tiers.entries()) {
    const label = '第 ' + (index + 1) + ' 档';
    if (!tier || typeof tier !== 'object') { issues.push(label + '格式无效'); continue; }
    if (typeof tier.prize_id !== 'string' || !tier.prize_id.trim() || ids.has(tier.prize_id)) issues.push(label + '奖品 ID 缺失或重复');
    ids.add(tier.prize_id);
    if (!Number.isFinite(tier.probability) || tier.probability < 0 || tier.probability > 1) issues.push(label + '概率必须在 0%–100%');
    else sum += tier.probability;
    if (!Number.isSafeInteger(tier.stock_total) || tier.stock_total < 0) issues.push(label + '库存必须是非负整数');
    if (!rewardTypes.includes(tier.reward?.type) || !Number.isFinite(tier.reward?.value) || tier.reward.value < 0) issues.push(label + '奖品权益不完整');
    else if (['coupon', 'product'].includes(tier.reward.type) && tier.reward.currency !== site?.currency) issues.push(label + '币种与站点不一致');
    if (tier.reward?.min_spend !== undefined && (!Number.isFinite(tier.reward.min_spend) || tier.reward.min_spend < 0)) {
      issues.push(label + '用券门槛必须是非负金额');
    }
  }
  if (sum > 1 + 1e-12) issues.push('档位概率合计为 ' + pct(sum) + '，不能超过 100%');
  return issues;
}

export function summary(config) {
  const probability = config.tiers.reduce((total, tier) => total + tier.probability, 0);
  const where = sites[config.region]?.name ?? config.region;
  const time = config.time_window ? `${config.time_window.start} 至 ${config.time_window.end}（${config.time_window.timezone}）` : '不限活动时间';
  const prizes = config.tiers.map((tier) => `${rewardLabel(tier)}，基准概率 ${pct(tier.probability)}，总库存 ${tier.stock_total} 份`);
  const rules = config.gameplay_rules ?? {};
  const participationRules = [
    rules.checkin_days_required && `连续签到 ${rules.checkin_days_required} 天`,
    rules.group_size && `${rules.group_size} 人成团`,
    rules.leader_bonus_draws && `团长加 ${rules.leader_bonus_draws} 次`,
    rules.quiz_questions && `完成 ${rules.quiz_questions} 道题`,
    rules.invite_required && `${rules.invite_required} 位好友助力`,
    rules.share_bonus_draws && `分享加 ${rules.share_bonus_draws} 次`
  ].filter(Boolean);
  return [
    `${where} · ${gameLabels[config.gameplay] ?? config.gameplay} · ${time}。支持 ${config.locales.join(' / ')}，默认 ${config.default_locale}。`,
    `每人${config.reset_period === 'daily' ? '每天' : '整场'} ${config.per_user_draws} 次基础机会，${config.per_user_wins === null ? '不限中奖次数' : '整场最多中奖 ' + config.per_user_wins + ' 次'}。`,
    ...(config.reset_period === 'daily' ? [`参与次数按 ${config.time_window?.timezone ?? config.timezone ?? 'Asia/Shanghai'} 当地零点刷新。`] : []),
    ...(participationRules.length ? [`配置的玩法参数 · ${participationRules.join('、')}。`] : []), ...prizes,
    `基准未中奖概率 ${pct(Math.max(0, 1 - probability))}。抽中已售罄档位时返回无奖，其他档位概率保持原值。`
  ];
}

export function differences(before, after, field = '') {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (before && after && typeof before === 'object' && typeof after === 'object' && !Array.isArray(before) && !Array.isArray(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) =>
      ['source_prompt', 'assumptions'].includes(key) && !field ? [] : differences(before[key], after[key], field ? field + '.' + key : key));
  }
  if (Array.isArray(before) && Array.isArray(after) && field === 'tiers') {
    return Array.from({ length: Math.max(before.length, after.length) }, (_, index) =>
      differences(before[index], after[index], field + '[' + index + ']')).flat();
  }
  return [{ path: field, before: before ?? null, after: after ?? null }];
}

export function opsDefaults(demo) {
  const rewards = [
    { type: 'gift', value: 1 },
    { type: 'coupon', value: 40, currency: 'USD', min_spend: 199 },
    { type: 'free_shipping', value: 1 },
    { type: 'points', value: 100 },
    { type: 'coupon', value: 5, currency: 'USD', min_spend: 49 }
  ];
  return {
    ...demo, region: 'US', gameplay: 'knock_stock', locales: ['en'], default_locale: 'en', assumptions: [], gameplay_rules: {},
    timezone: 'Asia/Shanghai', tiers: demo.tiers.map((tier, index) => ({ ...tier, reward: rewards[index] }))
  };
}
