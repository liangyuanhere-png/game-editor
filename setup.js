import {browserMode} from './editor-service.js';
import {PLATFORMS} from './platforms.js';
import {productionPlan} from './production-plan.js';
import {installLink} from './install-resources.js';
import {mountResearch} from './personal-research.js';
const LANGUAGES = {auto:'按平台推荐', js:'JavaScript', luau:'Luau'};
const GOAL_FIELDS = { start:'起始状态', action:'玩家动作', feedback:'系统反馈', acceptance:'完成条件' };
const TARGET_IDS = Object.keys(PLATFORMS);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const tName = id => PLATFORMS[id]?.name ?? id;
const conflicts = p => (p.targets || []).filter(id => {
  if (p.adapters?.[id] === 'plan') return false;
  const lang = PLATFORMS[id]?.language;
  return Boolean(PLATFORMS[id]?.adapter && lang && p.language && p.language !== 'auto' && p.language !== lang && p.adapters?.[id] !== lang);
});
export function normalizeTargets(project) {
  project.targets ??= [];
  if (Array.isArray(project.later)) {
    project.targets = [...new Set([...project.targets, ...project.later])];
    delete project.later;
  }
}
function platformReady(p) { return p.targets?.some(id => Object.hasOwn(PLATFORMS,id)) && conflicts(p).length === 0; }
function canCreatePrototype(p) {
  return platformReady(p) && Boolean(p.name?.trim() && p.brief?.gameplay?.trim());
}
export function setupReady(p) {
  normalizeTargets(p);
  return canCreatePrototype(p) && ['upgrade','free'].includes(p.brief.loop);
}

