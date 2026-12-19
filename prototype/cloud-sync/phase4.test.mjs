import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {beginLogin,finishLogin,authContext,logout} from './session.mjs'
import {archiveLegacy,selectBaseline,getArchive,inspectLegacy} from './migration.mjs'
import {hash} from './common.mjs'
import {ENGINE,seedLegacyNN,project} from './projection.mjs'
function database(){
 const db=new DatabaseSync(':memory:')
 db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'))
 const DB={prepare(sql){const q=db.prepare(sql);return {bind(...a){return {first:()=>q.get(...a),all:()=>({results:q.all(...a)}),run:()=>({meta:q.run(...a)})}}}}}
 return {db,DB}
}
const t=x=>x.repeat(64)
const cookieValue=c=>c.split(';')[0].split('=')[1]
test('one-time PKCE challenge, browser binding, session isolation and logout',async()=>{
 const {db,DB}=database()
 db.exec("INSERT INTO users VALUES('user','https://accounts.google.com','sub',1,'member')")
 const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify'])
 const jwk={...await crypto.subtle.exportKey('jwk',keys.publicKey),kid:'test',alg:'RS256'}
 const c={client:'client',app:'english',redirect:'https://test.invalid/callback',jwks:{keys:[jwk]}}
 let nonce,challenge
 c.exchange=async ({verifier})=>{
  assert.equal(Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))).toString('base64url'),challenge)
  const now=Math.floor(Date.now()/1000),enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url')
  const raw=enc({alg:'RS256',kid:'test'})+'.'+enc({iss:'https://accounts.google.com',aud:'client',sub:'sub',email:'x@example.invalid',email_verified:true,nonce,iat:now,exp:now+60})
  return raw+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,new TextEncoder().encode(raw))).toString('base64url')
 }
 async function attempt(){
  const b=await beginLogin(DB,c),p=new URL(b.url).searchParams
  nonce=p.get('nonce');challenge=p.get('code_challenge')
  return {state:p.get('state'),browser:cookieValue(b.cookie),code:'synthetic',device:t('d')}
 }
 db.exec("DELETE FROM users")
 const invite=t('i')
 db.prepare("INSERT INTO invitations VALUES(?,?,unixepoch()+60,NULL)").run(await hash(invite),'x@example.invalid')
 await assert.rejects(finishLogin(DB,c,{...await attempt(),invite:t('z')}))
 db.exec("CREATE TRIGGER failjoin BEFORE INSERT ON auth_sessions BEGIN SELECT RAISE(ABORT,'disk'); END;")
 await assert.rejects(finishLogin(DB,c,{...await attempt(),invite}))
 assert.equal(db.prepare('SELECT used FROM invitations').get().used,null)
 assert.equal(db.prepare('SELECT count(*) n FROM users').get().n,0)
 db.exec('DROP TRIGGER failjoin')
 const req={...await attempt(),invite}
 await assert.rejects(finishLogin(DB,c,{...req,browser:t('x')}))
 const r=await Promise.allSettled([finishLogin(DB,c,req),finishLogin(DB,c,req)])
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1)
 const s=r.find(x=>x.status==='fulfilled').value
 assert.match(s.cookie,/Secure; HttpOnly; SameSite=Lax/);const cred={sid:cookieValue(s.cookie),csrf:s.csrf,app:'english'}
 assert.equal((await authContext(DB,cred)).uid,s.uid);assert.ok(db.prepare('SELECT used FROM invitations').get().used)
 await assert.rejects(authContext(DB,{...cred,app:'kobun'}))
 await assert.rejects(authContext(DB,{...cred,csrf:t('x')}))
 assert.equal(db.prepare('SELECT count(*) n FROM devices').get().n,1)
 await logout(DB,cred);await assert.rejects(authContext(DB,cred))
 const fail=await attempt()
 db.exec("CREATE TRIGGER failsession BEFORE INSERT ON auth_sessions BEGIN SELECT RAISE(ABORT,'disk'); END;")
 await assert.rejects(finishLogin(DB,c,{...fail,device:t('e')}))
 assert.equal(db.prepare('SELECT count(*) n FROM devices').get().n,1)
 await assert.rejects(finishLogin(DB,c,fail))
 db.exec('DROP TRIGGER failsession; UPDATE devices SET revoked=1')
 await assert.rejects(finishLogin(DB,c,await attempt()),/revoked/)
 const expired=await attempt();db.exec('UPDATE login_challenges SET expires=0')
 await assert.rejects(finishLogin(DB,c,expired))
 const inactive=await attempt();db.exec('UPDATE users SET active=0')
 await assert.rejects(finishLogin(DB,c,inactive))
})
async function setupArchives(app){
 const {db,DB}=database()
 for(const u of ['a','b']){
  db.prepare("INSERT INTO users VALUES(?,'test',?,1,'member')").run(u,u)
  db.prepare("INSERT INTO devices VALUES(?,'pc',NULL)").run(u)
  db.prepare('INSERT INTO streams(uid,app) VALUES(?,?)').run(u,app)
  db.prepare("INSERT INTO auth_sessions VALUES(?,?,'pc',?,?,unixepoch()+60)").run(await hash(t(u)),u,app,await hash(t('c')))
 }
 return {db,DB,c:{sid:t('a'),csrf:t('c'),app},other:{sid:t('b'),csrf:t('c'),app}}
}
const root=process.env.NOTEBOOK_TEST_ROOT||'../..',app=process.env.NOTEBOOK_TEST_APP||'english'
const source=readFileSync(root+'/index.html','utf8'),engine=readFileSync(root+'/adaptive-engine.js','utf8')
function extract(name){
 const start=source.indexOf('function '+name+'('),open=source.indexOf('{',start);let depth=0,quote='',esc=false
 assert.ok(start>=0)
 for(let i=open;i<source.length;i++){const c=source[i];if(quote){if(esc)esc=false;else if(c==='\\')esc=true;else if(c===quote)quote='';continue}
 if(['"',"'","`"].includes(c)){quote=c;continue}if(c==='{')depth++;else if(c==='}'&&!--depth)return source.slice(start,i+1)}
 throw Error('extract')
}
const NN=new Function(engine+';return NN')()
test("engine hash pinned",async()=>assert.equal(await hash(engine),ENGINE))
const validators=app==='english'?new Function(['recordObject','recordCount','recordDay','recordStats','validStudyShape'].map(extract).join('\n')+';return {study:validStudyShape,requiredFiles:["words.tsv"],custom:()=>false,round:()=>false}')():
 new Function('const revision="2.14.8";'+['recordObject','recordCount','recordStats','valid','validBackup','supportedVersion'].map(extract).join('\n')+';return {backup:validBackup,version:supportedVersion,round:()=>false}')()
