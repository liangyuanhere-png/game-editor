export function evaluateUpgrade(balance, price = 100, rule = 'gte') {
  if (![balance, price].every(Number.isSafeInteger) || balance < 0 || price < 1 ||
      !['gte', 'gt'].includes(rule)) throw new Error('余额、价格或判断规则无效');
  const eligible = rule === 'gt' ? balance > price : balance >= price;
  const shortfall = Math.max(0, price - balance);
  return {
    balance, price, eligible, shortfall, afterBalance: eligible ? balance - price : balance,
    level: eligible ? 2 : 1, rate: eligible ? 2 : 1, upgrades: eligible ? 1 : 0,
    feedback: eligible ? '升级成功' : shortfall ? `还差 ${shortfall} 金币` : '当前规则要求余额大于价格',
  };
}
