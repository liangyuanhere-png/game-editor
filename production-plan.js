import {PLATFORMS} from './platforms.js';

export function deliveryAdapter(project, id) {
  const adapter = PLATFORMS[id]?.adapter;
  if (project.adapters?.[id] === 'plan') return null;
  if (project.brief?.loop === 'free' && adapter !== 'web') return null;
  return adapter || null;
}

export function productionPlan(project) {
  return project.targets.filter(id => Object.hasOwn(PLATFORMS, id)).map(id => {
    const platform = PLATFORMS[id];
    const planned = project.adapters?.[id] === 'plan';
    const web = platform.adapter === 'web' && !planned;
    const capability = web ? '可构建 HTML5 ZIP'
      : planned ? '仅保留在发布计划' : '保留在计划，需为本玩法接入适配器';
    const platformTest = platform.adapter === 'web'
      ? '在目标页面用键盘和触屏完成核心循环，检查反馈和结束条件。'
      : id === 'roblox' ? '适配后在 Studio 和目标设备验证输入、规则与结算。' : platform.test;
    return {
      id, name:platform.name, exporter:web ? 'HTML5 ZIP' : null, capability,
      language:planned ? null : project.adapters?.[id] || platform.language,
      inputs:platform.inputs, acceptance:project.brief?.platformAcceptance?.[id]?.trim() || platformTest
    };
  });
}
