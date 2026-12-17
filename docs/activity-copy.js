export const copyChoices = {
  title: ['咚咚有货', '森林寻货', '周年寻货', '年终寻货', '节日寻货', '周末寻货'],
  subtitle: ['听见咚咚声，包裹就来了。', '看看哪只地鼠带来了好物。', '看准包裹，再敲一下。', '挑个场次，开始寻货。'],
  rules: ['先看包裹外形，再点击敲开。正式局结束后结算成绩与抽奖结果。',
    '看外形选包裹，用时间环判断先敲哪只。正式局结束后查看成绩和抽奖结果。',
    '可先免费练习。正式局结束后结算成绩，奖项与次数以活动规则为准。'],
  no_prize: ['你的成绩和本局所得可在下方查看。', '这局的分数和已获得的包裹币仍可查看。',
    '可以返回场次，查看是否还有参与机会。']
};

export const copyLabels = { title: '标题', subtitle: '副标题', rules: '规则说明', no_prize: '未中奖提示' };

const promises = /必中|必得|100(?:\.0+)?%|保底|人人(?:都)?有|保证中奖|guaranteed|everyonewins/i;
const rewardSentence = /^ 奖池包含((?:「[^「」\r\n]+」)(?:、「[^「」\r\n]+」)*)。$/u;

export function copyProblems(copy, prizeNames) {
  if (!copy || typeof copy !== 'object' || Array.isArray(copy)) return ['请生成标题、副标题、规则说明和未中奖提示'];
  const issues = [];
  if (Object.keys(copy).some((key) => !Object.hasOwn(copyLabels, key))) issues.push('发现多余的活动文案字段');
  for (const [key, choices] of Object.entries(copyChoices)) {
    const label = copyLabels[key];
    const value = copy[key];
    if (typeof value !== 'string' || !value.trim() || value.length > 220) {
      issues.push(`${label}缺失或超过 220 字`);
      continue;
    }
    const promise = value.normalize('NFKC').replace(/[\s\p{Cf}]/gu, '').match(promises);
    if (promise) {
      issues.push(`${label}含保证中奖表述「${promise[0]}」`);
      continue;
    }
    if (choices.includes(value)) continue;
    const intro = key === 'rules' && choices.find((text) => value.startsWith(text));
    const rewards = intro && value.slice(intro.length).match(rewardSentence);
    if (!rewards) {
      issues.push(`${label}包含未审核措辞或奖品、金额声明。奖品只能写在规则说明里，并引用配置中的完整奖品名`);
      continue;
    }
    for (const [, name] of rewards[1].matchAll(/「([^」]+)」/gu)) {
      if (!prizeNames.includes(name)) issues.push(`${label}引用的「${name}」与配置中的奖品名称或金额不一致`);
    }
  }
  return issues;
}
