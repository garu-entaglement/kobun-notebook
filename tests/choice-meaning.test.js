const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const begin=html.indexOf('const data=')+11,end=html.indexOf(', $=',begin);
assert.ok(begin>10&&end>begin);
const data=JSON.parse(html.slice(begin,end));
const cards=data.flatMap((set,t)=>set.map(([w,v,g,id,n,sids,detail])=>({w,v:v.split('|'),g,id,n,sids,detail,t})));
let seed=12345;
function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
function shuffle(a){const b=[...a];for(let i=b.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[b[i],b[j]]=[b[j],b[i]]}return b}
const ctx={cards,db:{mode:0,round:{retry:{}}},rec:()=>({alias:[]}),shuffle};vm.createContext(ctx);
const start=html.indexOf('const norm=x=>'),stop=html.indexOf('\nfunction pause()',start);
assert.ok(start>=0&&stop>start);
vm.runInContext(html.slice(start,stop)+'\nthis.makeQuestion=make;this.answerForms=forms;this.contains=choiceContains;',ctx);
const card=w=>cards.find(c=>c.w===w);
const added=vm.runInContext('acceptedGlosses',ctx);
let count=0,examples=0,accepted=0;
for(const [id,bySense] of Object.entries(added)){
 const c=cards.find(x=>x.id===id);
 for(const [sid,values] of Object.entries(bySense)){
  const i=c.sids.indexOf(sid);assert.ok(i>=0);
  for(const v of values.split('/')){
   assert.ok(ctx.match(c,v,i).hits[i],c.w+v);
   assert.equal(ctx.match(c,v).hits.filter(Boolean).length,1);
   accepted++;
  }
 }
}
for(const c of cards)for(const [i,meaning] of c.v.entries()){
 for(const v of meaning.split('/'))assert.ok(ctx.match(c,v,i).hits[i],c.w+v);
 count++;
 if(!c.t){
  const [s,y]=c.detail[2][c.sids[i]];
  assert.ok(y&&s.includes('*')&&s.split('*').length%2===1,c.w);
  examples++;
 }
}
assert.equal(count,1504);assert.equal(examples,1284);
for(const [w,v] of [['されば','そうであるから'],['しかれば','そういうわけで'],['されど','そうではあるが'],['さるは','けれども'],['さるは','しかし'],['つぐ','伝える'],['つたふ','告げる'],['おもひ','気持ち'],['しののめ','夜がほのかに明ける頃'],['いらふ','回答する'],['ちご','子供'],['わらは','幼い子'],['つれなし','そっけない'],['やしなふ','世話をする']]){
 const c=card(w);
 for(let i=0;i<c.v.length;i++){
  const ans=c.v[i].split('/')[0],o={m:0,focus:i,elapsed:112,ans,options:[ans,v,'長い','重い']};
  ctx.checkSavedChoice(c,o,{});
  assert.ok(!o.options.includes(v)&&o.options.includes(ans),w+v);
  assert.equal(o.elapsed,112);assert.equal(o.focus,i);
  o.open=true;o.options[1]=v;ctx.checkSavedChoice(c,o,{});assert.equal(o.options[1],v);
 }
}
assert.ok(!ctx.match(card('いらふ'),'答える',1).hits[1]);
assert.ok(!ctx.match(card('しののめ'),'夜明け前',0).hits[0]);
assert.equal(ctx.optionLabel('（打消を伴って）並々でない'),'並々でない');
console.log({count,examples,accepted});
for(const w of ['出家','落飾']){
 const c=cards.find(c=>c.t&&c.v[0]===w);
 const o={m:0,focus:0,ans:w,options:['出家','落飾','受戒','往生']};
 ctx.checkSavedChoice(c,o,{});
 assert.ok(o.options.includes(w)&&!o.options.includes(w==='出家'?'落飾':'出家'));
}
