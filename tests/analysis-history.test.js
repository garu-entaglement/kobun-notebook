const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const html=fs.readFileSync(path.resolve(__dirname,'../index.html'),'utf8'),eng=html.includes('bootEnglish()');
const src=html.slice(html.indexOf('const PG=(function growthEngine(){'),html.indexOf('function setGrowthPeriod('));
const ctx=vm.createContext({window:{}});vm.runInContext(src,ctx);const PG=vm.runInContext('PG',ctx);
const d='2026-12-18',row=(score,n=300,m=250)=>[score,0,0,score,n,m,score];
const p=PG.blank();p.total=300;p.importantTotal=250;p.points=900;p.identity=[['new',1]];
const state={growth:{all:{'2026-12-15':row(1.2),'2026-12-16':row(1.4)},'all@1234567890abcdef':{'2026-12-16':row(2.1,289,240),'2026-12-17':row(2.2,289,240)},vocab:{'2026-12-17':row(50)}}};
const before=JSON.stringify(state);
let t=PG.displayTrend(state,'all',p,d);
assert.equal(t.all.length,0);assert.equal(t.archive.length,4);assert.equal(t.delta,null);
assert.equal(t.segments.filter(x=>x.live).length,1);assert.equal(JSON.stringify(state),before);
let daily=PG.chart(t,d,'day');assert.match(daily,/<svg class="growthChart"/);assert.match(daily,/stroke-dasharray/);assert.match(daily,/12\/15/);assert.match(daily,/12\/18/);assert.match(daily,/未保存/);assert.match(daily,/1\.2%/);assert.doesNotMatch(daily,/50\.0%/);
const month=PG.chart(t,d,'month');assert.match(month,/2026\/12/);assert.match(month,/2\.2%/);assert.match(month,/1\.4%/);assert.doesNotMatch(month,/<title>2026-12-15/);
assert.ok(PG.capture(state,'all',p,d));t=PG.displayTrend(state,'all',p,d);assert.equal(t.archive.length,4);assert.equal(t.all.length,1);assert.equal(t.segments.filter(x=>x.live).length,0);
assert.equal(state.growth.all['2026-12-15'][0],1.2);assert.match(PG.chart(t,d,'day'),/3\.0%/);
assert.match(PG.chart(PG.displayTrend({},'all',p,d),d,'day'),/<svg class="growthChart"/);
assert.match(PG.chart(PG.displayTrend({},'all',p,d),d,'day'),/未保存/);
const panel=PG.panel(p,t,d);assert.match(panel,/日別/);assert.match(panel,/月別/);
assert.match(html,/PG\.chart\(PG\.displayTrend/);
if(eng){assert.match(html,/replaceChildren\(streakPanel,pgPanel\(summary,true\)/);assert.ok(html.indexOf('id="wordFinder"')<html.indexOf('id="overallReport"'))}
else{assert.match(html,/id="lookup" type="button" onclick="openWordSearch\(\)"/);const view=html.slice(html.indexOf('function analysisView('),html.indexOf('function findWords('));assert.ok(view.indexOf('id="wordFinder"')<view.indexOf('class="streakPanel"'));assert.ok(view.indexOf('class="streakPanel"')<view.indexOf('+pgDashboard()'))}
console.log('Live growth engine: retained legacy/different dataset rows, day/month display, read-only live point, current capture, scope isolation and layout passed.');

function storage(map=new Map()){return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k),key:i=>[...map.keys()][i],get length(){return map.size}}}
async function boot(url,localStorage,locks,source=html){
 const events={},nodes=new Map(),empty=()=>{},node=()=>({options:[{}],children:[],value:'',innerHTML:'',textContent:'',hidden:true,style:{setProperty:empty},dataset:{release:'2.19.3'},classList:{contains:()=>false,toggle:empty,add:empty,remove:empty},append:empty,add:empty,appendChild:empty,addEventListener:empty,querySelector:()=>null,querySelectorAll:()=>[],hasAttribute:()=>false,getAttribute:()=>null,toggleAttribute:empty,setAttribute:empty,removeAttribute:empty,replaceChildren(...children){this.children=children},focus:empty,scrollIntoView:empty,getBoundingClientRect:()=>({height:40}),click:empty});
 const get=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)};
 const document={...node(),getElementById:get,documentElement:{...node(),outerHTML:source.split('</script>')[0]+'</script></body></html>'},head:node(),body:node(),createElement:node,createTextNode:String,hidden:false};
 get('offlineHeaderSync').outerHTML=source.match(/<script id="offlineHeaderSync">[\s\S]*?<\/script>/)?.[0];
 const ctx={document,location:new URL(url),navigator:{locks},history:{state:null,replaceState:empty,pushState:empty},localStorage,sessionStorage:storage(),console,URL,Blob,structuredClone,Option:class{},setTimeout,clearTimeout,performance,requestAnimationFrame:fn=>fn(),scrollTo:empty,matchMedia:()=>({matches:false,addEventListener:empty}),addEventListener:(k,f)=>(events[k]??=[]).push(f),alert:empty,confirm:()=>true,fetch(){throw Error('unexpected network')}};
 ctx.window=ctx;vm.createContext(ctx);const run=s=>vm.runInContext(s,ctx);
 const scripts=[...source.matchAll(/<script(?: id="offlineHeaderSync")?>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
 await run(scripts[0]);for(const s of scripts.slice(1))run(s);
 const message=get(eng?'message':'warn').textContent;
 assert.ok(run(eng?'books.length===19':'cards.length===780'));
 if(eng)assert.ok(!/Error|undefined|not a function/.test(message),message);return {run,events,get,ctx}
}


(async()=>{
 const local=storage(),page=await boot('file:///tmp/index.html',local,navigator.locks),{run,get}=page;
 if(eng){
  run('showOverall()');
  assert.match(get('overallReport').children[0].innerHTML,/連続学習日数/);
  assert.match(get('overallReport').children[1].innerHTML,/<svg class="growthChart"/);
 }else{
  run('openWordSearch()');
  const rendered=get('main').innerHTML;
  assert.ok(rendered.indexOf('id="wordFinder"')<rendered.indexOf('class="streakPanel"'));
  assert.match(rendered,/<svg class="growthChart"/);
  run('search=cards[0].w;findWords()');assert.match(get('found').textContent,/^[1-9][0-9]* 件$/);assert.ok(get('list').innerHTML.includes(run('cards[0].w')));
  run('toggleWordList()');assert.equal(get('list').innerHTML,'');assert.equal(get('query').value,'');
  run('toggleWordList()');assert.match(get('found').textContent,/^780 件$/);
  run('clearWordSearch()');assert.equal(get('list').innerHTML,'');
 }
 run('writerLease.close()');
 console.log('Booted app: analysis panel order, visible graph, Kobun header search, query and toggle passed.');
})().catch(e=>{console.error(e.stack.slice(-1200));process.exitCode=1});
