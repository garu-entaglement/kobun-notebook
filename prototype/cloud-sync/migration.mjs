import {hash,obj,nat} from './common.mjs'
import {authContext} from './session.mjs'
const fileName=f=>/^[\w-]+\.tsv$/.test(f)&&f!=='decks.tsv'
const recordDay=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d
export function canonical(v,depth=0){
 if(depth>60)throw Error('depth')
 if(v===null||typeof v==='boolean'||typeof v==='string'||Number.isFinite(v))return JSON.stringify(v)
 if(Array.isArray(v))return '['+v.map(x=>canonical(x,depth+1)).join(',')+']'
 if(!obj(v))throw Error('json')
 return '{'+Object.keys(v).sort().map(k=>{
  if(['__proto__','constructor','prototype'].includes(k))throw Error('unsafe key')
  return JSON.stringify(k)+':'+canonical(v[k],depth+1)
 }).join(',')+'}'
}
// Requires the legacy app's own validators, wired through a trusted server adapter.
// No normalization, restoration, or removal of fields occurs here.
export async function inspectLegacy(raw,app,validators){
 if(typeof raw!=='string'||new TextEncoder().encode(raw).length>750000)throw Error('size')
 const b=JSON.parse(raw),sem=canonical(b)
 if(!obj(b)||b.recovery!==undefined||b.previousRaw!==undefined||b.rawSnapshot!==undefined||b.rawStudy!==undefined)throw Error('recovery')
 let d
 if(app==='english'){
  d=b.study
  if(b.format!=='English-Notebook/2'||!validators.study(d)||!nat(d.lexVersion??0)||d.lexVersion>28||
   ![5,10,20,30,50].includes(d.target)||![.7,.9,1.15].includes(d.rate)||!obj(b.saved)||!obj(b.extras))throw Error('english')
  if(!Array.isArray(validators.requiredFiles)||!validators.requiredFiles.every(f=>Object.hasOwn(b.saved,f)))throw Error('missing books')
  for(const [f,v] of Object.entries(b.saved)){
   if(!fileName(f)||!obj(v)||!obj(v.marks)||!obj(v.history)||!obj(v.history.days)||!obj(v.history.retries)||
    !Object.values(v.marks).every(x=>['known','again'].includes(x))||!Object.entries(v.history.days).every(([k,n])=>recordDay(k)&&nat(n))||!Object.values(v.history.retries).every(nat))throw Error('history')
  }
  for(const [f,v] of Object.entries(b.extras))if(!fileName(f)||!obj(v)||v.file!==f||typeof v.raw!=='string'||!validators.custom(f,v.raw))throw Error('custom book')
  if(b.round!=null&&!validators.round(b.round))throw Error('round')
 }else if(app==='kobun'){
  d=b.db
  if(b.app!=='kobuncho.1'||!validators.backup(d)||!validators.version(d)||!nat(d.schema??0)||d.schema>2||
   !Object.keys(d.cards).every(k=>/^[01]-[0-9]+$/.test(k))||d.round!=null&&!validators.round(d.round))throw Error('kobun')
 }else throw Error('app')
 return {app,digest:await hash(raw),semanticDigest:await hash(sem),cards:Object.keys(d.cards).length,days:Object.keys(d.daily??d.days).length,round:app==='english'?b.round!=null:d.round!=null}
}
const stmt=(DB,sql,...args)=>DB.prepare(sql).bind(...args)
const guard=`SELECT s.uid FROM auth_sessions s JOIN users u ON u.id=s.uid JOIN devices d ON d.uid=s.uid AND d.device=s.device WHERE s.token_hash=? AND s.csrf_hash=? AND s.app=? AND s.expires>unixepoch() AND u.active=1 AND d.revoked IS NULL`
const authArgs=async c=>[await hash(c.sid),await hash(c.csrf),c.app]
export async function archiveLegacy(DB,c,raw,epoch,validators){
 const ctx=await authContext(DB,c),summary=await inspectLegacy(raw,c.app,validators)
 const stream=await stmt(DB,'SELECT epoch FROM streams WHERE uid=? AND app=?',ctx.uid,c.app).first()
 if(!stream||stream.epoch!==epoch)throw Error('epoch')
 await stmt(DB,`INSERT INTO legacy_archives(uid,app,epoch,digest,raw,semantic_digest)
 SELECT uid,?,?,?,?,? FROM (${guard}) WHERE uid=? AND EXISTS(SELECT 1 FROM streams WHERE uid=? AND app=? AND epoch=?)
 ON CONFLICT(uid,app,epoch,digest) DO NOTHING`,c.app,epoch,summary.digest,raw,summary.semanticDigest,...await authArgs(c),ctx.uid,ctx.uid,c.app,epoch).run()
 const check=await getArchive(DB,c,epoch,summary.digest)
 if(check!==raw)throw Error('archive verification')
 return summary
}
export async function getArchive(DB,c,epoch,digest){
 const row=await stmt(DB,`SELECT a.raw FROM legacy_archives a JOIN (${guard}) g ON g.uid=a.uid WHERE a.app=? AND a.epoch=? AND a.digest=?`,...await authArgs(c),c.app,epoch,digest).first()
 if(!row||await hash(row.raw)!==digest)throw Error('archive unavailable')
 return row.raw
}
// The caller must explicitly confirm the exact previously archived digest.
export async function selectBaseline(DB,c,epoch,digest,confirmedDigest){
 if(digest!==confirmedDigest)throw Error('confirmation')
 const ctx=await authContext(DB,c)
 await getArchive(DB,c,epoch,digest)
 const prev=await stmt(DB,'SELECT digest FROM legacy_baselines WHERE uid=? AND app=? AND epoch=?',ctx.uid,c.app,epoch).first()
 if(prev)return prev.digest===digest?'already-selected':'compare-required'
 await stmt(DB,`INSERT INTO legacy_baselines(uid,app,epoch,digest) SELECT uid,?,?,? FROM (${guard}) WHERE uid=? ON CONFLICT(uid,app,epoch) DO NOTHING`,c.app,epoch,digest,...await authArgs(c),ctx.uid).run()
 const result=await stmt(DB,'SELECT digest FROM legacy_baselines WHERE uid=? AND app=? AND epoch=?',ctx.uid,c.app,epoch).first()
 if(!result)throw Error('baseline not selected')
 return result.digest===digest?'selected':'compare-required'
}
