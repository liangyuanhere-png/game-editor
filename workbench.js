import { evaluateUpgrade } from './engine.js';
import { PLATFORMS } from './platforms.js';

const catalog = {
  goal:   { title: '创作目标', domain: '用户体验', path: '创作简报 / 玩法想法', icon: 'flag', color: 'indigo' },
  price:  { title: '升级价格', domain: '功能与数值', path: '设备升级 / 成本', icon: 'coins', color: 'sand' },
  rule:   { title: '资格判断', domain: '功能与数值', path: '设备升级 / 资格判断', icon: 'branch', color: 'sand' },
  style:  { title: '组件样式', domain: '美术', path: '视觉规范 / 组件样式', icon: 'palette', color: 'violet' },
  button: { title: '升级按钮', domain: 'UI', path: '主页 / 设备升级卡 / 升级按钮', icon: 'card', color: 'blue' },
  result: { title: '升级反馈', domain: '用户体验', path: '首次升级 / 结果反馈', icon: 'spark', color: 'indigo' },
  platform: { title: '目标适配', domain: '平台适配', path: '目标交付 / 设备与输入', icon: 'screen', color: 'blue' },
};
const connections = [
  ['goal','price','目标成本'], ['goal','style','视觉要求'], ['price','rule','价格数值'],
  ['style','button','组件样式'], ['rule','button','可升级状态'], ['button','result','升级请求'],
  ['result','platform','验收场景'],
];
const targetName = id => Object.hasOwn(PLATFORMS,id) ? PLATFORMS[id].name : id;
function targetSummary(ids) {
  const names = ids.slice(0, 3).map(targetName).join('、');
  return ids.length > 3 ? names + ' 等 ' + ids.length + ' 个目标' : names;
}
const iconPaths = {
  search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  flag:'<path d="M5 21V4c5-4 9 4 14 0v10c-5 4-9-4-14 0"/>',
  coins:'<ellipse cx="11" cy="6" rx="7" ry="3"/><path d="M4 6v5c0 4 14 4 14 0V6M4 11v5c0 4 14 4 14 0v-5"/>',
  branch:'<circle cx="6" cy="6" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><path d="M6 8v8m12-8c0 5-7 5-12 5"/>',
  palette:'<path d="M21 11c0 3-2 4-5 4h-2c-2 0-2 2-1 3 1 2-1 3-3 3a9 9 0 1 1 11-10Z"/><path d="M7 11h.01M9 7h.01M14 7h.01"/>',
  card:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18m-13 6h6"/>',
  spark:'<path d="m13 3 2 5 5 2-5 2-2 6-2-6-5-2 5-2zM5 16v5m-2-2h5"/>',
  screen:'<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8m-4-3v3"/>',
  graph:'<rect x="2" y="9" width="6" height="6" rx="1"/><rect x="16" y="2" width="6" height="6" rx="1"/><rect x="16" y="16" width="6" height="6" rx="1"/><path d="M8 12h4V5h4m-4 7v7h4"/>',
  play:'<path d="m8 4 12 8-12 8z"/>', box:'<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10"/>',
  tree:'<path d="M4 3v16h5M4 8h5"/><rect x="10" y="5" width="10" height="6" rx="1"/><rect x="10" y="16" width="10" height="6" rx="1"/>',
  save:'<path d="M4 3h12l4 4v14H4zM8 3v6h8V3M8 21v-8h8v8"/>', arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
  trace:'<path d="M2 13h4l3-8 5 14 3-8 2 2h3"/>', inspect:'<path d="m5 3 13 9-6 1-3 6z"/>',
  down:'<path d="m6 9 6 6 6-6"/>', gear:'<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>',
};
const icon = (id) => '<svg class="wb-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+iconPaths[id]+'</svg>';
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const formula = rule => rule === 'gt' ? '余额 > 价格' : '余额 ≥ 价格';
const dateLabel = stamp => new Date(stamp).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});

const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const text = x => typeof x === 'string';
const count = x => Number.isSafeInteger(x) && x >= 0;
const ruleName = x => x === 'gte' || x === 'gt';
const textMap = x => record(x) && Object.values(x).every(text);
const timestamp = x => (text(x) || count(x)) && Number.isFinite(new Date(x).valueOf());
const optional = (v, check) => v == null || check(v);

