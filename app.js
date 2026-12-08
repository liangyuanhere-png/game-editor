import {browserMode, editorFetch, storagePrefix} from './editor-service.js';
import {installLink} from './install-resources.js';
import {renderSetup, setupReady, normalizeTargets} from './setup.js';
import {PLATFORMS} from './platforms.js';
import {renderWorkbench} from './workbench.js';
import {renderPersonalWorkbench,applyPersonalTemplate} from './personal-workbench.js';
import {deliveryAdapter,productionPlan} from './production-plan.js';
import {researchContext} from './personal-research.js';
import {createCodexGuide} from './codex-guide.js';
import {renderCreatorGuide} from './creator-guide.js';

const root = document.querySelector('#app');
const status = document.querySelector('#saveState');
const dialog = document.querySelector('#dialog');
const navProject = document.querySelector('#nav-project');
// Keep the original storage namespaces so existing local projects and downloads remain available.
const projectKey = storagePrefix + 'qigou.v1.project.';
const templateKey = storagePrefix + 'qigou.v1.template.';
const channelName = id => PLATFORMS[id]?.name || id;
function targetSummary(ids = []) {
  const names = ids.slice(0, 3).map(channelName).join(' / ');
  return ids.length > 3 ? names + ' 等 ' + ids.length + ' 个目标' : names;
}
let deliveryTarget = '';
const scopes = {gameplay:'升级玩法', ui:'升级卡 UI', project:'整套项目'};
const builtin = {
  id:'builtin-upgrade', name:'首次设备升级', scope:'project', version:1, sourceName:'编辑器内置样例',
  brief:{loop:'upgrade',goal:'验证首次设备升级',gameplay:'玩家消耗金币升级设备，升级后生产速度提高。',theme:'温室工坊',style:'石墨灰控制台与蓝色操作按钮',
    start:'设备 1 级，升级价 100 金币，初始产速 1 单位／秒。',action:'查看价格，触发一次升级。',
    feedback:'成功后升至 2 级，产速变为 2 单位／秒。余额不足时显示差额。',
    acceptance:'余额 80 时还差 20，100 时可升级且余额归零，120 时升级后剩余 20。'},
  work:{price:100,rule:'gte',accent:'#668cff'},
};
let project, savedRaw, view, timer;
const api = {
  createCodexGuide, save, openDelivery:()=>navigate('delivery'),openSetup:()=>navigate('setup'),openProjects:()=>navigate('projects'),
  openGuide:section=>navigate('guide',section), startExample:()=>fresh('example'), startIdea:()=>fresh('idea'), openTasks:()=>navigate('work','versions'), openImport:()=>navigate('work','import'),
  startOrResume(){
    if(project) navigate(ready() && !briefChanged()?'work':'setup');
    else fresh();
  },
  openWorkbench(){ project.generated=true; if(save()) navigate('work'); },
  get templates(){return [builtin,...all(templateKey)]},applyTemplate,saveTemplate,startFreeProject,briefChanged,
  storeTemplate(record){
    const template={...record,id:crypto.randomUUID(),sourceId:project.id,sourceName:project.name,
      updated:new Date().toISOString(),version:record.version || 1,suggestedTargets:[...project.targets]};
    try{localStorage.setItem(templateKey+template.id,JSON.stringify(template));notify('模板已保存到项目库');return true;}
    catch{notify('模板保存失败，请检查本机存储空间。');return false;}
  },
  async suggest(p){
    const response=await editorFetch('/api/suggest',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(personalSpec(p))});
    const result=await response.json(); if(!response.ok) throw new Error(result.error || '生成失败'); return result;
  }
};
function creationContext(p){
  return {language:p.language,platforms:productionPlan(p),research:researchContext(p)};
}
function personalSpec(p){
  const {imageData,sources,suggestionHistory,...brief}=p.brief;
  return {name:p.name,targets:p.targets,brief:{...brief,loop:'free'},context:creationContext(p)};
}
function briefChanged(){
  return Boolean(project?.personal && project.personal.specSnapshot!==JSON.stringify(personalSpec(project)));
}
async function startFreeProject(){
  const owner=project;
  if(!save())throw Error('请先保存当前简报，再生成版本。');
  const previous=savedRaw;
  const spec=personalSpec(owner), previousGame=owner.personal;
  const payload=previousGame?{revision:previousGame.version.revision,spec}:{id:owner.id,...spec,config:owner.personalConfig};
  const path=previousGame?'/api/personal/projects/'+encodeURIComponent(owner.id):'/api/personal/generate';
  const response=await editorFetch(path,{method:previousGame?'PATCH':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const version=await response.json();
  if(!response.ok)throw Error(version.error || '生成失败，请重试。');
  if(localStorage.getItem(projectKey+owner.id)!==previous)throw Error('简报已在另一处修改，请重新打开项目核对。');
  owner.personal=previousGame || {history:[],runs:[]};
  owner.personal.version=version;
  if(!owner.personal.history.some(v=>v.revision===version.revision))owner.personal.history.push(version);
  owner.personal.specSnapshot=JSON.stringify(spec);
  owner.brief.loop='free';owner.generated=true;
  if(owner===project){
    if(!save())throw Error('版本已生成，保存项目记录失败。');
    if(view==='setup')navigate('work',!browserMode && !previousGame && version.kind==='pending' ? 'start-codex' : undefined);
  }else{
    localStorage.setItem(projectKey+owner.id,JSON.stringify(owner));
    if(view==='projects'){root.replaceChildren();renderLibrary();}
  }
}
function el(tag,content,cls){
  const item=document.createElement(tag);
  if(content!==undefined) item.textContent=content;
  if(cls) item.className=cls;
  return item;
}
function button(text,fn,primary=false){
  const b=el('button',text,'btn'+(primary?' primary':'')); b.type='button'; b.onclick=fn;return b;
}
function all(prefix){
  const items=[];
  for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i); if(!key?.startsWith(prefix)) continue;
    try{const item=JSON.parse(localStorage.getItem(key));if(item?.id) items.push(item);}catch{/* Retain unreadable records in storage. */}
  }
  return items.sort((a,b)=>(b.updated||'').localeCompare(a.updated||''));
}
function notify(message){
  clearTimeout(timer);document.querySelector('#toast').textContent=message;
  timer=setTimeout(()=>document.querySelector('#toast').textContent='',4500);
}
function save(){
  if(!project) return false;
  try{
    if(localStorage.getItem(projectKey+project.id)!==savedRaw) throw new Error('项目已在其他标签页更改。请先从项目库重新打开。');
    project.updated=new Date().toISOString();
    const raw=JSON.stringify(project);localStorage.setItem(projectKey+project.id,raw);savedRaw=raw;
    status.textContent='已保存';status.dataset.error='false';updateNav();return true;
  }catch(e){
    status.textContent='保存失败';status.dataset.error='true';notify(e.name==='QuotaExceededError'?'浏览器存储空间不足。请缩小参考图后再次保存。':e.message);return false;
  }
}
function fresh(entry='blank',template=null){
  deliveryTarget='';
  project={id:crypto.randomUUID(),name:'',entry,targets:[],language:'auto',brief:{},work:{},builds:[],lineage:[],setupStep:0};
  if(entry==='example' || entry==='idea'){
    project.targets=['itch'];
    project.setupStep=2;
    if(entry==='example'){
      project.name='接苹果';
      project.brief.gameplay='用篮子接苹果，漏接三次结束。';
    }
  }
  if(template)project.pendingTemplate=template;
  savedRaw=null;status.textContent='草稿';status.dataset.error='false';navigate('setup');
}
function loadProject(id){
  const raw=localStorage.getItem(projectKey+id);
  if(!raw)return false;
  const loaded=JSON.parse(raw);
  deliveryTarget='';
  savedRaw=raw;project=loaded;normalizeTargets(project);
  status.textContent='已保存';status.dataset.error='false';return true;
}
function openProject(p){
  if(loadProject(p.id))api.startOrResume();
}
function ready(){
  return Boolean(project?.generated && setupReady(project));
}
function updateNav(){
  const inProject = Boolean(project && !['projects','guide'].includes(view));
  status.hidden = !inProject && status.dataset.error !== 'true';
  navProject.hidden = !inProject;
  navProject.textContent = inProject ? project.name?.trim() || '未命名项目' : '';
  navProject.title = navProject.textContent;
  document.querySelectorAll('[data-nav]').forEach(b=>{
    b.disabled=(!project && b.dataset.nav==='setup') || (['work','delivery'].includes(b.dataset.nav) && !ready());
    b.title=b.disabled ? (project ? '完成游戏想法后可用' : '打开项目后可用') : b.textContent.trim();
    if(b.dataset.nav===view){
      b.setAttribute('aria-current','page');
      document.title = [b.title,navProject.textContent,'game sandbox'].filter(Boolean).join(' · ');
    }else b.removeAttribute('aria-current');
  });
}
function navigate(to, workTab, fromHistory=false){
  if(['work','delivery'].includes(to)&&!ready())to='setup';
  if(to==='setup' && !project)to='projects';
  if(to==='delivery' && briefChanged()){to='setup';notify('请将简报修改保存到版本，再构建此项目。');}
  if(!fromHistory && (to==='guide')!==(location.hash==='#guide')){
    const url=new URL(location.href);
    history.replaceState({view,projectId:project?.id},'');
    url.hash=to==='guide'?'guide':'';
    history.pushState({view:to,projectId:project?.id},'',url);
  }else if(!fromHistory){
    history.replaceState({view:to,projectId:project?.id},'');
  }
  view=to;root.replaceChildren();updateNav();
  if(to==='guide') renderCreatorGuide(root,project,api,workTab);
  if(to==='projects') renderLibrary();
  if(to==='setup') renderSetup(root,project,api);
  if(to==='work') (project.brief.loop==='free'?renderPersonalWorkbench:renderWorkbench)(root,project,api,workTab);
  if(to==='delivery') renderDelivery();
  if(to==='work' && workTab==='import'){
    root.querySelector('[name=gameHtml]')?.focus();
  }else if(workTab!=='ai'){
    window.scrollTo(0,0);
    const heading=root.querySelector('h1');
    if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
  }
}
function modal(title,create,submit){
  dialog.replaceChildren();const form=el('form'),heading=el('h2',title);heading.id='dialog-title';
  dialog.setAttribute('aria-labelledby',heading.id);form.append(heading);create(form);
  const actions=el('div',undefined,'btns');const ok=el('button','确认','btn primary');ok.type='submit';
  actions.append(button('取消',()=>dialog.close()),ok);form.append(actions);
  form.onsubmit=e=>{e.preventDefault();if(submit(new FormData(form))!==false)dialog.close();};
  dialog.append(form);dialog.showModal();
}
function field(form,title,name,choices=null,value=''){
  const label=el('label',title);const input=el(choices?'select':'input');
  if(choices)Object.entries(choices).forEach(([k,v])=>input.add(new Option(v,k)));
  input.name=name;input.required=true;if(value)input.value=value;if(!choices)input.maxLength=500;
  label.append(input);form.append(label);return input;
}
function templateData(scope){
  const b=project.brief,w=project.work;
  const fields=scope==='ui'?['style']:['loop','gameplay','goal','start','action','feedback','acceptance'];
  const brief=Object.fromEntries(Object.entries(b).filter(([k])=>scope==='project'||fields.includes(k)));
  const work={};
  for(const k of ['rule','price','accent','styleLocked']){
    if(w[k]===undefined || scope==='gameplay' && ['accent','styleLocked'].includes(k) || scope==='ui' && ['price','rule'].includes(k))continue;
    work[k]=structuredClone(w[k]);
  }
  if(w.nodes){
    const allowed=scope==='ui'?['style','button']:scope==='gameplay'?['goal','price','rule','result']:Object.keys(w.nodes);
    work.nodes=Object.fromEntries(Object.entries(w.nodes).filter(([id])=>allowed.includes(id)));
  }
  return {brief:structuredClone(brief),work};
}
function saveTemplate(){
  modal('保存为可复用模板',f=>{
    field(f,'模板名称','name',null,project.name+' · 升级');field(f,'提取范围','scope',scopes);
    f.append(el('p','新项目将获得一份独立副本，重新选择平台并生成自己的验证记录。'));
  },data=>{
    const scope=data.get('scope'),name=data.get('name').trim();if(!name)return false;
    const t={id:crypto.randomUUID(),name,scope,sourceName:project.name,sourceId:project.id,version:1,updated:new Date().toISOString(),suggestedTargets:[...project.targets],...templateData(scope)};
    try{localStorage.setItem(templateKey+t.id,JSON.stringify(t));notify('模板已保存到项目库');}catch{notify('模板保存失败，请检查本机存储空间。');return false;}
  });
}
function applyTemplate(id){
  const t=api.templates.find(t=>t.id===id);if(!t || !project.targets.length)return false;
  if(project.generated && (t.personal || project.brief.loop==='free')){
    notify('请在新项目中应用这个分支，已有版本可在工作台继续修改。');return false;
  }
  if(t.personal){
    if(!applyPersonalTemplate(project,t))return false;
    (project.lineage??=[]).push({id,version:t.version,name:t.name,scope:t.scope,at:new Date().toISOString()});
    delete project.pendingTemplate;return save();
  }
  const incomingBrief=structuredClone(t.brief),imported=structuredClone(t.work);
  if(incomingBrief.platformAcceptance) {
    incomingBrief.platformAcceptance = {...project.brief.platformAcceptance, ...Object.fromEntries(
      Object.entries(incomingBrief.platformAcceptance).filter(([target])=>project.targets.includes(target))
    )};
  }
  const oldRule=project.work.rule??'gte';
  if(project.work.styleLocked){
    for(const k of ['accent','styleLocked'])delete imported[k];
    if(imported.nodes) delete imported.nodes.style;
    delete incomingBrief.style;
  }
  Object.assign(project.brief,incomingBrief);
  if(imported.nodes)imported.nodes={...project.work.nodes,...imported.nodes};
  Object.assign(project.work,imported);
  if(project.generated){
    const w=project.work;
    w.version=(w.version||1)+1;
    if(oldRule!==w.rule)(w.history??=[]).push({before:oldRule,after:w.rule,version:w.version,time:Date.now()});
    w.candidate=null;
    w.trace=null;
  }
  project.lineage??=[];project.lineage.push({id,version:t.version,name:t.name,scope:t.scope,at:new Date().toISOString()});
  delete project.pendingTemplate;return save();
}
function itemIcon(icon) {
  const marker=el('span',undefined,'item-icon');
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('class','ui-icon');svg.setAttribute('aria-hidden','true');
  const use=document.createElementNS(svg.namespaceURI,'use');use.setAttribute('href','#'+icon);
  svg.append(use);marker.append(svg);return marker;
}
function libraryItem(icon, title, description, meta, open) {
  const row=el('article',undefined,'library-card');
  const details=el('div');details.append(el('h3',title),el('p',description));
  row.append(itemIcon(icon),details,el('span',meta,'mini meta'),open);
  return row;
}
function renderLibrary(){
  const box=el('div',undefined,'lib'),top=el('div',undefined,'page-title'),actions=el('div',undefined,'btns');
  actions.append(button('自选平台创建',()=>fresh()),button('新建游戏',()=>{
    project=null;savedRaw=null;status.textContent='';navigate('guide');
  },true));
  top.append(el('h1','项目库'),actions);box.append(top);
  if(browserMode) box.append(el('p','项目保存在此浏览器。','mini'));
  const collections=el('div',undefined,'library-collections');box.append(collections);
  function section(title,count){
    const group=el('section',undefined,'library-section'), heading=el('h2',title), cards=el('div',undefined,'cards');
    heading.append(el('span',String(count),'item-count'));group.append(heading,cards);collections.append(group);return cards;
  }
  const savedProjects=all(projectKey), reusable=api.templates;
  const projects=section('最近项目',savedProjects.length);
  for(const p of savedProjects){
    normalizeTargets(p);
    const info=(p.personal?.version?.kind==='pending'?'等待添加游戏代码':p.generated?'可以试玩':'草稿')+' · '+(targetSummary(p.targets)||'尚未选择平台');
    const updated=p.updated?new Date(p.updated).toLocaleDateString('zh-CN'):'';
    const rowActions=el('div',undefined,'btns');
    rowActions.append(button('导出项目',async()=>{
      try{
        const v=p.personal?.version;
        if(v?.previewUrl){
          const r=await editorFetch('/api/personal/projects/'+encodeURIComponent(p.id)+'/versions/'+encodeURIComponent(v.revision)+'/source');
          if(!r.ok)throw Error('无法读取这个版本的游戏代码，请重新打开项目后再试。');
          p.html=await r.text();
        }
        const data=new Blob([JSON.stringify(p,null,2)],{type:'application/json'});
        saveDownload(data,'game-sandbox-'+p.id+'.json');
      }catch(error){notify(error.message);}
    }),button('打开项目',()=>openProject(p)));
    projects.append(libraryItem('folder-icon',p.name?.trim() || '未命名项目',info,updated,rowActions));
  }
  if(!projects.children.length){
    const empty=el('div',undefined,'empty');empty.append(itemIcon('folder-icon'),'暂无项目');projects.append(empty);
  }
  const templates=section('可复用模板',reusable.length);
  for(const t of reusable){
    const scope=t.personal ? (t.scope==='ui'?'结算 UI':'接物玩法') : scopes[t.scope];
    const description=[scope,t.sourceName,targetSummary(t.suggestedTargets)].filter(Boolean).join(' · ');
    templates.append(libraryItem('work-icon',t.name,description,'v'+t.version,button('使用模板',()=>fresh('template',t.id))));
  }
  if(!browserMode){
    const team=el('a','打开团队工作区 ↗','team-entry');
    team.href='http://127.0.0.1:8777/team/';box.append(team);
  }
  root.append(box);
}
function buildInputs(target){
  if(project.brief.loop==='free')return {target,personalId:project.id,revision:project.personal.version.revision};
  return {target,name:project.name,rule:project.work.rule??'gte',price:project.work.price??100,
    accent:project.work.accent??'#668cff',theme:project.brief.theme||''};
}
function currentSignature(target){
  const b=project.brief;
  return JSON.stringify([buildInputs(target),b.start,b.action,b.feedback,b.acceptance,b.platformAcceptance?.[target],project.adapters?.[target],b.style,b.imageNote,project.work.nodes||{}]);
}
function saveDownload(blob,filename){
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
async function fetchArtifact(config){
  const adapter=PLATFORMS[config.target]?.adapter;
  if(!adapter) throw new Error('该目标的构建适配器尚待接入。');
  const r=await editorFetch('/api/build',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(config)});
  if(!r.ok){const err=await r.json();throw new Error(err.error || '构建失败');}
  const data=await r.blob();
  const file=config.target+'-'+config.version+(adapter==='web'?'.zip':'.rbxlx');
  return {file,data};
}
// Keep exactly the bytes associated with a build and its later test evidence.
async function artifactBytes(id, blob){
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open(storagePrefix+'qigou.artifacts',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('builds');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('builds',blob?'readwrite':'readonly'),store=tx.objectStore('builds');
      const request=blob?store.put(blob,id):store.get(id);
      tx.oncomplete=()=>resolve(request.result);
      tx.onerror=tx.onabort=()=>reject(tx.error);
    });
  } finally{db.close();}
}
async function downloadStored(record){
  try{
    const blob=await artifactBytes(record.id);
    if(!blob)throw new Error();
    saveDownload(blob,record.file);
  }catch{notify('此浏览器中找不到该版本的文件，请使用原下载文件或构建新版本。');}
}
const busy=new Set();
async function build(target){
  if(!project.targets.includes(target) || !deliveryAdapter(project,target)) return;
  const owner=project,key=owner.id+target;
  if(busy.has(key))return;busy.add(key);renderDelivery();
  const snapshot=currentSignature(target),version='v'+String((project.builds||[]).filter(r=>r.target===target).length+1);
  const config={...buildInputs(target),version};const record={id:crypto.randomUUID(),target,version,config,snapshot,at:new Date().toISOString(),tests:[]};
  try{
    const {file,data}=await fetchArtifact(config);
    saveDownload(data,file);Object.assign(record,{file,size:data.size,status:'built'});
    try{await artifactBytes(record.id,data);record.cached=true;}
    catch{notify('文件已下载，浏览器未能保存副本。');}
  }
  catch(e){record.status='failed';record.error=e.message;}
  finally{busy.delete(key);}
  if(owner===project){(owner.builds??=[]).push(record);save();if(view==='delivery')renderDelivery();}
  else{
    // A local build may finish after the creator has opened a different project.
    const raw=localStorage.getItem(projectKey+owner.id);
    if(raw)try{const stored=JSON.parse(raw);(stored.builds??=[]).push(record);localStorage.setItem(projectKey+owner.id,JSON.stringify(stored));}
    catch{notify('构建结束，但未能保存记录。');}
  }
}
function logTest(record){
  const platform=PLATFORMS[record.target];
  const environments=platform?.adapter==='web'
    ? {desktop:'桌面浏览器',sim:'手机视口模拟',device:'移动实体设备',hosted:channelName(record.target)+' 托管页面'}
    : platform?.adapter==='roblox'
      ? {studio:'Studio 试玩',sim:'Studio 设备模拟',device:'Roblox 客户端实机'}
      : {device:'目标平台实机',sim:'模拟环境'};
  modal('记录运行验证 · '+channelName(record.target)+' '+record.version,f=>{
    if(platform?.test) f.append(el('p',platform.test));
    field(f,'运行环境','env',environments);
    field(f,'输入方式','input',{'keyboard':'键鼠','touch':'触屏','gamepad':'手柄'});
    field(f,'结果','result',{'pass':'通过','fail':'失败'});
    field(f,'实际结果与证据（日志、路径或链接）','evidence');
  },data=>{const evidence=data.get('evidence').trim();if(!evidence)return false;
    const selectLabel=k=>dialog.querySelector('[name='+k+']').selectedOptions[0].text;
    record.tests.push({at:new Date().toISOString(),env:selectLabel('env'),input:selectLabel('input'),result:selectLabel('result'),evidence});
    save();renderDelivery();
  });
}
function logReceipt(record){
  if(!PLATFORMS[record.target]?.adapter) return;
  modal('登记外部发布回执 · '+channelName(record.target)+' '+record.version,f=>{
    field(f,'平台版本、回执编号或公开入口','evidence',null,record.receipt?.evidence||'');
  },data=>{
    const evidence=data.get('evidence').trim();if(!evidence)return false;
    record.receipt={at:new Date().toISOString(),evidence};save();renderDelivery();
  });
}
function renderDelivery(){
  root.replaceChildren();
  const box=el('div',undefined,'ship'),top=el('div',undefined,'page-title');
  top.append(el('h1','下载游戏'));box.append(top,el('p',project.name));
  const cards=el('div',undefined,'cards');
  const ids=[...new Set([...project.targets,...(project.builds||[]).map(r=>r.target)])];
  const connected=project.targets.filter(id=>deliveryAdapter(project,id)).length;
  if(ids.length>1) box.append(el('p',`${project.targets.length} 个目标平台 · ${connected} 个支持下载`,'mini'));
  let displayed=ids;
  if(ids.length>4) {
    if(!ids.includes(deliveryTarget)) deliveryTarget=ids[0];
    const label=el('label','选择平台 ','ship-filter');
    const select=el('select');
    for(const id of ids) {
      const state=project.targets.includes(id) ? deliveryAdapter(project,id) ? '支持下载' : '仅作计划' : '以前选过的平台';
      select.add(new Option(channelName(id)+' · '+state,id));
    }
    select.value=deliveryTarget;
    select.onchange=()=>{deliveryTarget=select.value;renderDelivery();};
    label.append(select);box.append(label);displayed=[deliveryTarget];
  }
  for(const target of displayed){
    const current=project.targets.includes(target);
    const platform=PLATFORMS[target] || {};
    const s=el('section',undefined,'ship-card'),header=el('div',undefined,'cardtop');
    const controls=el('div',undefined,'ship-actions');
    const title=el('div');title.append(el('h2',channelName(target)));
    header.append(itemIcon('ship-icon'),title);
    if(!current)title.append(el('span','以前选过的平台','mini'));
    const strip=el('div',undefined,'ship-strip');strip.append(header,controls);s.append(strip);
    const info=el('dl',undefined,'ship-platform');
    for(const [term,description] of [
      ['开发工具',platform.pipeline],['游戏文件',platform.output],
      ...(project.brief.loop==='free' ? [['制作版本','r'+project.personal.version.revision],['试玩时检查',productionPlan(project).find(p=>p.id===target)?.acceptance]]
        : [['适配项',platform.impact],['验证环境',platform.test],['试玩时检查',project.brief.platformAcceptance?.[target]]])
    ]){
      if(description) info.append(el('dt',term),el('dd',description));
    }
    if(platform.source){
      const link=el('a','平台文档 ↗');link.href=platform.source;link.target='_blank';link.rel='noreferrer';
      const reference=el('dd');reference.append(link);info.append(el('dt','接入说明'),reference);
    }
    const platformDetails=el('details');platformDetails.append(el('summary','查看平台要求'),info);
    if(current && deliveryAdapter(project,target)){
      const pending=project.brief.loop==='free' && !project.personal.version.previewUrl;
      const web=platform.adapter==='web';
      if(pending){
        title.append(el('p','添加可试玩的版本后即可下载。'));controls.append(button('继续制作',()=>navigate('work'),true));
      }else{
        const b=button(busy.has(project.id+target)?'正在准备文件…':web?'下载网页游戏（ZIP）':'下载 Roblox 工程',()=>build(target),true);
        b.disabled=busy.has(project.id+target);title.append(el('p',web?'解压后打开 index.html 即可游玩。':'在 Roblox Studio 打开工程，点 Play 试玩。'));controls.append(b);
      }
    }else if(current){
      if(project.adapters?.[target]==='plan' && platform.adapter) {
        controls.append(button('更改平台设置',()=>{project.setupStep=1;navigate('setup');}));
      } else {
        const links=el('div',undefined,'btns');
        const next=el('a','打开开发工具资料 ↗','btn'),list=el('a','查看准备清单 ↗','btn');
        next.dataset.install=target;
        next.title='检查本机并打开下一项资源';
        for(const link of [next,list]){
          link.href=installLink(target,project.id,link===list);
          link.target='_blank';link.rel='noopener noreferrer';links.append(link);
        }
        title.append(el('p','这款游戏暂时不能导出到 '+channelName(target)+'。'));
        if(!connected)controls.append(button('选择可下载的网页平台',()=>{project.setupStep=1;navigate('setup');}));
        controls.append(links);
      }
    }
    const records=(project.builds||[]).filter(b=>b.target===target).reverse();
    s.append(platformDetails);
    for(const [i,r] of records.entries()){
      const detail=el('details');detail.open=i===0 && r.status!=='built';
      detail.append(el('summary',r.version+' · '+(r.status==='built'?'已本地构建':'构建失败')+(!current || r.snapshot!==currentSignature(target)?' · 配置已变更，需复测':'')));
      detail.append(el('p',new Date(r.at).toLocaleString()+' · '+(r.file||r.error)+(r.config?.personalId?' · 来自 r'+r.config.revision:''),'mini'));
      if(r.status==='built'){
        const actions=el('div',undefined,'btns');
        actions.append(button('重新下载',()=>downloadStored(r)),button('记录验证',()=>logTest(r)));
        if(platform.adapter)actions.append(button('登记发布回执',()=>logReceipt(r)));
        detail.append(actions);
        for(const t of r.tests){
          const row=el('div',undefined,'record');row.append(el('strong',t.result+' · '+t.env+' · '+t.input),el('p',t.evidence),el('span',new Date(t.at).toLocaleString()+' · 手工记录','mini'));detail.append(row);
        }
        if(r.receipt)detail.append(el('p','已登记发布回执 · '+r.receipt.evidence,'mini'));
      }
      s.append(detail);
    }
    cards.append(s);
  }
  box.append(cards);root.append(box);
}
document.querySelector('#home').onclick=()=>navigate('projects');
document.querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>navigate(b.dataset.nav));
function openEditor() {
  let existing;
  try {
    existing = all(projectKey);
  } catch {
    const message=el('section',undefined,'lib');
    message.append(el('h1','请允许保存站点数据'),
      el('p','编辑器需要在这个浏览器里保存游戏。允许此网站使用本机存储后，刷新页面即可开始。'),
      button('刷新页面',() => location.reload()));
    root.replaceChildren(message);
    return;
  }
  if (location.hash === '#guide') {
    if (history.state?.projectId) loadProject(history.state.projectId);
    navigate('guide');
  } else if (existing.length) {
    navigate('projects');
  } else {
    navigate('guide');
  }
}
openEditor();
window.addEventListener('popstate',()=>{
  const id=history.state?.projectId;
  if(id && id!==project?.id)loadProject(id);
  const target=location.hash==='#guide'?'guide':history.state?.view || (project?'setup':'projects');
  if(target!==view) navigate(target,undefined,true);
});

if(browserMode && 'serviceWorker' in navigator){
  navigator.serviceWorker.register(new URL('./offline-worker.js',import.meta.url)).catch(() => {
    notify('当前可在线使用。浏览器未能保存离线启动所需的文件。');
  });
}