export function renderSetup(root, project, api) {
  normalizeTargets(project);
  project.brief ??= {};
  project.adapters ??= {}; project.decisions ??= []; project.language ||= 'auto';
  project.setupStep = project.setupStep === 2 && platformReady(project) ? 2 : 1;
  const b = () => project.brief;
  let search='', status='', suggestion=null, aiPending=false, templateOpen=project.entry==='template' && !project.templateId, chosenTemplate=project.pendingTemplate || project.templateId || '';
  const buildGroup = '可直接构建';
  const groups = new Map();
  const expandedGroups = new Set([buildGroup]);
  const openInfo = new Set();
  let acceptanceId = project.targets[0] || '';
  let summaryExpanded = false;
  let extrasOpen = false;
  let refreshResearch;
  let catalogCollapsed = true, advancedOpen = false;
  let category = '';
  const categories = [...new Set(TARGET_IDS.map(id=>PLATFORMS[id].group))];
  let catalogScroll = 0;
  for (const id of TARGET_IDS) {
    const group = PLATFORMS[id].adapter ? buildGroup : PLATFORMS[id].group;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(id);
  }
  const groupNames = [buildGroup, ...Array.from(groups.keys()).filter(g => g !== buildGroup)].filter(g => groups.has(g));
  const view=document.createElement('section');
  view.className='su';
  root.replaceChildren(view);
  const save=()=>{const ok=api.save();updateNext();return ok;};
  const log=(decision,details)=>project.decisions.push({date:new Date().toISOString(),decision,...details});
  const source=(key,origin)=>{
    b().sources ??= {};
    b().sources[key]=origin;
  };
  function setTarget(id, selected){
    project.targets=project.targets.filter(target=>target!==id);
    if(selected)project.targets.push(id);
    log(selected?'选择平台':'取消平台',{target:id});
    save(); render();
  }
  const title = project.entry==='template' ? '从模板创建' : project.generated ? '项目设置' : '新建项目';
  function field(key,label,placeholder='',opts={}){
    const text=b()[key] || '';
    const src=b().sources?.[key] !== '用户填写' && b().sources?.[key];
    const control=opts.multi ? `<textarea data-key="${key}" rows="${opts.rows || 2}" placeholder="${esc(placeholder)}">${esc(text)}</textarea>` :
      `<input data-key="${key}" value="${esc(text)}" placeholder="${esc(placeholder)}">`;
    return `<label class="su-field"><span>${label}${src ? `<small class="su-origin">${esc(src)}</small>`:''}</span>${control}</label>`;
  }
  function platformRow(id) {
    const p=PLATFORMS[id], selected=project.targets.includes(id);
    const ready=Boolean(p.adapter), info=openInfo.has(id);
    const sourceUrl=/^https?:\/\//i.test(p.source || '') ? p.source : '';
    return `<div class="su-platform" data-platform="${esc(id)}">
      <div class="su-entry" data-selection="${selected}">
        <button class="su-row-info" data-info="${esc(id)}" aria-expanded="${info}" aria-controls="su-info-${esc(id)}" aria-label="${esc(p.name)}，平台详情">
          <i class="su-disclose" aria-hidden="true"></i>
          <span><strong>${esc(p.name)}</strong><small>${esc(p.type)}</small></span>
        </button>${ready?'':`<span class="su-pending-label">仅做计划</span>`}
        <div class="su-pickers"><button data-target="${esc(id)}" aria-pressed="${selected}" aria-label="${esc(p.name)}" title="${selected?'取消选择':'选择'} ${esc(p.name)}"><i aria-hidden="true"></i></button></div>
      </div><div class="su-info" id="su-info-${esc(id)}" ${info?'':'hidden'}>
        <dl>${[['交付物',p.output],['工具链',p.pipeline],['玩家输入',p.inputs],['适配项',p.impact],['验证方式',p.test]].map(([label,value])=>`<dt>${label}</dt><dd>${esc(value)}</dd>`).join('')}</dl>
        ${ready?'':`<a class="su-install-list" href="${esc(installLink(id,project.id,true))}" target="_blank" rel="noopener noreferrer">查看准备清单 ↗</a><a class="su-install-list" data-install="${esc(id)}" href="${esc(installLink(id,project.id))}" target="_blank" rel="noopener noreferrer">打开下一份官方资料 ↗</a>`}
        ${sourceUrl?`<a href="${esc(sourceUrl)}" target="_blank" rel="noreferrer">查看平台文档 ↗</a>`:''}
      </div></div>`;
  }
  function catalog() {
    const tokens=search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    let total=0;
    const body=groupNames.map(group=>{
      const ids=groups.get(group).filter(id=>{
        const p=PLATFORMS[id];
        if(category && p.group!==category)return false;
        const terms=[id,p.name,p.type,p.aliases,p.group,p.pipeline,group].join(' ').toLocaleLowerCase();
        return tokens.every(word=>terms.includes(word));
      });
      if(!ids.length)return '';
      total+=ids.length;
      const filtered=tokens.length>0 || Boolean(category);
      const open=filtered || expandedGroups.has(group);
      return `<section class="su-category"><button class="su-group" data-group="${esc(group)}" aria-expanded="${open}" ${filtered?'disabled':''}><i aria-hidden="true"></i><span>${esc(group)}</span><small>${ids.length}</small></button>
        ${open?ids.map(platformRow).join(''):''}</section>`;
    }).join('');
    return body || '<p class="su-empty" role="status">未找到匹配的平台，可更改关键词或分类。</p>';
  }
  function summary() {
    const current=project.targets;
    const editable=project.setupStep===1;
    function chips(ids) {
      if(!ids.length)return '';
      return ids.map(id=>`<span class="su-chip ${PLATFORMS[id]?.adapter?'':'is-pending'}" title="${esc(tName(id))} · ${PLATFORMS[id]?.adapter?'可构建':'待适配'}"><i aria-hidden="true"></i>${esc(tName(id))}${editable?`<button data-remove="${esc(id)}" aria-label="移除 ${esc(tName(id))}">×</button>`:''}</span>`).join('');
    }
    const pending=current.filter(id=>!PLATFORMS[id]?.adapter).length;
    return `<aside><div class="su-plan"><h3>已选平台 <small>${current.length}</small></h3>
      <div class="su-chips">${chips(current)}</div>
      ${pending?`<p class="su-pending">有 ${pending} 个平台暂时只能记录在计划里。想下载可玩的网页游戏，可以同时勾选 itch.io。</p>`:''}
      ${current.length?`<details class="su-tests" ${summaryExpanded?'open':''}><summary>验证要求</summary><ul>${current.map(id=>`<li><strong>${esc(tName(id))}</strong> ${esc(PLATFORMS[id]?.test || '待核对')}</li>`).join('')}</ul></details>`:''}
      </div></aside>`;
  }
  function compatibility(){
    const issues=conflicts(project);
    const adopted=project.targets.filter(id=>PLATFORMS[id]?.adapter && project.adapters[id]===PLATFORMS[id]?.language && project.language!=='auto' && project.language!==project.adapters[id]);
    return `<div class="su-compat"><label class="su-language"><span>语言偏好</span><select data-action="language">${Object.entries(LANGUAGES).map(([k,v])=>`<option value="${k}" ${project.language===k?'selected':''}>${v}</option>`).join('')}</select></label>
      ${issues.map(id=>`<div class="su-issue"><strong>${tName(id)} 需要适配</strong><p>当前偏好为 ${LANGUAGES[project.language]}，${tName(id)} 的导出器使用 ${LANGUAGES[PLATFORMS[id].language]}。</p><div><button data-adapt="${id}">此目标采用 ${LANGUAGES[PLATFORMS[id].language]}</button><button data-plan="${id}">仅保留在计划中</button><button data-auto>使用平台推荐</button><button data-remove="${id}">取消选择此平台</button></div></div>`).join('')}
      ${project.targets.filter(id=>project.adapters[id]==='plan').map(id=>`<p class="su-meta">${esc(tName(id))} 已留在计划中。 <button data-adapt="${esc(id)}">启用平台工具链</button></p>`).join('')}
      ${adopted.map(id=>`<p class="su-meta">${tName(id)} 已采用独立的 ${PLATFORMS[id].pipeline} 工具链。</p>`).join('')}
      </div>`;
  }
  function renderPlatforms() {
    const quick = (id,title,caption) => `<button class="su-quick" data-quick-target="${id}" aria-pressed="${project.targets.includes(id)}"><span><strong>${title}</strong><small>${caption}</small></span><i aria-hidden="true"></i></button>`;
    return `<div class="su-grid su-platform-grid"><div class="su-main">
      <div class="su-quick-options">${quick('itch','网页游戏 · itch.io','在浏览器里试玩，做完可以下载网页游戏。')}${quick('roblox','Roblox','设备升级模板可导出到 Studio，其他玩法先记入计划。')}</div>
      <div class="su-library-head"><button class="su-fold" data-click="catalog" aria-expanded="${!catalogCollapsed}" aria-controls="su-browser">${catalogCollapsed?'浏览所有平台':'收起平台目录'}</button></div>
      <div id="su-browser" ${catalogCollapsed?'hidden':''}><div class="su-tools"><label class="su-search"><i aria-hidden="true"></i><input data-action="search" type="search" aria-label="搜索发布平台" value="${esc(search)}" placeholder="输入平台名，如 Steam"></label>
      <select data-action="category" aria-label="筛选平台分类"><option value="">全部分类</option>${categories.map(g=>`<option value="${esc(g)}" ${g===category?'selected':''}>${esc(g)}</option>`).join('')}</select></div>
      <div class="su-columns"><span>发布平台</span><span>选择</span></div>
      <div class="su-catalog">${catalog()}</div></div></div>
      <div class="su-selection">${summary()}<details class="su-advanced-platforms" ${advancedOpen || conflicts(project).length?'open':''}><summary>编程语言（可选）</summary>${compatibility()}</details></div></div>`;
  }
  function templateBox(){
    const ts=api.templates || [];
    const template=ts.find(t=>t.id===chosenTemplate);
    let preview='';
    if(template) {
      const labels={goal:'项目目标',gameplay:'核心玩法',loop:'核心循环',theme:'题材',style:'视觉风格',genre:'游戏类型',original:'创作原文',
        reference:'参考游戏',imageData:'参考图',imageNote:'参考图用途',platformAcceptance:'逐平台验收',price:'升级价格',rule:'资格判断',accent:'按钮颜色',styleLocked:'样式锁定',nodes:'节点配置',...GOAL_FIELDS};
      const inherited=[], replaced=[];
      for(const [incoming, prior] of [[template.brief,b()],[template.work,project.work]]) {
        for(const [key,value] of Object.entries(incoming || {})){
          if(!labels[key] || (project.work?.styleLocked && ['accent','style','styleLocked'].includes(key))) continue;
          inherited.push(labels[key]);
          if(prior?.[key]!==undefined && prior[key]!=='' && JSON.stringify(prior[key])!==JSON.stringify(value))replaced.push(labels[key]);
        }
      }
      const scopes={project:'整套项目',gameplay:template.personal?'接物玩法':'玩法与数值',ui:template.personal?'结算 UI':'升级卡 UI'};
      if(template.personal){
        const labels={missLimit:'漏接上限',itemName:'物品名称',itemIcon:'物品外观',input:'移动操作',resultTitle:'结算标题'};
        for(const [key,value] of Object.entries(template.personal.config || {})){
          if(labels[key])inherited.push(labels[key]+' · '+value);
        }
      }
      preview=`<div class="su-template-preview"><p><strong>${esc(scopes[template.scope] || template.scope)} · v${esc(template.version)}</strong> 来自 ${esc(template.sourceName)}</p>
        <dl><dt>带入内容</dt><dd>${inherited.map(esc).join('、') || '按分支带入'}</dd>
        <dt>覆盖当前值</dt><dd>${replaced.map(esc).join('、') || '无冲突'}</dd>
        <dt>平台绑定</dt><dd><details><summary>查看 ${project.targets.length} 项目标与验证要求</summary><ul>${project.targets.map(id=>`<li><b>${esc(tName(id))}</b> · ${esc(PLATFORMS[id]?.pipeline || '待适配')}。 ${esc(PLATFORMS[id]?.test || '待核对')}</li>`).join('')}</ul></details></dd></dl>
        ${project.work?.styleLocked?'<p>本项目已锁定手工样式。</p>':''}</div>`;
    }
    return `<div class="su-templates"><label class="su-field"><span>套用模板</span><select data-action="template"><option value="">选择模板</option>${ts.map(t=>`<option value="${esc(t.id)}" ${chosenTemplate===t.id?'selected':''}>${esc(t.name)} · v${esc(t.version || 1)}</option>`).join('')}</select></label>
      ${preview}<button data-click="apply-template" ${template?'':'disabled'}>应用所选模板</button>
      ${project.lineage?.length?`<p class="su-meta">已采用 · ${project.lineage.map(t=>esc(t.name)+' v'+esc(t.version)).join('、')}</p>`:''}</div>`;
  }
  function renderBrief(){
    const info=b();
    const templatePicker=`<details class="su-option" ${templateOpen?'open':''}><summary>套用模板</summary>${templateBox()}</details>`;
    const names=project.targets.map(tName);
    const label=names.length>2 ? names.slice(0,2).join('、')+` 等 ${names.length} 个平台` : names.join('、');
    const planned=project.targets.filter(id=>project.adapters[id]==='plan' || !(b().loop==='upgrade' ? PLATFORMS[id]?.adapter : PLATFORMS[id]?.adapter==='web'));
    return `<div class="su-brief-card">
      <div class="su-brief-targets"><span title="${esc(names.join('、'))}">${project.targets.length===1 && project.targets[0]==='itch'?'网页游戏 · itch.io':esc(label)}</span><button data-click="first">更改平台</button></div>
      ${project.entry==='template'?templatePicker:''}
      <div class="su-essential"><label class="su-field"><span>游戏名称</span><input data-name maxlength="160" value="${esc(project.name)}" placeholder="给游戏起个名字" autocomplete="off"></label>
      ${field('gameplay','玩家要做什么？','例如：用篮子接苹果，漏接三次就结束。',{multi:true,rows:3})}</div>
      ${planned.length?`<p class="su-capability-note">${esc(planned.map(tName).join('、'))} 暂时只能保存为这款游戏的发布计划。${planned.length===names.length?'想下载可玩的网页版本，可以在「更改平台」中勾选 itch.io。':''}</p>`:''}
      <details class="su-extras" ${extrasOpen?'open':''}><summary>更多选项与模板</summary>
      <div class="su-extra-sections">
      ${!project.generated && b().loop!=='upgrade'?'<div class="su-alt-template"><button data-click="upgrade">使用设备升级模板</button><p>把当前想法放进固定的金币升级玩法中。</p></div>':''}
      <div data-research></div>
      <section class="su-production"><h2>各平台可以导出什么</h2>
      ${productionPlan(project).map(p=>`<details><summary><strong>${esc(p.name)}</strong><span>${esc(p.capability)}</span></summary><p>${esc(p.inputs)}</p><p data-plan-acceptance="${esc(p.id)}">${esc(p.acceptance)}</p></details>`).join('')}</section>
      <section><h2>游戏设定</h2>
      <div class="su-fields">${field('genre','游戏类型')}${field('theme','题材')}${field('style','视觉风格')}${field('goal','项目目标')}</div>
      ${field('original','创作原文','',{multi:true})}
      ${project.entry==='template'?'':templatePicker}
      </section><section><div class="su-bar"><h2>开始、操作与结束条件</h2>${browserMode?'':`<button data-click="ai" ${aiPending?'disabled':''}>${aiPending?'正在整理…':'用 Ollama 生成建议'}</button>`}</div>
      <div class="su-fields">${Object.entries(GOAL_FIELDS).map(([key,label])=>field(key,label,'',{multi:true})).join('')}</div>
      ${suggestion ? `<div class="su-candidate"><h3>AI 建议 · 待确认</h3><dl>${Object.entries(GOAL_FIELDS).map(([k,v])=>`<dt>${v}</dt><dd>${esc(suggestion[k])}</dd>`).join('')}</dl><button data-click="accept-ai">采用四项建议</button> <button data-click="reject-ai">舍弃建议</button></div>`:''}
      <div class="su-acceptance"><label class="su-field"><span>逐平台验收</span><select data-action="acceptance">${project.targets.map(id=>`<option value="${esc(id)}" ${id===acceptanceId?'selected':''}>${esc(tName(id))}</option>`).join('')}</select></label>
        <label class="su-field"><span>${esc(tName(acceptanceId))} 验收条件</span><textarea data-accept-target="${esc(acceptanceId)}" rows="2">${esc(info.platformAcceptance?.[acceptanceId] || '')}</textarea></label></div>
      <p class="su-meta" role="status">${esc(status)}</p></section>
      <section><h2>参考资料</h2>${field('reference','参考游戏与借鉴维度','',{multi:true})}
      <label class="su-field"><span>参考图</span><input data-action="image" type="file" accept="image/png,image/jpeg,image/webp"></label><small role="status" class="su-image-status"></small>
      ${/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(info.imageData || '')?`<div class="su-img"><img src="${esc(info.imageData)}" alt="项目参考图"><button data-click="remove-image">移除参考图</button></div>`:''}
      ${field('imageNote','图片用途','',{multi:true})}</section>
      </div></details></div>`;
  }
  function updateNext(){
    const btn=view.querySelector('[data-click=next]');
    if(!btn)return;
    const ready=project.setupStep===1?platformReady(project):canCreatePrototype(project);
    btn.disabled=!ready;
    const sync=project.setupStep===2 && project.generated && api.briefChanged();
    if(project.setupStep===2 && project.generated)btn.textContent=sync?'保存想法并返回游戏 →':'返回游戏 →';
    const templateButton=view.querySelector('[data-click=upgrade]');
    if(templateButton)templateButton.disabled=!ready;
    const hint=view.querySelector('.su-hint');
    if(project.setupStep===1) hint.textContent = !project.targets.length?'先勾选一个平台，也可以多选。':conflicts(project).length?'在「编程语言」里选用平台推荐的语言。':'';
    else hint.textContent = !project.name?.trim() ? '先给游戏起个名字。' : !b().gameplay?.trim() ? '写一句玩家的操作，就可以继续。' : '';
  }
  function foldCatalog(collapsed){
    if(collapsed===catalogCollapsed)return;
    const panel=view.querySelector('.su-catalog');
    const toggle=view.querySelector('[data-click=catalog]');
    if(collapsed)catalogScroll=panel.scrollTop;
    catalogCollapsed=collapsed;
    view.querySelector('#su-browser').hidden=collapsed;
    if(!collapsed)panel.scrollTop=catalogScroll;
    toggle.setAttribute('aria-expanded',String(!collapsed));
    toggle.textContent=collapsed?'浏览所有平台':'收起平台目录';
  }
  function render(){
    const extras=view.querySelector('.su-extras'), template=view.querySelector('.su-option');
    if(extras)extrasOpen=extras.open;
    if(template)templateOpen=template.open;
    const advanced=view.querySelector('.su-advanced-platforms');
    if(advanced)advancedOpen=advanced.open;
    const previousPanel=view.querySelector('.su-catalog');
    if(previousPanel && !catalogCollapsed)catalogScroll=previousPanel.scrollTop;
    const first=project.setupStep===1;
    if(!project.targets.includes(acceptanceId))acceptanceId=project.targets[0] || '';
    view.innerHTML=`<div class="su-wrap ${first?'su-compact':'su-brief'}"><div class="su-path"><button data-click="projects">项目库</button><span>/</span>${esc(title)}</div>
      <div class="su-heading"><div><h1>${first?'想让玩家在哪里玩？':project.generated?'修改游戏想法':'写下你的游戏玩法'}</h1><p>${first?'第一次做游戏，可以先选网页游戏。以后还能更改。':project.generated?(project.personal?.version?.kind==='catch'?'这里保存游戏说明。要改变实际规则，请在「调整玩法」中修改。':project.personal?.version?.kind==='html'?'这里保存游戏说明。要改变游戏内容，请在试玩页更新游戏代码。':'保存想法后可以回到项目继续制作。'):project.entry==='example'?'可以直接用下面的玩法开始，也可以先改名字或漏接次数。':'写下玩家怎么操作，以及什么时候赢或输。之后可以继续修改。'}</p></div></div>
      ${first?renderPlatforms():renderBrief()}
      <footer class="su-actions"><span class="su-hint" aria-live="polite"></span><div><button data-click="draft">保存并回到项目库</button><button class="su-primary" data-click="next">${first?'下一步：写玩法':b().loop==='upgrade'?'打开设备升级工作台':'开始制作'} <span aria-hidden="true">→</span></button></div></footer></div>`;
    refreshResearch=first ? null : mountResearch(view.querySelector('[data-research]'),project,save);
    if(first && !catalogCollapsed)view.querySelector('.su-catalog').scrollTop=catalogScroll;
    updateNext();
  }
  function goStep(n) {
    if(n===2 && !platformReady(project)) return;
    project.setupStep=n; save(); render(); view.scrollIntoView({block:'start'});
  }
  view.addEventListener('input',e=>{
    const el=e.target;
    if(el.matches('[data-action=search]')) {
      search=el.value; foldCatalog(false);
      const panel=view.querySelector('.su-catalog');
      panel.innerHTML=catalog(); panel.scrollTop=0; return;
    }
    if(el.matches('[data-key]')) {
      b()[el.dataset.key]=el.value; source(el.dataset.key,'用户填写');
      if(['gameplay','reference'].includes(el.dataset.key))refreshResearch?.();
    }
    else if(el.matches('[data-name]')) project.name=el.value;
    else if(el.matches('[data-accept-target]')) {
      b().platformAcceptance ??= {}; b().platformAcceptance[el.dataset.acceptTarget]=el.value;
      const plan=productionPlan(project).find(p=>p.id===el.dataset.acceptTarget);
      view.querySelector(`[data-plan-acceptance="${CSS.escape(plan.id)}"]`).textContent=plan.acceptance;
    } else return;
    save(); updateNext();
  });
  view.addEventListener('change',async e=>{
    const el=e.target, action=el.dataset.action;
    if(action==='category'){
      category=el.value; foldCatalog(false);
      const panel=view.querySelector('.su-catalog');
      panel.innerHTML=catalog();panel.scrollTop=0;
    }else if(action==='acceptance'){acceptanceId=el.value;render();view.querySelector('[data-action=acceptance]').focus();}
    else if(action==='language'){
      log('更换语言偏好',{from:project.language,to:el.value});
      project.language=el.value; project.adapters={}; save(); render();
    }else if(action==='template'){chosenTemplate=el.value; templateOpen=true; render();}
    else if(action==='image' && el.files[0]){
      const file=el.files[0];
      const report=text=>{const out=view.querySelector('.su-image-status'); if(out) out.textContent=text;};
      if(!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>1024*1024){
        report('请选择 1 MB 以内的 PNG、JPEG 或 WebP 图片。'); el.value=''; return;
      }
      try{
        const data=await new Promise((resolve,reject)=>{const r=new FileReader(); r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file);});
        if(!view.isConnected) return;
        const image=new Image(); image.src=data; await image.decode();
        if(!view.isConnected) return;
        b().imageData=data; source('imageData','用户上传'); save(); render();
      }catch { report('图片读取失败，请重新选择。'); }
    }
  });
  view.addEventListener('keydown',e=>{
    if(e.isComposing) return;
    const input=view.querySelector('[data-action=search]');
    if(!input)return;
    if(e.key==='/' && !e.target.matches('input,textarea,select')){
      e.preventDefault();foldCatalog(false);input.focus();return;
    }
    if(e.target===input && e.key==='Escape'){e.preventDefault();input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));}
    if(e.target===input && e.key==='ArrowDown'){
      foldCatalog(false);
      const first=view.querySelector('.su-catalog button:not(:disabled)');
      if(first){e.preventDefault();first.focus();}
    }
  });
  view.addEventListener('toggle',e=>{
    if(e.target.matches('.su-tests'))summaryExpanded=e.target.open;
  },true);
  view.addEventListener('click',async e=>{
    const el=e.target.closest('button'); if(!el || el.disabled) return;
    if(el.hasAttribute('data-group')){
      const group=el.dataset.group;
      if(expandedGroups.has(group))expandedGroups.delete(group);else expandedGroups.add(group);
      const panel=view.querySelector('.su-catalog'),position=panel.scrollTop;
      panel.innerHTML=catalog();panel.scrollTop=position;
      view.querySelector(`[data-group="${CSS.escape(group)}"]`).focus({preventScroll:true});return;
    }
    if(el.hasAttribute('data-info')){
      const id=el.dataset.info,open=!openInfo.has(id);
      if(open)openInfo.add(id);else openInfo.delete(id);
      el.setAttribute('aria-expanded',String(open));
      view.querySelector('#su-info-'+CSS.escape(id)).hidden=!open;return;
    }
    if(el.hasAttribute('data-remove')){
      setTarget(el.dataset.remove,false);
      view.querySelector(catalogCollapsed?'[data-click=catalog]':'[data-action=search]').focus({preventScroll:true});return;
    }
    if(el.hasAttribute('data-target') || el.hasAttribute('data-quick-target')) {
      const quick=el.hasAttribute('data-quick-target');
      const id=quick?el.dataset.quickTarget:el.dataset.target;
      setTarget(id,!project.targets.includes(id));
      view.querySelector(`[${quick?'data-quick-target':'data-target'}="${CSS.escape(id)}"]`)?.focus({preventScroll:true});return;
    }
    if(el.hasAttribute('data-auto')){
      log('使用按平台推荐的工具链',{from:project.language});
      project.language='auto';project.adapters={};save();render();return;
    }
    if(el.hasAttribute('data-adapt')){
      const id=el.dataset.adapt; project.adapters[id]=PLATFORMS[id].language;
      log('采用平台适配工具链',{target:id,language:project.adapters[id]});save();render();return;
    }
    if(el.hasAttribute('data-plan')){
      project.adapters[el.dataset.plan]='plan'; save(); render(); return;
    }
    switch(el.dataset.click){
      case 'catalog': foldCatalog(!catalogCollapsed);el.focus({preventScroll:true});break;
      case 'draft': if(save()!==false)api.openProjects(); break;
      case 'projects': api.openProjects(); break;
      case 'first': goStep(1); break;
      case 'next':
        if(project.setupStep===1){goStep(2);return;}
        if(!canCreatePrototype(project))return;
        if(b().loop==='upgrade' || project.generated && !api.briefChanged()){api.openWorkbench();return;}
        view.inert=true;
        view.querySelector('.su-hint').textContent='正在根据玩法和目标平台创建项目…';
        try{await api.startFreeProject();}
        catch(error){view.querySelector('.su-hint').textContent=error.message;}
        finally{view.inert=false;}
        return;
      case 'upgrade':
        if(!canCreatePrototype(project) || project.generated)return;
        if(b().loop!=='upgrade'){
          log('选择设备升级原型',{from:b().loop || null,to:'upgrade'});
          b().loop='upgrade';source('loop','用户选择');
        }
        api.openWorkbench(); break;
      case 'apply-template': {
        if(!platformReady(project))return;
        const t=api.templates.find(x=>x.id===chosenTemplate);
        if(!t || api.applyTemplate(t.id)===false) return;
        for(const key of Object.keys(t.brief || {})){
          if(key in b() && !['sources','suggestionHistory'].includes(key) && !(project.work.styleLocked && key==='style'))source(key,'模板继承');
        }
        project.templateId=t.id; project.pendingTemplate='';
        status='已应用模板，可继续组合其他分支。'; save(); render(); break;
      }
      case 'remove-image': b().imageData='';save();render();break;
      case 'ai': {
        if(browserMode)return;
        const values=Object.keys(GOAL_FIELDS).map(k=>b()[k]);
        aiPending=true; suggestion=null; status='正在根据当前简报整理建议…'; render();
        try{
          const card=await api.suggest(project);
          if(!Object.keys(GOAL_FIELDS).every(key=>typeof card?.[key]==='string' && card[key].trim()))throw Error('模型返回的目标卡不完整，请重试。');
          suggestion=card;
          status=values.some((v,i)=>v!==b()[Object.keys(GOAL_FIELDS)[i]])?'生成过程中目标卡已编辑。请比较后决定是否采用建议。':'采用后会替换当前目标卡中的四项内容。';
        }catch(err){status=String(err?.message || '无法生成建议，请稍后重试。');}
        finally{aiPending=false;if(view.isConnected)render();}
        break;
      }
      case 'accept-ai':
        if(suggestion){
          b().suggestionHistory ??= [];
          b().suggestionHistory.push({date:new Date().toISOString(),suggestion:{...suggestion},previous:Object.fromEntries(Object.keys(GOAL_FIELDS).map(k=>[k,b()[k] || '']))});
          for(const key of Object.keys(GOAL_FIELDS)){b()[key]=suggestion[key];source(key,'AI 建议 · 已确认');}
          suggestion=null;status='已采用建议，可继续修改。';save();render();
        }break;
      case 'reject-ai': suggestion=null;status='已舍弃这次建议。';render();break;
    }
  });
  render();
}
