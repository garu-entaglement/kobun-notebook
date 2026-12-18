// Exercise the actual lease helper, including native Node Web Locks when present.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'..','index.html'),'utf8');
const from=html.indexOf('function createWriterLease('),to=html.indexOf('\nfunction availableLockManager()',from);
assert.ok(from>=0&&to>from);
const create=vm.runInNewContext(html.slice(from,to)+'\ncreateWriterLease');
const tick=()=>new Promise(r=>setImmediate(r));
function fakeManager(){
 const owners=new Set();
 return {request(name,options,callback){
  assert.equal(options.mode,'exclusive');assert.equal(options.ifAvailable,true);
  if(owners.has(name))return Promise.resolve(callback(null));
  owners.add(name);
  return Promise.resolve(callback({name})).finally(()=>owners.delete(name));
 }};
}
async function contest(manager,name){
 const a=create(name,manager),b=create(name,manager);
 assert.equal(a.canWrite(),false);
 assert.equal(await a.acquire(),true);
 assert.equal(a.canWrite(),true);
 assert.equal(await b.acquire(),false);
 assert.equal(b.state(),'busy');assert.equal(b.canWrite(),false);
 assert.equal(await b.acquire(),false,'denied tab cannot silently take ownership');
 a.close();assert.equal(a.canWrite(),false);
 await tick();
 const c=create(name,manager);assert.equal(await c.acquire(),true);assert.equal(c.canWrite(),true);c.close();await tick();
 assert.equal(b.canWrite(),false);
}
(async()=>{
 await contest(fakeManager(),'fake-app');
 if(globalThis.navigator?.locks){await contest(navigator.locks,'native-app-'+process.pid);console.log('Native Node Web Locks: competing requests and ownership handoff passed.')}
 const unsupported=create('unsupported',null);assert.equal(await unsupported.acquire(),false);assert.equal(unsupported.state(),'unsupported');assert.equal(unsupported.canWrite(),false);
 for(const manager of [{request(){throw Error('denied')}},{request(){return Promise.reject(Error('denied'))}}]){
  const a=create('failed',manager);assert.equal(await a.acquire(),false);assert.equal(a.state(),'error');assert.equal(a.canWrite(),false);
 }
 let callback;
 const pending=create('pending',{request(_n,_o,fn){callback=fn;return new Promise(()=>{})}});
 const result=pending.acquire();pending.close();callback({});assert.equal(await result,false);assert.equal(pending.canWrite(),false);
 // Startup and page lifecycle wiring are checked as source; browser events need an actual browser.
 assert.match(html,/await writerLease\.acquire\(\);/);
 assert.match(html,/pagehide["'],\(\)=>writerLease\.close\(\)/);
 assert.match(html,/pageshow["'],event=>\{if\(event\.persisted\)location\.reload\(\)\}/);
 const bootStart=html.indexOf('async function bootKobun()'),bootEnd=html.indexOf('\nwindow.addEventListener(',bootStart);
 assert.ok(bootStart>=0&&bootEnd>bootStart);
 for(const granted of [true,false]){
  const sequence=[];let held=false,finish;
  const context={writerLease:{acquire:()=>new Promise(r=>{finish=()=>{held=granted;sequence.push('acquired');r(granted)}})},mayWrite:()=>held,initializeStudy(){sequence.push('init')},start:async()=>sequence.push('start'),syncNewsBadge(){sequence.push('news')},recoverUnsavedSession:()=>false,loadRecords(){sequence.push('load')},route:()=>null,home(){sequence.push('home')},locked:false,$:()=>({}),writerWarning:()=> 'read-only'};
  const run=vm.runInNewContext(html.slice(bootStart,bootEnd)+'\nbootKobun',context);
  const ready=run();assert.deepEqual(sequence,[],'nothing loads before lock decision');finish();await ready;
  assert.equal(sequence[0],'acquired');assert.ok(sequence.includes('load'));
 }
 console.log('Writer lease: acquisition, contention, denial, release, unsupported and error states passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
