import {browserMode, editorFetch} from './editor-service.js';
import {PLATFORMS} from './platforms.js';
import {replayCatch} from './catch-engine.js';

const inputNames = {both:'方向键、鼠标或触屏', keyboard:'方向键', pointer:'鼠标或触屏'};
const labels = {missLimit:'漏接上限', input:'移动篮子的方式', itemName:'物品名称', itemIcon:'物品图案', resultTitle:'结算标题'};

function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function button(name, action, cls = 'btn') {
  const node = element('button', name, cls);
  node.type = 'button';
  node.onclick = action;
  return node;
}

function field(title, control) {
  const label = element('label', title, 'pw-field');
  label.append(control);
  return label;
}

function configText(key, value) {
  return key === 'input' ? inputNames[value] : String(value);
}

function object(id, group, name, value, dependsOn, x, y) {
  return {id, group, name, value, dependsOn, x, y};
}

function objects(project, version) {
  const brief = project.brief;
  if (version.kind !== 'catch') {
    return [
      object('brief','玩法','玩法简报',brief.gameplay,[],18,50),
      object('source','实现','HTML 入口',version.kind === 'html' ? 'index.html' : '等待写入游戏源码',['brief'],50,50),
      object('preview','交付','网页试玩',version.previewUrl ? '已生成版本 v' + version.revision : '等待可玩版本',['source'],82,50),
    ];
  }
  const c = version.config;
  return [
    object('input','输入','移动方式',inputNames[c.input],[],18,26),
    object('asset','美术',c.itemName + '外观',c.itemIcon + ' ' + c.itemName,[],18,74),
    object('score','玩法','接取计分','每接到一个' + c.itemName + '，得 1 分',['input','asset'],50,26),
    object('miss','玩法','漏接判定','累计漏接 ' + c.missLimit + ' 次结束',['input','asset'],50,74),
    object('hud','UI','局内提示','显示得分与漏接次数，上限 ' + c.missLimit + ' 次',['score','miss'],82,26),
    object('result','UI','结算页',c.resultTitle + ' · 第 ' + c.missLimit + ' 次漏接时显示最终得分',['score','miss'],82,74),
  ];
}

function templateRecord(project, scope) {
  const version = project.personal.version;
  const config = {};
  const keys = scope === 'gameplay' ? ['missLimit','input'] : ['resultTitle'];
  for (const key of keys) config[key] = version.config[key];
  const name = scope === 'gameplay' ? '接物玩法' : '结算 UI';
  // The reusable branch carries its settings, without copying run evidence or the source project's artwork.
  return {
    id:crypto.randomUUID(), name:project.name + ' · ' + name, scope, sourceName:project.name,
    sourceId:project.id, version:version.revision, updated:new Date().toISOString(),
    suggestedTargets:[...project.targets], brief:{}, work:{}, personal:{kind:'catch',config},
  };
}

export function applyPersonalTemplate(project, template) {
  if (project.generated || template?.personal?.kind !== 'catch') return false;
  const from = template.personal.config;
  project.personalConfig ??= {};
  const keys = template.scope === 'gameplay' ? ['missLimit','input'] : ['resultTitle'];
  for (const key of keys) if (from[key] != null) project.personalConfig[key] = from[key];
  project.brief.loop = 'free';
  if (!project.brief.gameplay?.trim() && template.scope === 'gameplay')
    project.brief.gameplay = '接住落下的物品得分，漏接 ' + from.missLimit + ' 次结束。';
  return true;
}

function routeFor(id) {
  return '/api/personal/projects/' + encodeURIComponent(id);
}

function versionInfo(personal, result) {
  const {versions, ...version} = result;
  const records = new Map(personal.history.map(v => [v.revision, v]));
  for (const v of [...(versions || []), version]) records.set(v.revision, v);
  personal.history = [...records.values()].sort((a,b) => a.revision - b.revision);
  personal.version = version;
}