function validOutcome(value) {
  return record(value) && typeof value.eligible === 'boolean' && text(value.feedback) &&
    ['balance','price','shortfall','afterBalance','level','rate','upgrades'].every(k=>count(value[k]));
}

function validRun(run) {
  return record(run) && text(run.target) && text(run.key) && text(run.environment) &&
    count(run.revision) && timestamp(run.time) && optional(run.briefContext,text) &&
    Array.isArray(run.cases) && run.cases.length === 3 && run.cases.every(c=>
      record(c) && count(c.balance) && typeof c.pass === 'boolean' &&
      validOutcome(c.expected) && validOutcome(c.actual));
}

// Shared editor state is writable by project members. Validate the values used by
// this renderer before binding events or restoring a trace. Never replace bad data
// with a new default project that the next click would inadvertently persist.
function validProject(p) {
  if (!record(p) || !text(p.name) || !Array.isArray(p.targets) || !p.targets.every(text)) return false;
  const b=p.brief??{}, w=p.work??{};
  if (!record(b) || !record(w)) return false;
  const strings=['gameplay','goal','start','action','feedback','acceptance','theme','style','imageData','imageNote'];
  return strings.every(k=>optional(b[k],text)) && optional(b.platformAcceptance,textMap) &&
    optional(w.nodes,textMap) && optional(w.rule,ruleName) &&
    optional(w.price,x=>Number.isSafeInteger(x) && x>=1 && x<=1000000) &&
    optional(w.accent,x=>text(x) && /^#[0-9a-f]{6}$/i.test(x)) &&
    optional(w.version,x=>count(x) && x>=1) && optional(w.selected,text) &&
    optional(w.styleLocked,x=>typeof x === 'boolean') &&
    optional(w.candidate,c=>record(c) && ruleName(c.before) && ruleName(c.after)) &&
    optional(w.history,hs=>Array.isArray(hs) && hs.every(h=>record(h) && ruleName(h.before) &&
      ruleName(h.after) && count(h.version) && timestamp(h.time))) &&
    optional(w.runs,rs=>Array.isArray(rs) && rs.every(validRun)) &&
    optional(w.trace,t=>record(t) && text(t.target) && text(t.key) && validOutcome(t.actual) &&
      optional(t.briefContext,text));
}

function defaults(project) {
  const w = project.work ??= {};
  w.rule ??= 'gte'; w.price ??= 100; w.accent ??= '#668cff';
  w.nodes ??= {}; w.history ??= []; w.runs ??= []; w.version ??= 1;
  w.selected = Object.hasOwn(catalog, w.selected) ? w.selected : 'goal';
  return w;
}

function taskPrompt(id, project) {
  const { brief: b = {}, work: w } = project;
  const prompts = {
    goal: [b.gameplay,b.goal,b.start,b.action,b.feedback,b.acceptance].filter(Boolean).join('\n') || '填写玩法想法。',
    price: '在升级卡显示 ' + w.price + ' 金币成本，并把同一数值传给资格判断。',
    rule: '判断是否允许升级。余额恰好等于价格时应可升级，扣款只发生一次。',
    style: [b.theme,b.style,b.imageNote].filter(Boolean).join(' / ') || '用一致的强调色和清晰的层级区分价格、操作与反馈。',
    button: '在主页升级卡显示价格，读取资格判断结果并接收玩家操作。',
    result: b.feedback || '扣款后提升一级，显示新产速。余额不足时提示还差多少金币。',
    platform: '分别验证 '+targetSummary(project.targets)+' 的输入、布局和运行结果。',
  };
  if(Object.hasOwn(w.nodes,id)) return {text:w.nodes[id],source:'手工编辑'};
  const briefInput=id==='goal' || (id==='style' && (b.theme || b.style || b.imageNote)) ||
    (id==='result' && b.feedback);
  return {text:prompts[id],source:briefInput?'创作简报':id==='platform'?'平台选择':'原型默认'};
}

// Acceptance examples from the design brief. These values stay independent of the evaluator.
const expectedCases = [
  {balance:80,  price:100, eligible:false, shortfall:20, afterBalance:80, level:1, rate:1, upgrades:0, feedback:'还差 20 金币'},
  {balance:100, price:100, eligible:true,  shortfall:0,  afterBalance:0,  level:2, rate:2, upgrades:1, feedback:'升级成功'},
  {balance:120, price:100, eligible:true,  shortfall:0,  afterBalance:20, level:2, rate:2, upgrades:1, feedback:'升级成功'},
];

function fingerprint(project, target) {
  const w = project.work, b = project.brief || {};
  return JSON.stringify(['sample-100-v1',w.price,w.rule,w.accent,target,b.acceptance,b.platformAcceptance?.[target],b.start,b.action,b.feedback,b.theme,b.style,w.nodes]);
}

function briefContext(brief) {
  return JSON.stringify([brief.gameplay || '',brief.goal || '']);
}

function currentRecord(record, project) {
  // Older fixed-scenario runs only captured the rule and target settings.
  return record.key===fingerprint(project,record.target) &&
    (record.briefContext===undefined || record.briefContext===briefContext(project.brief || {}));
}

function initialScenario(w, balance) {
  return { balance, price: w.price, afterBalance: balance, level: 1, rate: 1, upgrades: 0 };
}

// Positions use a 1000 × 392 drawing area. Card width is 340 drawing units and
// height is 56 px, so the paths terminate at the ports as the canvas gets wider.
const graphNodes = {
  goal:     [500, 36, ['bottom-left','bottom-right']],
  price:    [250,140, ['top','bottom']],
  style:    [750,140, ['top','bottom']],
  rule:     [250,244, ['top','right']],
  button:   [750,244, ['top','left','bottom']],
  result:   [750,348, ['top','left']],
  platform: [250,348, ['right']],
};

const graphRoutes = {
  'goal-price':      ['M445 64 C445 94 250 80 250 112', 344,84],
  'goal-style':      ['M555 64 C555 94 750 80 750 112', 656,84],
  'price-rule':      ['M250 168 V216', 250,192],
  'style-button':    ['M750 168 V216', 750,192],
  'rule-button':     ['M420 244 H580', 500,231],
  'button-result':   ['M750 272 V320', 750,296],
  'result-platform': ['M580 348 H420', 500,335],
};

function buildGraph(project, trace) {
  const w=project.work, selected=w.selected, brief=project.brief || {};
  const values={
    goal:brief.goal || brief.gameplay || '项目简报',
    price:w.price+' 金币',
    rule:'余额 '+(w.rule==='gt'?'>':'≥')+' '+w.price,
    style:w.styleLocked?'样式已锁定':w.accent.toUpperCase(),
    button:trace ? (trace.actual.eligible?'可升级':'条件未满足') : '提交升级请求',
    result:trace?.actual.feedback || '升级成功 / 余额不足',
    platform:targetSummary(project.targets),
  };
  const related=new Set();
  const labels=[], lines=[];
  for(const [from,to,label] of connections) {
    const [path,x,y]=graphRoutes[from+'-'+to];
    const active=from===selected || to===selected;
    if(active) { related.add(from); related.add(to); }
    const state=active?' wb-connected':'';
    lines.push(`<path class="wb-wire${state}" d="${path}" marker-end="url(#wb-arrow${active?'-active':''})"/>`);
    const vertical=graphNodes[from][0]===graphNodes[to][0];
    labels.push(`<small class="wb-edge${state}${vertical?' wb-edge-side':''}" style="left:${x/10}%;top:${y}px">${label}</small>`);
  }
  const arrows=['','-active'].map(suffix=>`<marker id="wb-arrow${suffix}" class="wb-arrow${suffix}" markerUnits="userSpaceOnUse" markerWidth="14" markerHeight="9" refX="13" refY="4.5" orient="auto" overflow="visible"><path d="M0 0 13 4.5 0 9 3 4.5Z"/></marker>`).join('');
  const cards=Object.entries(graphNodes).map(([id,[x,y,ports]])=>{
    const node=catalog[id];
    const sockets=ports.map(side=>`<i class="wb-port wb-port-${side}" aria-hidden="true"></i>`).join('');
    const swatch=id==='style'?`<i class="wb-swatch" style="background:${esc(w.accent)}" aria-hidden="true"></i>`:'';
    const value=esc(values[id]);
    const state=id===selected?' is-active':related.has(id)?' is-related':'';
    return `<button type="button" style="left:${x/10}%;top:${y}px" class="wb-card wb-${node.color}${state}" data-node="${id}" aria-pressed="${id===selected}" title="${node.title} · ${value}">
      <span class="wb-node-heading">${icon(node.icon)}<b>${node.title}</b></span>
      <span class="wb-node-value">${swatch}${value}</span>${sockets}</button>`;
  });
  return `<div class="wb-diagram"><svg aria-hidden="true" viewBox="0 0 1000 392" preserveAspectRatio="none"><defs>${arrows}</defs>${lines.join('')}</svg>${labels.join('')}${cards.join('')}</div>`;
}

export function renderWorkbench(root, project, api) {
  const missingTargets=Array.isArray(project?.targets) && project.targets.length===0;
  if (missingTargets || !validProject(project)) {
    const message=document.createElement('p');
    message.setAttribute('role','alert');
    message.textContent=missingTargets?'请在项目设置中选择试玩目标。':'工作台数据格式无效，请修正项目中的简报、节点或回放记录。';
    const back=document.createElement('button');
    back.type='button';
    back.textContent='返回项目设置';
    back.onclick=()=>api.openSetup();
    root.replaceChildren(message,back);
    return;
  }
  const w = defaults(project), brief = project.brief || {};
  const codexGuide = api.createCodexGuide?.(project);
  let view = 'play', balance = 100, target = project.targets[0], session = initialScenario(w,balance);
  if(w.trace && project.targets.includes(w.trace.target) && currentRecord(w.trace,project)){
    target=w.trace.target;balance=w.trace.actual.balance;session=w.trace.actual;
  }
  let notice = '', historyOpen = false;
  const folded = new Set();
  let nodeQuery = '';
  const persist = () => api.save();
  let inspectionTarget = target, runFilter='';
  const optionsFor = (ids, choice) => ids.map(id=>'<option value="'+esc(id)+'" '+(id===choice?'selected':'')+'>'+esc(targetName(id))+'</option>').join('');
  const version = () => 'v'+w.version;
  const liveTrace = () => w.trace && w.trace.target === target && currentRecord(w.trace,project) ? w.trace : null;
  const affected = id => connections.filter(([src])=>src===id).map(([,dest])=>catalog[dest].title).join('、') || '分平台交付';
  const link = id => '<button type="button" class="wb-link" data-node="'+id+'">'+esc(catalog[id].title)+'</button>';

  function select(id) {
    view = 'graph';
    w.selected = id;
    folded.delete(catalog[id].domain);
    persist(); draw();
  }
  function treeGroups() {
    const query=nodeQuery.trim().toLocaleLowerCase();
    const sections=['用户体验','功能与数值','美术','UI','平台适配'].map(domain=>{
      const members=Object.entries(catalog).filter(([,n])=>n.domain===domain &&
        [n.title,n.domain,n.path].join(' ').toLocaleLowerCase().includes(query));
      if(!members.length) return '';
      const closed=!query && folded.has(domain);
      return '<section><button class="wb-domain'+(closed?' folded':'')+'" data-domain="'+domain+'" aria-expanded="'+(!closed)+'" '+(query?'disabled':'')+'>'+icon('down')+domain+'</button>'+
        (closed?'':'<div class="wb-leaves">'+members.map(([id,n])=>'<button data-node="'+id+'" aria-current="'+(w.selected===id)+'" class="'+(w.selected===id?'is-active':'')+'">'+icon(n.icon)+n.title+'</button>').join('')+'</div>')+'</section>';
    }).join('');
    return sections || '<p class="wb-empty">没有匹配的节点</p>';
  }
  function tree() {
    return '<aside class="wb-tree"><div class="wb-panel-head">'+icon('tree')+'<b>项目树</b><span class="wb-count">'+Object.keys(catalog).length+'</span></div>'+
      '<label class="wb-search">'+icon('search')+'<input id="wb-node-query" type="search" aria-label="搜索节点" placeholder="搜索节点" value="'+esc(nodeQuery)+'"></label>'+
      '<div class="wb-tree-groups">'+treeGroups()+'</div></aside>';
  }

  function preview() {
    const attempt = liveTrace();
    const available=evaluateUpgrade(balance,w.price,w.rule).eligible;
    const color=/^#[0-9a-f]{6}$/i.test(w.accent)?w.accent:'#668cff';
    const channels=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)/255)
      .map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
    const luminance=channels[0]*.2126+channels[1]*.7152+channels[2]*.0722;
    return '<div class="wb-preview"><div class="wb-sim-settings"><label>目标 <select id="wb-target">'+optionsFor(project.targets,target)+'</select></label><label>初始余额 <select id="wb-balance">'+[80,100,120].map(b=>'<option '+(balance===b?'selected':'')+'>'+b+'</option>').join('')+'</select></label><button data-act="reset" class="wb-quiet">重置场景</button></div>'+
      '<div class="wb-game" style="--wb-user-accent:'+color+';--wb-user-text:'+(luminance>.179?'#000':'#fff')+'"><div class="wb-game-top"><span>'+icon('screen')+' 设备控制台</span><b>'+esc(session.afterBalance)+' 金币</b></div><div class="wb-machine">'+icon('box')+'</div><div class="wb-game-title"><div><small>'+esc(brief.theme || '设备升级示例')+'</small><h3>生产设备</h3></div><b>Lv. '+esc(session.level)+'</b></div>'+
      '<div class="wb-game-stats"><div><small>当前产速</small><strong>'+esc(session.rate)+' <em>单位 / 秒</em></strong></div><div><small>升级费用</small><strong>'+esc(w.price)+' <em>金币</em></strong></div></div>'+
      '<button aria-disabled="'+(!available||session.upgrades===1)+'" class="wb-upgrade" data-act="attempt">'+(session.upgrades?'升级已完成':available?'升级设备':'升级条件未满足')+'</button><button class="wb-pick" data-act="pick">'+icon('inspect')+' 编辑升级按钮</button></div>'+
      '<div class="wb-preview-result" role="status">'+(attempt?icon('trace')+' '+esc(attempt.actual.feedback)+' · 操作时余额 '+esc(attempt.actual.balance)+' 金币':'')+'</div></div>';
  }
  function traceDetails() {
    const trace=liveTrace();
    return '<div class="wb-ins-box"><small>最近操作 · 编辑器预览</small>'+(trace?
      '<dl><dt>输入</dt><dd>'+esc(trace.actual.balance)+' 金币 / 价格 '+esc(trace.actual.price)+'</dd><dt>资格判断</dt><dd>'+(trace.actual.eligible?'可升级':'不可升级')+'</dd><dt>输出</dt><dd>'+esc(trace.actual.feedback)+'</dd></dl>':
      '<p>尚无升级记录。</p>')+
      (w.selected==='button'?'<span class="wb-inline">上游 '+link('rule')+'</span>':'')+'</div>';
  }
  function ruleControls() {
    const other = w.rule === 'gte' ? 'gt' : 'gte';
    const c=w.candidate, history=w.history;
    return '<div class="wb-ins-box"><small>当前规则</small><code>'+esc(formula(w.rule))+'</code>'+
      (c ? '<div class="wb-diff"><small>候选差异</small><del>'+esc(formula(c.before))+'</del><ins>'+esc(formula(c.after))+'</ins><p>影响升级按钮、扣款与结果反馈。</p></div><div class="wb-pair"><button class="wb-primary" data-act="apply">应用候选</button><button class="wb-quiet" data-act="cancel-candidate">取消</button></div>' :
      '<label class="wb-field">候选修改<select id="wb-proposed"><option value="'+other+'">'+(other==='gte'?'修复刚好够钱的情况':'模拟边界缺陷（严格大于）')+'</option></select></label><button class="wb-quiet" data-act="candidate">比较候选版本</button>')+
      (history.length?'<button class="wb-link" data-act="history">'+(historyOpen?'收起':'查看')+'修改记录（'+history.length+'）</button>':'')+
      (historyOpen && history.length?'<ol class="wb-history">'+[...history].reverse().map(h=>'<li><b>v'+esc(h.version)+'</b> '+esc(formula(h.after))+'<small>'+esc(dateLabel(h.time))+'</small></li>').join('')+'</ol>':'')+
      (history.length?'<button class="wb-quiet" data-act="restore">恢复上一版判断</button>':'')+'</div>';
  }
  function inspector() {
    const id=w.selected,n=catalog[id];
    const inputs=connections.filter(([,dest])=>dest===id);
    const sources=inputs.length?inputs.map(([src,,label])=>link(src)+' <span>'+label+'</span>').join('<br>'):'创作简报 / 玩法想法';
    let special='';
    if(id==='button'||id==='rule') special+=traceDetails();
    if(id==='rule') special+=ruleControls();
    if(id==='price') special+='<form class="wb-ins-box" data-form="price"><label class="wb-field">升级价格（金币）<input type="number" min="1" max="1000000" step="1" name="price" required value="'+esc(w.price)+'"></label><button class="wb-quiet">应用价格</button></form>';
    if(id==='style') {
      special+='<div class="wb-ins-box"><label class="wb-field">组件强调色<input id="wb-accent" type="color" value="'+esc(w.accent)+'" '+(w.styleLocked?'disabled':'')+'></label><label class="wb-lock"><input type="checkbox" id="wb-lock" '+(w.styleLocked?'checked':'')+'> 锁定手工样式</label></div>';
      if(brief.imageData && /^data:image\/(?:png|jpeg|webp|gif);base64,/.test(brief.imageData)) special+='<figure class="wb-reference"><img src="'+esc(brief.imageData)+'" alt="视觉参考"><figcaption>'+esc(brief.imageNote)+'</figcaption></figure>';
    }
    if(id==='platform') {
      const platform=PLATFORMS[inspectionTarget] || {};
      special+='<div class="wb-ins-box"><label class="wb-field">检查目标<select id="wb-inspect-target">'+optionsFor(project.targets,inspectionTarget)+'</select></label>'+
        '<small>'+(platform.adapter?'已接入构建':'构建待适配')+'</small><p>'+esc(platform.pipeline || '工具链待核对')+'</p><p>'+esc(platform.impact || '')+'</p>'+
        '<small>验证环境</small><p>'+esc(platform.test || '运行环境待核对')+'</p>'+
        (brief.platformAcceptance?.[inspectionTarget]?'<small>手工验收</small><p>'+esc(brief.platformAcceptance[inspectionTarget])+'</p>':'')+
        '<button class="wb-quiet" data-act="delivery">查看构建与验证 '+icon('arrow')+'</button></div>';
    }
    if(id==='goal') {
      special+='<div class="wb-ins-box">'+
        (brief.gameplay?'<small>玩法想法</small><p>'+esc(brief.gameplay)+'</p>':'')+
        (brief.goal?'<small>项目目标</small><p>'+esc(brief.goal)+'</p>':'')+
        '<button class="wb-link" data-act="setup">编辑创作简报</button></div>';
    }
    const prompt=taskPrompt(id,project);
    return '<aside class="wb-inspector"><div class="wb-panel-head">'+icon('gear')+'<b>节点详情</b></div><div class="wb-ins-body"><div class="wb-ins-title wb-'+n.color+'"><span class="wb-nicon">'+icon(n.icon)+'</span><div><small>'+n.domain+'</small><h3>'+n.title+'</h3></div></div><div class="wb-breadcrumb">'+n.path+'</div>'+special+
      '<form data-form="prompt"><label class="wb-field">任务提示词 <small>'+esc(prompt.source)+'</small><textarea name="prompt" required maxlength="4000" rows="4" '+(id==='style' && w.styleLocked?'disabled':'')+'>'+esc(prompt.text)+'</textarea></label><button class="wb-quiet" '+(id==='style'&&w.styleLocked?'disabled':'')+'>保存提示词</button></form>'+
      '<dl class="wb-meta"><dt>输入与来源</dt><dd>'+sources+'</dd><dt>下游引用</dt><dd>'+esc(affected(id))+'</dd><dt>适用平台</dt><dd>'+esc(targetSummary(project.targets))+'</dd><dt>验收条件</dt><dd>'+esc(brief.acceptance || '待填写')+'</dd></dl></div></aside>';
  }

  function tests() {
    const ids=[...new Set(w.runs.map(run=>run.target))];
    const filterRuns=ids.length>4;
    if(filterRuns && !ids.includes(runFilter)) runFilter=ids.includes(target)?target:ids[0];
    const visibleRuns=filterRuns?w.runs.filter(run=>run.target===runFilter):w.runs;
    return '<section class="wb-tests"><div class="wb-tests-head"><div>'+icon('trace')+'<h3>场景回放</h3></div><button class="wb-quiet" data-act="replay">'+icon('play')+' 重放三个场景</button></div>'+
      '<p class="wb-assertion-note">样例预期 · 价格 100 金币，升级后等级与产速均为 2。</p>'+
      (filterRuns?'<label class="wb-run-filter">查看目标记录 <select id="wb-run-target">'+optionsFor(ids,runFilter)+'</select></label>':'')+
      (visibleRuns.length?'<div class="wb-run-list">'+[...visibleRuns].reverse().map(run=>{
        const stale=!currentRecord(run,project);
        const failed=run.cases.filter(item=>!item.pass).length;
        return '<details class="wb-run"><summary><b>'+esc(targetName(run.target))+'</b><span>'+esc(run.environment)+' · v'+esc(run.revision)+' · '+esc(dateLabel(run.time))+'</span><strong class="'+(stale?'wb-muted':failed?'wb-fail':'wb-pass')+'">'+(stale?'待复测':(3-failed)+'/3 通过')+'</strong></summary>'+
          '<div class="wb-table-scroll"><table><thead><tr><th>余额</th><th>预期</th><th>实际结果</th><th>判断</th></tr></thead><tbody>'+
          run.cases.map(c=>'<tr><td>'+esc(c.balance)+'</td><td>'+esc(c.expected.feedback)+' · 余额 '+esc(c.expected.afterBalance)+' / Lv.'+esc(c.expected.level)+' / 产速 '+esc(c.expected.rate)+'</td><td>'+esc(c.actual.feedback)+' · 余额 '+esc(c.actual.afterBalance)+' / Lv.'+esc(c.actual.level)+' / 产速 '+esc(c.actual.rate)+'</td><td>'+(c.pass?'通过':link(c.actual.price!==c.expected.price?'price':'rule'))+'</td></tr>').join('')+'</tbody></table></div></details>';
      }).join('')+'</div>':'<div class="wb-test-baseline">'+expectedCases.map(c=>'<span><b>'+esc(c.balance)+' 金币</b>'+esc(c.feedback)+'</span>').join('')+'</div>')+'</section>';
  }
  function draw() {
    root.innerHTML='<div class="wb"><header class="wb-top"><div><div class="wb-project-name"><i></i>'+esc(project.name)+'</div><h1>设备升级</h1></div><div class="wb-top-actions"><button class="wb-quiet" data-act="template">'+icon('save')+' 存为模板</button><button class="wb-primary" data-act="delivery">下载游戏 '+icon('arrow')+'</button></div></header>'+
      '<div class="wb-layout'+(view==='play'?' wb-play-layout':'')+'">'+(view==='graph'?tree():'')+'<div class="wb-main"><div class="wb-canvas"><div class="wb-canvas-head"><div class="wb-tabs" aria-label="工作台视图"><button data-view="graph" aria-pressed="'+(view==='graph')+'">'+icon('graph')+' 编辑规则</button><button data-view="play" aria-pressed="'+(view==='play')+'">'+icon('play')+' 试玩</button></div><span class="wb-version">'+esc(version())+'</span></div>'+
      (view==='graph'?'<div class="wb-graph"><div class="wb-graph-caption">'+icon('graph')+' 节点关系</div>'+buildGraph(project,liveTrace())+'</div>':preview())+'</div>'+(view==='graph'?tests():'')+'</div>'+(view==='graph'?inspector():'')+'</div><div class="wb-notice" role="status">'+esc(notice)+'</div></div>';
    const el=root.firstElementChild;
    if (codexGuide) el.querySelector('.wb-top').after(codexGuide);
    el.addEventListener('click',click);
    el.addEventListener('change',change);
    el.addEventListener('input',event=>{
      if(event.target.id!=='wb-node-query') return;
      nodeQuery=event.target.value;
      el.querySelector('.wb-tree-groups').innerHTML=treeGroups();
    });
    el.addEventListener('submit',submit);
  }
  function saveAndDraw(msg) {
    notice=msg; persist(); draw();
  }
  function reset() {
    session=initialScenario(w,balance);
    w.trace=null;
  }
  function recordRule(next) {
    const before=w.rule;
    w.rule=next; w.version++; w.candidate=null;
    w.history.push({before,after:next,version:w.version,time:Date.now()});
    reset();
  }
  function replay() {
    for(const id of project.targets) {
      const cases=expectedCases.map(expected=>{
        const balance=expected.balance, actual=evaluateUpgrade(balance,w.price,w.rule);
        const pass=Object.keys(expected).every(k=>expected[k]===actual[k]);
        return {balance,actual,expected,pass};
      });
      w.runs.push({target:id,environment:'编辑器模拟',revision:w.version,key:fingerprint(project,id),briefContext:briefContext(brief),
        time:Date.now(),cases,result:cases.every(c=>c.pass)?'pass':'fail'});
    }
    saveAndDraw('场景回放已保存。');
  }
  function click(event) {
    const btn=event.target.closest('button');
    if (!btn) return;
    if(btn.dataset.node) { select(btn.dataset.node); return; }
    if(btn.dataset.view) {view=btn.dataset.view; notice=''; draw(); return;}
    if(btn.dataset.domain) {
      const d=btn.dataset.domain; if(folded.has(d)) folded.delete(d); else folded.add(d);
      draw(); return;
    }
    switch(btn.dataset.act) {
      case 'setup': api.openSetup(); break;
      case 'template': api.saveTemplate(); break;
      case 'delivery': api.openDelivery(); break;
      case 'reset': reset(); saveAndDraw('场景已恢复到初始余额。'); break;
      case 'attempt': {
        if(session.upgrades) break;
        const actual=evaluateUpgrade(balance,w.price,w.rule);
        session=actual; w.selected='button'; folded.delete('UI');
        w.trace={target,actual,rule:w.rule,revision:w.version,key:fingerprint(project,target),briefContext:briefContext(brief),time:Date.now()};
        saveAndDraw(''); break;
      }
      case 'pick': select('button'); break;
      case 'candidate':
        w.candidate={before:w.rule,after:root.querySelector('#wb-proposed').value}; saveAndDraw('候选规则已就绪。'); break;
      case 'cancel-candidate': w.candidate=null; saveAndDraw('已取消候选修改。'); break;
      case 'apply':
        if(w.candidate && w.candidate.before===w.rule && ['gt','gte'].includes(w.candidate.after)){
          recordRule(w.candidate.after); saveAndDraw('资格判断已更新。');
        }
        break;
      case 'history': historyOpen=!historyOpen; draw(); break;
      case 'restore': {
        const prev=w.history.at(-1);
        if(prev){ recordRule(prev.before); saveAndDraw('已恢复上一版资格判断。'); }
        break;
      }
      case 'replay': replay(); break;
    }
  }
  function change(event) {
    const field=event.target;
    if(field.id==='wb-target'){target=field.value;inspectionTarget=target;runFilter=target;reset();saveAndDraw('已切换试玩目标。');}
    if(field.id==='wb-inspect-target'){inspectionTarget=field.value;draw();}
    if(field.id==='wb-run-target'){runFilter=field.value;draw();}
    if(field.id==='wb-balance'){balance=Number(field.value);reset();saveAndDraw('已切换初始余额。');}
    if(field.id==='wb-lock'){w.styleLocked=field.checked;saveAndDraw(w.styleLocked?'已锁定手工样式。':'已解锁手工样式。');}
    if(field.id==='wb-accent' && !w.styleLocked && /^#[0-9a-f]{6}$/i.test(field.value)){
      w.accent=field.value;w.version++;saveAndDraw('已更新组件强调色。');
    }
  }
  function submit(event) {
    event.preventDefault();
    const form=event.target, fields=new FormData(form);
    if(form.dataset.form==='prompt' && !(w.selected==='style' && w.styleLocked)) {
      const value=String(fields.get('prompt') ?? '').trim();
      if(!value){notice='请填写任务提示词。';draw();return;}
      w.nodes[w.selected]=value;w.version++;saveAndDraw('已保存本节点的任务提示词。');
    }
    if(form.dataset.form==='price'){
      const next=Number(fields.get('price'));
      if(Number.isSafeInteger(next)&&next>0&&next<=1000000&&next!==w.price){
        w.price=next;w.version++;reset();saveAndDraw('已应用新价格，请重放受影响场景。');
      }
    }
  }
  draw();
}
