import { randomUUID, timingSafeEqual } from 'node:crypto';
import { differences, inspectConfig, localDraft, rewardLabel, sites, summary } from './ops-config.mjs';
import { copyChoices, copyProblems } from './activity-copy.mjs';
import { themes } from './themes.js';

const opsToken = process.env.O4_OPS_TOKEN;
const modelUrl = process.env.O4_MODEL_URL;
const modelName = process.env.O4_MODEL_NAME;
const modelKey = process.env.O4_MODEL_KEY;
const rewardFields = ['type', 'value', 'currency', 'min_spend'];
const sameReward = (left, right) => rewardFields.every((key) => left?.[key] === right?.[key]);

function canOperate(token) {
  if (!opsToken) return true; // This server binds to loopback.
  const supplied = Buffer.from(token ?? '');
  const expected = Buffer.from(opsToken);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function generate(prompt, source, mode) {
  if (!modelUrl || !modelName) {
    return { config: localDraft(prompt, source, mode), generator: '本地规则解析' };
  }
  const response = await fetch(modelUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(modelKey ? { Authorization: 'Bearer ' + modelKey } : {}) },
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify({
      model: modelName, response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: [
          'Generate a Chinese-language activity configuration as a single JSON object, using the fields and types of the example source plus copy.',
          'For edit, retain fields not requested. For copy, preserve play mechanics and use the target currency, time zone, locales and default locale.',
          'Use the provided site table. A time window must include IANA timezone and matching RFC 3339 offsets. Use 2026 if a year is unspecified.',
          'For a new activity with unspecified dates use today through six days later in the site timezone. Explain defaults in assumptions with path/value/reason.',
          'Preserve explicitly requested probabilities even if invalid so program validation can surface the error.',
          'Always regenerate copy with exactly four Chinese strings: title, subtitle, rules, no_prize.',
          'Choose each line verbatim from the approved options in copy_choices. Pick the lines that best match the activity request.',
          'Optionally append to rules a space and the sentence 奖池包含「奖品名」、「奖品名」。 Use only exact display labels from the final prize configuration. Omit the optional sentence if unsure.',
          'Never promise winnings or use 必中、必得、100%、保底、人人有. Never invent or modify a prize, currency, threshold or amount in the copy. Never mention a specific prize in no_prize.',
          'Use generic fictional rewards. If the request has multiple sites or is unclear, return {"clarification":"question in Chinese"}.'
        ].join(' ') },
        { role: 'user', content: JSON.stringify({ prompt, mode, source, sites, copy_choices: copyChoices, today: new Date().toISOString().slice(0, 10) }) }
      ]
    })
  });
  if (!response.ok) throw new Error('模型服务返回 HTTP ' + response.status + '，请核对模型配置后重试');
  const payload = await response.json();
  const config = JSON.parse(payload.choices?.[0]?.message?.content ?? 'null');
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('模型未返回有效配置');
  if (typeof config.clarification === 'string') throw new Error(config.clarification);
  if (Array.isArray(config.tiers)) {
    config.tiers = config.tiers.map((tier) => {
      if (!tier || typeof tier !== 'object') return tier;
      const { name, ...item } = tier;
      const previous = source.tiers.find((entry) => entry.prize_id === item.prize_id);
      return previous?.name && sameReward(previous.reward, item.reward) ? { ...item, name: previous.name } : item;
    });
  }
  return {
    config: {
      ...config, source_prompt: prompt,
      activity_id: mode === 'edit' ? source.activity_id : 'activity-' + randomUUID().slice(0, 8)
    },
    generator: '模型 · ' + modelName, aiCopy: true
  };
}