const initial=NN.review(null,true,20799,null,[],.5)
const card=app==='english'?'words.tsv|one':'0-1',sense=app==='english'?'訳':'a1'
const rec={nn:{recall:initial},n:1,total:1,right:1}
const b=app==='english'?{format:'English-Notebook/2',study:{cards:{[card]:{results:{[sense]:rec},note:'memo'}},daily:{},target:10,rate:.9,lexVersion:28},saved:{'words.tsv':{marks:{},history:{days:{},retries:{}}}},extras:{},round:null}:
 {app:'kobuncho.1',db:{cards:{[card]:{scores:{[sense]:rec},note:'memo'}},days:{},stats:[],mode:1,tab:0,schema:2}}
test('legacy '+app+' raw archive, identical retry, divergent baseline, auth and failures',async()=>{
 const {db,DB,c,other}=await setupArchives(app),raw=JSON.stringify(b)
 db.exec("CREATE TRIGGER failarchive BEFORE INSERT ON legacy_archives BEGIN SELECT RAISE(ABORT,'disk'); END;")
 await assert.rejects(archiveLegacy(DB,c,raw,1,validators))
 assert.equal(db.prepare('SELECT count(*) n FROM legacy_archives').get().n,0)
 db.exec('DROP TRIGGER failarchive')
 const summary=await archiveLegacy(DB,c,raw,1,validators)
 assert.equal(summary.cards,1);assert.equal(await getArchive(DB,c,1,summary.digest),raw)
 await assert.rejects(getArchive(DB,other,1,summary.digest))
 await assert.rejects(selectBaseline(DB,c,1,summary.digest,'no'))
 db.exec("CREATE TRIGGER failbaseline BEFORE INSERT ON legacy_baselines BEGIN SELECT RAISE(ABORT,'disk'); END;")
 await assert.rejects(selectBaseline(DB,c,1,summary.digest,summary.digest))
 assert.equal(db.prepare('SELECT count(*) n FROM legacy_baselines').get().n,0)
 assert.equal(await getArchive(DB,c,1,summary.digest),raw)
 db.exec('DROP TRIGGER failbaseline')
 assert.equal(await selectBaseline(DB,c,1,summary.digest,summary.digest),'selected')
 assert.equal(await selectBaseline(DB,c,1,summary.digest,summary.digest),'already-selected')
 const variant=await archiveLegacy(DB,c,JSON.stringify(b,null,2),1,validators)
 assert.equal(variant.semanticDigest,summary.semanticDigest)
 assert.equal(await selectBaseline(DB,c,1,variant.digest,variant.digest),'compare-required')
 const changed=structuredClone(b);(changed.study??changed.db).cards[card].note='changed'
 const otherSummary=await archiveLegacy(DB,c,JSON.stringify(changed),1,validators)
 assert.notEqual(otherSummary.semanticDigest,summary.semanticDigest)
 assert.equal(await selectBaseline(DB,c,1,otherSummary.digest,otherSummary.digest),'compare-required')
 await assert.rejects(archiveLegacy(DB,c,raw,2,validators))
 await assert.rejects(inspectLegacy(JSON.stringify({...b,recovery:'x'}),app,validators))
 db.exec('UPDATE devices SET revoked=1')
 await assert.rejects(getArchive(DB,c,1,summary.digest))
})
test('legacy baseline and sequential NN replay '+app,async()=>{
 const raw=JSON.stringify(b),base=await seedLegacyNN(NN,app,raw,await hash(raw))
 assert.deepEqual(Object.values(base.states),[initial]);assert.deepEqual(base.days,{})
 let serial=initial,events=[]
 for(let i=0;i<120;i++){
  const day=20800+Math.floor(i/3),ok=i%7!==0,ratio=i%3===0?null:1.6,weight=i%2?.9:.5,dates=[]
  serial=NN.review(serial,ok,day,ratio,dates,weight)
  const body={id:'id'+i,entity:'q'+i,kind:'grade',rev:1,deviceSeq:i+1,payload:{engine:ENGINE,day,reviews:[{card,sense,mode:'recall',ok,ratio,weight,dates}]}}
  events.push({...body,seq:i+1,digest:await hash(JSON.stringify(body))})
 }
 const p=await project(NN,base,events)
 assert.deepEqual(Object.values(p.states),[serial]);assert.equal(Object.values(p.days).reduce((a,b)=>a+b,0),120);assert.equal(base.seq,0)
 await assert.rejects(project(NN,base,[{...events[0],digest:'tampered'}]))
 await assert.rejects(project(NN,base,[events[1]]))
 const duplicate={...events[0],seq:121};await assert.rejects(project(NN,p,[duplicate]))
 const {seq,digest,...body}=events[0];body.entity='old';body.payload.day=1
 await assert.rejects(project(NN,p,[{...body,seq:121,digest:await hash(JSON.stringify(body))}]))
})

