// Run with: node tests/choice-options.test.js
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const start=html.indexOf('const norm=x=>');
const end=html.indexOf('\nfunction pause()',start);
assert.ok(start>=0&&end>start,'choice implementation exists');
const target={id:'target',t:0,g:1,v:['返事をする'],sids:['s0']};
const cards=[target,
 {id:'one',t:0,g:1,v:['準備する']},
 {id:'two',t:0,g:1,v:['準備']},
 {id:'three',t:0,g:1,v:['応答する']},
 {id:'four',t:0,g:1,v:['応答']},
 {id:'five',t:0,g:1,v:['暮らす']},
 {id:'six',t:0,g:1,v:['立つ']}];
const ctx={cards,db:{mode:0,round:{retry:{}}},rec:()=>({alias:[]}),shuffle:a=>a,priority:()=>0};
vm.createContext(ctx);
vm.runInContext(html.slice(start,end)+'\nthis.makeQuestion=make; this.normalizeForms=forms;',ctx);
const q=ctx.makeQuestion(target,0);
assert.equal(q.m,0);
assert.equal(q.options.length,4);
assert.equal(q.ans,'返事をする');
for(let i=0;i<q.options.length;i++)for(let j=i+1;j<q.options.length;j++){
 const one=new Set(ctx.normalizeForms(q.options[i]));
 assert.ok(!ctx.normalizeForms(q.options[j]).some(x=>one.has(x)),q.options[i]+' overlaps '+q.options[j]);
}
console.log('Kobun multiple choice avoids normalized duplicate distractors.');