export function createOps(runtime) {
  const activities = new Map();
  const drafts = new Map();
  const version = (config, reason) => ({ id: randomUUID(), at: new Date().toISOString(), config, reason });

  function reset(config) {
    activities.clear();
    drafts.clear();
    activities.set(config.activity_id, [version(config, '初始配置')]);
  }

  function latest(id) { return activities.get(id)?.at(-1); }

  function review(previous, config, action, aiCopy) {
    const issues = inspectConfig(config);
    if (aiCopy || config.copy !== undefined) {
      const names = issues.length ? [] : config.tiers.map(rewardLabel);
      issues.push(...copyProblems(config.copy, names));
    }
    if (!config.time_window && ['create', 'copy'].includes(action)) issues.push('请填写活动时间');
    if (!Array.isArray(config.assumptions) || config.assumptions.some((entry) =>
      !entry || ['path', 'value', 'reason'].some((key) => typeof entry[key] !== 'string'))) issues.push('补全声明的格式无效');
    if (action === 'edit' && JSON.stringify(previous.config.tiers.map((tier) => tier.prize_id)) !==
        JSON.stringify(config.tiers?.map?.((tier) => tier?.prize_id))) issues.push('修改必须保留原档位 ID 和顺序');
    if (action === 'edit' && config.region !== previous.config.region) issues.push('切换站点请使用跨站复制');
    if (action === 'copy' && config.region === previous.config.region) issues.push('请选择不同的目标站点');
    if (['edit', 'rollback'].includes(action)) {
      const stats = runtime.snapshot(config.activity_id).stats;
      for (const tier of stats.tiers) {
        const next = config.tiers?.find?.((entry) => entry?.prize_id === tier.prize_id);
        const previousTier = previous.config.tiers.find((entry) => entry.prize_id === tier.prize_id);
        if (tier.issued && (!next || next.stock_total < tier.issued)) {
          issues.push(`${tier.prize_id} 已发放 ${tier.issued} 份，总库存不得低于此数量`);
        }
        if (tier.issued && next && previousTier && (!sameReward(previousTier.reward, next.reward) ||
            rewardLabel(previousTier) !== rewardLabel(next))) {
          issues.push(`${tier.prize_id} 已发放奖品，须沿用原奖品权益`);
        }
      }
      if (stats.total_draws && (previous.config.reset_period !== config.reset_period ||
          (previous.config.time_window?.timezone ?? previous.config.timezone) !== (config.time_window?.timezone ?? config.timezone))) {
        issues.push('已有参与记录的活动须沿用参与周期与时区');
      }
    }
    return [...new Set(issues)];
  }

  return {
    reset,
    async handle(path, method, data, token) {
      if (!canOperate(token)) return [401, { error: '请输入正确的运营访问令牌' }];
      if (method === 'GET' && path === '/api/ops') {
        return [200, {
          active: runtime.active(), generator: modelUrl && modelName ? '模型 · ' + modelName : '本地规则解析',
          activities: [...activities].map(([id, versions]) => {
            const { config } = versions.at(-1);
            return { id, region: config.region, gameplay: config.gameplay, summary: Array.isArray(config.locales) ? summary(config) : [], versions: [...versions].reverse() };
          })
        }];
      }
      if (method !== 'POST' || !data || typeof data !== 'object') return [400, { error: '请求格式无效' }];
      const selected = latest(data.activity);
      const invalid = (error, status = 400) => [status, { error }];
      if (!selected) return invalid('活动不存在，请刷新列表', 404);
      if (path === '/api/ops/activate') {
        runtime.activate(data.activity);
        return [200, { active: data.activity }];
      }
      if (path === '/api/ops/snapshot') {
        const userId = typeof data.user_id === 'string' ? data.user_id.trim().slice(0, 128) : '';
        return [200, { activity: data.activity, version: selected.id, taken_at: new Date().toISOString(),
          ...runtime.snapshot(data.activity, userId) }];
      }
      if (path === '/api/ops/preview') {
        let generated;
        let action = data.action;
        if (data.theme !== undefined && !Object.hasOwn(themes, data.theme)) return invalid('请选择有效场景');
        if (data.ruleCopy !== undefined && !copyChoices.rules.includes(data.ruleCopy)) return invalid('请选择已审核的规则文案');
        if (action === 'presentation') {
          action = 'edit';
          generated = { config: { ...selected.config }, generator: '运营展示设置' };
        } else if (action === 'rollback') {
          const target = activities.get(data.activity).find((entry) => entry.id === data.version);
          if (!target || target.id === selected.id) return invalid('请选择一个历史版本');
          generated = { config: target.config, generator: '历史版本', rollbackVersion: target.at };
        } else {
          const prompt = typeof data.prompt === 'string' ? data.prompt.trim() : '';
          if (!['create', 'edit', 'copy'].includes(action) || !prompt || prompt.length > 1500) return invalid('请输入 1–1500 字的一句话需求');
          try { generated = await generate(prompt, selected.config, action); }
          catch (error) { return invalid(error.message, 422); }
          if (latest(data.activity)?.id !== selected.id) return invalid('生成期间配置版本已变化，请重新预览', 409);
        }
        const config = generated.config;
        if (action !== 'rollback') {
          const theme = data.theme ?? selected.config.theme;
          if (theme) config.theme = theme;
          else delete config.theme;
          if (data.ruleCopy) {
            config.copy = {
              ...Object.fromEntries(Object.entries(copyChoices).map(([field, choices]) => [field, choices[0]])),
              ...config.copy,
              rules: data.ruleCopy
            };
          }
        }
        const issues = review(selected, config, action, generated.aiCopy);
        const changes = differences(action === 'create' ? null : selected.config, config);
        if (action === 'edit' && !changes.length) issues.push('所填调整与当前配置相同');
        const details = { ...generated, action, issues, changes, summary: issues.length ? [] : summary(config) };
        if (issues.length) return [200, details];
        const draftId = randomUUID();
        for (const [id, draft] of drafts) {
          if (Date.now() - draft.created > 900000 || drafts.size >= 50) drafts.delete(id);
        }
        drafts.set(draftId, { details, base: selected.id, activity: data.activity, created: Date.now() });
        return [200, { ...details, draftId }];
      }
      if (path === '/api/ops/publish') {
        const draft = drafts.get(data.draftId);
        if (!draft || draft.activity !== data.activity || Date.now() - draft.created > 900000) return invalid('草稿已失效，请重新预览', 409);
        if (draft.base !== selected.id) return invalid('配置版本已变化，请重新预览', 409);
        const { config, action, rollbackVersion, aiCopy } = draft.details;
        const issues = review(selected, config, action, aiCopy);
        if (issues.length) return [409, { error: issues.join('。') }];
        const newActivity = ['copy', 'create'].includes(action);
        runtime.publish(config, newActivity);
        const reason = action === 'rollback' ? '回滚到 ' + rollbackVersion : { copy:'跨站复制', edit:'运营修改', create:'运营新建' }[action];
        const published = version(config, reason);
        if (newActivity) activities.set(config.activity_id, [published]);
        else activities.get(data.activity).push(published);
        drafts.delete(data.draftId);
        return [200, { activity: config.activity_id, version: published }];
      }
      return invalid('接口不存在', 404);
    }
  };
}
