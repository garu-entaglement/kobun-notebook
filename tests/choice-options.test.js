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
// 既存辞書の同一語義にある別表記を手掛かりにする。
const target2={id:'pretty',t:0,g:1,v:['美しい'],sids:['s0']};
const vocabulary=[target2,
 {id:'synonym',t:0,g:1,v:['きれいだ']},
 {id:'evidence',t:0,g:2,v:['美しい/きれいだ']},
 {id:'sad',t:0,g:1,v:['悲しい']},
 {id:'old',t:0,g:1,v:['古い']},
 {id:'long',t:0,g:1,v:['長い']},
 {id:'young',t:0,g:1,v:['若い']}];
const ctx2={cards:vocabulary,db:{mode:0,round:{retry:{}}},rec:()=>({alias:[]}),shuffle:a=>a,priority:()=>0};
vm.createContext(ctx2);
vm.runInContext(html.slice(start,end)+'\nthis.makeQuestion=make;',ctx2);
const q2=ctx2.makeQuestion(target2,0);
assert.equal(q2.m,0);
assert.equal(q2.options.length,4);
assert.ok(!q2.options.includes('きれいだ'),'a listed synonym must not be offered as a wrong answer');
assert.ok(q2.options.includes('悲しい'),'unrelated meanings remain available');
console.log('Kobun multiple choice filters a dictionary-listed synonym.');
// 既存辞書に別表記として併記されていなくても包含する候補は除く。
const containsTarget={id:'contains-target',t:0,g:1,v:['美しい','もの寂しい'],sids:['s0','s1']};
const containsCards=[containsTarget,
 {id:'nested',t:0,g:1,v:['さっぱりして美しい']},
 {id:'other',t:0,g:1,v:['寂しい']},
 {id:'safe1',t:0,g:1,v:['長い']},
 {id:'safe2',t:0,g:1,v:['古い']},
 {id:'safe3',t:0,g:1,v:['若い']}];
const containsCtx={cards:containsCards,db:{mode:0,round:{retry:{'contains-target':{m:0,focus:0}}}},rec:()=>({alias:[]}),shuffle:a=>a};
vm.createContext(containsCtx);
vm.runInContext(html.slice(start,end)+'\nthis.makeQuestion=make;',containsCtx);
const contained=containsCtx.makeQuestion(containsTarget,0);
assert.equal(contained.m,0);
assert.equal(contained.options.length,4);
assert.ok(!contained.options.includes('さっぱりして美しい'));
assert.ok(!contained.options.includes('寂しい'),'other target senses are also protected');

// 登録した別解は、出題対象のどの語義であっても誤答候補にしない。
const aliasTarget={id:'alias-target',t:0,g:1,v:['返事をする','挨拶する'],sids:['s0','s1']};
const aliasCards=[aliasTarget,
 {id:'alias-candidate',t:0,g:1,v:['応答する']},
 {id:'other-sense',t:0,g:1,v:['立つ','応答する']},
 {id:'one',t:0,g:1,v:['古い']},
 {id:'two',t:0,g:1,v:['長い']},
 {id:'three',t:0,g:1,v:['若い']}];
const aliasCtx={cards:aliasCards,db:{mode:0,round:{retry:{'alias-target':{m:0,focus:1}}}},rec:()=>({alias:[['応答する',0]]}),shuffle:a=>a,priority:()=>0};
vm.createContext(aliasCtx);
const roundStart=html.indexOf('function validRound('),roundEnd=html.indexOf('\nfunction adapt(',roundStart);
assert.ok(roundStart>=0&&roundEnd>roundStart,'saved-question validation exists');
aliasCtx.byId=Object.fromEntries(aliasCards.map(c=>[c.id,c]));
aliasCtx.recordObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
vm.runInContext(html.slice(start,end)+'\n'+html.slice(roundStart,roundEnd)+'\nthis.makeQuestion=make;this.validSavedRound=validRound;',aliasCtx);
const aliasQ=aliasCtx.makeQuestion(aliasTarget,0);
assert.equal(aliasQ.focus,1);
assert.ok(!aliasQ.options.includes('応答する'),'saved alternative cannot become a wrong choice');
assert.ok(!aliasQ.options.includes('立つ'),'another sense of a distractor must not overlap the saved alternative');
const round={ids:[aliasTarget.id],i:0,m:0,results:[],retry:{'alias-target':{m:0,focus:1}},q:aliasQ};
assert.equal(aliasCtx.validSavedRound(JSON.parse(JSON.stringify(round))),true,'generated choice survives saved-round validation');
const originalRound={ids:[aliasTarget.id],i:0,m:0,results:[],q:{m:0,focus:0,ans:'返事をする',options:['返事をする','応答する','古い','長い'],elapsed:0}};
assert.equal(aliasCtx.validSavedRound(JSON.parse(JSON.stringify(originalRound))),true,'existing saved questions remain readable');
const revealStart=html.indexOf('function revealAnswer('),revealEnd=html.indexOf('\nfunction senseLabel(',revealStart);
assert.ok(revealStart>=0&&revealEnd>revealStart,'choice grading exists');
const outcome={locked:false,q:JSON.parse(JSON.stringify(aliasQ)),stopWatch:()=>true,draw:()=>{},grade:mark=>{outcome.mark=mark;return true}};
vm.createContext(outcome);
vm.runInContext(html.slice(revealStart,revealEnd)+'\nthis.reveal=revealAnswer;',outcome);
outcome.reveal(outcome.q.options.indexOf(outcome.q.ans));
assert.equal(outcome.mark,'yes','the displayed correct answer is graded as correct');
assert.equal(outcome.q.correct,true);

// 十分な候補がない場合は、未完成の四択を保存せず自己採点へ切り替える。
const shortCtx={cards:[aliasTarget,{id:'same',t:0,g:1,v:['返事をする']}],db:{mode:0,round:{retry:{'alias-target':{m:0,focus:0}}}},rec:()=>({alias:[]}),shuffle:a=>a,priority:()=>0};
vm.createContext(shortCtx);
vm.runInContext(html.slice(start,end)+'\nthis.makeQuestion=make;',shortCtx);
const fallback=shortCtx.makeQuestion(aliasTarget,0);
assert.equal(fallback.m,1);
assert.equal(fallback.options,undefined);
console.log('Kobun choice generation preserves saved aliases, resumes, and fallback.');
for(const group of [['返事をする','回答する','返答する','応答する'],['幼い子','子供','幼い子供','子ども'],['準備する','用意する','支度する'],['天皇','帝'],['気の毒だ','かわいそうだ']]){
 for(const answer of group){
 const target={id:'a',t:0,g:1,v:[answer]},others=group.filter(x=>x!==answer);
 const cards=[target,...[...others,'見る','見える','見せる'].map((v,i)=>({id:'d'+i,t:0,g:1,v:[v]}))];
 const ctx={cards,db:{round:{}},rec:()=>({}),shuffle:a=>a};
 vm.runInNewContext(html.slice(start,end)+'\nthis.check=checkSavedChoice;this.ask=make',ctx);
 const q=ctx.ask(target,0);
 assert.deepEqual(Array.from(q.options),[answer,'見る','見える','見せる']);
 const old={...q,options:[answer,others[0],'見る','見える'],elapsed:345};
 ctx.check(target,old,{});assert.deepEqual(old.options,q.options);assert.equal(old.elapsed,345);
 old.open=true;old.options[1]=others[0];ctx.check(target,old,{});assert.equal(old.options[1],others[0]);
 }
}
