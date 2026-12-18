// IndexedDB outbox. Transactions are scoped to one account, app, epoch and device.
// No automatic localStorage writes or automatic conflict resolution.
import {hash,nat} from './common.mjs'
const scopeKey=s=>{
 if(!s||!['english','kobun'].includes(s.app)||!nat(s.epoch)||s.epoch<1||
 ![s.uid,s.device].every(v=>typeof v==='string'&&/^[\w-]{1,128}$/.test(v)))throw Error('scope')
 return JSON.stringify([s.uid,s.app,s.epoch,s.device])
}
export async function openQueue(scope,name='notebook-sync-prototype'){
 scope=Object.freeze({...scope});const key=scopeKey(scope)
 const db=await new Promise((resolve,reject)=>{
  const r=indexedDB.open(name,1)
  r.onupgradeneeded=()=>r.result.createObjectStore('accounts')
  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('blocked'))
 })
 db.onversionchange=()=>db.close()
 const tx=fn=>new Promise((resolve,reject)=>{
  let result,error
  const t=db.transaction('accounts','readwrite',{durability:'strict'}),st=t.objectStore('accounts'),r=st.get(key)
  t.oncomplete=()=>resolve(result);t.onabort=()=>reject(error||t.error||Error('aborted'))
  r.onsuccess=()=>{try{
   const state=r.result??{cursor:0,next:1,items:[],inbox:[]}
   result=fn(state);st.put(state,key)
  }catch(e){error=e;t.abort()}}
 })
 const inspect=()=>tx(s=>structuredClone(s))
 const stage=async(event,before,after)=>{
  if(typeof before!=='string'||typeof after!=='string'||before===after)throw Error('transition')
  if(!event||!['grade','note','alias','favorite','round'].includes(event.kind)||typeof event.entity!=='string'||! /^[a-zA-Z0-9_.:-]{1,128}$/.test(event.entity)||!nat(event.rev)||event.rev<1||!event.payload||typeof event.payload!=='object'||Array.isArray(event.payload)||Object.keys(event).some(k=>!['kind','entity','rev','payload'].includes(k)))throw Error('event')
  const [base,target]=await Promise.all([hash(before),hash(after)])
  return tx(s=>{
   if(s.projection||s.inbox.length||s.items.some(x=>['intent','ambiguous','conflict'].includes(x.status)))throw Error('pending intent')
   const e={...structuredClone(event),id:crypto.randomUUID(),deviceSeq:s.next++}
   if(new TextEncoder().encode(JSON.stringify(e)).length>30000)throw Error('event size')
   s.items.push({event:e,base,target,before,after,status:'intent'});return e.id
  })
 }
 const recover=async(id,persisted)=>{
  const digest=await hash(persisted)
  return tx(s=>{
   const x=s.items.find(x=>x.event.id===id)
   if(!x||x.status!=='intent')throw Error('intent')
   x.status=digest===x.target?'ready':digest===x.base?'cancelled':'ambiguous'
   return x.status
  })
 }
 const packet=()=>tx(s=>{
  if(s.items.some(x=>x.status==='intent'||x.status==='ambiguous'||x.status==='conflict'))return null
  const x=s.items.find(x=>x.status==='ready')
  if(!x)return null
  return {owner:scope.uid,device:scope.device,app:scope.app,epoch:scope.epoch,baseCursor:s.cursor,events:[structuredClone(x.event)]}
 })
 const acknowledge=async(p,ack)=>{
  if(!p||p.owner!==scope.uid||p.device!==scope.device||p.app!==scope.app||p.epoch!==scope.epoch||p.events.length!==1)throw Error('scope')
  const digest=await hash(JSON.stringify(p.events[0]))
  return tx(s=>{
   const x=s.items.find(x=>x.event.id===p.events[0].id)
   if(!x||x.status!=='ready'||JSON.stringify(x.event)!==JSON.stringify(p.events[0])||ack.digest!==digest||ack.seq!==s.cursor+1||s.cursor!==p.baseCursor)throw Error('ack')
   x.status='sent';delete x.before;delete x.after;s.cursor=ack.seq
  })
 }
 const conflict=id=>tx(s=>{const x=s.items.find(x=>x.event.id===id);if(!x||x.status!=='ready')throw Error('state');x.status='conflict'})
 // Inbox and cursor commit together. Remote events are NOT applied to live study data.
 const receive=page=>tx(s=>{
  if(page.uid!==scope.uid||page.app!==scope.app||page.epoch!==scope.epoch||!Array.isArray(page.events))throw Error('scope')
  if(s.items.some(x=>['ready','intent','ambiguous','conflict'].includes(x.status)))throw Error('pending changes')
  for(const e of page.events){if(e.seq!==s.cursor+1)throw Error('gap');s.cursor++;s.inbox.push(structuredClone(e))}
  // The inbox requires explicit integration/replay before more grading is allowed.
  return s.cursor
 })
 // Shadow projection only; live app writes remain disabled until full reconciliation.
 const integrate=async(seed,reducer)=>{
  const before=await inspect()
  if(before.items.some(x=>['ready','intent','ambiguous','conflict'].includes(x.status)))throw Error('pending changes')
  const base=before.projection??seed
  if(!base||base.app!==scope.app||!before.inbox.length||base.seq+before.inbox.length!==before.cursor||
   before.inbox[0].seq!==base.seq+1)throw Error('projection gap')
  const next=await reducer(structuredClone(base),structuredClone(before.inbox))
  if(next.app!==scope.app||next.seq!==before.cursor||next.baselineDigest!==base.baselineDigest)throw Error('projection')
  return tx(s=>{
   if(JSON.stringify(s)!==JSON.stringify(before))throw Error('changed during integration')
   s.projection=structuredClone(next);s.inbox=[]
   return s.projection.seq
  })
 }
 return {inspect,stage,recover,packet,acknowledge,conflict,receive,integrate,close:()=>db.close()}
}
// Prototype bridge: caller must prepare exact before/after bytes under the existing writer lease.
export async function commitWithIntent(queue,{event,before,after,read,write}){
 if(await read()!==before)throw Error('stale')
 const id=await queue.stage(event,before,after)
 if(await read()!==before)throw Error('local state changed; intent retained')
 try{await write()}catch{} // persisted bytes determine whether the write succeeded
 return {id,status:await queue.recover(id,await read())}
}