function graph(nodes, selected, choose) {
  const canvas = element('div', null, 'pw-canvas');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox','0 0 100 100');
  svg.setAttribute('preserveAspectRatio','none');
  svg.setAttribute('aria-hidden','true');
  for (const dest of nodes) {
    for (const key of dest.dependsOn) {
      const source = nodes.find(node => node.id === key);
      const line = document.createElementNS(svg.namespaceURI,'path');
      const mid = (source.x + dest.x) / 2;
      line.setAttribute('d', 'M' + source.x + ' ' + source.y + ' C' + mid + ' ' + source.y + ' ' + mid + ' ' + dest.y + ' ' + dest.x + ' ' + dest.y);
      if (selected === key || selected === dest.id) line.classList.add('connected');
      svg.append(line);
    }
  }
  canvas.append(svg);
  for (const item of nodes) {
    const card = button('', () => choose(item.id), 'pw-node');
    card.style.left = item.x + '%';
    card.style.top = item.y + '%';
    card.dataset.node = item.id;
    card.setAttribute('aria-pressed', String(item.id === selected));
    card.append(element('small',item.group),element('strong',item.name));
    canvas.append(card);
  }
  return canvas;
}

function safePreview(id, version) {
  const path = '/personal/preview/' + encodeURIComponent(id) + '/' + version.revision;
  return version.previewUrl === path ? path : '';
}

