import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
export function hook(english){
 const read=english?
 'if(nnLocked||progressWriteLocked||!mayWrite())throw Error("locked");const books=libraryProgress();return [db,sumProgress(books.map(b=>b.senses)),books,todayKey()]':
 'if(locked||!mayWrite())throw Error("locked");return [db,senseProgress(cards),[],NN.iso(day())]'
 return `window.connectDevelopmentReport=async ({uid,csrf})=>{
 const {connect}=await import('./prototype/cloud-sync/connect.mjs')
 return connect({app:'${english?'english':'kobun'}',PG,uid,csrf,read:()=>{${read}}})
 };\n`
}
export function build(html){
 const marker='function pgCapture('
 if(html.split(marker).length!==2||html.includes('connectDevelopmentReport'))throw Error('unexpected app')
 const en=html.includes('bootEnglish()')
 const signature=en?'async function restoreStudy(e){':'async function restore(b){'
 const committed=en?'try{history.replaceState(null,"");location.reload()}':'savedRevisionRaw=restoredRaw;db=nextDb;q=null;clock=0;locked=false;unsavedAfterLock=false;'
 if(html.split(signature).length!==2||html.split(committed).length!==2)throw Error('restore boundary')
 const afterCommit=`if(typeof onSyncCommit==='function')onSyncCommit();else{try{const app='${en?'english':'kobun'}',uid=localStorage.getItem('sync-owner:'+app);if(uid)localStorage.removeItem('sync-base:'+JSON.stringify([app,uid]))}catch{alert('同期版を初期化できませんでした。送信前に共有版を確認してください。')}}`
 html=html.replace(signature,signature.replace('){',',onSyncCommit){')).replace(committed,en?afterCommit+committed:committed+afterCommit)
 const button='<button class="wide" type="button" onclick="openNotebookSync()">端末間の同期</button>'
 const at=en?'<button id="backup"':'<h3>学習記録</h3>'
 if(!html.includes(at))throw Error('settings')
 return html.replace(at,button+at).replace(marker,hook(en)+panel(en)+marker).replaceAll("navigator.serviceWorker.register('./sw.js', {scope:'./'})","Promise.resolve()")
}
if(process.argv[1]===new URL(import.meta.url).pathname){
 const root=resolve(process.argv[2]??'../..')
 writeFileSync(resolve(root,'sync-development.html'),build(readFileSync(resolve(root,'index.html'),'utf8')),{flag:'wx'})
}

function panel(english){
 const read=english?`if(!mayWrite()||nnLocked||progressWriteLocked||!checkReviewJournal())throw Error('locked')
 const saved={}
 for(const b of books)saved[b.file]={marks:readProgress(b),history:readHistory(b)}
 if(nnLocked||progressWriteLocked||corruptSavedRaw.size||roundSessionOnly||sessionStudyRecovery||resume&&!validSessionData(resume))throw Error('unsafe')
 return JSON.stringify({format:'English-Notebook/2',study:db,saved,extras,round:resume,settings:{mode:format}})`:
 `if(locked||!mayWrite()||!validBackup(db)||db.round&&!validRound(db.round))throw Error('locked')
 return JSON.stringify({app:key,db})`
 return `window.openNotebookSync=async()=>{
 const {openPanel}=await import('./prototype/cloud-sync/transfer.mjs')
 openPanel({app:'${english?'english':'kobun'}',read:()=>{${read}},restore:(raw,onCommit)=>{
 const input={files:[new File([raw],'records.json')],value:''}
 return ${english?'restoreStudy({target:input},onCommit)':'restore(input,onCommit)'}
 }})
 };\n`
}
