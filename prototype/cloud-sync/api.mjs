import {hash,obj,nat} from './common.mjs'
const reply=(status,data={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
const key=x=>typeof x==='string'&&/^[a-zA-Z0-9_.:-]{1,128}$/.test(x)
const auth=`SELECT s.uid,s.device FROM auth_sessions s JOIN users u ON u.id=s.uid JOIN devices d USING(uid,device)
 WHERE s.token_hash=? AND s.app=? AND s.expires>unixepoch() AND u.active=1 AND d.revoked IS NULL AND s.csrf_hash=?`
// Same-origin test harness only. No public Worker entrypoint.
export async function handle(req,{DB,origin,app}){
 try{
 const url=new URL(req.url), push=req.method==='POST'&&url.pathname==='/v1/sync/push'
 if(!push&&!(req.method==='GET'&&url.pathname==='/v1/sync/pull'))return reply(404)
 if(url.origin!==origin||url.protocol!=='https:'||(push||req.headers.has('origin'))&&req.headers.get('origin')!==origin)return reply(403)
 const token=req.headers.get('cookie')?.match(/(?:^|; *)__Host-sync=([\w-]{32,128})(?:;|$)/)?.[1]
 const csrf=req.headers.get('x-csrf')
 if(!token||!csrf)return reply(401)
 const stmt=(sql,...args)=>DB.prepare(sql).bind(...args)
 const args=[await hash(token),app,await hash(csrf)]
 const session=await stmt(auth,...args).first()
 if(!session)return reply(401)
 const {uid,device}=session
 const scope=[uid,app]
 const stream=await stmt('SELECT epoch,head FROM streams WHERE uid=? AND app=?',...scope).first()
 if(!stream)return reply(409)
 if(!push){
 const p=url.searchParams,cursor=Number(p.get('cursor'))
 if(!p.has('cursor')||!nat(cursor)||p.get('app')!==app)return reply(400)
 if(cursor>stream.head||Number(p.get('epoch'))!==stream.epoch)return reply(409)
 const {results}=await stmt('SELECT seq,body,digest FROM study_events WHERE uid=? AND app=? AND epoch=? AND seq>? AND seq<=? ORDER BY seq LIMIT 50',...scope,stream.epoch,cursor,stream.head).all()
 return reply(200,{uid,app,...stream,events:results.map(r=>({...JSON.parse(r.body),seq:r.seq,digest:r.digest}))})
 }
 if(req.headers.get('content-type')!=='application/json')return reply(415)
 const reader=req.body?.getReader()
 if(!reader)return reply(400)
 let size=0,chunks=[]
 for(;;){const {done,value}=await reader.read();if(done)break
 if((size+=value.length)>32768){await reader.cancel();return reply(413)}
 chunks.push(value)}
 const b=JSON.parse(await new Blob(chunks).text()),e=b?.events?.[0]
 if(!obj(b)||b.app!==app||!Array.isArray(b.events)||b.events.length!==1||!obj(e)||!key(e.id)||!key(e.entity)||
 !['grade','note','alias','favorite','round'].includes(e.kind)||!nat(e.rev)||!nat(e.deviceSeq)||!nat(b.baseCursor)||!obj(e.payload)||
 Object.keys(e).some(k=>!['id','entity','kind','rev','deviceSeq','payload'].includes(k)))return reply(400)
 if(b.owner!==uid||b.device!==device)return reply(403)
 if(b.epoch!==stream.epoch)return reply(409)
 const body=JSON.stringify(e),digest=await hash(body)
 const old=await stmt('SELECT seq,digest,device,epoch FROM study_events WHERE uid=? AND app=? AND id=?',...scope,e.id).first()
 if(old)return old.device===device&&old.digest===digest&&old.epoch===b.epoch?reply(200,{seq:old.seq,digest}):reply(409)
 if(b.baseCursor!==stream.head)return reply(409)
 const seq=stream.head+1
 const result=await stmt(`INSERT INTO study_events(uid,app,epoch,seq,id,device,device_seq,kind,entity,rev,body,digest)
 SELECT uid,?,?,?, ?,device,?,?,?,?,?,? FROM (${auth}) WHERE uid=? AND device=?`,
 app,b.epoch,seq,e.id,e.deviceSeq,e.kind,e.entity,e.rev,body,digest,...args,uid,device).run()
 return result.meta.changes===1?reply(201,{seq,digest}):reply(401)
 }catch(err){
 if(err instanceof SyntaxError)return reply(400)
 return reply(/conflict|UNIQUE constraint/.test(err.message)?409:503)
 }
}
// Only called by a trusted adapter AFTER signature, PKCE and state validation.
export async function redeem(DB,claims,expected,token){
 if(!expected?.client||!expected.nonce||claims.iss!=='https://accounts.google.com'||
 claims.aud!==expected.client||claims.nonce!==expected.nonce||claims.email_verified!==true||
 !nat(claims.exp)||claims.exp<=Date.now()/1000||!key(claims.sub)||!claims.email)throw Error('claims')
 const uid=crypto.randomUUID()
 await DB.prepare('INSERT INTO redeem VALUES(?,?,?,?)').bind(uid,claims.sub,claims.email,await hash(token)).run()
 return uid
}
