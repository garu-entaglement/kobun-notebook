import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {build} from './build-dev.mjs'
import {hash,preview} from './common.mjs'
import {applyBackup} from './transfer.mjs'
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
 await applyBackup({...b.panel,remote:{app,uid:"test-user",rev:1,raw,digest:await hash(raw)},storage:b.local})
 const key=b.run(eng?'prefix+"study"':'key')
 assert.equal(JSON.parse(b.local.getItem(key)).cards[id].note,'端末Aの記録')
 assert.ok([...b.local.map.values()].includes(old))
 b.run('writerLease.close()')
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