import {reportAPI} from './reports.mjs'
import {connect} from './connect.mjs'
import {build,hook} from './build-dev.mjs'
import vm from 'node:vm'
test('development connection, two devices, growth and report rollback '+app,async()=>{
 const {db,DB,c,other}=await setupArchives(app)
 const origin='https://test.invalid'
 const src=source.slice(source.indexOf('const PG=(function growthEngine(){'),source.indexOf('function setGrowthPeriod('))
 const ctx=vm.createContext({window:{}})
 vm.runInContext(src,ctx)
 const PG=vm.runInContext('PG',ctx)
 const html=build(source);assert.ok(html.includes(hook(app==='english')))
 for(const m of html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g))if(m[1].includes('connectDevelopmentReport'))new vm.Script(m[1])
 const p=PG.blank();p.total=300;p.importantTotal=250;p.points=900;p.identity=[['new',1]]
 const date='2026-12-18',local={growth:{all:{'2026-12-15': [1.2,0,0,1.2,300,250,1.2]}},daily:{[date]:{choice:{total:5,right:4}}},stats:[{n:5,right:4}],days:{[NN.dayNum(date)]:5}}
 PG.capture(local,'all',p,date)
 const books=[2,3].map(n=>({history:{days:{[date]:n}}}))
 const before=JSON.stringify(local)
 const client=(cred,uid,read)=>connect({app,PG,read,uid,csrf:cred.csrf,request:(path,opts)=>route(new Request(origin+path,{...opts,headers:{...opts.headers,origin,cookie:'__Host-sync='+cred.sid+'; __Host-proof='+cred.csrf}}),{DB,ORIGIN:origin,APP:app})})
 const runtime={window:{},PG,locked:false,nnLocked:false,progressWriteLocked:false,mayWrite:()=>true,db:local,libraryProgress:()=>books,sumProgress:()=>p,todayKey:()=>date,senseProgress:()=>p,cards:[],NN,day:()=>NN.dayNum(date),adapter:{connect:({read})=>client(c,'a',read)}}
 vm.runInNewContext(hook(app==='english').replace("await import('./prototype/cloud-sync/connect.mjs')","adapter"),runtime)
 const pc=await runtime.window.connectDevelopmentReport({uid:'a',csrf:c.csrf})
 const phoneCred={...c,sid:t('f')}
 db.prepare("INSERT INTO devices VALUES('a','phone',NULL)").run()
 db.prepare("INSERT INTO auth_sessions VALUES(?,'a','phone',?,?,unixepoch()+60)").run(await hash(phoneCred.sid),app,await hash(c.csrf))
 const phone=client(phoneCred,'a')
 const first=await pc.view('day')
 assert.equal(await pc.publish(first),1)
 for(const period of ['day','month']){
  const {report}=await phone.view(period)
  assert.equal(report.total,5);assert.deepEqual(report.days,{[date]:5})
  assert.deepEqual(report.stats,app==='english'?local.daily:local.stats)
  assert.equal(report.chart,PG.chart(PG.displayTrend(local,'all',p,date),date,period))
 }
 assert.equal((await client(other,'b').view('day')).report,null)
 await assert.rejects(pc.publish(first),/409/)
 db.exec("CREATE TRIGGER failreport BEFORE UPDATE ON reports BEGIN SELECT RAISE(ABORT,'disk'); END;")
 await assert.rejects(pc.publish({rev:1,epoch:1}),/503/)
 assert.equal((await phone.view('day')).rev,1)
 assert.equal(JSON.stringify(local),before)
 db.exec("DROP TRIGGER failreport; UPDATE reports SET body='{}'")
 await assert.rejects(phone.view('day'),/503/)
})

