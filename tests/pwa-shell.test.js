// Node service-worker simulation. The CacheStorage and fetch events are test doubles.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const dir=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(dir,p));
const handlers={},root='https://test.invalid/books/',bag=new Map(),deleted=[];
let name,offline=true,cacheFailed=false,failInstall=true,redirected=false,lastRequest;
const cache={
 async addAll(requests){
  const entries=requests.map(r=>{assert.equal(r.cache,'reload');const p=r.url.slice(root.length);return [r.url,read(p)]});
  if(failInstall)throw Error('interrupted');
  entries.forEach(([k,v])=>bag.set(k,v));
 },
 async match(k){if(!bag.has(k))return;const r=new Response(bag.get(k),{headers:{'Content-Type':'text/html'}});if(redirected)Object.defineProperty(r,'redirected',{value:true});return r}
};
const caches={async open(n){if(cacheFailed)throw Error('unavailable');name=n;return cache},
 async keys(){return [name,name.replace(/:[^:]+$/,':older'),name.replace('/books/','/other/'),'unrelated']},async delete(k){deleted.push(k)}};
const self={location:{href:root+'sw.js'},addEventListener:(type,fn)=>handlers[type]=fn};
vm.runInNewContext(read('sw.js').toString(),{self,URL,Request,Response,caches,fetch:async req=>{lastRequest=req;if(offline)throw Error('offline');return new Response('online')}});
function event(type,request){let result;const receive=p=>result=p;handlers[type]({waitUntil:receive,respondWith:receive,request});return result}
const get=(file,mode='navigate',method='GET')=>event('fetch',{url:new URL(file,root).href,method,mode});
(async()=>{
 await assert.rejects(event('install'),/interrupted/);assert.equal(bag.size,0);assert.deepEqual(deleted,[]);
 failInstall=false;await event('install');await event('activate');assert.deepEqual(deleted,[name.replace(/:[^:]+$/,':older')]);
 const digest=require('node:crypto').createHash('sha256');
 for(const bytes of bag.values())digest.update(bytes);
 assert.ok(name.endsWith('rc-'+digest.digest('hex').slice(0,16)),'Refresh sw.js shell digest when bundled files change');
 const manifest=JSON.parse(read('manifest.webmanifest'));assert.equal(manifest.start_url,'./');
 for(const p of [manifest.start_url,'index.html','?launch=1','index.html?old=1'])assert.equal(await (await get(p)).text(),read('index.html').toString());
 redirected=true;const nav=await get('?utm_source=chatgpt.com');assert.equal(nav.redirected,false);assert.equal(await nav.text(),read('index.html').toString());assert.equal(nav.headers.get('Content-Type'),'text/html');redirected=false;
 for(const {src,sizes} of manifest.icons){const img=Buffer.from(await (await get(src,'no-cors')).arrayBuffer());assert.equal(img.readUInt32BE(16)+'x'+img.readUInt32BE(20),sizes)}
 for(const file of fs.readdirSync(dir).filter(p=>p.endsWith('.tsv')))assert.equal(await (await get(file,'cors')).text(),read(file).toString());
 assert.equal(get('https://other.invalid/a'),undefined);assert.equal(get('../another/'),undefined);assert.equal(get('index.html','navigate','POST'),undefined);
 cacheFailed=true;assert.equal((await get('')).status,503);offline=false;assert.equal(await (await get('?utm_source=chatgpt.com')).text(),'online');assert.equal(lastRequest.url,root+'?utm_source=chatgpt.com');assert.equal(lastRequest.mode,'navigate');
 console.log('PWA shell, failed install, scoped cleanup, offline routes, assets and cache failure passed:',bag.size);
})().catch(e=>{console.error(e.stack.slice(-900));process.exitCode=1});
