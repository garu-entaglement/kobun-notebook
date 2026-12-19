import {hash,preview} from './common.mjs'
function payload({uid,app,epoch,rev,digest},raw){
 return {uid,app,epoch,rev,raw,parent:digest}
}
export function capacity(base,raw){
 const size=value=>new TextEncoder().encode(value).length
 const bytes=size(raw),wire=size(JSON.stringify(payload(base,raw)))
 const remaining=base.quota?Math.max(0,base.quota-base.used):null
 const copies=remaining===null||!bytes?null:Math.floor(remaining/bytes)
 return {bytes,wire,copies,error:wire>1000000?'413':copies===0?'507':null}
}
function capacityText(base,raw){
 const {bytes,wire,copies,error}=capacity(base,raw)
 const fmt=n=>n.toLocaleString('ja-JP')
 return '\n記録 '+fmt(bytes)+' B　送信量 '+fmt(wire)+' / 1,000,000 B'+
  (error==='413'?'\n1回の送信上限を超えています。':error==='507'?'\n共有履歴の空き容量が足りません。':
   copies===null?'':'\n同じ記録サイズならあと約'+fmt(copies)+'回保存できます。')
}
export function client(app,request=fetch){
 let session
 async function call(path,method='GET',body){
  const res=await request('/v1/'+path,{method,cache:'no-store',credentials:'same-origin',redirect:'error',headers:{'x-notebook':'1','x-csrf':session?.csrf??'','content-type':'application/json'},body:body&&JSON.stringify(body)})
  if(!res.ok)throw Error(String(res.status))
  return res.json()
 }
 async function get(rev){
  const r=await call('records'+(rev?'?rev='+rev:''))
  if(!Number.isSafeInteger(r.rev)||r.rev<0||!Number.isSafeInteger(r.epoch)||r.epoch<1||rev&&r.rev!==Number(rev)||r.uid!==session.uid||r.app!==app||r.rev&&await hash(r.raw)!==r.digest)throw Error('integrity')
  return r
 }
 return {login:invite=>call('login','POST',{invite}),logout:()=>call('logout','POST'),
  async init(){const next=await call('session');if(next.app!==app||session&&session.uid!==next.uid)throw Error('scope');session=next;return session.uid},get,
  async confirmBase({uid,app:target,epoch,rev,digest}){
   if(uid!==session.uid||target!==app)throw Error('scope')
   const ack=await call('records/confirm','POST',{uid,app,epoch,rev,digest})
   if(ack.rev!==rev||ack.digest!==digest)throw Error('integrity')
  },
  async push(base,raw){
   const {uid,epoch,rev}=base
   if(uid!==session.uid||(await preview(raw)).app!==app)throw Error('scope')
   if(base.app!==app)throw Error('scope')
   // Resolve an uncertain response by matching the exact newly committed revision.
   let ack
   try{ack=await call('records','PUT',payload(base,raw))}
   catch(error){
    if(!(error instanceof TypeError||error instanceof SyntaxError||error.message==='503'))throw error
    let stored
    try{stored=await get(rev+1)}catch{throw error}
    if(stored.epoch!==epoch||stored.raw!==raw)throw Error('409')
    return stored
   }
   const saved=await get(rev+1)
   if(saved.raw!==raw||ack.digest!==saved.digest||ack.rev!==saved.rev||saved.epoch!==epoch)throw Error('integrity')
   return saved
  }}
}
const checkpointKey=r=>'sync-base:'+JSON.stringify([r.app,r.uid])
export function remember(storage,r){
 if(!r.uid||!Number.isSafeInteger(r.epoch)||r.epoch<1||!Number.isSafeInteger(r.rev)||r.rev<1||!/^[a-f0-9]{64}$/.test(r.digest))throw Error('integrity')
 const key=checkpointKey(r),value=JSON.stringify([r.epoch,r.rev,r.digest])
 storage.setItem(key,value)
 if(storage.getItem(key)!==value)throw Error('checkpoint')
}
export function direction(storage,r,raw){
 if(r.rev===0)return storage.getItem(checkpointKey(r))===null?'first':'diverged'
 if(raw===r.raw)return 'same'
 return storage.getItem(checkpointKey(r))===JSON.stringify([r.epoch,r.rev,r.digest])?'send':'diverged'
}
export function describe(raw){
 const b=JSON.parse(raw),d=b.study??b.db
 const counts=b.study?Object.values(b.saved).flatMap(v=>Object.values(v.history.days)):Object.values(d.days)
 if(!counts.every(n=>Number.isSafeInteger(n)&&n>=0))throw Error('history')
 return Object.keys(d.cards).length+'枚・回答'+counts.reduce((a,b)=>a+b,0)+'回・メモ'+Object.values(d.cards).filter(x=>x.note).length+'件'
}
export async function applyBackup({app,remote,read,restore,storage=localStorage}){
 if(!remote.uid||!remote.rev||remote.app!==app||remote.digest!==await hash(remote.raw)||(await preview(remote.raw)).app!==app)throw Error('integrity')
 const before=read(),key='sync-safe:'+app+':'+remote.uid+':'+Date.now()+':'+crypto.randomUUID()
 storage.setItem(key,before)
 if(storage.getItem(key)!==before||read()!==before)throw Error('backup')
 let committed=false,failed=false
 await restore(remote.raw,()=>{
  committed=true
  try{remember(storage,remote)}catch{failed=true}
 })
 if(failed)throw Error('checkpoint')
 return committed
}
export function openPanel(options){
 const {app}=options,dlg=document.createElement('dialog')
 dlg.style.cssText='max-width:min(92vw,440px);box-sizing:border-box;border-radius:20px;padding:22px;color:inherit;background:var(--panel,Canvas);border:1px solid #8887'
 document.body.append(dlg)
 const el=(tag,t)=>{const n=document.createElement(tag);n.textContent=t;dlg.append(n);return n}
 el('h2','端末間の同期')
 const status=el('p','接続を確認しています…')
 status.setAttribute('role','status')
 let current,busy=false,owner
 const binding='sync-owner:'+app
 let invalid=false,bound=false
 function invalidate(){
  invalid=true
  current=null
  status.textContent='利用者情報が変わりました。同期画面を閉じて利用者を確認してください。'
 }
 function checkOwner(){
  const id=localStorage.getItem(binding)
  if(invalid||(id!==null&&id!==owner)||(bound&&id===null))throw Error('account')
  if(id!==null)bound=true
 }
 function changed(e){
  if(owner&&(e.key===null||e.key===binding&&e.newValue!==owner))invalidate()
 }
 const read=()=>{checkOwner();return options.read()}
 const api=client(app,async(path,opts)=>{
  if(path.startsWith('/v1/records'))checkOwner()
  const response=await fetch(path,opts)
  if(path.startsWith('/v1/records'))checkOwner()
  return response
 })
 const guarded=(label,fn)=>action(label,async()=>{
  checkOwner()
  if(await api.init()!==owner)throw Error('account')
  checkOwner()
  return fn()
 })
 const action=(label,fn)=>{
  const b=el('button',label);b.style.cssText='display:block;width:100%;margin:10px 0;min-height:44px'
  b.onclick=()=>run(fn);return b
 }
 async function run(fn){
  if(busy)return
  busy=true
  try{await fn()}catch(e){
   if(invalid||['scope','account','403'].includes(e.message)){invalidate();return}
   if(['409','507','401'].includes(e.message))current=null
   status.textContent={'refresh':'共有版を再取得してから操作してください。'}[e.message]||({'429':'操作が集中しています。1分後に再試行してください。','507':'共有履歴の容量上限です。端末に書き出してください。以前の共有版は残っています。再送前に共有版を再取得してください。','checkpoint':'記録の確定後に同期版を保存できませんでした。共有版を再確認してください。','401':'ログインしてください。','409':'別端末で更新されました。再取得して内容を確認してください。','413':'記録が大きすぎます。ファイルで書き出してください。'})[e.message]||'処理を確認できません。再取得してから記録を確認してください。'}
  finally{busy=false}
 }
 async function refresh(){
  current=null
  current=await api.get()
  const raw=read(),mode=direction(localStorage,current,raw)
  if(mode==='send')await api.confirmBase(current)
  checkOwner()
  status.style.whiteSpace='pre-line'
  status.textContent='端末　'+describe(raw)+'\n'+(current.rev?'共有版 '+current.rev+'　'+describe(current.raw)+'\n'+new Date(current.created*1000).toLocaleString('ja-JP'):'共有記録はまだありません。')+
    (current.quota?'\n共有履歴の使用率 '+Math.floor(current.used*100/current.quota)+'%'+(current.used>=current.quota*.8?'　残り容量が少なくなっています。':''):'')+
    capacityText(current,raw)+
    (mode==='diverged'?'\n共有版を取り込むまで送信は保留します。端末の記録は取り込み前に退避します。':mode==='same'?'\n記録は一致しています。':'')
 }
 function signIn(){
  const code=el('input','');code.type='password';code.placeholder='初回のみ招待コード';code.autocomplete='off'
  action('Googleでログイン',async()=>{const r=await api.login(code.value.trim());location.assign(r.url)})
 }
 globalThis.addEventListener?.('storage',changed)
 dlg.onclose=()=>{invalid=true;globalThis.removeEventListener?.('storage',changed);dlg.remove()}
 dlg.showModal()
 run(async()=>{
  try{owner=await api.init();el('small','利用者 '+owner.slice(0,8))}
  catch(e){if(e.message!=='401')throw e;status.textContent='初回は招待コードが必要です。';signIn();return}
  action('ログアウト',async()=>{await api.logout();dlg.close()})
  if(localStorage.getItem(binding)&&localStorage.getItem(binding)!==owner){
   status.textContent='このブラウザには別の利用者の記録があります。別のブラウザプロファイルを使ってください。';return
  }
  const bind=()=>{
   checkOwner()
   const old=localStorage.getItem(binding)
   if(old&&old!==owner)throw Error('account')
   localStorage.setItem(binding,owner)
   bound=true
   checkOwner()
  }
  el('p','手動同期です。学習記録、メモ、追加教材、中断記録をまとめて扱います。')
  guarded('共有版を再取得',refresh)
  guarded('端末の記録を書き出す',()=>{
   const a=document.createElement('a')
   a.href=URL.createObjectURL(new Blob([read()],{type:'application/json'}));a.download=app+'-local.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)
  })
  guarded('この端末の記録を送る',async()=>{
   if(!current)throw Error('refresh')
   const raw=read()
   const mode=direction(localStorage,current,raw)
   if(mode==='diverged'){status.textContent='送信を停止しました。端末の記録を書き出し、共有版と比較してください。';return}
   if(mode==='same'){bind();remember(localStorage,current);await api.confirmBase(current);status.textContent='共有版とこの端末の記録は一致しています。';return}
   if(capacity(current,raw).error){
    status.textContent=capacityText(current,raw)+'\n送信していません。端末の記録を書き出してください。容量を再確認するには共有版を再取得してください。'
    return
   }
   if(!confirm('この端末の記録を新しい共有版として保存しますか？ 以前の版も残ります。'))return
   bind()
   if(raw!==read())throw Error('changed')
   if(mode==='send')await api.confirmBase(current)
   if(read()!==raw||direction(localStorage,current,raw)!==mode)throw Error('changed')
   const saved=await api.push(current,raw)
   checkOwner()
   try{remember(localStorage,saved)}catch{throw Error('checkpoint')}
   await api.confirmBase(saved)
   await refresh()
  })
  guarded('共有版を取り込む',async()=>{
   if(!current?.rev)return
   const next=await api.get()
   if(next.epoch!==current.epoch||next.rev!==current.rev||next.digest!==current.digest)throw Error('409')
   if(!confirm('端末の記録を退避して共有版を読み込みますか？ 自動合算は行いません。'))return
   bind()
   const ok=await applyBackup({...options,read,remote:next})
   if(ok)await api.confirmBase(next)
   status.textContent=ok?'共有版 '+next.rev+' を取り込みました。':'取り込みは確定していません。'
  })
  guarded('以前の共有版を書き出す',async()=>{
   const n=prompt('保存する版番号',String(current?.rev||1));if(!n||!/^[1-9]\d*$/.test(n))return
   const r=await api.get(n),a=document.createElement('a')
   checkOwner()
   a.href=URL.createObjectURL(new Blob([r.raw],{type:'application/json'}));a.download=app+'-'+n+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)
  })
  guarded('取り込み前の退避を書き出す',async()=>{
   if(localStorage.getItem(binding)!==owner)throw Error('account')
   const keys=Object.keys(localStorage).filter(k=>k.startsWith('sync-safe:'+app+':'+owner+':')).sort()
   if(!keys.length){status.textContent='退避はまだありません。';return}
   const i=Number(prompt('退避を選択（1〜'+keys.length+'）',String(keys.length)))-1
   if(!Number.isInteger(i)||!keys[i])return
   const a=document.createElement('a')
   a.href=URL.createObjectURL(new Blob([localStorage.getItem(keys[i])],{type:'application/json'}))
   a.download=app+'-archive-'+(i+1)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)
  })
  await refresh()
 })
 action('閉じる',()=>dlg.close())
}
