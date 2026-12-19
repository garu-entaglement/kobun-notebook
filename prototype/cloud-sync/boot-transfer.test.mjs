import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {build} from './build-dev.mjs'
import {hash,preview} from './common.mjs'
import {applyBackup,remember,direction,describe} from './transfer.mjs'
const root=process.env.NOTEBOOK_TEST_ROOT||'../..'
const html=readFileSync(root+'/index.html','utf8'),eng=html.includes('bootEnglish()'),app=eng?'english':'kobun'
const fixture=readFileSync(root+'/tests/analysis-history.test.js','utf8')
const helpers=fixture.slice(fixture.indexOf('function storage('),fixture.indexOf('(async()=>{',fixture.indexOf('async function boot(')))
const {storage,boot}=new Function('vm','assert','eng','html',helpers+';return {storage,boot}')(vm,assert,eng,html)
test('generated app transfers actual initialized records into a second booted app '+app,async()=>{
 const source=build(html).replace("await import('./prototype/cloud-sync/transfer.mjs')","window.adapter")
 async function start(){
  const local=storage(),{ctx,run}=await boot('file:///tmp/sync-development.html',local,navigator.locks,source)
  ctx.location.reload=()=>{};ctx.File=File;ctx.adapter={openPanel:options=>ctx.panel=options};ctx.alert=m=>{throw Error(m)}
  await ctx.openNotebookSync()
  return {local,run,panel:ctx.panel}
 }
 const a=await start()
 const id=a.run(eng?'keyFor(books[0],books[0].cards[0].id)':'cards[0].id')
 a.run('db.cards['+JSON.stringify(id)+']={note:"端末Aの記録",star:true}')
 const raw=a.panel.read()
 assert.equal((await preview(raw)).app,app)
 a.run('writerLease.close()')
 await navigator.locks.request(eng?'EnglishNotebook:writer:v1':'kobuncho:writer:v1',()=>{})
 await new Promise(resolve=>setImmediate(resolve))
 const b=await start()
 const old=b.panel.read()
 const remote={app,uid:"test-user",epoch:1,rev:1,raw,digest:await hash(raw)}
 assert.match(describe(raw),/メモ1件/)
 assert.equal(direction(b.local,remote,old),'diverged')
 assert.equal(await applyBackup({...b.panel,remote,storage:b.local}),true)
 assert.equal(direction(b.local,remote,old),'send')
 const key=b.run(eng?'prefix+"study"':'key')
 assert.equal(JSON.parse(b.local.getItem(key)).cards[id].note,'端末Aの記録')
 assert.ok([...b.local.map.values()].includes(old))
 b.run('writerLease.close()')
 await navigator.locks.request(eng?'EnglishNotebook:writer:v1':'kobuncho:writer:v1',()=>{})
 await new Promise(resolve=>setImmediate(resolve))
 const c=await start()
 c.local.setItem('sync-owner:'+app,remote.uid);remember(c.local,remote)
 await c.panel.restore(raw)
 assert.equal(direction(c.local,remote,'changed'),'diverged')
 c.run('writerLease.close()')
})

import {client} from './transfer.mjs'
test('uncertain upload: recover only the exact revision and owner',async()=>{
 const raw=JSON.stringify(eng?{format:'English-Notebook/2',study:{cards:{},daily:{},target:10,rate:.9},saved:{},extras:{}}:{app:'kobuncho.1',db:{cards:{},days:{},stats:[],tab:0,mode:1}})
 const base={uid:'test',app,epoch:1,rev:3}
 let writes=0,owner='test',result={...base,rev:4,raw,digest:await hash(raw)}
 const api=client(app,async(path,options)=>{
  if(path==='/v1/session')return Response.json({uid:owner,app,csrf:'test'})
  if(options.method==='PUT'){writes++;throw new TypeError('network')}
  assert.equal(path,'/v1/records?rev=4')
  return Response.json(result)
 })
 await api.init()
 assert.equal((await api.push(base,raw)).rev,4);assert.equal(writes,1)
 for(const patch of [{epoch:2},{rev:5},{uid:'other'},{digest:'damaged'},{raw:raw+' ',digest:await hash(raw+' ')}]){
  const good=result;result={...result,...patch};await assert.rejects(api.push(base,raw));result=good
 }
 owner='other';await assert.rejects(api.init())
})

test('refresh never grants a stale device permission to publish',async()=>{
 const s=storage(),r={app,uid:'alice',epoch:1,rev:2,digest:await hash('A'),raw:'A'}
 assert.equal(direction(s,{...r,rev:0},'local'),'first')
 remember(s,r)
 assert.equal(direction(s,r,'edit'),'send')
 assert.equal(direction(s,r,'A'),'same')
 for(const change of [{uid:'bob'},{epoch:2},{rev:3},{rev:0},{digest:await hash('B')},{app:eng?'kobun':'english'}]){
  const newer={...r,...change}
  for(let i=0;i<3;i++)assert.equal(direction(s,newer,'edit'),'diverged')
 }
 assert.throws(()=>remember({...s,setItem(){throw Error('quota')}},{...r,rev:3}))
 assert.equal(direction(s,{...r,rev:3},'edit'),'diverged')
})
test('cancelled restore and failed checkpoint do not unlock upload',async()=>{
 const raw=JSON.stringify(eng?{format:'English-Notebook/2',study:{cards:{},daily:{},target:10,rate:.9},saved:{},extras:{}}:{app:'kobuncho.1',db:{cards:{},days:{},stats:[],tab:0,mode:1}})
 const s=storage(),remote={app,uid:'alice',epoch:1,rev:1,raw,digest:await hash(raw)}
 const opts={app,remote,storage:s,read:()=>raw+' ',restore:()=>{}}
 assert.equal(await applyBackup(opts),false)
 assert.equal(direction(s,remote,'edit'),'diverged')
 const put=s.setItem
 s.setItem=(k,v)=>{if(k.startsWith('sync-base:'))throw Error('quota');put(k,v)}
 await assert.rejects(applyBackup({...opts,restore:(_,done)=>done()}),/checkpoint/)
 assert.equal(direction(s,remote,'edit'),'diverged')
})

