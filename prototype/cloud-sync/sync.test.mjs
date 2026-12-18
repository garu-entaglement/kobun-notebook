import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {handle,redeem} from './api.mjs'
import {hash,preview,reconcile,receive} from './common.mjs'
const origin='https://test.invalid',app='english',cookie='a'.repeat(40),csrf='secret-test'
async function setup(){
 const db=new DatabaseSync(':memory:')
 db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'))
 const DB={prepare(sql){const q=db.prepare(sql)
 return {bind(...a){return {first:()=>q.get(...a),all:()=>({results:q.all(...a)}),run:()=>({meta:q.run(...a)})}}}}}
 for(const id of ['a','b']){
 db.prepare("INSERT INTO users VALUES(?,'test',?,1,'member')").run(id,id)
 db.prepare("INSERT INTO devices VALUES(?,'pc',NULL)").run(id)
 db.prepare("INSERT INTO streams(uid,app) VALUES(?,'english')").run(id)
 db.prepare("INSERT INTO auth_sessions VALUES(?,?,'pc','english',?,unixepoch()+60)").run(await hash(id.repeat(40)),id,await hash(csrf))}
 const call=(b,headers={},options={})=>handle(new Request(origin+'/v1/sync/'+(b?'push':'pull?app=english&epoch=1&cursor=0'),
 {method:b?'POST':'GET',headers:{origin,cookie:'__Host-sync='+cookie,'x-csrf':csrf,'content-type':'application/json',...headers},body:b?JSON.stringify(b):undefined}),{DB,app,origin,...options})
 return {call,db,DB}
}
const event={id:'one',deviceSeq:1,entity:'round1:q1',kind:'grade',rev:1,payload:{score:1}}
const push=(e={},b={})=>({owner:'a',device:'pc',app,epoch:1,baseCursor:0,events:[{...event,...e}],...b})
test('retry + divergent duplicate + same question',async()=>{
 const {call}=await setup()
 for(const [b,status] of [[push(),201],[push(),200],[push({payload:{score:0}}),409],[push({id:'two',deviceSeq:2,rev:2},{baseCursor:1}),409]])
 assert.equal((await call(b)).status,status)
 const page=await (await call()).json()
 assert.equal(page.events.length,1)
 const s={uid:'a',app,epoch:1,cursor:0,inbox:[]}
 assert.equal(receive(s,page).cursor,1)
 assert.throws(()=>receive({...s,cursor:1},page))
 assert.throws(()=>receive({...s,uid:'b'},page))
})
test('race and rollback',async()=>{
 const {call,db}=await setup()
 const r=await Promise.all([call(push()),call(push({id:'two',entity:'other',deviceSeq:2}))])
 assert.deepEqual(r.map(x=>x.status).sort(),[201,409])
 db.exec("CREATE TRIGGER fail AFTER UPDATE ON streams BEGIN SELECT RAISE(ABORT,'disk'); END;")
 assert.equal((await call(push({id:'third',entity:'new',deviceSeq:3},{baseCursor:1}))).status,503)
 assert.equal((await (await call()).json()).events.length,1)
})
test('origin, csrf, scope, size, revocation',async()=>{
 const {call,db}=await setup()
 for(const h of [{origin:'https://other.invalid'},{cookie:''},{'x-csrf':'wrong'}])assert.ok([401,403].includes((await call(push(),h)).status))
 assert.equal((await call(push(),{},{app:'kobun'})).status,401)
 assert.equal((await call(push({payload:{text:'x'.repeat(40000)}}))).status,413)
 assert.equal((await call(push(),{cookie:'__Host-sync='+'b'.repeat(40)})).status,403)
 assert.equal((await call(push({}, {epoch:0}))).status,409)
 assert.equal((await call(push())).status,201)
 assert.deepEqual((await (await call(null,{cookie:'__Host-sync='+'b'.repeat(40)})).json()).events,[])
 db.exec("UPDATE devices SET revoked=1")
 assert.equal((await call()).status,401)
})
test('verified claims, one use, capacity rollback',async()=>{
 const {db,DB}=await setup()
 const expected={client:'id',nonce:'abc'}
 const claims={iss:'https://accounts.google.com',aud:'id',nonce:'abc',email_verified:true,email:'x@example.invalid',exp:Math.floor(Date.now()/1000)+60}
 for(let i=0;i<9;i++){
 const token='invite'+i
 const c={...claims,subject:undefined,sub:'user'+i,email:i+claims.email}
 db.prepare('INSERT INTO invitations VALUES(?,?,unixepoch()+60,NULL)').run(await hash(token),c.email)
 const accept=(x={})=>redeem(DB,{...c,...x},expected,token)
 for(const x of [{email_verified:false},{email:'wrong'},{nonce:'bad'},{exp:0},{aud:'bad'},{iss:'bad'}])await assert.rejects(accept(x))
 if(i===8)await assert.rejects(accept(),/full/)
 else {await accept();await assert.rejects(accept(),/invite/)}
 }
 assert.equal(db.prepare('SELECT count(*) n FROM invitations WHERE used IS NULL').get().n,1)
 assert.equal(db.prepare('SELECT count(*) n FROM users').get().n,10)
})
test('unresolved siblings remain available',()=>{
 for(const [kind,result] of Object.entries({note:'keep-both',round:'branch',alias:'manual',favorite:'manual',grade:'duplicate-question'})){
 const a={uid:'a',app,epoch:1,...event,kind}
 assert.equal(reconcile(a,{...a,id:'other'}),result)
 assert.equal(reconcile(a,{...a,epoch:2}),'isolate')
 }
})
const en={format:'English-Notebook/2',study:{cards:{word:{aliases:['test']}},daily:{},lexVersion:28,target:10,rate:.9},saved:{},extras:{},round:{version:8},settings:{theme:'blue'}}
const ko={app:'kobuncho.1',db:{schema:2,days:{123:3},cards:{'0-1':{n:3,alias:[['訳',0]]}},stats:[],mode:1,tab:0}}
for(const b of [en,ko])test('baseline '+(b.app||b.format),async()=>{
 const raw=JSON.stringify(b),r=await preview(raw)
 assert.equal(r.count,1)
 assert.deepEqual(r.baseline.cards??r.baseline.study.cards,(b.study??b.db).cards)
 assert.equal((await preview(raw,r.digest)).action,'skip')
 assert.equal((await preview(raw,'other')).action,'compare')
 assert.equal(r.baseline.settings,undefined)
 assert.equal(JSON.stringify(b),raw)
})
test('future and recovery formats',async()=>{
 for(const b of [{...ko,recovery:'unsaved-session'},{...ko,db:{...ko.db,schema:3}},{...en,study:{...en.study,lexVersion:29}},{}])await assert.rejects(preview(JSON.stringify(b)))
})
