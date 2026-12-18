import {hash,obj,nat} from './common.mjs'
export const ENGINE='9757f282aefdc8bfaec404a6a6cf3bd76d0c92b72f068f02ab4f1dee8f01db65'
const key=s=>typeof s==='string'&&s.length>0&&s.length<=512&&!['__proto__','constructor','prototype'].includes(s)
const slot=(card,sense,mode)=>JSON.stringify([card,sense,mode])
export function emptyProjection(app,baselineDigest){
 if(!['english','kobun'].includes(app)||!/^[a-f0-9]{64}$/.test(baselineDigest))throw Error('baseline')
 return {app,baselineDigest,seq:0,states:{},questions:{},days:{},personal:{}}
}
// Extract existing NN states without manufacturing historical events or modifying the backup.
export async function seedLegacyNN(NN,app,raw,digest){
 if(await hash(raw)!==digest)throw Error("baseline integrity")
 const p=emptyProjection(app,digest),b=JSON.parse(raw),cards=app==='english'?b.study.cards:b.db.cards
 const add=(card,sense,mode,value)=>{
  if(!key(card)||!key(sense)||!['choice','recall','written','recognition'].includes(mode))throw Error('slot')
  if(value==null)return
  if(!NN.valid(value))throw Error('invalid existing NN')
  p.states[slot(card,sense,mode)]=structuredClone(value)
 }
 for(const [card,r] of Object.entries(cards)){
  for(const [sense,v] of Object.entries(r.recognition??{}))add(card,sense,'recognition',v.nn)
  for(const [sense,v] of Object.entries((app==='english'?r.results:r.scores)??{}))
   for(const mode of ['choice','recall','written'])add(card,sense,mode,v.nn?.[mode])
 }
 return p
}
export async function project(NN,original,events){
 const p=structuredClone(original)
 for(const e of events){
  const {seq,digest,...body}=e
  if(seq!==p.seq+1||await hash(JSON.stringify(body))!==digest||!key(e.id)||!key(e.entity)||!obj(e.payload))throw Error('event integrity')
  const v=e.payload
  if(e.kind==='grade'){
   if(e.rev!==1||Object.hasOwn(p.questions,e.entity)||v.engine!==ENGINE||!nat(v.day)||v.day>100000||!Array.isArray(v.reviews)||v.reviews.length<1||v.reviews.length>32)throw Error('grade')
   const seen=new Set()
   for(const r of v.reviews){
    if(!key(r.card)||!key(r.sense)||!['choice','recall','written','recognition'].includes(r.mode)||typeof r.ok!=='boolean'||
     !(r.ratio===null||Number.isFinite(r.ratio)&&r.ratio>=.1&&r.ratio<=10)||!Number.isFinite(r.weight)||r.weight<0||r.weight>1||
     !Array.isArray(r.dates)||JSON.stringify(NN.dates(r.dates))!==JSON.stringify(r.dates))throw Error('review input')
    const k=slot(r.card,r.sense,r.mode),prev=p.states[k]
    if(seen.has(k)||prev&&v.day<prev.last)throw Error('duplicate slot or past-day conflict')
    seen.add(k)
    p.states[k]=NN.review(prev,r.ok,v.day,r.ratio,r.dates,r.weight)
   }
   p.questions[e.entity]=e.id;p.days[v.day]=(p.days[v.day]??0)+1
  }else if(['note','alias','favorite','round'].includes(e.kind)){
   const k=JSON.stringify([e.kind,e.entity]),prev=p.personal[k]
   if(!nat(e.rev)||e.rev!==(prev?.rev??0)+1||v.baseRev!==(prev?.rev??0)||typeof v.deleted!=='boolean')throw Error('personal conflict')
   // Do not merge concurrent revisions; keep tombstones.
   p.personal[k]={rev:e.rev,value:structuredClone(v.value??null),deleted:v.deleted}
  }else throw Error('unsupported event')
  p.seq=seq
 }
 return p
}
