import {PLATFORMS} from './platforms.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const httpURL = value => {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
};
const METRICS = {dau:'每日活跃人数', ccu:'当前在线人数', peak:'最高同时在线人数'};
const TAKEAWAYS = {borrow:'值得借鉴', difference:'我想怎么改', question:'试玩时想确认什么'};
const SOURCE_TYPES = ['作者或平台披露', '第三方估算'];
const APPLE_NOTES = {
  borrow:'每次漏接立即更新剩余机会，让玩家知道还能失误几次。',
  difference:'保留多次漏接机会，在结算页显示本局接住的苹果数。',
  question:'接住苹果是否立即加分，玩家能否分辨最后一次漏接触发的结算？'
};
// Reviewed the authors’ HTML5 listings on this date. Missing figures apply only to those pages.
const APPLE_GAMES = [
  {name:'Apple Picker', source:'https://kimariana.itch.io/apple-picker',
    similarity:'用篮子接落下的苹果，每个苹果计分，三只篮子用尽后结束。'},
  {name:"Don't let apple fall", source:'https://games-of-av.itch.io/dont-let-apple-fall',
    similarity:'用手指或光标移动碗接苹果，漏掉一个即结束。'}
].map(game => ({...game, checkedOn:'2026-12-08', scope:'itch.io · HTML5 作品页', sourceType:SOURCE_TYPES[0],
  metrics:Object.fromEntries(Object.keys(METRICS).map(key => [key,{value:'未查到'}]))}));

function appleIdea(text='') {
  return /(接|捡|收集).{0,12}(苹果|水果)|(苹果|水果).{0,12}(接|落下)|catch.{0,20}(apple|fruit)|(apple|fruit).{0,20}(catch|basket)/iu.test(text);
}

export function researchContext(project) {
  return (project.targets || []).filter(id => Object.hasOwn(PLATFORMS,id) && project.research?.[id])
    .map(id => ({platform:id, platformName:PLATFORMS[id].name, ...project.research[id]}));
}

function searchURL(id, term) {
  if (id === 'itch') return 'https://itch.io/search?q=' + encodeURIComponent(term);
  if (id === 'roblox') return 'https://www.roblox.com/discover/?Keyword=' + encodeURIComponent(term);
  if (id === 'steam') return 'https://store.steampowered.com/search/?term=' + encodeURIComponent(term);
  return 'https://www.google.com/search?q=' + encodeURIComponent(PLATFORMS[id].name + ' ' + term + ' 游戏');
}

function link(url, label) {
  const href = httpURL(url);
  return href ? `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(label)} ↗</a>` : '';
}

function metricCell(game, key) {
  const metric = game.metrics?.[key];
  if (!metric || !/^\d+$/.test(String(metric.value))) return escape(metric?.value || '未查到');
  return `<strong>${escape(metric.value)}</strong><small>${escape(metric.period)} · ${escape(metric.scope || game.scope)}</small>
    <small>${link(metric.source || game.source,metric.sourceType || game.sourceType)}</small>`;
}

function table(records) {
  if (!records.length) return '';
  return `<div class="pr-table-wrap"><table><thead><tr><th>游戏与相似点</th>${Object.values(METRICS).map(label=>`<th>${label}</th>`).join('')}<th></th></tr></thead>
    <tbody>${records.map((g,i)=>`<tr><td><b>${escape(g.name)}</b><span>${escape(g.similarity)}</span><small>${link(g.source,g.sourceType)} · ${escape(g.scope)}</small>
      <small>核对日期 ${escape(g.checkedOn)}</small>${g.other ? `<small>补充指标 · ${escape(g.other)}</small>` : ''}</td>
      ${Object.keys(METRICS).map(key=>`<td>${metricCell(g,key)}</td>`).join('')}
      <td><button type="button" data-pr-edit="${i}" aria-label="编辑 ${escape(g.name)}">编辑</button></td></tr>`).join('')}</tbody></table></div>`;
}

function input(label, name, value='', attrs='') {
  return `<label class="pr-field"><span>${escape(label)}</span><input name="${escape(name)}" value="${escape(value)}" ${attrs}></label>`;
}

