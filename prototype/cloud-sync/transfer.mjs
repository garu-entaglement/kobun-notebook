import {hash,preview} from './common.mjs'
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
  async push(base,raw){
   const {uid,epoch,rev}=base
   if(uid!==session.uid||(await preview(raw)).app!==app)throw Error('scope')
   if(base.app!==app)throw Error('scope')
   // Resolve an uncertain response by matching the exact newly committed revision.
   let ack
   try{ack=await call('records','PUT',{uid,app,epoch,rev,raw})}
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
export async function applyBackup({app,remote,read,restore,storage=localStorage}){
 if(!remote.uid||!remote.rev||remote.app!==app||remote.digest!==await hash(remote.raw)||(await preview(remote.raw)).app!==app)throw Error('integrity')
 const before=read(),key='sync-safe:'+app+':'+remote.uid+':'+Date.now()+':'+crypto.randomUUID()
 storage.setItem(key,before)
 if(storage.getItem(key)!==before||read()!==before)throw Error('backup')
 return restore(remote.raw)
}
export function openPanel(options){
 const {app,read}=options,api=client(app),dlg=document.createElement('dialog')
 dlg.style.cssText='max-width:min(92vw,440px);box-sizing:border-box;border-radius:20px;padding:22px;color:inherit;background:var(--panel,Canvas);border:1px solid #8887'
 document.body.append(dlg)
 const el=(tag,t)=>{const n=document.createElement(tag);n.textContent=t;dlg.append(n);return n}
 el('h2','端末間の同期')
 const status=el('p','接続を確認しています…')
 status.setAttribute('role','status')
 let current,busy=false,owner
 const binding='sync-owner:'+app
 const action=(label,fn)=>{
  const b=el('button',label);b.style.cssText='display:block;width:100%;margin:10px 0;min-height:44px'
  b.onclick=()=>run(fn);return b
 }
 async function run(fn){
  if(busy)return
  busy=true
  try{await fn()}catch(e){status.textContent=({'401':'ログインしてください。','409':'別端末で更新されました。再取得して内容を確認してください。','413':'記録が大きすぎます。ファイルで書き出してください。'})[e.message]||'処理を確認できません。再取得してから記録を確認してください。'}
  finally{busy=false}
 }
 async function refresh(){
  current=await api.get()
  status.textContent=current.rev?'共有版 '+current.rev+' ・ '+new Date(current.created*1000).toLocaleString('ja-JP')+' ・ '+(await preview(current.raw)).count+'枚':'共有記録はまだありません。'
 }
 function signIn(){
  const code=el('input','');code.type='password';code.placeholder='初回のみ招待コード';code.autocomplete='off'
  action('Googleでログイン',async()=>{const r=await api.login(code.value.trim());location.assign(r.url)})
 }
 dlg.onclose=()=>dlg.remove();dlg.showModal()
 run(async()=>{
  try{owner=await api.init();el('small','利用者 '+owner.slice(0,8))}
  catch(e){if(e.message!=='401')throw e;status.textContent='初回は招待コードが必要です。';signIn();return}
  action('ログアウト',async()=>{await api.logout();dlg.close()})
  if(localStorage.getItem(binding)&&localStorage.getItem(binding)!==owner){
   status.textContent='このブラウザには別の利用者の記録があります。別のブラウザプロファイルを使ってください。';return
  }
  const bind=()=>{
   const old=localStorage.getItem(binding)
   if(old&&old!==owner)throw Error('account')
   localStorage.setItem(binding,owner)
  }
  el('p','手動同期です。学習記録、メモ、追加教材、中断記録をまとめて扱います。')
  action('共有版を再取得',refresh)
  action('この端末の記録を送る',async()=>{
   if(!current)throw Error('refresh')
   const raw=read()
   if(current.rev&&current.raw===raw){status.textContent='共有版とこの端末の記録は一致しています。';return}
   if(!confirm('この端末の記録を新しい共有版として保存しますか？ 以前の版も残ります。'))return
   bind()
   if(raw!==read())throw Error('changed')
   await api.push(current,raw);await refresh()
  })
  action('共有版を取り込む',async()=>{
   if(!current?.rev)return
   const next=await api.get()
   if(next.epoch!==current.epoch||next.rev!==current.rev||next.digest!==current.digest)throw Error('409')
   if(!confirm('端末の記録を退避して共有版を読み込みますか？ 自動合算は行いません。'))return
   bind()
   await applyBackup({...options,remote:next})
  })
  action('以前の共有版を書き出す',async()=>{
   const n=prompt('保存する版番号',String(current?.rev||1));if(!n||!/^[1-9]\d*$/.test(n))return
   const r=await api.get(n),a=document.createElement('a')
   a.href=URL.createObjectURL(new Blob([r.raw],{type:'application/json'}));a.download=app+'-'+n+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)
  })
  action('取り込み前の退避を書き出す',async()=>{
   if(await api.init()!==owner||localStorage.getItem(binding)!==owner)throw Error('account')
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
