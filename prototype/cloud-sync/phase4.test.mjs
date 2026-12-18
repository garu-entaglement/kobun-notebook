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
 const req=await attempt()
 await assert.rejects(finishLogin(DB,c,{...req,browser:t('x')}))
 const r=await Promise.allSettled([finishLogin(DB,c,req),finishLogin(DB,c,req)])
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1)
 const s=r.find(x=>x.status==='fulfilled').value
 assert.match(s.cookie,/Secure; HttpOnly; SameSite=Lax/);const cred={sid:cookieValue(s.cookie),csrf:s.csrf,app:'english'}
 assert.equal((await authContext(DB,cred)).uid,'user')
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
