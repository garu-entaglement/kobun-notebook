import {commitWithIntent} from './queue.mjs'
// Call only while the existing writer lease is held, with a fully prepared grading transition.
// The English journal must be clear before a candidate can be confirmed.
export function englishTransition(queue,{event,storage,entries,before,journalKey,commitProtectedBatch}){
 const keys=[...entries.keys()]
 if(!keys.length||keys.some(k=>!before.has(k)))throw Error('keys')
 const snapshot=m=>JSON.stringify(keys.map(k=>[k,m.get(k)]))
 return commitWithIntent(queue,{event,before:snapshot(before),after:snapshot(entries),
 read:()=>{if(storage.getItem(journalKey)!==null)throw Error('journal pending');return snapshot(new Map(keys.map(k=>[k,storage.getItem(k)])))},
 write:()=>commitProtectedBatch(entries,'grading',null,before)})
}
export function kobunTransition(queue,{event,storage,key,before,after,save}){
 return commitWithIntent(queue,{event,before,after,read:()=>storage.getItem(key),write:save})
}
// The deterministic review kernel only, no aggregate or schedule changes to live storage.
export function replayReview(NN,initial,events){
 let value=structuredClone(initial),last=0
 for(const e of events){
  const p=e.payload
  if(e.seq!==++last||p.algorithm!=='NN-v2'||
   typeof p.ok!=='boolean'||!Number.isInteger(p.day)||!Number.isFinite(p.ratio)||!Array.isArray(p.dates)||!Number.isFinite(p.weight))throw Error('review input')
  value=NN.review(value,p.ok,p.day,p.ratio,p.dates,p.weight)
 }
 return value
}
