// Test double: serialized atomic transactions, including injected abort.
// Real browser validation is separately available in browser-test.html.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {openQueue,commitWithIntent} from './queue.mjs'
import {hash} from './common.mjs'
const databases=new Map()
let failCommit=false
globalThis.indexedDB={open(name){
 const r={}
 queueMicrotask(()=>{
  let d=databases.get(name),fresh=!d
  if(fresh){d={rows:new Map(),tail:Promise.resolve()};databases.set(name,d)}
  r.result={close(){},createObjectStore(){},transaction(){
   let release;const previous=d.tail;d.tail=new Promise(resolve=>release=resolve)
   let aborted=false,put
   const t={error:null,abort(){aborted=true},objectStore(){return {get(key){
    const req={}
    previous.then(()=>{req.result=structuredClone(d.rows.get(key));req.onsuccess()
     if(aborted||failCommit){failCommit=false;t.onabort()}else{if(put)d.rows.set(put[0],structuredClone(put[1]));t.oncomplete()}release()
    });return req
   },put(value,key){put=[key,value]}}}}
   return t
  }}
  if(fresh)r.onupgradeneeded();r.onsuccess()
 });return r
}}
const scope={uid:'user',app:'english',epoch:1,device:'pc'}
const event={kind:'grade',entity:'round:q1',rev:1,payload:{ok:true}}
const queue=(s=scope,n=crypto.randomUUID())=>openQueue(s,n)
test('reopen intent and immutable retry, acknowledgement failure preserves outbox',async()=>{
 const name=crypto.randomUUID();let q=await queue(scope,name)
 const id=await q.stage(event,'before','after');q.close();q=await queue(scope,name)
 assert.equal((await q.inspect()).items[0].status,'intent')
 assert.equal(await q.recover(id,'after'),'ready')
 const p=await q.packet();q.close();q=await queue(scope,name)
 assert.deepEqual(await q.packet(),p)
 const ack={seq:1,digest:await hash(JSON.stringify(p.events[0]))}
 failCommit=true;await assert.rejects(q.acknowledge(p,ack))
 assert.deepEqual(await q.packet(),p)
 await q.acknowledge(p,ack);assert.equal(await q.packet(),null)
})
test('intent failure prevents local grading, rollback and ambiguous records',async()=>{
 const q=await queue();let raw='old',writes=0
 const args={event,before:'old',after:'new',read:()=>raw,write:()=>{writes++;raw='new'}}
 failCommit=true;await assert.rejects(commitWithIntent(q,args));assert.equal(writes,0)
 assert.equal((await commitWithIntent(q,{...args,write:()=>{throw Error()}})).status,'cancelled')
 assert.equal((await commitWithIntent(q,{...args,write:()=>{raw='partial';throw Error()}})).status,'ambiguous')
 assert.equal(await q.packet(),null)
 assert.equal((await q.inspect()).items.at(-1).after,'new')
})
test('scope isolation and competing intentions',async()=>{
 const name=crypto.randomUUID(),q=await queue(scope,name),q2=await queue(scope,name)
 assert.equal((await Promise.allSettled([q.stage(event,'a','b'),q2.stage(event,'a','c')])).filter(x=>x.status==='fulfilled').length,1)
 for(const s of [{uid:'other'},{app:'kobun'},{epoch:2},{device:'phone'}])assert.equal((await (await queue({...scope,...s},name)).inspect()).items.length,0)
})
test('receive gap and transaction failure do not advance cursor',async()=>{
 const q=await queue(),page={...scope,events:[{seq:1},{seq:2}]}
 await assert.rejects(q.receive({...page,events:[{seq:1},{seq:3}]}))
 failCommit=true;await assert.rejects(q.receive(page))
 assert.equal((await q.inspect()).cursor,0);assert.equal((await q.inspect()).inbox.length,0)
 await q.receive(page);assert.equal((await q.inspect()).cursor,2)
 await assert.rejects(q.stage(event,'a','b'))
})
// Execute the same browser test harness against the transaction model and actual app source.
// With no parameters this uses the repository's own index.html and adaptive engine.
const args=process.env.NOTEBOOK_TEST_APP
if(args)test('browser harness logic (model) '+args,async()=>{
 const root=process.env.NOTEBOOK_TEST_ROOT||'../..',html=readFileSync(new URL('./browser-test.html',import.meta.url),'utf8')
 const source=readFileSync(root+'/index.html','utf8'),engine=readFileSync(root+'/adaptive-engine.js','utf8')
 const pre={textContent:'RUNNING'}
 globalThis.document={querySelector:()=>pre}
 globalThis.location={search:'?app='+args}
 const originalFetch=globalThis.fetch
 globalThis.fetch=async path=>({text:async()=>path.includes('adaptive-engine')?engine:source})
 try{
  const script=html.split('<script type="module">')[1].split('</script>')[0]
  // Inline imports use absolute file URLs for Node.
  const rewritten=script.replace(/from '(.\/[^']+)'/g,(_,p)=>'from '+JSON.stringify(new URL(p,import.meta.url).href))
  await import('data:text/javascript;base64,'+Buffer.from(rewritten).toString('base64'))
  assert.match(pre.textContent,/PASSED 9$/)
 }finally{globalThis.fetch=originalFetch}
})
test('transport offline, auth failure, retried acknowledgement and conflict',async()=>{
 const {sendOne}=await import('./transport.mjs'),q=await queue()
 const id=await q.stage(event,'old','new');await q.recover(id,'new')
 const packet=await q.packet()
 assert.equal(await sendOne(q,async()=>{throw Error('offline')}),'offline')
 assert.equal(await sendOne(q,async()=>new Response(null,{status:401})),'sign-in')
 assert.deepEqual(await q.packet(),packet)
 assert.equal(await sendOne(q,async()=>Response.json({seq:1,digest:await hash(JSON.stringify(packet.events[0]))})),'sent')
 const id2=await q.stage(event,'new','newer');await q.recover(id2,'newer')
 assert.equal(await sendOne(q,async()=>new Response(null,{status:409})),'conflict')
 assert.equal(await q.packet(),null);assert.equal((await q.inspect()).items.at(-1).status,'conflict')
})
test('shadow integration abort preserves inbox, retry consumes once, racing projection cannot overwrite',async()=>{
 const {project,emptyProjection,ENGINE}=await import('./projection.mjs')
 const root=process.env.NOTEBOOK_TEST_ROOT||'../..'
 const engine=readFileSync(root+'/adaptive-engine.js','utf8')
 assert.equal(await hash(engine),ENGINE)
 const NN=new Function(engine+';return NN')()
 const q=await queue(),seed=emptyProjection('english',await hash('baseline'))
 const payload={engine:ENGINE,day:20800,reviews:[{card:'word',sense:'訳',mode:'recall',ok:true,ratio:null,dates:[],weight:.5}]}
 const body={id:'id',entity:'q1',kind:'grade',rev:1,deviceSeq:1,payload}
 const e={...body,seq:1,digest:await hash(JSON.stringify(body))}
 await q.receive({...scope,events:[e]})
 const reducer=(s,events)=>project(NN,s,events)
 // Inject commit failure specifically after the inspection and reduction.
 await assert.rejects(q.integrate(seed,async(s,events)=>{const p=await reducer(s,events);failCommit=true;return p}))
 let v=await q.inspect();assert.equal(v.inbox.length,1);assert.equal(v.projection,undefined)
 const results=await Promise.allSettled([q.integrate(seed,reducer),q.integrate(seed,reducer)])
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1)
 v=await q.inspect();assert.equal(v.inbox.length,0);assert.equal(v.projection.seq,1);assert.deepEqual(v.projection.days,{'20800':1})
 await assert.rejects(q.stage(event,'before','after'))
 const next={...body,id:'note',entity:'word',kind:'note',rev:1,deviceSeq:2,payload:{baseRev:0,value:'memo',deleted:false}}
 await q.receive({...scope,events:[{...next,seq:2,digest:await hash(JSON.stringify(next))}]})
 assert.equal(await q.integrate(seed,reducer),2)
 const conflict={...next,id:'other',rev:2,deviceSeq:3}
 await q.receive({...scope,events:[{...conflict,seq:3,digest:await hash(JSON.stringify(conflict))}]})
 await assert.rejects(q.integrate(seed,reducer))
 v=await q.inspect();assert.equal(v.projection.seq,2);assert.equal(v.inbox.length,1)
})
test('pull verifies scope and digest before durable cursor update',async()=>{
 const {pullPage}=await import('./transport.mjs'),q=await queue()
 const body={...event,id:'remote',deviceSeq:1},e={...body,seq:1,digest:await hash(JSON.stringify(body))}
 const req=page=>async()=>Response.json(page)
 assert.equal(await pullPage(q,scope,req({...scope,uid:'someone-else',events:[e]})),'invalid')
 assert.equal(await pullPage(q,scope,req({...scope,events:[{...e,digest:'bad'}]})),'invalid')
 assert.equal((await q.inspect()).cursor,0)
 assert.equal(await pullPage(q,scope,req({...scope,events:[e]})),'received')
 assert.equal((await q.inspect()).cursor,1)
})
