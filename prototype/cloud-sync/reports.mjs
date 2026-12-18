import {hash,nat,obj} from './common.mjs'
import {authContext} from './session.mjs'
export function snapshot(app,db,summary,books,date){
 const days={}
 if(app==='english'){
  for(const {history} of books)for(const [d,n] of Object.entries(history.days)){
   if(!nat(n))throw Error('count')
   days[d]=(days[d]??0)+n
  }
 }else for(const [day,n] of Object.entries(db.days))days[new Date(+day*86400000).toISOString().slice(0,10)]=n
 return structuredClone({app,date,days,summary,growth:db.growth??{},stats:app==='english'?db.daily:db.stats})
}
export function render(PG,r,period){
 if(!['day','month'].includes(period)||!obj(r.summary)||!obj(r.days)||!Object.values(r.days).every(nat))throw Error('report')
 const trend=PG.displayTrend({growth:PG.clean(r.growth)},'all',r.summary,r.date)
 return {chart:PG.chart(trend,r.date,period),total:Object.values(r.days).reduce((a,b)=>a+b,0),stats:r.stats,days:r.days}
}
export async function reportAPI(req,{DB,origin,app}){
 const reply=(status,v={})=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}})
 const url=new URL(req.url)
 if(url.pathname!=='/v1/report'||url.origin!==origin||url.protocol!=='https:'||!['GET','PUT'].includes(req.method))return reply(404)
 if((req.method==='PUT'||req.headers.has('origin'))&&req.headers.get('origin')!==origin)return reply(403)
 const sid=req.headers.get('cookie')?.match(/(?:^|; *)__Host-sync=([\w-]+)(?:;|$)/)?.[1],csrf=req.headers.get('x-csrf')
 let user
 try{user=await authContext(DB,{sid,csrf,app})}catch{return reply(401)}
 try{
 const {uid}=user
 const stmt=(sql,...args)=>DB.prepare(sql).bind(...args)
 const guard=`SELECT s.uid,s.app,t.epoch FROM auth_sessions s JOIN streams t ON t.uid=s.uid AND t.app=s.app JOIN users u ON u.id=s.uid JOIN devices d ON d.uid=s.uid AND d.device=s.device WHERE s.uid=? AND s.app=? AND s.token_hash=? AND s.csrf_hash=? AND s.expires>unixepoch() AND d.revoked IS NULL AND u.active=1`
 const args=[uid,app,await hash(sid),await hash(csrf)]
 if(req.method==='GET'){
  const row=await stmt(`SELECT g.uid,g.app,g.epoch,r.rev,r.body,r.digest FROM (${guard}) g LEFT JOIN reports r USING(uid,app,epoch)`,...args).first()
  if(!row)return reply(401)
  if(row.body&&await hash(row.body)!==row.digest)return reply(503)
  return reply(200,{...row,rev:row.rev??0})
 }
 if(req.headers.get('content-type')!=='application/json')return reply(415)
 const reader=req.body?.getReader(),parts=[]
 if(!reader)return reply(400)
 let size=0
 for(;;){const {done,value}=await reader.read();if(done)break
 if((size+=value.length)>750000){await reader.cancel();return reply(413)}parts.push(value)}
 const b=JSON.parse(await new Blob(parts).text())
 if(b?.uid!==uid||b.app!==app||!nat(b.rev)||!nat(b.epoch)||b.report?.app!==app||!obj(b.report.days)||!Object.values(b.report.days).every(nat)||!obj(b.report.summary)||!obj(b.report.growth))return reply(400)
 const body=JSON.stringify(b.report),digest=await hash(body)
 const result=await stmt(`INSERT INTO reports SELECT uid,app,epoch,?,?,? FROM (${guard}) g WHERE epoch=? AND ?=coalesce((SELECT rev FROM reports r WHERE r.uid=g.uid AND r.app=g.app AND r.epoch=g.epoch),0)
 ON CONFLICT(uid,app,epoch) DO UPDATE SET rev=excluded.rev,body=excluded.body,digest=excluded.digest WHERE reports.rev=excluded.rev-1`,b.rev+1,body,digest,...args,b.epoch,b.rev).run()
 return result.meta.changes===1?reply(200,{rev:b.rev+1,digest}):reply(409)
 }catch(e){return reply(e instanceof SyntaxError?400:503)}
}
