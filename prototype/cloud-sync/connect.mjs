// Development copy only. No network action until the authenticated host explicitly connects.
import {snapshot,render} from './reports.mjs'
import {hash} from './common.mjs'
export function connect({app,PG,read,uid,csrf,request=fetch}){
 if(!uid||!csrf)throw Error('session')
 const call=async(method,b)=>{
  const res=await request('/v1/report',{method,credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'x-notebook':'1','x-csrf':csrf,'content-type':'application/json'},body:b&&JSON.stringify(b)})
  if(!res.ok)throw Error('report '+res.status)
  return res.json()
 }
 async function load(){
  const r=await call('GET')
  if(r.uid!==uid||r.app!==app||r.body&&await hash(r.body)!==r.digest)throw Error('scope or digest')
  return r
 }
 return {
  async view(period){const r=await load();return {rev:r.rev,epoch:r.epoch,report:r.body?render(PG,JSON.parse(r.body),period):null}},
  async publish({epoch,rev}){
   const report=snapshot(app,...read()),digest=await hash(JSON.stringify(report))
   const ack=await call('PUT',{uid,app,epoch,rev,report})
   const r=await load()
   if(ack.rev!==rev+1||r.rev!==ack.rev||r.epoch!==epoch||r.digest!==digest||ack.digest!==digest)throw Error('verification')
   return r.rev
  }
 }
}