import {route} from './worker.mjs'
import {client,applyBackup} from './transfer.mjs'
test('invitation through callback, two devices, transfer and rollback '+app,async()=>{
 const {db,DB}=database(),origin='https://test.invalid',env={DB,ORIGIN:origin,APP:app,CLIENT_ID:'client'}
 const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify'])
 const jwk={...await crypto.subtle.exportKey('jwk',keys.publicKey),kid:'test',alg:'RS256'}
 const {issueInvite}=await import('./invite.mjs')
 const invite=await issueInvite(DB,'x@example.invalid')
 assert.equal(db.prepare('SELECT token_hash FROM invitations').get().token_hash,await hash(invite))
 async function device(code){
  const jar=new Map()
  let nonce
  const provider={jwks:{keys:[jwk]},exchange:async()=>{
   const now=Math.floor(Date.now()/1000),enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url')
   const raw=enc({alg:'RS256',kid:'test'})+'.'+enc({iss:'https://accounts.google.com',aud:'client',sub:'sub',email:'x@example.invalid',email_verified:true,nonce,iat:now,exp:now+60})
   return raw+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,new TextEncoder().encode(raw))).toString('base64url')
  }}
  const request=async(path,options={})=>{
   const cookie=[...jar].map(([k,v])=>k+'='+v).join('; ')
   const r=await route(new Request(origin+path,{...options,headers:{origin,cookie,...options.headers}}),env,provider)
   for(const v of r.headers.getSetCookie()){const [k,val]=v.split(';')[0].split('=');jar.set(k,val)}
   return r
  }
  const api=client(app,request),login=await api.login(code),params=new URL(login.url).searchParams
  nonce=params.get('nonce')
  assert.equal((await request('/v1/callback?code=test&state='+params.get('state'))).status,303)
  await api.init();return api
 }
 const pc=await device(invite),phone=await device(''),base=await pc.get(),raw=JSON.stringify(b)
 assert.equal(base.rev,0)
 await pc.push(base,raw)
 const remote=await phone.get()
 assert.equal(remote.raw,raw)
 await assert.rejects(phone.push(base,raw),/409/)
 const changed=structuredClone(b);(changed.study??changed.db).cards[card].note='phone'
 const raw2=JSON.stringify(changed)
 await assert.rejects(phone.push(remote,raw2),/409/)
 await pc.confirmBase(remote)
 await assert.rejects(phone.push(await phone.get(),raw2),/409/)
 await assert.rejects(phone.confirmBase({...remote,digest:'0'.repeat(64)}),/409/)
 db.exec("CREATE TRIGGER failack BEFORE INSERT ON device_bases BEGIN SELECT RAISE(ABORT,'disk'); END;")
 await assert.rejects(phone.confirmBase(remote),/503/)
 db.exec('DROP TRIGGER failack')
 await assert.rejects(phone.push(remote,raw2),/409/)
 await phone.confirmBase(remote)
 await phone.confirmBase(remote)
 await assert.rejects(phone.push({...remote,digest:'0'.repeat(64)},raw2),/409/)
 db.exec("CREATE TRIGGER failpush BEFORE INSERT ON transfers BEGIN SELECT RAISE(ABORT,'disk'); END;")
 await assert.rejects(phone.push(remote,raw2),/503/)
 assert.equal((await pc.get()).raw,raw)
 db.exec('DROP TRIGGER failpush')
 await phone.push(remote,raw2)
 assert.equal((await pc.get(1)).raw,raw)
 const second=await pc.get();assert.equal(second.raw,raw2)
 await assert.rejects(pc.confirmBase(remote),/409/)
 await assert.rejects(pc.push(second,raw),/409/)
 assert.equal(db.prepare('SELECT count(*) n FROM transfers').get().n,2)
 let local=raw
 const opts={app,remote:second,read:()=>local,restore:x=>{local=x}}
 await assert.rejects(applyBackup({...opts,storage:{setItem(){throw Error('quota')}}}))
 assert.equal(local,raw)
 const values=new Map()
 await applyBackup({...opts,storage:{setItem:(k,v)=>values.set(k,v),getItem:k=>values.get(k)}})
 assert.equal(local,raw2);assert.equal([...values.values()][0],raw)
 await phone.logout();await assert.rejects(phone.get(),/401/);await assert.rejects(phone.confirmBase(second),/401/)
 assert.equal((await pc.get()).rev,2)
})
test('received file through existing restore function '+app,async()=>{
 const {applyBackup}=await import('./transfer.mjs')
 const raw=JSON.stringify(b),remote={app,uid:'fixture',raw,rev:1,digest:await hash(raw)}
 const store=new Map(),localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k),get length(){return store.size},key:i=>[...store.keys()][i]}
 const ctx={localStorage,sessionStorage:{removeItem(){}},mayWrite:()=>true,confirm:()=>true,alert:m=>{throw Error(m)},NN,PG:{clean:v=>v??{}},history:{replaceState(){}},location:{reload(){}},home(){},key:'kobuncho.1',savedRevisionRaw:null,validBackup:validators.backup,supportedVersion:validators.version,adapt:x=>x,byId:{'0-1':{sids:['a1']}},db:{},locked:false,unsavedAfterLock:false,clock:0,q:null,
 validStudyShape:validators.study,defaults:[{file:'words.tsv'}],extras:{},packaged:{},validSessionData:()=>false,formats:{},prefix:'test:',customKey:'extra',bookKey:b=>b.file,studyRevisionRaw:null,roundRevisionRaw:null,customRevisionRaw:null,nnLocked:false,progressWriteLocked:false}
 const name=app==='english'?'restoreStudy':'restore'
 vm.runInNewContext(['recordObject','recordCount',...(app==='english'?['recordDay','commitProtectedBatch']:[])].map(extract).join('\n')+'\nasync '+extract(name),ctx)
 const restore=async value=>{const input={files:[{text:async()=>value}]};await ctx[name](app==='english'?{target:input}:input)}
 await applyBackup({app,remote,storage:localStorage,read:()=>raw,restore})
 const result=JSON.parse(store.get(app==='english'?'test:study':'kobuncho.1'))
 assert.equal(result.cards[card].note,'memo')
 assert.deepEqual((result.cards[card].results??result.cards[card].scores)[sense].nn.recall,initial)
})