test('panel blocks oversized sends, preserves exports and requires refresh after 507 '+app,async t=>{
 const {openPanel}=await import('./transfer.mjs')
 const local=storage(),{ctx}=await boot('file:///tmp/sync-development.html',local,navigator.locks,
  build(html).replace("await import('./prototype/cloud-sync/transfer.mjs')","window.adapter"))
 ctx.adapter={openPanel:opts=>ctx.panel=opts}
 await ctx.openNotebookSync()
 const original=ctx.panel.read(),nodes=[],exports=[]
 let quota=1,puts=0,confirmed=0
 const document={body:{append(){}},createElement(tag){
  const n={tag,style:{},append(){},showModal(){},setAttribute(k,v){this[k]=v},
   click(){exports.push(requireBlob(this.href))}}
  nodes.push(n);return n
 }}
 const {resolveObjectURL:requireBlob}=await import('node:buffer')
 const fakeFetch=async(path,o)=>{
  if(o.method==='PUT'){puts++;return Response.json({},{status:507})}
  return Response.json(path==='/v1/session'?{uid:'test',app,csrf:'test'}:{uid:'test',app,epoch:1,rev:0,quota,used:0})
 }
 for(const [k,value] of Object.entries({document,localStorage:local,fetch:fakeFetch,confirm:()=>{confirmed++;return true}})){
  const old=Object.getOwnPropertyDescriptor(globalThis,k)
  Object.defineProperty(globalThis,k,{value,configurable:true})
  t.after(()=>old?Object.defineProperty(globalThis,k,old):delete globalThis[k])
 }
 openPanel(ctx.panel)
 await new Promise(resolve=>setImmediate(resolve))
 const status=()=>nodes.find(n=>n.role==='status').textContent
 const click=label=>nodes.find(n=>n.textContent===label).onclick()
 const send=()=>click('この端末の記録を送る')
 assert.match(status(),/空き容量が足りません/)
 await send()
 assert.match(status(),/送信していません/)
 assert.equal(puts,0);assert.equal(confirmed,0)
 assert.equal(local.getItem('sync-owner:'+app),null)
 await click('端末の記録を書き出す')
 quota=67108864
 await click('共有版を再取得')
 assert.match(status(),/回保存できます/)
 await send()
 assert.match(status(),/共有履歴の容量上限/)
 await send()
 assert.match(status(),/再取得/)
 assert.equal(puts,1);assert.equal(confirmed,1)
 await click('端末の記録を書き出す')
 assert.equal(exports.length,2)
 for(const blob of exports)assert.equal(await blob.text(),original)
 assert.equal(ctx.panel.read(),original)
})

for(const scenario of ['session','binding','pending','removed']){
 test('panel stops on owner change '+app+' '+scenario,async t=>{
  const {openPanel}=await import('./transfer.mjs')
  const local=storage(),nodes=[],key='sync-owner:'+app
  local.setItem(key,'alice')
  let reads=0,downloads=0,puts=0,uid='alice',pending=false
  const document={body:{append(){}},createElement(){
   const n={style:{},append(){},showModal(){},setAttribute(k,v){this[k]=v},click(){downloads++}}
   nodes.push(n);return n
  }}
  const fetch=async(path,o)=>{
   if(o.method==='PUT')puts++
   if(path==='/v1/session')return Response.json({uid,app,csrf:'proof'})
   if(pending)local.setItem(key,'bob')
   return Response.json({uid,app,rev:0,epoch:1,used:0,quota:67108864})
  }
  for(const [k,value] of Object.entries({document,localStorage:local,fetch,confirm:()=>true})){
   const old=Object.getOwnPropertyDescriptor(globalThis,k)
   Object.defineProperty(globalThis,k,{value,configurable:true})
   t.after(()=>old?Object.defineProperty(globalThis,k,old):delete globalThis[k])
  }
  openPanel({app,read(){reads++;return JSON.stringify(eng?{study:{cards:{}},saved:{}}:{db:{cards:{},days:{}}})}})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(reads,1)
  const click=label=>nodes.find(n=>n.textContent===label).onclick()
  if(scenario==='session')uid='bob'
  if(scenario==='binding')local.setItem(key,'bob')
  if(scenario==='removed')local.removeItem(key)
  if(scenario==='pending'){pending=true;await click('共有版を再取得')}
  await click('端末の記録を書き出す')
  assert.match(nodes.find(n=>n.role==='status').textContent,/利用者情報が変わりました/)
  uid='alice';local.setItem(key,'alice')
  await click('この端末の記録を送る')
  assert.deepEqual([reads,downloads,puts],[1,0,0])
 })
}
