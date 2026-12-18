export async function hash(s){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
}
export const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
export const nat=x=>Number.isSafeInteger(x)&&x>=0
export function reconcile(local,remote){
 if(local.uid!==remote.uid||local.app!==remote.app||local.epoch!==remote.epoch)return 'isolate'
 if(local.kind!==remote.kind||local.entity!==remote.entity)return 'independent'
 if(local.id===remote.id)return local.digest&&local.digest===remote.digest?'ack':'conflict'
 return ({grade:'duplicate-question',note:'keep-both',round:'branch'})[local.kind]??'manual'
}
export function receive(state,page){
 if(page.epoch!==state.epoch||page.app!==state.app||page.uid!==state.uid)throw Error('scope')
 let cursor=state.cursor
 for(const e of page.events)if(e.seq!==++cursor)throw Error('gap')
 return {...state,cursor,inbox:[...state.inbox,...page.events]}
}
// Preview only. Never write to storage or sum aggregate counters.
export async function preview(raw,previous){
 const b=JSON.parse(raw), en=b.format==='English-Notebook/2', d=en?b.study:b.db
 if(!obj(d)||!obj(d.cards)||b.recovery||b.previousRaw!==undefined||b.rawSnapshot!==undefined||
 !Object.values(d.cards).every(obj))throw Error('backup')
 if(en){
  if(!obj(b.saved)||!obj(b.extras)||!obj(d.daily)||!nat(d.lexVersion??0)||d.lexVersion>28||
    ![5,10,20,30,50].includes(d.target)||![.7,.9,1.15].includes(d.rate))throw Error('english')
 }else if(b.app!=='kobuncho.1'||!obj(d.days)||!Array.isArray(d.stats)||!nat(d.schema??0)||d.schema>2||
 !Object.values(d.days).every(nat)||![0,1].includes(d.tab)||![0,1,2].includes(d.mode))throw Error('kobun')
 const digest=await hash(raw)
 return {app:en?'english':'kobun',digest,count:Object.keys(d.cards).length,
 action:previous===digest?'skip':previous?'compare':'review',baseline:en?{study:d,saved:b.saved,extras:b.extras,round:b.round}:d}
}
