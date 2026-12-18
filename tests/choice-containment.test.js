// Run with: node tests/choice-containment.test.js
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
let total=0,fallback=0,collisions=0;
for(const card of cards.filter(c=>!c.t))for(let focus=0;focus<card.v.length;focus++)for(let attempt=0;attempt<3;attempt++){
 ctx.db.round.retry={[card.id]:{focus,m:0}};
 const question=ctx.makeQuestion(card,0);total++;
 if(question.m!==0){fallback++;continue}
 assert.equal(question.options.length,4);
 if(question.options.filter(x=>x!==question.ans).some(x=>ctx.answerForms(x).some(y=>card.v.flatMap(ctx.answerForms).some(z=>ctx.contains(y,z)))))collisions++;
}
assert.equal(collisions,0,'no generated distractor contains or is contained by a target meaning');
assert.equal(fallback,0,'all tested senses have enough choices');
console.log(`Kobun containment audit: ${total} generated questions; ${collisions} overlaps; ${fallback} fallbacks (seed 12345).`);
