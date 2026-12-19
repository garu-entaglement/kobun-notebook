import {beginLogin,finishLogin,authContext,logout} from './session.mjs'
import {hash} from './common.mjs'
import {reportAPI} from './reports.mjs'
import {preview} from './common.mjs'
const random=()=>crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','')
const json=(status,v={})=>Response.json(v,{status,headers:{'cache-control':'no-store'}})
const cookie=(k,v,age)=>'__Host-'+k+'='+v+'; Path=/; Secure; SameSite=Lax; HttpOnly; Max-Age='+age
function cookies(r,...values){for(const v of values)r.headers.append('set-cookie',v);return r}
async function read(req,max){
 const reader=req.body?.getReader(),parts=[]
 if(!reader)throw Error('body')
 let n=0
 for(;;){const {done,value}=await reader.read();if(done)break
 if((n+=value.length)>max){await reader.cancel();throw Error('size')}parts.push(value)}
 return JSON.parse(await new Blob(parts).text())
}
// Fixed windows use database time. No IP address, email or token is retained.
async function allow(DB,app,action,subject,limit){
 const r=await DB.prepare(`INSERT INTO request_windows VALUES(?,?,?,unixepoch()/60,1)
 ON CONFLICT(app,action,subject,minute) DO UPDATE SET hits=hits+1 WHERE hits<?
 RETURNING hits`).bind(app,action,subject,limit).first()
 if(r?.hits===1&&action==='login'){
  await DB.prepare('DELETE FROM request_windows WHERE minute<unixepoch()/60-2').bind().run()
  await DB.prepare('DELETE FROM login_challenges WHERE expires<=unixepoch()').bind().run()
  await DB.prepare('DELETE FROM auth_sessions WHERE expires<=unixepoch()').bind().run()
 }
 return !!r
}
function limited(){
 const r=json(429);r.headers.set('Retry-After','60');return r
}
export async function route(req,env,provider){
 const {DB,ORIGIN:origin,APP:app}=env,u=new URL(req.url),path=u.pathname
 if(!['english','kobun'].includes(app)||u.origin!==origin||u.protocol!=='https:')return json(403)
 const get=k=>req.headers.get('cookie')?.split(/; */).find(s=>s.startsWith('__Host-'+k+'='))?.split('=')[1]
 const c={client:env.CLIENT_ID,secret:env.CLIENT_SECRET,app,redirect:origin+'/v1/callback'}
 if(path!=='/v1/callback'&&((req.method!=='GET'||req.headers.has('origin'))&&req.headers.get('origin')!==origin||req.headers.get('x-notebook')!=='1'))return json(403)
 try{
 if(path==='/v1/login'&&req.method==='POST'){
  if(!await allow(DB,app,'login','all',60))return limited()
  const {invite}=await read(req,1024)
  if(invite&&!/^[A-Za-z0-9_-]{32,128}$/.test(invite))return json(400)
  const b=await beginLogin(DB,c)
  return cookies(json(200,{url:b.url}),b.cookie,cookie('invite',invite||'',300))
 }
 if(path==='/v1/callback'&&req.method==='GET'){
  if(!get('sync-login')||!u.searchParams.get('state')||!u.searchParams.get('code'))return json(403)
  if(!await allow(DB,app,'callback','all',60))return limited()
  const device=get('device')||random()
  const keys=provider??{jwks:await (await fetch('https://www.googleapis.com/oauth2/v3/certs',{redirect:'error'})).json()}
  const s=await finishLogin(DB,{...c,...keys},{browser:get('sync-login'),state:u.searchParams.get('state'),code:u.searchParams.get('code'),invite:get('invite'),device})
  return cookies(new Response(null,{status:303,headers:{location:'/sync-development.html','cache-control':'no-store','referrer-policy':'no-referrer'}}),s.cookie,s.clearLogin,cookie('invite','',0),cookie('device',device,31536000),cookie('proof',s.csrf,3600))
 }
 const cred={sid:get('sync'),csrf:get('proof'),app}
 let user
 try{user=await authContext(DB,cred)}catch{return json(401)}
 if(path==='/v1/session'&&req.method==='GET')return json(200,{uid:user.uid,app,csrf:cred.csrf})
 if(req.headers.get('x-csrf')!==cred.csrf)return json(403)
 if(path==='/v1/logout'&&req.method==='POST')return cookies(json(200),await logout(DB,cred),cookie('proof','',0))
 if(req.method==='PUT'&&!await allow(DB,app,'write',user.uid,30))return limited()
 if(path==='/v1/report')return await reportAPI(req,{DB,origin,app})
 if(path!=='/v1/records'&&path!=='/v1/records/confirm')return json(404)
 const query=(sql,...a)=>DB.prepare(sql).bind(...a)
 const guard=`SELECT s.uid,s.app,t.epoch,s.device FROM auth_sessions s JOIN users u ON u.id=s.uid JOIN devices d ON d.uid=s.uid AND d.device=s.device JOIN streams t ON t.uid=s.uid AND t.app=s.app WHERE s.token_hash=? AND s.csrf_hash=? AND s.app=? AND s.expires>unixepoch() AND u.active=1 AND d.revoked IS NULL`
 const args=[await hash(cred.sid),await hash(cred.csrf),app]
 if(path==='/v1/records/confirm'){
  if(req.method!=='POST')return json(405)
  const b=await read(req,1024)
  if(b?.uid!==user.uid||b.app!==app||!Number.isSafeInteger(b.rev)||b.rev<1||!Number.isSafeInteger(b.epoch)||typeof b.digest!=='string'||!/^[a-f0-9]{64}$/.test(b.digest))return json(400)
  const ack=await query(`INSERT INTO device_bases(uid,app,epoch,device,rev,digest,confirmed)
   SELECT g.uid,g.app,g.epoch,g.device,v.rev,v.digest,unixepoch()
   FROM (${guard}) g JOIN transfers v USING(uid,app,epoch)
   WHERE g.epoch=? AND v.rev=? AND v.digest=?
   AND v.rev=(SELECT max(t.rev) FROM transfers t WHERE t.uid=g.uid AND t.app=g.app AND t.epoch=g.epoch)
   ON CONFLICT(uid,app,epoch,device) DO UPDATE SET rev=excluded.rev,digest=excluded.digest,confirmed=excluded.confirmed
   WHERE device_bases.rev<=excluded.rev`,...args,b.epoch,b.rev,b.digest).run()
  return ack.meta.changes===1?json(200,{rev:b.rev,digest:b.digest}):json(409)
 }
 const quota=Number(env.TRANSFER_LIMIT_BYTES??67108864)
 if(!Number.isSafeInteger(quota)||quota<1)return json(503)
 if(req.method==='GET'){
  const revision=u.searchParams.get('rev')
  if(revision!==null&&!/^[1-9]\d{0,8}$/.test(revision))return json(400)
  const row=await query(`SELECT g.uid,g.app,g.epoch,v.rev,v.created,v.digest,v.raw,coalesce((SELECT bytes FROM transfer_usage WHERE uid=g.uid AND app=g.app),0) used FROM (${guard}) g LEFT JOIN transfers v ON v.uid=g.uid AND v.app=g.app AND v.epoch=g.epoch AND (?=0 OR v.rev=?) ORDER BY v.rev DESC LIMIT 1`,...args,+revision,+revision).first()
  if(!row)return json(401)
  if(revision&&!row.rev)return json(404)
  if(row.rev&&await hash(row.raw)!==row.digest)return json(503)
  return json(200,{...row,quota,rev:row.rev??0})
 }
 if(req.method!=='PUT')return json(405)
 const b=await read(req,1000000)
 if(b.uid!==user.uid||b.app!==app||!Number.isSafeInteger(b.rev)||b.rev<0||!Number.isSafeInteger(b.epoch)||typeof b.raw!=='string')return json(400)
 let p
 try{p=await preview(b.raw)}catch{return json(400)}
 if(p.app!==app)return json(400)
 if(b.rev>0&&(typeof b.parent!=='string'||!/^[a-f0-9]{64}$/.test(b.parent)))return json(409)
 const r=await query(`INSERT INTO transfers(uid,app,epoch,rev,raw,digest) SELECT uid,app,epoch,?,?,? FROM (${guard}) g WHERE g.epoch=? AND ?=coalesce((SELECT max(rev) FROM transfers v WHERE v.uid=g.uid AND v.app=g.app AND v.epoch=g.epoch),0)
 AND coalesce((SELECT bytes FROM transfer_usage WHERE uid=g.uid AND app=g.app),0)+?<=?
 AND (?=0 OR EXISTS(SELECT 1 FROM device_bases x JOIN transfers t USING(uid,app,epoch,rev)
 WHERE x.uid=g.uid AND x.app=g.app AND x.epoch=g.epoch AND x.device=g.device AND x.rev=? AND x.digest=? AND t.digest=x.digest))
 ON CONFLICT DO NOTHING`,b.rev+1,b.raw,p.digest,...args,b.epoch,b.rev,new TextEncoder().encode(b.raw).length,quota,b.rev,b.rev,b.parent??null).run()
 if(!r.meta.changes){
  const usage=await query(`SELECT coalesce(x.bytes,0) used FROM (${guard}) g LEFT JOIN transfer_usage x USING(uid,app)`,...args).first()
  if(!usage)return json(401)
  if(usage.used+new TextEncoder().encode(b.raw).length>quota)return json(507)
 }
 return r.meta.changes===1?json(200,{rev:b.rev+1,digest:p.digest}):json(409)
 }catch(e){return json(e.message==='size'?413:e instanceof SyntaxError?400:path==='/v1/callback'?403:503)}
}
export default {fetch:(req,env)=>route(req,env)}
