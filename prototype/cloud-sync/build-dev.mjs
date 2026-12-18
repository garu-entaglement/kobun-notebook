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
 return html.replace(marker,hook(html.includes('bootEnglish()'))+marker)
}
if(process.argv[1]===new URL(import.meta.url).pathname){
 const root=resolve(process.argv[2]??'../..')
 writeFileSync(resolve(root,'sync-development.html'),build(readFileSync(resolve(root,'index.html'),'utf8')),{flag:'wx'})
}
