import {PLATFORMS} from '/platforms.js';
import {renderWorkbench} from '/workbench.js';

const main=document.querySelector('#team'), account=document.querySelector('#account'), feedback=document.querySelector('#feedback');
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const urlPart=encodeURIComponent, names={owner:'所有者',editor:'编辑者',viewer:'查看者'};
const fields={name:'项目名称',gameplay:'玩法想法',targets:'目标平台',html:'游戏 HTML',editor:'原型设置'};
const drafts=new Map(), targetName=id=>PLATFORMS[id]?.name || id;
const url=id=>'/api/team/projects/'+urlPart(id);
const hash=id=>'#project='+urlPart(id);
const button=(action,label,cls='')=>`<button type="button" data-action="${action}" class="${cls}">${label}</button>`;
const formField=(name,label,value='',opts={})=>`<label class="field"><span>${esc(label)}</span>${opts.long?`<textarea name="${name}" rows="3" ${opts.required?'required':''}>${esc(value)}</textarea>`:`<input name="${name}" type="${opts.type||'text'}" value="${esc(value)}" ${opts.required?'required':''} ${opts.max?'maxlength="'+opts.max+'"':''} ${opts.auto?'autocomplete="'+opts.auto+'"':''}>`}</label>`;
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const date=v=>{if(!v)return '';const d=new Date(typeof v==='number'&&v<1e12?v*1000:v);return Number.isNaN(+d)?String(v):d.toLocaleString('zh-CN',{dateStyle:'short',timeStyle:'short'});};
let user='',screen='loading',epoch=0,list=[],doc=null,draft=null,tab='settings',tokens=[],members=[],builds=[],secret='',query='',flashTimer;
let fresh={name:'',gameplay:'',targets:[]};
let loadingTab=false,tabEpoch=0,pickerOpen=false;
const editable=()=>Boolean(doc && ['owner','editor'].includes(doc.role));
const changed=d=>Object.keys(fields).filter(key=>!equal(d.values[key],d.base[key]));
const dirty=()=>Boolean(draft && changed(draft).length);
function notify(text,error=false){
  clearTimeout(flashTimer);feedback.textContent=text;feedback.classList.toggle('error',error);
  if(text)flashTimer=setTimeout(()=>{feedback.textContent='';},error?11000:4500);
}
class HttpError extends Error {constructor(status,message){super(message);this.status=status;}}
async function api(path,method='GET',payload){
  const response=await fetch(path,{method,credentials:'same-origin',cache:'no-store',headers:payload===undefined?{}:{'Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
  let data={};try{data=await response.json();}catch{}
  if(!response.ok)throw new HttpError(response.status,data.error || data.message || '请求失败（'+response.status+'）');
  return data;
}
function header(){
  account.innerHTML=user?`<a href="#projects" ${screen==='projects'?'aria-current="page"':''}>项目</a><a href="#tokens" ${screen==='tokens'?'aria-current="page"':''}>连接工具</a><span class="username">${esc(user)}</span>${button('logout','退出')}`:'';
}
function login(){main.removeAttribute('aria-busy');screen='login';main.innerHTML=`<section class="login pane"><h1>登录团队工作区</h1><form data-form="login">${formField('username','用户名','',{required:true,auto:'username'})}${formField('password','密码','',{type:'password',required:true,auto:'current-password'})}<button class="primary" type="submit">登录</button></form></section>`;header();}
async function signInOrSetup(){
  const status=await api('/api/team/status');
  main.removeAttribute('aria-busy');
  if(!status.setupRequired){login();return;}
  screen='bootstrap';header();
  main.innerHTML=status.bootstrapAllowed?`<section class="login pane"><h1>初始化团队工作区</h1><form data-form="bootstrap">${formField('username','首个账号','',{required:true,auto:'username'})}${formField('password','密码（至少 8 位）','',{type:'password',required:true,auto:'new-password'})}<button class="primary">创建账号并登录</button></form></section>`
    :'<section class="login pane"><h1>等待初始化</h1><p>请联系管理员，在服务器上使用 add-user 创建首个账号。</p><button type="button" data-action="check-setup">重新检查</button></section>';
}
function loginAgain(){user='';secret='';doc=draft=null;drafts.clear();fresh={name:'',gameplay:'',targets:[]};++epoch;login();}
function newDraft(p){
  const values={name:p.name||'',gameplay:p.gameplay||'',targets:[...(p.targets||[])],html:p.html||'',editor:structuredClone(p.editor||{})};
  return {base:structuredClone(values),values,revision:p.revision,conflicts:[],stale:false};
}
function merge(p,d){
  const latest=newDraft(p);
  if(d.revision===p.revision)return d;
  const differences=changed(d);
  for(const key of differences) {
    if(!equal(latest.values[key],d.values[key]) && (!equal(latest.base[key],d.base[key]) || d.conflicts.includes(key)))latest.conflicts.push(key);
    latest.values[key]=structuredClone(d.values[key]);
  }
  return latest;
}
function setDocument(p){
  doc=p;
  const previous=drafts.get(p.id);
  draft=editable()&&previous?merge(p,previous):newDraft(p);
  if(editable())drafts.set(p.id,draft);else drafts.delete(p.id);
}
function projectsView(){
  main.innerHTML=`<div class="page-head"><h1>我的共享项目</h1><a class="btn primary" href="#new">新建项目</a></div>
    <section class="pane rows">${list.length?list.map(p=>`<a class="project-row" href="${hash(p.id)}"><span><strong>${esc(p.name)}</strong><small>${esc((p.targets||[]).map(targetName).join('、'))}</small></span><span>${esc(names[p.role]||p.role)}</span><span>${esc(date(p.updatedAt))}</span></a>`).join(''):'<p class="empty">还没有可访问的项目。新建项目，或请所有者将你的账号加入项目。</p>'}</section>`;
}
function platformRows(selected){
  const words=query.toLowerCase().trim().split(/\s+/);
  const rows=Object.entries(PLATFORMS).filter(([id,p])=>words.every(w=>[id,p.name,p.group,p.aliases].join(' ').toLowerCase().includes(w)));
  return rows.map(([id,p])=>`<label class="platform"><input data-platform="${esc(id)}" type="checkbox" ${selected.includes(id)?'checked':''}><span>${esc(p.name)}</span><small>${esc(p.group)}</small></label>`).join('') || '<p class="empty">没有匹配的平台。</p>';
}
function platformPicker(selected){
  return `<details class="platform-picker" ${pickerOpen?'open':''}><summary>目标平台 <small data-picked>${esc(selected.map(targetName).join('、')||'未选择')}</small></summary><div class="picker"><input type="search" data-search aria-label="筛选目标平台" placeholder="搜索平台或分类" value="${esc(query)}"><div class="platform-list">${platformRows(selected)}</div></div></details>`;
}
function localProjects(){
  const result=[];
  try{
    for(const k of Object.keys(localStorage)){
      if(!k.startsWith('qigou.v1.project.'))continue;
      try{const p=JSON.parse(localStorage.getItem(k));if(typeof p?.name==='string')result.push({key:k,name:p.name});}catch{}
    }
  }catch{}
  return result;
}
function importProject(p){
  if(!p || typeof p.name!=='string' || !p.brief || typeof p.brief!=='object' || !Array.isArray(p.targets))throw Error('请选择个人版导出的项目 JSON。');
  const html=p.codexGame?.html ?? p.html ?? '';
  const selected=[...new Set([...p.targets,...(Array.isArray(p.later)?p.later:[])])].filter(id=>Object.hasOwn(PLATFORMS,id));
  fresh={name:p.name,gameplay:p.brief.gameplay||'',targets:selected,html:typeof html==='string'?html:'',
         editor:{brief:structuredClone(p.brief),work:structuredClone(p.work || {}),...(Array.isArray(p.later)?{later:[...p.later]}:{})}};
  query='';newView();notify('个人项目已载入，确认创建后才会上传到团队。');
}
function newView(){
  const local=localProjects();
  main.innerHTML=`<div class="page-head"><h1>新建共享项目</h1><a href="#projects">返回项目</a></div><form class="pane settings" data-form="create">${formField('name','项目名称',fresh.name,{required:true,max:160})}${formField('gameplay','玩法想法',fresh.gameplay,{long:true})}${platformPicker(fresh.targets)}
    <details><summary>导入个人项目</summary><label class="field"><span>个人版导出的 JSON 文件</span><input type="file" accept=".json,application/json" data-import-json></label>
      ${local.length?`<label class="field"><span>当前浏览器同源项目</span><select data-local-select>${local.map(p=>`<option value="${esc(p.key)}">${esc(p.name||'未命名项目')}</option>`).join('')}</select></label>${button('local-import','载入所选项目')}`:''}</details>
    <div class="actions"><button type="submit" class="primary">创建项目</button></div></form>`;
}
function conflictBox(){
  if(draft.stale)return `<div class="conflict" role="alert">团队版本已更新。你的编辑仍在本页。 ${button('reload','重新载入团队版本')}</div>`;
  if(!draft.conflicts.length)return '';
  const summary=(key,v)=>{
    if(key==='html') return (v||'').length+' 个字符';
    if(key==='editor')return JSON.stringify(v||{}).slice(0,160);
    if(key==='targets')return (v||[]).map(targetName).join('、');
    return String(v||'').slice(0,180);
  };
  return `<section class="conflict"><strong>选择要保存的版本</strong>${draft.conflicts.map(k=>`<div class="diff"><b>${fields[k]}</b><p>团队 · ${esc(summary(k,draft.base[k]))}</p><p>我的 · ${esc(summary(k,draft.values[k]))}</p><button data-resolve="${k}" data-pick="mine">保留我的编辑</button> <button data-resolve="${k}" data-pick="remote">采用团队版本</button></div>`).join('')}</section>`;
}
function projectBar(){
  const preview='/team/preview/'+urlPart(doc.id);
  const hasGame=Boolean(doc.html?.trim() || doc.editor?.brief?.loop==='upgrade');
  return `<div class="breadcrumb"><a href="#projects">项目</a> / ${esc(doc.name)}</div><div class="page-head"><div><h1>${esc(doc.name)}</h1><p class="muted">${esc(names[doc.role]||doc.role)} · r${esc(doc.revision)} · ${esc(doc.owner)}</p></div><div class="actions">
    ${hasGame?`<a class="btn" href="${preview}" target="_blank" rel="noopener noreferrer">打开试玩 ↗</a>${button('copy-preview','复制试玩链接')}`:''}
    ${editable()?'<button type="button" class="primary" data-action="save">保存更改</button>':''}</div></div>
    <div class="tabs" aria-label="项目视图">${Object.entries({settings:'项目设置',builds:'构建记录',...(doc.role==='owner'?{members:'协作者'}:{}),...(editable() && draft.values.editor?.brief?.loop==='upgrade'?{work:'升级工作台'}:{})}).map(([k,v])=>`<button type="button" data-tab="${k}" aria-pressed="${tab===k}">${v}</button>`).join('')}<span data-dirty></span></div>`;
}
function settingsView(){
  const v=draft.values;
  if(!editable())return `<section class="pane settings">${!doc.html?.trim() && doc.editor?.brief?.loop!=='upgrade'?'<p class="muted">尚无可试玩版本。</p>':''}<h2>玩法想法</h2><p class="plain">${esc(doc.gameplay)}</p><h2>目标平台</h2><p>${esc(doc.targets.map(targetName).join('、'))}</p></section>`;
  return `<section class="pane settings">${formField('name','项目名称',v.name,{required:true,max:160})}${formField('gameplay','玩法想法',v.gameplay,{long:true})}${platformPicker(v.targets)}
      <div class="asset"><h2>游戏文件</h2><p>${v.html?'已载入 HTML（'+esc(v.html.length)+' 个字符）。':'选择一份自己写的或用 AI 做的单文件网页游戏，保存后就可以试玩。'}</p>
      <label class="field"><span>导入 HTML</span><input type="file" accept=".html,.htm,text/html" data-html></label>${v.html?button('clear-html','移除 HTML'): ''}</div>
      ${v.editor?.brief?.loop==='upgrade'?'':`<details><summary>设备升级原型</summary><p>创建带规则、节点图和边界重放的升级原型。</p>${button('prototype','添加设备升级原型')}</details>`}</section>`;
}
function buildsView(){
  const supported=(doc.targets||[]).filter(id=>PLATFORMS[id]?.adapter==='web' || (!doc.html?.trim() && doc.editor?.brief?.loop==='upgrade' && PLATFORMS[id]?.adapter==='roblox'));
  return `<section class="pane"><h2>构建与下载</h2>${editable()?`<form class="inline-form" data-form="build"><label>构建目标 <select name="target" required ${supported.length?'':'disabled'}>${supported.map(id=>`<option value="${esc(id)}">${esc(targetName(id))}</option>`).join('')}</select></label><button class="primary" ${!supported.length || (!doc.html && doc.editor?.brief?.loop!=='upgrade')?'disabled':''}>构建已保存版本</button></form>`:''}
      ${!supported.length?'<p class="muted">当前目标尚无可用的导出器。</p>':''}
      ${builds.length?`<div class="rows">${builds.map(b=>`<div class="project-row"><span><strong>${esc(b.filename||targetName(b.target))}</strong><small>${esc(date(b.createdAt))} · r${esc(b.revision)}</small></span><a class="btn" href="${url(doc.id)+'/builds/'+urlPart(b.id)}" download>下载</a></div>`).join('')}</div>`:'<p class="empty">尚无构建记录。</p>'}</section>`;
}
function membersView(){
  return `<section class="pane"><h2>协作者</h2><form class="inline-form" data-form="member"><label>已有账号 <input name="username" required autocomplete="off"></label><select name="role" aria-label="协作权限"><option value="viewer">查看者</option><option value="editor">编辑者</option></select><button>添加协作者</button></form>
    <div class="rows">${members.map(m=>`<div class="project-row"><strong>${esc(m.username)}</strong>${m.role==='owner' || m.username===doc.owner?'<span>所有者</span>':`<select aria-label="${esc(m.username)} 的角色" data-member="${esc(m.username)}"><option value="viewer" ${m.role==='viewer'?'selected':''}>查看者</option><option value="editor" ${m.role==='editor'?'selected':''}>编辑者</option></select><button data-remove-member="${esc(m.username)}">移除</button>`}</div>`).join('')}</div></section>`;
}
function syncDirty(){
  if(!draft || screen!=='project')return;
  const save=main.querySelector('[data-action=save]'), flag=main.querySelector('[data-dirty]');
  if(save)save.disabled=Boolean(!dirty()||draft.stale||draft.conflicts.length);
  if(flag)flag.textContent=editable()&&dirty()?'有未保存的编辑':'';
  const build=main.querySelector('[data-form=build] button');
  if(build && dirty())build.disabled=true;
}
function projectView(){
  main.innerHTML=projectBar()+conflictBox()+'<div id="detail">'+(loadingTab?'<p class="muted">读取中…</p>':tab==='settings'?settingsView():tab==='builds'?buildsView():tab==='members'?membersView():'')+'</div>';
  if(tab==='work' && editable() && !loadingTab){
    const v=draft.values;
    const model={name:v.name,targets:v.targets,brief:{...v.editor.brief,gameplay:v.gameplay},work:structuredClone(v.editor.work||{})};
    renderWorkbench(main.querySelector('#detail'),model,{
      save:()=>{v.editor={...v.editor,brief:model.brief,work:model.work};syncDirty();return true;},
      openSetup:()=>loadTab('settings'),openDelivery:()=>loadTab('builds'),saveTemplate:()=>notify('团队工作台通过共享项目保存修改。')
    });
  }
  syncDirty();
}
function tokensView(){
  const origin=location.origin;
  main.innerHTML=`<div class="page-head"><h1>连接制作工具</h1></div><section class="pane settings"><h2>连接支持 MCP 的工具</h2><p>如果你希望工具直接读取或保存团队项目，下载 <a href="/team/team_mcp.py" download>stdio 桥接程序 team_mcp.py</a>，放在运行工具的电脑上。连接后使用当前账号的项目权限。</p>
    <dl class="bridge"><dt>命令</dt><dd><code>python3</code></dd><dt>参数</dt><dd>本机 <code>team_mcp.py</code> 的绝对路径</dd><dt>GAME_SANDBOX_URL</dt><dd><code>${esc(origin)}</code></dd><dt>GAME_SANDBOX_TOKEN</dt><dd>下方创建的个人令牌</dd></dl>
    <p>将这两个环境变量提供给本机 MCP 进程，再在工具的 MCP 设置中添加上述 stdio 服务器。连接后即可读取共享项目、写入 HTML 和构建游戏。</p>
    <form class="inline-form" data-form="token"><label>令牌名称 <input name="label" required maxlength="80" autocomplete="off"></label><button class="primary">创建令牌</button></form>
    ${secret?`<div class="secret"><label class="field"><span>新令牌，仅此处显示一次</span><input readonly data-secret value="${esc(secret)}" autocomplete="off" spellcheck="false"></label>${button('copy-token','复制令牌')} ${button('hide-token','隐藏')}</div>`:''}
    <div class="rows">${tokens.length?tokens.map(t=>`<div class="project-row"><strong>${esc(t.label)}</strong><small>${esc(date(t.createdAt))}</small><button data-revoke="${esc(t.id)}">撤销</button></div>`).join(''):'<p class="empty">尚无个人令牌。</p>'}</div></section>`;
}
function show(){
  main.removeAttribute('aria-busy');header();
  if(screen==='projects')projectsView();
  if(screen==='new')newView();
  if(screen==='tokens')tokensView();
  if(screen==='project')projectView();
}
function handleError(e){
  if(e.status===401){loginAgain();notify('请重新登录。',true);return;}
  notify(e.message||'请求失败，请重试。',true);
}
async function loadTab(next){
  if(!doc||screen!=='project')return;
  if(next==='members' && doc.role!=='owner')return;
  if(next==='work' && (!editable() || draft.values.editor?.brief?.loop!=='upgrade'))return;
  const phase=epoch,n=++tabEpoch;
  tab=next;loadingTab=['builds','members'].includes(tab);
  projectView();
  if(!loadingTab)return;
  const key=tab;
  try{
    const data=await api(url(doc.id)+'/'+key);
    if(phase!==epoch || n!==tabEpoch)return;
    if(key==='builds')builds=data.builds||[];else members=data.members||[];
  }catch(e){
    if(phase!==epoch || n!==tabEpoch)return;
    tab='settings';handleError(e);
  }finally{
    if(phase===epoch && n===tabEpoch){loadingTab=false;projectView();}
  }
}
async function route(){
  const phase=++epoch;
  if(!user)return;
  const h=location.hash.slice(1);query='';pickerOpen=false;secret='';draft=doc=null;tab='settings';loadingTab=false;
  main.setAttribute('aria-busy','true');main.innerHTML='<p class="muted">读取中…</p>';
  try{
    const preview=/^preview=([A-Za-z0-9_-]+)$/.exec(h),build=/^build=([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)$/.exec(h);
    if(preview){location.replace('/team/preview/'+preview[1]);return;}
    if(build){
      // A browser keeps this page open after an attachment download. Return it to the project.
      history.replaceState(null,'',hash(build[1]));await route();
      if(user && doc?.id===build[1])location.replace(url(build[1])+'/builds/'+build[2]);
      return;
    }
    if(h.startsWith('project=')){
      const id=new URLSearchParams(h).get('project');
      if(!/^[A-Za-z0-9_-]+$/.test(id))throw Error('项目链接无效。');
      const p=await api(url(id));if(phase!==epoch)return;setDocument(p);screen='project';
    }else if(h==='tokens'){
      const r=await api('/api/team/tokens');if(phase!==epoch)return;tokens=r.tokens||[];screen='tokens';
    }else if(h==='new'){screen='new';}
    else{const r=await api('/api/team/projects');if(phase!==epoch)return;list=r.projects||[];screen='projects';}
    show();
  }catch(e){
    if(phase!==epoch)return;
    screen='error';main.removeAttribute('aria-busy');
    main.innerHTML=`<div class="pane"><h1>无法打开页面</h1><p>${esc(e.message)}</p><a href="#projects">我的共享项目</a> ${button('retry','重试')}</div>`;
    header();handleError(e);
  }
}
async function reloadDoc(){
  const phase=epoch,p=await api(url(doc.id));if(phase!==epoch)return;
  setDocument(p);draft.stale=false;
  const allowed=tab==='members'?doc.role==='owner':tab==='work'?editable() && draft.values.editor?.brief?.loop==='upgrade':true;
  await loadTab(allowed?tab:'settings');
  notify(draft.conflicts.length?'请逐项选择要保留的更改。':'已载入最新版本。');
}
async function saveDocument(){
  if(!editable() || draft.stale || draft.conflicts.length)return;
  if(!draft.values.name.trim())throw Error('请填写项目名称。');
  const phase=epoch,id=doc.id,changes=Object.fromEntries(changed(draft).map(k=>[k,draft.values[k]]));
  if(!Object.keys(changes).length)return;
  try{
    const p=await api(url(id),'PATCH',{revision:draft.revision,changes});
    if(phase!==epoch)return;
    drafts.delete(id);setDocument(p);projectView();notify('更改已保存。');
  }catch(e){
    if(phase===epoch && e.status===409){draft.stale=true;projectView();}
    throw e;
  }
}
let busy=false;
async function run(fn){
  if(busy)return;
  busy=true;main.inert=true;account.inert=true;
  try{await fn();}catch(e){handleError(e);}finally{busy=false;main.inert=false;account.inert=false;}
}
async function copyText(value){
  if(navigator.clipboard && window.isSecureContext){
    try {await navigator.clipboard.writeText(value);notify('已复制。');return;}catch{}
  }
  const field=document.createElement('textarea');field.value=value;field.setAttribute('aria-label','手动复制内容');document.body.append(field);field.select();
  let copied=false;try{copied=document.execCommand('copy');}catch{}field.remove();
  if(copied)notify('已复制。');else window.prompt('选择并复制以下内容',value);
}
async function changeMember(username,role){
  if(doc.role!=='owner')return;
  const phase=epoch;
  await api(url(doc.id)+'/members','POST',{username,role});
  if(phase===epoch)await loadTab('members');
}
main.addEventListener('toggle',e=>{
  if(e.target.matches('.platform-picker'))pickerOpen=e.target.open;
},true);
main.addEventListener('input',e=>{
  const el=e.target;
  if(el.matches('[data-search]')){
    query=el.value;main.querySelector('.platform-list').innerHTML=platformRows(screen==='new'?fresh.targets:draft.values.targets);return;
  }
  if(!['name','gameplay'].includes(el.name))return;
  if(screen==='new')fresh[el.name]=el.value;
  else if(screen==='project' && tab==='settings' && editable()){draft.values[el.name]=el.value;syncDirty();}
});
main.addEventListener('change',e=>{
  const el=e.target;
  if(el.hasAttribute('data-import-json') && el.files[0] && screen==='new'){
    const file=el.files[0],phase=epoch;
    run(async()=>{const text=await file.text();if(phase!==epoch)return;
      let p;try{p=JSON.parse(text);}catch{throw Error('项目文件不是有效的 JSON。');}
      importProject(p);
    });
  }else if(el.hasAttribute('data-platform') && (screen==='new' || editable())){
    const v=screen==='new'?fresh:draft.values, id=el.dataset.platform;
    v.targets=v.targets.filter(x=>x!==id);if(el.checked)v.targets.push(id);
    main.querySelector('[data-picked]').textContent=v.targets.map(targetName).join('、')||'未选择';syncDirty();
  }else if(el.hasAttribute('data-html') && el.files[0] && editable()){
    const file=el.files[0],phase=epoch;
    run(async()=>{if(!/\.html?$/i.test(file.name))throw Error('请选择 .html 或 .htm 文件。');
      if(file.size>1024*1024)throw Error('游戏 HTML 最大为 1 MB。');
      const html=await file.text();if(phase!==epoch)return;
      if(!html.trim())throw Error('HTML 文件为空。');
      draft.values.html=html;projectView();notify('文件已载入，保存更改后可试玩。');
    });
  }else if(el.hasAttribute('data-member') && doc?.role==='owner'){
    const wanted=el.value,old=members.find(m=>m.username===el.dataset.member)?.role;
    if(old)el.value=old;
    run(()=>changeMember(el.dataset.member,wanted));
  }
});
main.addEventListener('submit',e=>{
  const f=e.target;if(!f.dataset.form)return;
  e.preventDefault();const data=new FormData(f),key=f.dataset.form;
  run(async()=>{
    const phase=epoch;
    if(key==='bootstrap'){
      const result=await api('/api/team/bootstrap','POST',{username:data.get('username').trim(),password:data.get('password')});
      f.reset();user=result.username;await route();
    }else if(key==='login'){
      const username=data.get('username').trim();
      await api('/api/team/login','POST',{username,password:data.get('password')});f.reset();
      user=(await api('/api/team/me')).username;await route();
    }else if(key==='create'){
      if(!fresh.name.trim())throw Error('请填写项目名称。');
      const p=await api('/api/team/projects','POST',fresh);
      if(phase!==epoch)return;fresh={name:'',gameplay:'',targets:[]};location.hash=hash(p.id);
    }else if(key==='member' && doc.role==='owner'){
      await changeMember(data.get('username').trim(),data.get('role'));
    }else if(key==='build' && editable()){
      if(dirty())throw Error('请先保存更改，再为该版本构建。');
      try{await api(url(doc.id)+'/builds','POST',{revision:doc.revision,target:data.get('target')});}
      catch(e){if(phase===epoch && e.status===409){draft.stale=true;projectView();}throw e;}
      if(phase===epoch){await loadTab('builds');notify('构建已保存，可在历史记录中下载。');}
    }else if(key==='token'){
      const result=await api('/api/team/tokens','POST',{label:data.get('label').trim()});
      if(phase!==epoch)return;
      secret=result.token;tokens=[{id:result.id,label:result.label},...tokens];tokensView();
    }
  });
});
main.addEventListener('click',e=>{
  const el=e.target.closest('button');if(!el || el.disabled)return;
  if(el.dataset.tab){loadTab(el.dataset.tab);return;}
  if(el.dataset.resolve && editable()){
    const k=el.dataset.resolve;if(!draft.conflicts.includes(k))return;
    if(el.dataset.pick==='remote')draft.values[k]=structuredClone(draft.base[k]);
    draft.conflicts=draft.conflicts.filter(x=>x!==k);projectView();return;
  }
  if(el.dataset.revoke){
    if(!confirm('撤销此令牌后，使用它的工具会断开连接。继续撤销？'))return;
    run(async()=>{await api('/api/team/tokens/'+urlPart(el.dataset.revoke),'DELETE');secret='';tokens=tokens.filter(t=>t.id!==el.dataset.revoke);if(screen==='tokens')tokensView();});return;
  }
  if(el.dataset.removeMember && doc?.role==='owner'){
    if(confirm('移除 '+el.dataset.removeMember+' 的项目访问权限？'))run(()=>changeMember(el.dataset.removeMember,null));return;
  }
  switch(el.dataset.action){
    case 'local-import':
      if(screen==='new')run(()=>importProject(JSON.parse(localStorage.getItem(main.querySelector('[data-local-select]').value))));break;
    case 'check-setup':run(signInOrSetup);break;
    case 'save':run(saveDocument);break;
    case 'reload':run(reloadDoc);break;
    case 'retry':route();break;
    case 'copy-preview':run(()=>copyText(location.origin+'/team/preview/'+urlPart(doc.id)));break;
    case 'copy-token':run(()=>copyText(secret));break;
    case 'hide-token':secret='';tokensView();break;
    case 'clear-html':
      if(editable() && confirm('从草稿移除游戏 HTML？保存更改后才会修改共享版本。')){draft.values.html='';projectView();}break;
    case 'prototype':
      if(!editable())return;
      draft.values.editor={...draft.values.editor,brief:{...draft.values.editor.brief,loop:'upgrade',gameplay:draft.values.gameplay},work:draft.values.editor.work||{}};
      loadTab('work');break;
  }
});
account.addEventListener('click',e=>{
  if(!e.target.closest('[data-action=logout]'))return;
  if([...drafts.values()].some(d=>changed(d).length) && !confirm('退出后会清除本标签页中未保存的编辑，仍要退出吗？'))return;
  run(async()=>{await api('/api/team/logout','POST',{});loginAgain();location.hash='projects';});
});
window.addEventListener('beforeunload',e=>{if([...drafts.values()].some(d=>changed(d).length)){e.preventDefault();e.returnValue='';}});
window.addEventListener('hashchange',route);
(async()=>{try{user=(await api('/api/team/me')).username;await route();}catch(e){main.removeAttribute('aria-busy');if(e.status===401){try{await signInOrSetup();}catch(error){login();handleError(error);}}else{login();handleError(e);}}})();
