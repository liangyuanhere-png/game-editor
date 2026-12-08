import assert from 'node:assert/strict';
import {renderWorkbench} from '../workbench.js';

const placeholder = '<shared-field>';
function rootFor(project) {
  const listeners={};
  const root={innerHTML:'',children:[],firstElementChild:{addEventListener(k,f){listeners[k]=f}},
    replaceChildren(...nodes){this.children=nodes}};
  renderWorkbench(root, project, {save(){return true},openSetup(){}});
  return {root,click(dataset){listeners.click({target:{closest:()=>({dataset})}})}};
}
const project={name:placeholder,targets:['itch'],brief:{gameplay:placeholder},work:{nodes:{goal:placeholder}}};
globalThis.document={createElement(){return {setAttribute(){}}}};
const original=rootFor(project);
assert(original.root.innerHTML.includes('&lt;shared-field&gt;'));
assert(!original.root.innerHTML.includes(placeholder));
original.click({act:'replay'});
original.click({view:'play'});
original.click({act:'attempt'});
assert(project.work.trace);
assert.equal(project.work.runs[0].cases.length,3);
const good=structuredClone(project);
for(const modify of [
  p=>{p.work.price=placeholder}, p=>{p.work.rule='unknown'}, p=>{p.work.selected={toString:null}},
  p=>{p.work.version=placeholder}, p=>{p.work.trace.actual.balance=placeholder},
  p=>{p.work.runs[0].cases[1].actual.level=placeholder}, p=>{p.work.runs=[null]},
  p=>{p.work.history=[{before:'gt',after:'gte',version:placeholder,time:0}]},
  p=>{p.work.nodes.goal={toString:null}}, p=>{p.brief.goal={toString:null}},
  p=>{p.brief.platformAcceptance={itch:{valueOf:1}}}, p=>{p.work=[]},
]){
  const p=structuredClone(good);modify(p);
  const before=JSON.stringify(p);
  const {root}=rootFor(p);
  assert(root.children[0]?.textContent.includes('格式无效'));
  assert.equal(root.innerHTML,'');
  assert.equal(JSON.stringify(p),before);
}
const restored=rootFor(good);
restored.click({view:'play'});
assert(restored.root.innerHTML.includes('升级已完成'));
assert(!restored.root.innerHTML.includes(placeholder));
console.log('Shared workbench records and markup passed.');
