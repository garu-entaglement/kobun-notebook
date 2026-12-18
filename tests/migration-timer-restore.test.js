const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'..','index.html'),'utf8');
function part(a,b){const x=html.indexOf(a),y=html.indexOf(b,x);assert.ok(x>=0&&y>x);return html.slice(x,y)}
const code=part('function valid(v)', '\nfunction previous()')+'\n'+part('function recoverUnsavedSession()', '\nwindow.addEventListener(')+'\n'+part('async function restore(b)', '\nconst titles=')+'\n'+part('function pause()', "\ndocument.addEventListener('visibilitychange'")+'\n'+part('function grade(result)', '\nlet last=[]');
const key='kobuncho.1',safety=key+'.before-update',recovery=key+'.unsaved-recovery';
const c={id:'0-1',sids:['s0'],v:['意味'],t:0};
const old={cards:{'0-1':{note:'元のメモ',alias:[['別解',0]],total:3,miss:[]}},days:{100:3},stats:[{n:3,right:2,time:800,timed:1}],mode:0,tab:0,schema:1,release:'2.14.1',order:{'0-1':['s0']},growth:{keep:{n:3}},round:{ids:['0-1'],i:0,m:0,results:[],q:{m:0,focus:0,ans:'意味',options:['意味','別1','別2','別3'],elapsed:200}}};
const initial=()=>({cards:{},days:{},stats:[],mode:1,tab:0});
function fixture({raw=JSON.stringify(old),fail=0,extra={},stale=false,cleanupFail=false,sessionCleanupFail=false,conflict=false}={}){
 const store=new Map(Object.entries(extra));if(raw!==null)store.set(key,raw);const session=new Map();let writes=0,homes=0,alerts=[],messages={};
 const ls={get length(){return store.size},key:i=>[...store.keys()][i]??null,getItem:k=>store.get(k)??null,setItem(k,v){if(++writes===fail)throw Error('quota');store.set(k,v);if(conflict&&k===safety)store.set(key,'newer from other tab')},removeItem(k){if(cleanupFail)throw Error('cleanup failed');store.delete(k)}};
 const ctx={mayWrite:()=>true,key,safety,revision:'2.14.8',locked:false,unsavedAfterLock:false,savedRevisionRaw:stale?'stale':raw,localStorage:ls,sessionStorage:{getItem:k=>session.get(k)??null,setItem:(k,v)=>session.set(k,v),removeItem:k=>{if(sessionCleanupFail)throw Error('cleanup');session.delete(k)}},db:initial(),cards:[c],byId:{[c.id]:c},NN:{timingData:v=>v||{},modes:v=>v||{},clean:v=>v||{}},PG:{clean:v=>v||{}},structuredClone,Date:class extends Date{static now(){return 12345}},$:id=>messages[id]??=( {}),confirm:()=>true,home(){homes++},alert:m=>alerts.push(m),q:null,clock:0,performance:{now:()=>400},document:{hidden:true,querySelector:()=>null}};
 vm.createContext(ctx);vm.runInContext(code,ctx);return {ctx,store,session,alerts,messages,get writes(){return writes},get homes(){return homes}};
}
(async()=>{
 const raw=JSON.stringify(old),good=fixture();good.ctx.loadRecords();
 assert.equal(good.ctx.locked,false);assert.equal(good.writes,3);assert.equal(good.store.get(safety),raw);assert.equal(good.store.get(key+'.before-adaptive-v1'),raw);
 const latest=JSON.parse(good.store.get(key));assert.equal(latest.release,'2.14.8');assert.equal(latest.schema,2);assert.equal(latest.cards[c.id].note,'元のメモ');assert.equal(latest.cards[c.id].alias[0][0],'別解');assert.equal(latest.round.q.elapsed,200);assert.equal(latest.growth.keep.n,3);
 for(let fail=1;fail<=3;fail++){const f=fixture({fail});f.ctx.loadRecords();assert.equal(f.ctx.locked,true);assert.equal(f.store.get(key),raw);assert.equal(f.ctx.db.cards[c.id].note,'元のメモ');assert.equal(f.ctx.save(),false);assert.equal(f.session.has(recovery),false,'startup lock must not create blank draft')}
 for(const release of ['2.14.2','2.14.3','2.14.4','2.14.5','2.14.6','2.14.7']){const f=fixture({raw:JSON.stringify({...old,release,schema:2})});f.ctx.loadRecords();assert.equal(f.ctx.locked,false);assert.equal(f.ctx.db.round.q.elapsed,200);assert.equal(f.ctx.db.cards[c.id].note,'元のメモ');}
 const stable=fixture({raw:JSON.stringify(latest)});stable.ctx.loadRecords();assert.equal(stable.writes,0,'current unchanged data is not rewritten');
 const init=fixture({raw:null,fail:1});init.ctx.loadRecords();assert.equal(init.ctx.locked,true);assert.equal(init.store.has(key),false);assert.equal(init.ctx.save(),false);assert.equal(init.session.has(recovery),false);
 for(const value of ['{broken',JSON.stringify({...old,cards:{'0-1':{total:-1}}}),JSON.stringify({...old,schema:3}),JSON.stringify({...old,release:'2.15.0'})]){const f=fixture({raw:value});f.ctx.loadRecords();assert.equal(f.ctx.locked,true);assert.equal(f.writes,0);assert.equal(f.store.get(key),value)}
 const race=fixture({conflict:true});race.ctx.loadRecords();assert.equal(race.ctx.locked,true);assert.equal(race.store.get(key),'newer from other tab');
 const backup={app:key,db:latest},restore=f=>f.ctx.restore({files:[{text:async()=>JSON.stringify(backup)}]});
 const r=fixture({extra:{[key+'.before-restore-12345']:'older',[safety]:'previous'}});await restore(r);assert.equal(r.ctx.locked,false);assert.equal(r.store.get(key+'.before-restore-12345'),'older');assert.equal(r.store.get(key+'.before-restore-12345-1'),raw);assert.equal(r.store.get(safety),'previous');assert.equal(JSON.parse(r.store.get(key)).cards[c.id].note,'元のメモ');
 for(let fail=1;fail<=2;fail++){const f=fixture({fail});await restore(f);assert.equal(f.store.get(key),raw);assert.equal(f.ctx.locked,true);assert.equal(f.homes,0)}
 const denied=fixture();denied.ctx.mayWrite=()=>false;denied.ctx.loadRecords();assert.equal(denied.ctx.locked,true);assert.equal(denied.ctx.db.cards[c.id].note,'元のメモ');assert.equal(denied.writes,0);assert.equal(denied.ctx.save(),false);assert.equal(denied.writes,0);await restore(denied);assert.equal(denied.writes,0);assert.equal(denied.store.get(key),raw);
 const rs=fixture({stale:true});await restore(rs);assert.equal(rs.writes,0);assert.equal(rs.store.get(key),raw);
 const corrupt=fixture({raw:'{broken',extra:{[key+'.before-restore-1']:'one',[key+'.before-restore-2']:'two',[key+'.before-restore-3']:'three'}});await restore(corrupt);assert.equal(corrupt.store.get(key+'.corrupt-12345'),'{broken');for(let i=1;i<=3;i++)assert.ok(corrupt.store.has(key+'.before-restore-'+i));
 const clean=fixture({cleanupFail:true,extra:{[key+'.before-restore-1']:'one',[key+'.before-restore-2']:'two',[key+'.before-restore-3']:'three'}});await restore(clean);assert.equal(clean.ctx.locked,false);assert.equal(clean.homes,1);assert.equal(clean.alerts.length,0);
 const sess=fixture({sessionCleanupFail:true});await restore(sess);assert.equal(sess.ctx.locked,true);assert.equal(sess.homes,1);assert.equal(JSON.parse(sess.store.get(key)).cards[c.id].note,'元のメモ');assert.equal(sess.alerts.length,0);
 // Timer write failure must keep the same pending elapsed time in memory and in the session draft; no duplicate count.
 const t=fixture({fail:1});t.ctx.db=structuredClone(latest);t.ctx.q=t.ctx.db.round.q;t.ctx.clock=100;assert.equal(t.ctx.pause(),false);assert.equal(t.ctx.clock,0);assert.equal(t.ctx.q.elapsed,500);assert.equal(JSON.parse(t.session.get(recovery)).round.q.elapsed,500);assert.equal(t.ctx.pause(),false);t.ctx.resume();assert.equal(t.ctx.clock,0);assert.equal(t.ctx.q.elapsed,500);assert.equal(t.ctx.grade('yes'),false);t.ctx.next();assert.equal(t.ctx.db.round.i,0);
 const t2=fixture({fail:2});t2.ctx.db=structuredClone(latest);t2.ctx.q=t2.ctx.db.round.q;t2.ctx.clock=100;assert.equal(t2.ctx.stopWatch(),false);assert.equal(t2.ctx.q.ms,500);assert.equal(JSON.parse(t2.session.get(recovery)).round.q.ms,500);assert.equal(t2.ctx.locked,true);
 // Grading commits progress and growth together; repeat click cannot create a second record.
 for(const fail of [0,1]){
  const f=fixture({fail});const x=f.ctx;x.db=structuredClone(latest);x.q=x.db.round.q;x.q.ms=500;x.current=()=>c;x.rec=()=>x.db.cards[c.id];x.nnMode=()=> 'choice';x.nnDates=()=>[];x.nnWeight=()=>.8;x.nnFull=()=>false;x.day=()=>100;
  x.NN.timing=()=>null;x.NN.review=()=>({ok:true,due:101});
  x.pgCapture=persist=>{assert.equal(persist,false);x.db.growth.test='captured'};
  assert.equal(x.grade('yes'),!fail);assert.equal(f.writes,1);assert.equal(x.db.round.results.length,1);
  const saved=JSON.parse(fail?f.session.get(recovery):f.store.get(key));assert.equal(saved.round.results.length,1);assert.equal(saved.growth.test,'captured');assert.equal(saved.cards[c.id].total,4);
  assert.equal(x.grade('yes'),!fail);assert.equal(f.writes,1);assert.equal(x.db.round.results.length,1);
 }
 console.log('Kobun migration/restore/timer: 3 migration write faults, 2 restore write faults, read-only startup, version protection, stale revision, generation collision, cleanup failures and timer locks passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