test('phase 9 simultaneous confirmed writers, revoked device and stale epoch '+app,async()=>{
 const {db,DB,c}=await setupArchives(app)
 const origin='https://test.invalid',env={DB,ORIGIN:origin,APP:app}
 db.prepare("INSERT INTO devices VALUES('a','phone',NULL)").run()
 const mobile={...c,sid:t('z')}
 db.prepare("INSERT INTO auth_sessions VALUES(?,'a','phone',?,?,unixepoch()+60)").run(await hash(mobile.sid),app,await hash(mobile.csrf))
 const make=cred=>client(app,(path,opts)=>route(new Request(origin+path,{...opts,headers:{...opts.headers,origin,cookie:'__Host-sync='+cred.sid+'; __Host-proof='+cred.csrf}}),env))
 const pc=make(c),phone=make(mobile)
 await pc.init();await phone.init()
 const raw=JSON.stringify(b),first=await pc.push(await pc.get(),raw)
 await Promise.all([pc.confirmBase(first),phone.confirmBase(first)])
 const results=await Promise.allSettled([pc.push(first,raw+' '),phone.push(first,raw+'  ')])
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1)
 assert.match(results.find(x=>x.status==='rejected').reason.message,/409/)
 const winner=await pc.get()
 assert.equal(winner.rev,2);assert.equal((await phone.get(1)).raw,raw)
 await phone.confirmBase(winner)
 db.exec("UPDATE devices SET revoked=1 WHERE device='phone'")
 await assert.rejects(phone.push(winner,raw),/401/)
 await assert.rejects(phone.confirmBase(winner),/401/)
 await pc.confirmBase(winner)
 db.exec("UPDATE streams SET epoch=2")
 await assert.rejects(pc.push(winner,raw),/409/)
 await assert.rejects(pc.confirmBase(winner),/409/)
 assert.equal(db.prepare('SELECT count(*) n FROM transfers').get().n,2)
})
test('phase 8 upgrade keeps data and grants no implicit confirmations',()=>{
 const {db}=database()
 db.exec('DROP TABLE device_bases')
 db.exec("INSERT INTO users VALUES('a','test','a',1,'member');INSERT INTO streams(uid,app) VALUES('a','english');INSERT INTO transfers(uid,app,epoch,rev,raw,digest) VALUES('a','english',1,1,'{}','fixture')")
 const sql=readFileSync(new URL('./upgrade-9.sql',import.meta.url),'utf8')
 db.exec(sql);db.exec(sql)
 assert.equal(db.prepare('SELECT count(*) n FROM device_bases').get().n,0)
 assert.equal(db.prepare('SELECT raw FROM transfers').get().raw,'{}')
})