function caseValue(value) {
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export function renderPersonalWorkbench(root, project, api, initialTab) {
  const personal = project.personal;
  if (!personal?.version) {
    root.replaceChildren(element('p','此项目缺少游戏版本，请返回创作简报。'),button('返回简报',api.openSetup));
    return;
  }
  personal.history ??= [personal.version];
  personal.runs ??= [];
  const page = element('div',null,'pw');
  const heading = element('header',null,'pw-heading');
  const tree = element('aside', null, 'pw-tree');
  const workspace = element('section',null,'pw-workspace');
  const inspector = element('aside',null,'pw-inspector');
  const navigation = element('div',null,'pw-tabs');
  const panel = element('div',null,'pw-main');
  const play = element('div',null,'pw-play');
  const inspectControl = element('div',null,'pw-playtools');
  const frame = element('iframe');
  frame.setAttribute('sandbox','allow-scripts');
  frame.title = '试玩当前游戏';
  play.append(inspectControl, frame);
  const body = element('div',null,'pw-body');
  workspace.replaceChildren(panel,play);
  body.append(workspace);
  const status = element('p',null,'pw-status');
  status.setAttribute('role','status');
  page.append(heading,navigation,status,body);
  root.replaceChildren(page);

  let tab = initialTab === 'import' ? 'versions' : initialTab || (personal.version.kind === 'pending' ? 'versions' : 'play');
  let busy = false, draft = {}, htmlDraft = '';
  let selected = personal.selected || 'miss';
  const expanded = new Set(initialTab === 'import' ? ['import'] : []);
  function disclosure(key, label) {
    const details = element('details',null,'pw-extra');
    details.open = expanded.has(key);
    details.append(element('summary',label));
    details.addEventListener('toggle',() => {
      if (!details.isConnected) return;
      if (details.open) expanded.add(key); else expanded.delete(key);
    });
    return details;
  }

  function selectNode(id) {
    if (id !== selected) draft = {};
    selected = id;
    personal.selected = id;
    draw();
  }

  function message(text) { status.textContent = text; }

  async function loadPreview(target, path, onError) {
    if (target.dataset.preview === path) return;
    target.dataset.preview = path;
    if (!browserMode) {
      target.src = path;
      return;
    }

    target.src = 'about:blank';
    function stillRequested() {
      return target.isConnected && target.dataset.preview === path &&
        (target !== frame || safePreview(project.id, personal.version) === path);
    }
    try {
      const response = await editorFetch(path);
      if (!response.ok) throw Error('无法读取这个版本，请从项目库重新打开后再试。');
      const html = await response.text();
      if (stillRequested()) {
        target.src = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
      }
    } catch (error) {
      if (stillRequested()) {
        delete target.dataset.preview;
        onError(error.message);
      }
    }
  }

  async function fetchVersion(method, changes = {}) {
    if (busy) return;
    const base = personal.version.revision;
    const generating = method === 'POST';
    if ((generating || changes.html) && api.briefChanged()) {
      message('请先回到游戏想法页保存修改，再制作游戏。');
      return;
    }
    busy = true;
    draw();
    message(generating ? '已连接的模型正在制作游戏，请稍候…' : method === 'GET' ? '正在读取最新版本…' : '正在保存游戏新版本…');
    try {
      const response = await editorFetch(routeFor(project.id) + (generating ? '/generate' : ''), method === 'GET' ? {} : {
        method, headers:{'Content-Type':'application/json'}, body:JSON.stringify({revision:base,...changes}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '版本操作失败');
      if (!page.isConnected) return;
      versionInfo(personal,result);
      draft = {};
      if (changes.html || generating) htmlDraft = '';
      if ((changes.html || generating || base !== result.revision && tab === 'versions') && result.previewUrl) tab = 'play';
      const saved = api.save();
      message(saved === false ? '已读取游戏版本，但未能保存项目记录。请从项目库重新打开。' :
        base === result.revision ? '已是最新版本。' : '已载入 v' + result.revision + '，此前版本仍可试玩。');
    } catch (error) {
      if (page.isConnected) message(error.message);
    } finally {
      busy = false;
      if (page.isConnected) draw();
    }
  }

  function replay() {
    const version = personal.version;
    const cases = replayCatch(version.config);
    const run = {revision:version.revision, at:new Date().toISOString(), cases};
    personal.runs.push(run);
    if (api.save() === false) {
      personal.runs.pop();
      message('重放已执行，本机记录保存失败。');
    } else message('v' + version.revision + ' 编辑器重放 · ' + cases.filter(c => c.passed).length + ' / ' + cases.length + ' 通过');
    draw();
  }

  function displayRun(container, run) {
    const list = element('ul',null,'pw-cases');
    for (const check of run.cases) {
      const li = element('li');
      li.append(element('strong',(check.passed ? '通过 · ' : '失败 · ') + check.label),
        element('span','预期 ' + caseValue(check.expected) + ' ／ 实际 ' + caseValue(check.actual)));
      list.append(li);
    }
    container.append(list);
  }

  function drawTree(nodes) {
    tree.replaceChildren();
    tree.setAttribute('aria-label','选择要调整的内容');
    for (const item of nodes.filter(n => ['miss','input','asset','result'].includes(n.id))) {
      const link = button(item.name, () => selectNode(item.id), 'pw-row');
      link.dataset.node = item.id;
      link.setAttribute('aria-pressed',String(item.id === selected));
      tree.append(link);
    }
  }

  function configForm(item) {
    const keys = {miss:['missLimit'],input:['input'],asset:['itemName','itemIcon'],result:['resultTitle']}[item.id];
    if (!keys) return null;
    const version = personal.version, original = version.config;
    const form = element('form',null,'pw-form');
    const submit = element('button','保存为新版本','btn primary');
    const diff = element('p',null,'pw-diff');
    function showChanges() {
      const changes = keys.filter(k => draft[k] !== undefined && draft[k] !== original[k]);
      submit.disabled = busy || !changes.length || !form.checkValidity();
      diff.textContent = changes.map(k => labels[k] + ' ' + configText(k,original[k]) + ' → ' + configText(k,draft[k])).join(' · ');
      if (item.id === 'miss' && changes.length && form.checkValidity()) {
        diff.textContent += '。局内提示「漏接 0 / ' + original.missLimit + '」将改为「漏接 0 / '
          + draft.missLimit + '」，第 ' + draft.missLimit + ' 次漏接时显示结算页。';
      }
    }
    for (const key of keys) {
      const control = element(key === 'input' ? 'select' : 'input');
      control.name = key;
      if (key === 'input') for (const [k,v] of Object.entries(inputNames)) control.add(new Option(v,k));
      else if (key === 'missLimit') { control.type = 'number'; control.min = '1'; control.max = '99'; control.step = '1'; }
      else control.maxLength = {itemName:40,itemIcon:16,resultTitle:80}[key];
      control.required = true;
      control.disabled = busy;
      control.value = draft[key] ?? original[key];
      control.oninput = () => {
        draft[key] = key === 'missLimit' ? control.valueAsNumber : control.value.trim();
        if (control.type === 'text') control.setCustomValidity(draft[key] ? '' : '请填写内容。');
        showChanges();
      };
      form.append(field(labels[key],control));
    }
    submit.type = 'submit';
    form.append(diff,submit);
    form.onsubmit = e => {e.preventDefault();if (!submit.disabled) fetchVersion('PATCH',{config:{...original,...draft}});};
    showChanges();
    return form;
  }

  function showTemplates(target, item, run) {
    const scope = item.id === 'result' ? 'ui' : item.id === 'miss' || item.id === 'score' ? 'gameplay' : null;
    if (!scope) return;
    const name = scope === 'ui' ? '结算 UI' : '接物玩法';
    const save = button('保存' + name + '模板',() => {
      if (api.storeTemplate(templateRecord(project,scope)) !== false) message(name + '模板已保存到项目库。');
    });
    save.disabled = !run?.cases.length || !run.cases.every(c => c.passed) || busy;
    target.append(save);
    if (save.disabled && !busy) target.append(element('small','先点「自动检查规则」，全部通过后就能保存模板。'));
  }

  function drawInspector(nodes) {
    const item = nodes.find(n => n.id === selected);
    inspector.replaceChildren(element('h3',item.name),element('p',item.value));
    const form = configForm(item);
    if (form) inspector.append(form);
    const detail = disclosure('rules','查看规则之间的关系');
    detail.append(graph(nodes,selected,selectNode));
    for (const [label,items] of [['需要用到',nodes.filter(n => item.dependsOn.includes(n.id))],['会影响',nodes.filter(n => n.dependsOn.includes(item.id))]]) {
      if (!items.length) continue;
      const links = element('div',null,'pw-ref');
      links.append(element('span',label));
      for (const ref of items) links.append(button(ref.name,() => selectNode(ref.id),'pw-link'));
      detail.append(links);
    }
    const tests = disclosure('checks','自动检查与保存模板');
    const test = button('自动检查规则', replay);
    test.disabled = busy;
    tests.append(test);
    const run = personal.runs.filter(r => r.revision === personal.version.revision).at(-1);
    if (run) displayRun(tests,run);
    showTemplates(tests,item,run);
    inspector.append(tests,detail);
  }

  function gameRequest() {
    const brief = project.brief;
    const names = {gameplay:'怎么玩',start:'怎样开局',action:'玩家能做什么',feedback:'操作后的变化',acceptance:'完成条件',
      theme:'题材',genre:'游戏类型',style:'画面风格',goal:'想做到什么',original:'补充想法',reference:'想参考的游戏',imageNote:'画面说明'};
    const lines = ['请帮我做一个可以直接在浏览器里玩的游戏，名字是《' + project.name + '》。'];
    for (const [key,label] of Object.entries(names)) if (brief[key]?.trim()) lines.push(label + '：' + brief[key].trim());
    lines.push('计划发布到：' + project.targets.map(id => PLATFORMS[id]?.name || id).join('、') + '。这次请先做出可试玩的网页版。');
    for (const id of project.targets) {
      if (brief.platformAcceptance?.[id]) lines.push((PLATFORMS[id]?.name || id) + ' 的要求：' + brief.platformAcceptance[id]);
      for (const key of ['borrow','difference','question']) if (project.research?.[id]?.[key]) lines.push(project.research[id][key]);
    }
    lines.push('请把画面、样式、游戏逻辑和素材都放在一份完整的 HTML 代码里，让它断网也能玩。请给我整份 HTML，从 <!doctype html> 到 </html>。');
    return lines.join('\n');
  }

  function importGame() {
    const wrap = element('section',null,'pw-import');
    const request = gameRequest();
    const requestText = element('textarea');
    requestText.readOnly = true;
    requestText.value = request;
    requestText.setAttribute('aria-label','完整游戏需求');
    const preview = disclosure('request','查看游戏需求');
    preview.append(requestText);
    const copy = button('复制游戏需求',async () => {
      try {
        await navigator.clipboard.writeText(request);
        message('已复制。打开你常用的 AI 对话，粘贴需求并发送。');
      } catch {
        preview.open = true;
        requestText.focus(); requestText.select();
        message('已选中游戏需求，请使用系统的复制操作。');
      }
    });
    const input = element('textarea');
    input.name = 'gameHtml'; input.spellcheck = false; input.value = htmlDraft;
    input.placeholder = '<!doctype html>…'; input.disabled = busy;
    const submit = button('保存并试玩',() => {
      const html = htmlDraft.trim().replace(/^`{3}(?:html)?\s*\n([\s\S]*?)\n?`{3}$/i,'$1').trim();
      if (!/<(?:!doctype\s+html|html|head|body)(?:\s|>)/i.test(html)) {
        message('请粘贴完整的网页代码，可以请 AI 再发一次整份 HTML。'); input.focus(); return;
      }
      if (new Blob([html]).size > 1024 * 1024) {
        message('代码超过 1 MiB，请缩小内嵌素材后再保存。'); return;
      }
      fetchVersion('PATCH',{html});
    },'btn primary');
    submit.disabled = busy || !htmlDraft.trim();
    input.oninput = () => {htmlDraft = input.value; submit.disabled = busy || !htmlDraft.trim();};
    const instructions = personal.version.previewUrl
      ? '在原来的 AI 对话里说出想改的地方，请它返回完整代码。也可以从版本历史查看旧代码，自己修改。'
      : '复制你的想法，发给常用的 AI，让它写出游戏。你也可以直接使用自己写的网页游戏。';
    wrap.append(element('h3','1. 准备游戏代码'),element('p',instructions),
      copy,preview,element('h3','2. 把代码放进游戏'),field('粘贴整份网页代码（HTML）',input),submit);
    return wrap;
  }

  function connectedTools() {
    const detail = disclosure('connection','使用已连接的制作工具');
    const settings = button('查看连接设置',() => api.openGuide('ai'));
    const refresh = button('刷新版本',() => fetchVersion('GET'));
    refresh.disabled = busy;
    const info = element('p','如果工具已写入这个项目，点「刷新版本」就能看到结果。');
    detail.append(info,refresh,settings);
    const detect = async () => {
      if (!detail.open || !detail.isConnected) return;
      try {
        const response = await editorFetch('/api/ai/connection');
        if (!response.ok) return;
        const data = await response.json();
        if (!detail.isConnected || !data.model || detail.querySelector('[data-generate]')) return;
        const generate = button('用 ' + data.model + ' 制作',() => fetchVersion('POST'));
        generate.dataset.generate = ''; generate.disabled = busy;
        detail.append(generate);
      } catch { /* The connection settings page provides a retry. */ }
    };
    if (personal.version.kind === 'pending') detail.addEventListener('toggle',detect);
    return detail;
  }

  async function showSource(revision) {
    const dialog = element('dialog',null,'pw-source');
    const title = 'v' + revision + ' · index.html';
    dialog.setAttribute('aria-label',title);
    const bar = element('div',null,'cardtop');
    bar.append(element('h2',title),button('关闭源码',() => dialog.close()));
    const code = element('pre','正在读取此版本的源码…');
    code.tabIndex = 0;
    dialog.append(bar,code);
    dialog.onclose = () => dialog.remove();
    page.append(dialog);
    dialog.showModal();
    try {
      const response = await editorFetch(routeFor(project.id) + '/versions/' + encodeURIComponent(revision) + '/source');
      if (!response.ok) throw Error('读取游戏代码失败，请重新打开这个版本再试。');
      code.textContent = await response.text();
    } catch (error) {
      code.textContent = error.message;
    }
  }

  function tasks() {
    const version = personal.version;
    const pending = version.kind === 'pending';
    panel.append(element('h2',pending ? '做出第一个可玩的版本' : '试玩后，检查这些玩法'));
    if (pending) {
      panel.append(importGame());
      const sample = disclosure('sample','还没有代码？');
      sample.append(element('p','你的想法已保存在项目库。可以先用内置的接苹果做一个小游戏。'),button('先试做接苹果',api.startExample));
      panel.append(sample);
    }
    const checklist = pending ? disclosure('tasks','查看我的玩法清单') : element('section');
    panel.append(checklist);
    const catchGame=version.kind==='catch' ? version.config : null;
    const brief=project.brief;
    const items=[
      ['gameplay','怎么玩',brief.gameplay],['start','开局',brief.start],
      ['action','玩家的操作',brief.action || (catchGame && inputNames[catchGame.input]+'移动篮子')],
      ['feedback','操作后的变化',brief.feedback || (catchGame && '接住'+catchGame.itemName+'时加 1 分')],
      ['acceptance','什么时候结束',brief.acceptance || (catchGame && '第 '+catchGame.missLimit+' 次漏接时显示结算页')],
    ];
    for (const [id, text] of Object.entries(project.brief.platformAcceptance || {}))
      if (project.targets.includes(id) && text) items.push(['target-'+id,(PLATFORMS[id]?.name || id)+' 的要求',text]);
    for(const [key,title,description] of items){
      if(!description)continue;
      const checked=personal.taskChecks?.[version.revision]?.[key];
      const row=element('article',null,'pw-task');
      const copy=element('div');
      copy.append(element('strong',title),element('p',description));
      row.append(copy);
      if(version.kind==='pending')row.append(element('small','待实现'));
      else {
        const toggle=button(checked?'已确认':'标记为已确认',()=>{
          personal.taskChecks ??= {};
          const marks=personal.taskChecks[version.revision] ??= {};
          marks[key]=!checked;
          if(api.save()===false)marks[key]=checked;
          draw();
        });
        toggle.setAttribute('aria-pressed',String(Boolean(checked)));
        row.append(toggle);
      }
      checklist.append(row);
    }
    if (!pending) {
      const edit = disclosure('import','用新代码更新游戏');
      edit.append(importGame()); panel.append(edit);
    }
    if (!browserMode) panel.append(connectedTools());
    const history = disclosure('history','版本历史');
    if (browserMode) {
      const refresh = button('刷新版本', () => fetchVersion('GET'));
      refresh.disabled = busy;
      history.append(refresh);
    }
    panel.append(history);
    for (const [i,v] of [...personal.history].reverse().entries()) {
      const row = element('article',null,'pw-history');
      row.append(element('strong','v' + v.revision + (i === 0 ? ' · 当前' : '')),element('small',v.producer));
      const prev = personal.history[personal.history.length - i - 2]?.config;
      if (v.kind === 'catch' && v.config && prev?.missLimit != null) {
        const changes = Object.keys(labels).filter(k => v.config[k] !== prev[k]);
        if (changes.length) row.append(element('p',changes.map(k => labels[k] + ' ' + configText(k,prev[k]) + ' → ' + configText(k,v.config[k])).join(' · ')));
      }
      if (safePreview(project.id,v)) {
        row.append(button('查看源码',() => showSource(v.revision)));
        const playOld = button('试玩 v' + v.revision, () => {
          const dialog = element('dialog',null,'pw-version-preview');
          const game = element('iframe');
          game.title = '试玩 v' + v.revision; game.setAttribute('sandbox','allow-scripts');
          dialog.append(button('关闭试玩', () => dialog.close()),game);
          dialog.onclose = () => dialog.remove();
          page.append(dialog); dialog.showModal();
          loadPreview(game,safePreview(project.id,v),error => game.replaceWith(element('p',error)));
        });
        row.append(playOld);
      }
      history.append(row);
    }
    for (const run of [...personal.runs].reverse()) {
      const info = element('details',null,'pw-run');
      info.append(element('summary','编辑器重放 · v' + run.revision + ' · ' + new Date(run.at).toLocaleString('zh-CN')));
      displayRun(info,run);history.append(info);
    }
  }

  function draw() {
    const version = personal.version, nodes = objects(project,version);
    if (!nodes.some(n => n.id === selected)) selected = nodes[0].id;
    const title = element('div');
    const pending = version.kind === 'pending';
    const tabs = pending ? {versions:'制作游戏'} : {play:'试玩',...(version.kind === 'catch' ? {graph:'调整玩法'} : {}),versions:'制作记录'};
    if (!Object.hasOwn(tabs,tab)) tab = Object.keys(tabs)[0];
    title.append(element('h1',project.name),element('p','版本 ' + version.revision + ' · ' + (pending ? '已保存游戏想法' : '可以试玩')));
    heading.replaceChildren(title);
    navigation.replaceChildren();
    navigation.hidden = pending;
    for (const [key,label] of Object.entries(tabs)) {
      const link = button(label,() => {
        tab = key; draw(); navigation.querySelector('[aria-pressed=true]')?.focus();
      },'pw-tab');
      link.setAttribute('aria-pressed',String(tab === key));
      navigation.append(link);
    }
    panel.replaceChildren();
    play.hidden = tab !== 'play'; panel.hidden = tab === 'play';
    if (tab === 'graph') {
      drawTree(nodes); drawInspector(nodes);
      panel.append(element('h2','想改哪一项？'),tree,inspector);
    } else if (tab === 'versions') tasks();
    else {
      const hint = version.kind === 'catch' ? '点击游戏里的「开始游戏」，接住' + version.config.itemName + '就能得分。' : project.brief.action || '在下方游戏里试一试。';
      inspectControl.replaceChildren(element('p',hint));
      if (version.kind === 'html') {
        inspectControl.append(button('更新游戏代码',() => {
          expanded.add('import');tab = 'versions';draw();
          panel.querySelector('[name=gameHtml]')?.focus();
        }));
      }
      const path = safePreview(project.id,version);
      frame.hidden = !path;
      if (path) loadPreview(frame,path,message);
    }
  }
  draw();
}