function sourceSelect(name,value=SOURCE_TYPES[0],inherit=false) {
  const choices=inherit ? ['',...SOURCE_TYPES] : SOURCE_TYPES;
  return `<label class="pr-field"><span>来源类型</span><select name="${name}">${choices.map(v=>`<option value="${v}" ${v===value?'selected':''}>${v || '同作品来源'}</option>`).join('')}</select></label>`;
}

function metricFields(key, game) {
  const m=game.metrics?.[key] || {};
  const timeLabel=key === 'ccu' ? '观测时刻（含时区）' : key === 'dau' ? '统计日期' : '统计区间';
  const timeHint=key === 'ccu' ? '2026-12-08T14:00+08:00' : key === 'dau' ? '2026-12-07' : '2026-12-01 至 2026-12-07';
  return `<fieldset><legend>${METRICS[key]}</legend><div class="pr-fields">
    ${input('数值或公开状态', key, m.value ?? '未查到', 'required maxlength="20" pattern="([0-9]+|未公开|未查到)" title="填非负整数、未公开或未查到"')}
    ${input(timeLabel, key+'Period', m.period, `placeholder="${timeHint}" maxlength="100"`)}
    ${input('指标来源', key+'Source', m.source, 'type="url" placeholder="默认使用作品来源"')}
    ${sourceSelect(key+'Type',m.sourceType || '',true)}
    ${input('指标覆盖范围',key+'Scope',m.scope,'placeholder="默认使用作品覆盖范围" maxlength="160"')}
    </div></fieldset>`;
}

function recordForm(game, platformName) {
  const today=new Date();
  const localDate=new Date(today.getTime()-today.getTimezoneOffset()*60000).toISOString().slice(0,10);
  return `<form class="pr-form"><div class="pr-fields">
    ${input('游戏名称','name',game.name,'required maxlength="160"')}
    ${input('相似点','similarity',game.similarity,'required maxlength="600"')}
    ${input('作品或统计来源','source',game.source,'required type="url" placeholder="https://…"')}
    ${sourceSelect('sourceType',game.sourceType)}
    ${input('作品覆盖范围','scope',game.scope ?? platformName,'required maxlength="160"')}
    ${input('核对日期','checkedOn',game.checkedOn ?? localDate,'required type="date"')}
    </div><details><summary>记录玩家人数（可选）</summary>${Object.keys(METRICS).map(key=>metricFields(key,game)).join('')}
    ${input('其他指标（含单位、时间与来源）','other',game.other,'placeholder="可选，例如该作品页面累计评价数" maxlength="600"')}</details>
    <div class="pr-actions"><button type="submit">保存样本</button><button type="button" data-pr-cancel>取消</button></div></form>`;
}

function readRecord(form) {
  const data=new FormData(form);
  const get=key=>String(data.get(key) ?? '').trim();
  function invalid(name,message) {
    const field=form.elements.namedItem(name);
    field.setCustomValidity(message); field.reportValidity();
    return null;
  }
  const game={};
  for (const key of ['name','similarity','scope','sourceType','source','checkedOn','other']) game[key]=get(key);
  for (const key of ['name','similarity','scope']) if (!game[key]) return invalid(key,'请填写这项内容。');
  if (!httpURL(game.source)) return invalid('source','请填写可访问的 HTTP 或 HTTPS 来源链接。');
  game.metrics={};
  for (const key of Object.keys(METRICS)) {
    const value=get(key), period=get(key+'Period'), source=get(key+'Source');
    if (source && !httpURL(source)) return invalid(key+'Source','请填写 HTTP 或 HTTPS 链接。');
    if (/^\d+$/.test(value)) {
      if (!period) return invalid(key+'Period','请注明该数值的统计日期、区间或观测时刻。');
      if (key==='ccu' && (!/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d)?(Z|[+-]\d\d:\d\d)$/i.test(period) || !Number.isFinite(Date.parse(period)))) {
        return invalid(key+'Period','请填写带时区的时刻，例如 2026-12-08T14:00+08:00。');
      }
    }
    game.metrics[key]={value,period,source,sourceType:get(key+'Type'),scope:get(key+'Scope')};
  }
  return game;
}