test('capacity, rollback, migration and isolation '+app,async()=>{
 const {db,DB,c,other}=await setupArchives(app)
 const raw=JSON.stringify(b)+' ',size=Buffer.byteLength(raw),origin='https://test.invalid'
 const env={DB,APP:app,ORIGIN:origin,TRANSFER_LIMIT_BYTES:size}
 const make=cred=>client(app,(path,o)=>route(new Request(origin+path,{...o,headers:{...o.headers,origin,cookie:'__Host-sync='+cred.sid+'; __Host-proof='+cred.csrf}}),env))
 const a=make(c),z=make(other);await a.init();await z.init()
 const base=await a.get()
 db.exec("CREATE TRIGGER broken BEFORE INSERT ON transfer_usage BEGIN SELECT RAISE(ABORT,'disk'); END;")
 await assert.rejects(a.push(base,raw),/503/)
 assert.equal((await a.get()).rev,0)
 db.exec('DROP TRIGGER broken')
 const saved=await a.push(base,raw)
 assert.equal(saved.used,size)
 await a.confirmBase(saved)
 await assert.rejects(a.push(saved,raw.trim()),/507/)
 assert.equal((await a.get(1)).raw,raw)
 assert.equal((await z.get()).used,0)
 await z.push(await z.get(),raw)
 db.exec('DROP TRIGGER transfer_account; DROP TABLE transfer_usage')
 const sql=readFileSync(new URL('./upgrade-10.sql',import.meta.url),'utf8')
 db.exec(sql);db.exec(sql)
 assert.equal((await a.get()).used,size)
 assert.equal((await z.get()).used,size)
 assert.equal((await a.get()).rev,1)
})
test('expired auth cleanup and throttling preserve active sessions',async()=>{
 const {db,DB,c}=await setupArchives(app)
 const origin='https://test.invalid',env={DB,APP:app,ORIGIN:origin,CLIENT_ID:'test'}
 db.exec("INSERT INTO login_challenges VALUES('old','x','english','n','v',0);INSERT INTO auth_sessions VALUES('old','a','pc','english','x',0)")
 const req=(path,method)=>route(new Request(origin+'/v1/'+path,{method,headers:{origin,'x-notebook':'1','x-csrf':c.csrf,cookie:'__Host-sync='+c.sid+'; __Host-proof='+c.csrf},body:method==='GET'?undefined:'{}'}),env)
 assert.equal((await req('login','POST')).status,200)
 assert.equal(db.prepare('SELECT count(*) n FROM auth_sessions').get().n,2)
 assert.equal(db.prepare('SELECT count(*) n FROM login_challenges').get().n,1)
 for(const [action,subject,limit] of [['login','all',60],['write','a',30]]){
  for(const offset of [0,1])db.prepare('INSERT OR REPLACE INTO request_windows VALUES(?,?,?,unixepoch()/60+?,?)').run(app,action,subject,offset,limit)
 }
 const denied=await req('login','POST')
 assert.equal(denied.status,429);assert.equal(denied.headers.get('Retry-After'),'60')
 assert.equal((await req('records','PUT')).status,429)
 assert.equal((await req('records','GET')).status,200)
 assert.equal((await req('logout','POST')).status,200)
})

