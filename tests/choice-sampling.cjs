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
// 固定シード。node tests/choice-sampling.cjs で全語義を各20回検査。
const pairs=[['そういうわけで','そうであるから'],['けれども','そうではあるが'],['しかし','そうではあるが'],['告げる','伝える'],['気持ち','思い'],['東の空が明るむ頃','夜がほのかに明ける頃'],['無情だ','そっけない'],['養う','世話をする']];
for(const t of [0,1]){
let n=0,fallback=0,dup=0,accepted=0,short=0,long=0,pos=[0,0,0,0],miss=[],ambiguous=0
for(const c of cards.filter(c=>c.t===t))for(let i=0;i<c.v.length;i++){
if(!ctx.match(c,c.v[i].split('/')[0],i).hits[i])miss.push([c.w,c.v[i]])
for(let j=0;j<20;j++){
 let q=ctx.makeQuestion(c,0,i);n++;if(q.m!==0){fallback++;continue}
 let a=q.options,idx=a.indexOf(q.ans);pos[idx]++
 if(new Set(a).size!=4||idx<0)dup++
 for(let v of a)if(v!==q.ans&&ctx.match(c,v,i).hits.some(Boolean))accepted++
 let lens=a.map(x=>x.length),l=lens[idx]
 if(l===Math.min(...lens))short+=1/lens.filter(x=>x===l).length
 if(l===Math.max(...lens))long+=1/lens.filter(x=>x===l).length
 assert.equal(q.ans,c.v[i].split('/')[0]);
 if(pairs.some(pair=>pair.includes(q.ans)&&pair.every(v=>a.includes(v))))ambiguous++;
}}
console.log({t,n,fallback,dup,accepted,ambiguous,short:short/n,long:long/n,pos,miss});
 assert.equal(ambiguous+dup+accepted+fallback+miss.length,0);
 assert.ok(short/n<.30&&long/n<.30);
}
