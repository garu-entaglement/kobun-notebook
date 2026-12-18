const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(__dirname,'..'),html=fs.readFileSync(path.join(root,'index.html'),'utf8'),eng=html.includes('bootEnglish()');
function storage(map=new Map()){return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k),key:i=>[...map.keys()][i],get length(){return map.size}}}
async function boot(url,localStorage,locks,source=html){
 const events={},nodes=new Map(),empty=()=>{},node=()=>({options:[{}],children:[],value:'',innerHTML:'',textContent:'',hidden:true,style:{setProperty:empty},dataset:{release:'2.19.3'},classList:{contains:()=>false,toggle:empty,add:empty,remove:empty},append:empty,add:empty,appendChild:empty,addEventListener:empty,querySelector:()=>null,querySelectorAll:()=>[],hasAttribute:()=>false,getAttribute:()=>null,toggleAttribute:empty,setAttribute:empty,removeAttribute:empty,replaceChildren:empty,focus:empty,scrollIntoView:empty,getBoundingClientRect:()=>({height:40}),click:empty});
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

// Isolated VM, simulated DOM and storage. No browser rendering is claimed.
(async()=>{
 const locks=globalThis.navigator?.locks;
 assert.ok(locks,'Node with Web Locks required');
 const local=storage(),url='file:///tmp/index.html',tick=()=>new Promise(r=>setImmediate(r));
 const a=await boot(url,local,locks);
 const body=eng?a.run('offlineSource()'):html;
 if(eng){assert.ok(body.includes('<script id="offlineHeaderSync">'));assert.ok(!body.includes('<link rel="manifest"'));assert.ok(!body.includes('navigator.serviceWorker.register'))}
 assert.equal(a.run('mayWrite()'),true);
 const write=eng?'db.cards["sample"]={note:"手元のメモ"};storeData("study",db)':'db.cards["0-1"]={note:"手元のメモ"};save()';
 assert.equal(a.run(write),true);
 const before=[...local.map],b=await boot(url,local,locks,body);
 assert.equal(b.run('mayWrite()'),false);assert.equal(b.run(write),false);assert.deepEqual([...local.map],before);
 const c=await boot(url,local,null,body);assert.equal(c.run(write),false);assert.deepEqual([...local.map],before);
 a.run('writerLease.close()');await tick();
 const fresh=await boot(url,local,locks,body);
 assert.equal(fresh.run(eng?'db.cards.sample.note':'db.cards["0-1"].note'),'手元のメモ');
 fresh.run('writerLease.close()');await tick();
 const web='https://test.invalid/app/';
 for(const k of eng?['study','marks','history','custom','round','clear']:['study','clear']){
  const shared=storage(),owner=await boot(web,shared,locks);
  const dispatch=key=>owner.events.storage.forEach(f=>f({key,storageArea:shared}));
  dispatch('other-app');assert.equal(owner.run('mayWrite()'),true);
  const key=k==='clear'?null:eng?owner.run(({study:'prefix+"study"',marks:'bookKey(books[0])',history:'bookKey(books[0])+":history"',custom:'customKey',round:'prefix+"round"'})[k]):'kobuncho.1';
  if(key===null)shared.map.clear();else shared.setItem(key,'{"legacy":true}');
  const snap=[...shared.map];dispatch(key);
  assert.equal(owner.run('mayWrite()'),false,k);assert.equal(owner.run(write),false);assert.deepEqual([...shared.map],snap);
  owner.run('writerLease.close()');await tick();
 }
 if(process.env.LEGACY_HTML){
  const old=fs.readFileSync(process.env.LEGACY_HTML,'utf8'),shared=storage();
  const legacy=await boot(web,shared,locks,old);
  const owner=await boot(web,shared,locks);
  legacy.run(write);
  const key=eng?owner.run('prefix+"study"'):'kobuncho.1';
  assert.ok(shared.getItem(key).includes('手元のメモ'));
  owner.events.storage.forEach(f=>f({key,storageArea:shared}));
  assert.equal(owner.run('mayWrite()'),false);owner.run('writerLease.close()');
  console.log('Legacy main script write detected');
 }
 console.log('VM compatibility checks passed');
})().catch(e=>{console.error(e.stack.slice(-1200));process.exitCode=1});