test('phase 11 shared DB: ten users, two apps, competing devices and 365 revisions',async()=>{
 const {db,DB}=database(),origin='https://test.invalid',groups=[]
 for(let i=0;i<10;i++){
  const uid='member'+i
  db.prepare("INSERT INTO users VALUES(?,'test',?,1,'member')").run(uid,uid)
  for(const device of ['pc','phone'])db.prepare('INSERT INTO devices VALUES(?,?,NULL)').run(uid,device)
  for(const target of ['english','kobun']){
   db.prepare('INSERT INTO streams(uid,app) VALUES(?,?)').run(uid,target)
   const clients=[]
   for(const device of ['pc','phone']){
    const sid=await hash(uid+target+device),csrf=await hash('proof'+sid)
    db.prepare('INSERT INTO auth_sessions VALUES(?,?,?,?,?,unixepoch()+600)').run(await hash(sid),uid,device,target,await hash(csrf))
    const api=client(target,(path,o)=>route(new Request(origin+path,{...o,headers:{...o.headers,origin,cookie:'__Host-sync='+sid+'; __Host-proof='+csrf}}),{DB,ORIGIN:origin,APP:target}))
    assert.equal(await api.init(),uid)
    clients.push(api)
   }
   const raw=n=>{
    const item={note:uid+'・'+target+'・学習📚'+n}
    return JSON.stringify(target==='english'?{format:'English-Notebook/2',study:{cards:{one:item},daily:{},target:10,rate:.9},saved:{},extras:{}}:{app:'kobuncho.1',db:{cards:{'0-1':item},days:{},stats:[],tab:0,mode:1}})
   }
   groups.push({uid,target,clients,raw,expected:[]})
  }
 }
 await Promise.all(groups.map(async({clients,raw,expected})=>{
  const bases=await Promise.all(clients.map(c=>c.get()))
  const results=await Promise.allSettled(clients.map((c,i)=>c.push(bases[i],raw('first'+i))))
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.match(results.find(r=>r.status==='rejected').reason.message,/^409$/)
  expected.push(raw('first'+results.findIndex(r=>r.status==='fulfilled')))
  for(let rev=2;rev<=12;rev++){
   const c=clients[rev%2],base=await c.get()
   assert.equal(base.raw,expected.at(-1))
   await c.confirmBase(base)
   assert.equal((await c.push(base,raw(rev))).rev,rev)
   expected.push(raw(rev))
  }
 }))
 // Seed older-to-newer daily fixtures directly, without bypassing API limits in production.
 const insert=db.prepare('INSERT INTO transfers(uid,app,epoch,rev,raw,digest,created) VALUES(?,?,1,?,?,?,unixepoch()-?)')
 for(const {uid,target,expected,raw} of groups){
  db.prepare('UPDATE transfers SET created=unixepoch()-(365-rev)*86400 WHERE uid=? AND app=?').run(uid,target)
  for(let n=13;n<=365;n++){
   const value=raw(n)
   insert.run(uid,target,n,value,await hash(value),(365-n)*86400)
   expected.push(value)
  }
 }
 const upgrade=readFileSync(new URL('./upgrade-10.sql',import.meta.url),'utf8')
 db.exec('DELETE FROM transfer_usage')
 db.exec(upgrade);db.exec(upgrade)
 for(const {uid,target,expected,clients} of groups){
  const rows=db.prepare('SELECT raw,digest FROM transfers WHERE uid=? AND app=? ORDER BY rev').all(uid,target)
  assert.deepEqual(rows.map(r=>r.raw),expected)
  for(const r of rows)assert.equal(r.digest,await hash(r.raw))
  const bytes=expected.reduce((sum,v)=>sum+Buffer.byteLength(v),0)
  for(const c of clients){
   const latest=await c.get()
   assert.equal(latest.used,bytes)
   assert.equal(latest.raw,expected.at(-1))
   assert.equal((await c.get(1)).raw,expected[0])
  }
 }
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
 db.close()
})