export function mountResearch(root, project, save) {
  if (!root) return;
  const ids=(project.targets || []).filter(id=>Object.hasOwn(PLATFORMS,id));
  if (!ids.length) return;
  let active=ids[0], editing=null, term='', customTerm=false;
  const state=()=>project.research?.[active] || {};
  const writable=()=>{
    project.research ??= {};
    return project.research[active] ??= {records:[]};
  };
  const getTerm=()=>project.brief?.reference?.trim() || (appleIdea(project.brief?.gameplay) ? 'apple catch' : project.brief?.gameplay?.trim()) || '';
  root.className='personal-research';
  root.innerHTML='<details><summary>找一款游戏作参考</summary><div class="pr-body"></div></details>';
  const details=root.firstElementChild, body=details.querySelector('.pr-body');
  function render(){
    const current=state(), records=current.records || [], name=PLATFORMS[active].name;
    body.innerHTML=`<div class="pr-header"><label>在哪个平台找 <select data-pr-platform>${ids.map(id=>`<option value="${id}" ${id===active?'selected':''}>${escape(PLATFORMS[id].name)}</option>`).join('')}</select></label></div>
      <p data-pr-hint></p><div class="pr-search">${input('查找关键词','prTerm',term,'placeholder="参考游戏名或玩法" maxlength="600"')}
      <a data-pr-search target="_blank" rel="noopener noreferrer">查找同类 ↗</a></div>
      ${table(records)}
      <div class="pr-actions"><button type="button" data-pr-add>记录参考游戏</button><button type="button" data-pr-sample hidden>填入接苹果参考作品</button></div>
      ${editing===null ? '' : recordForm(records[editing] || {},name)}
      <div class="pr-notes">${Object.entries(TAKEAWAYS).map(([key,label])=>`<label class="pr-field"><span>${label}</span><textarea data-pr-note="${key}" rows="2" maxlength="1500">${escape(current[key])}</textarea></label>`).join('')}</div>`;
    refreshBrief();
  }
  function refreshBrief(){
    const keyword=body.querySelector('[name=prTerm]');
    if(!keyword)return;
    if(!customTerm){term=getTerm();keyword.value=term;}
    body.querySelector('[data-pr-hint]').textContent=project.brief?.reference?.trim() ?
      '搜一搜你提到的游戏，记下你想借鉴的地方。' : '用玩法关键词找一款相似的游戏，记下值得借鉴的地方。';
    const records=state().records || [];
    body.querySelector('[data-pr-sample]').hidden=active!=='itch' || !appleIdea(project.brief?.gameplay)
      || APPLE_GAMES.every(g=>records.some(r=>r.source===g.source));
    syncSearch();
  }
  function syncSearch() {
    const a=body.querySelector('[data-pr-search]');
    if (term.trim()) { a.href=searchURL(active,term.trim()); a.removeAttribute('aria-disabled'); }
    else { a.removeAttribute('href'); a.setAttribute('aria-disabled','true'); }
  }
  details.addEventListener('toggle',()=>{
    if (details.open && !body.childElementCount) render();
  });
  root.addEventListener('change',event=>{
    if (event.target.matches('[data-pr-platform]')) {
      active=event.target.value; editing=null; customTerm=false; render();
    }
  });
  root.addEventListener('input',event=>{
    const field=event.target;
    field.setCustomValidity?.('');
    if (field.name==='prTerm') { term=field.value; customTerm=Boolean(term); syncSearch(); }
    const key=field.dataset.prNote;
    if (Object.hasOwn(TAKEAWAYS,key)) { writable()[key]=field.value; save(); }
  });
  root.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-pr-sample')) {
      const dest=writable();
      for (const game of APPLE_GAMES) if (!dest.records.some(g=>g.source===game.source)) dest.records.push(structuredClone(game));
      for (const [key,note] of Object.entries(APPLE_NOTES)) if (!dest[key]) dest[key]=note;
      editing=null; save();
    } else if (button.hasAttribute('data-pr-add')) editing=state().records?.length || 0;
    else if (button.hasAttribute('data-pr-edit')) editing=Number(button.dataset.prEdit);
    else if (button.hasAttribute('data-pr-cancel')) editing=null;
    else return;
    render(); if (editing!==null) body.querySelector('input[name=name]').focus();
  });
  root.addEventListener('invalid',event=>{
    const details=event.target.closest('details');
    if (details) details.open=true;
  },true);
  root.addEventListener('submit',event=>{
    event.preventDefault();
    const game=readRecord(event.target);
    if (!game) return;
    writable().records[editing]=game;
    editing=null; save(); render();
  });
  return refreshBrief;
}
