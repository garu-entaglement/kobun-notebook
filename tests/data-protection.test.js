// Run with: node tests/data-protection.test.js
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
function extractFunction(source,name){const start=source.indexOf(`function ${name}(`);assert.notEqual(start,-1);const open=source.indexOf('{',start);let depth=0,quote='',escape=false;for(let i=open;i<source.length;i++){const c=source[i];if(quote){if(escape)escape=false;else if(c==='\\')escape=true;else if(c===quote)quote='';continue}if(c==='"'||c==="'"||c==='`'){quote=c;continue}if(c==='{')depth++;else if(c==='}'&&!--depth)return source.slice(start,i+1)}throw Error(`unterminated ${name}`)}
function storage(seed={},failAt=0){const values=new Map(Object.entries(seed));let writes=0;return {values,api:{get length(){return values.size},key:i=>[...values.keys()][i]??null,getItem:k=>values.has(k)?values.get(k):null,setItem(k,v){if(++writes===failAt)throw Error('quota');values.set(k,String(v))},removeItem:k=>values.delete(k)}}}
const source=extractFunction(html,'restore'),downloadSource=extractFunction(html,'download');
function restoreFixture({failAt=0,locked=true,raw='{broken'}={}){const state=storage({['kobuncho.1']:raw},failAt),messages=[],ctx={localStorage:state.api,key:'kobuncho.1',safety:'kobuncho.1.before-update',locked,validBackup:()=>true,adapt:v=>v,NN:{timingData:v=>v||{}},PG:{clean:v=>v||{}},byId:{},confirm:()=>true,home(){},alert:m=>messages.push(m)};vm.runInNewContext('async '+source,ctx);return {ctx,state,messages}}
const backup={app:'kobuncho.1',db:{cards:{},mode:0,tab:0,stats:[],days:{},schema:2}};
async function testLockedExport(){const state=storage({'kobuncho.1':'{saved raw data'});let blob,anchor;const ctx={localStorage:state.api,key:'kobuncho.1',locked:true,Blob,URL:{createObjectURL:b=>(blob=b,'blob:export'),revokeObjectURL(){}},document:{createElement:()=>anchor={click(){},set href(v){},set download(v){this.filename=v}}},setTimeout(){}};vm.runInNewContext(downloadSource,ctx);ctx.download();assert.equal(await blob.text(),'{saved raw data');assert.equal(anchor.filename,'kobun-recovery-raw.json')} 
(async()=>{
 await testLockedExport();
 const ok=restoreFixture();await ok.ctx.restore({files:[{text:async()=>JSON.stringify(backup)}]});assert.equal(ok.ctx.locked,false);assert.ok([...ok.state.values.keys()].some(k=>k.startsWith('kobuncho.1.before-restore-')));assert.ok([...ok.state.values.keys()].some(k=>k.startsWith('kobuncho.1.corrupt-')));assert.deepEqual(JSON.parse(ok.state.values.get('kobuncho.1')).cards,{});assert.ok(JSON.parse(ok.state.values.get('kobuncho.1')).nnTiming);
 const failed=restoreFixture({failAt:3});await failed.ctx.restore({files:[{text:async()=>JSON.stringify(backup)}]});assert.equal(failed.ctx.locked,true);assert.equal(failed.state.values.get('kobuncho.1'),'{broken');assert.ok([...failed.state.values.keys()].some(k=>k.startsWith('kobuncho.1.corrupt-')));assert.ok(failed.messages.some(m=>m.includes('保存できません')));
 console.log('Kobun raw export and restore generations: export, successful restore, and failed-commit preservation passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