test('phase 12 exact UTF-8 wire boundary and readable history after rejection '+app,async()=>{
 const {capacity}=await import('./transfer.mjs')
 const {db,DB,c}=await setupArchives(app),origin='https://test.invalid'
 const env={DB,APP:app,ORIGIN:origin}
 let actual
 const api=client(app,(path,o)=>{
  if(o.method==='PUT')actual=Buffer.byteLength(o.body)
  return route(new Request(origin+path,{...o,headers:{...o.headers,origin,cookie:'__Host-sync='+c.sid+'; __Host-proof='+c.csrf}}),env)
 })
 await api.init()
 const first=await api.push(await api.get(),JSON.stringify(b))
 await api.confirmBase(first)
 const base=await api.get()
 const sample=structuredClone(b)
 const entry=(sample.study??sample.db).cards[card]
 entry.note='学習📚"\n'.repeat(30000)
 const padding=1000000-capacity(base,JSON.stringify(sample)).wire
 assert.ok(padding>0)
 entry.note+='a'.repeat(padding)
 const raw=JSON.stringify(sample),bytes=Buffer.byteLength(raw)
 const exact={...base,quota:base.used+bytes}
 assert.deepEqual(capacity(exact,raw),{bytes,wire:1000000,copies:1,error:null})
 assert.equal(capacity({...exact,quota:exact.quota-1},raw).error,'507')
 assert.equal(capacity(base,raw+' ').error,'413')
 await assert.rejects(api.push(base,raw+' '),/^Error: 413$/)
 assert.equal(actual,1000001)
 assert.equal((await api.get()).used,base.used)
 env.TRANSFER_LIMIT_BYTES=exact.quota
 const second=await api.push(base,raw)
 assert.equal(actual,1000000)
 await api.confirmBase(second)
 await assert.rejects(api.push(second,JSON.stringify(b)),/507/)
 assert.equal((await api.get(1)).raw,JSON.stringify(b))
 assert.equal((await api.get(2)).raw,raw)
 assert.equal((await api.get()).used,exact.quota)
 db.close()
})
