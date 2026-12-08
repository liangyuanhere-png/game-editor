import {PLATFORMS} from './platforms.js';
import {nativeResources, nativeTargets} from './catalog-native.js';
import {miniResources, miniTargets} from './catalog-mini.js';

const resources = {...nativeResources, ...miniResources};
const targets = {...nativeTargets, ...miniTargets};

export function installLink(id, projectId, list = false) {
  const params = new URLSearchParams({platform:id, project:projectId || ''});
  if (list) params.set('view','list');
  return './install.html?' + params;
}

export function resourcesFor(id) {
  if (!Object.hasOwn(PLATFORMS,id)) return [];
  return (targets[id] || ['platform-guide']).map(key => key === 'platform-guide'
    ? {id:key, label:PLATFORMS[id].name + ' 官方接入指南', url:PLATFORMS[id].source}
    : {id:key, ...resources[key]});
}

// Keep the cursor in the original list so a newly installed item can safely disappear from the queue.
export function nextResource(items, last, satisfied) {
  const start = items.findIndex(item => item.id === last) + 1;
  for (let offset = 0; offset < items.length; offset++) {
    const item = items[(start + offset) % items.length];
    if (!satisfied(item)) return item;
  }
  return null;
}
