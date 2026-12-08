// The editor replays the same transitions used for a basket collision and a missed drop.
export function advanceCatch(state, outcome, config) {
  if (state.ended) return state;
  const score = state.score + Number(outcome === 'catch');
  const missed = state.missed + Number(outcome === 'miss');
  return {score, missed, ended: missed >= config.missLimit};
}

export function replayCatch(config) {
  const initial = {score: 0, missed: 0, ended: false};
  const checks = [];
  function check(label, expected, actual) {
    checks.push({label, expected, actual, passed: expected === actual});
  }
  let state = initial;
  for (let i = 1; i < config.missLimit; i++) state = advanceCatch(state, 'miss', config);
  check('漏接 ' + (config.missLimit - 1) + ' 次', '可继续', state.ended ? '结束' : '可继续');
  state = advanceCatch(state, 'miss', config);
  check('第 ' + config.missLimit + ' 次漏接', '结束', state.ended ? '结束' : '可继续');
  check('接到' + config.itemName, '得分 1', '得分 ' + advanceCatch(initial, 'catch', config).score);
  return checks;
}
