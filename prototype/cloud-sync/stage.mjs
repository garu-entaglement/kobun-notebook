// Build an isolated directory without credentials, tests or production deployment hooks.
import {mkdirSync,readFileSync,readdirSync,copyFileSync,writeFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from './build-dev.mjs'
const here=fileURLToPath(new URL('.',import.meta.url))
const root=resolve(process.argv[2]??join(here,'../..'))
const dest=resolve(process.argv[3]??join(root,'sync-stage'))
const html=readFileSync(join(root,'index.html'),'utf8')
const app=html.includes('bootEnglish()')?'english':'kobun'
const page=build(html).replace(/<link[^>]*rel="manifest"[^>]*>/gi,'')
if(page.includes('serviceWorker.register('))throw Error('service worker enabled')
mkdirSync(dest)
const assets=join(dest,'public'),modules=join(assets,'prototype/cloud-sync')
mkdirSync(modules,{recursive:true})
writeFileSync(join(assets,'sync-development.html'),page)
for(const f of readdirSync(root))if(/^[\w-]+\.(tsv|png)$/.test(f))copyFileSync(join(root,f),join(assets,f))
for(const f of ['common.mjs','transfer.mjs','connect.mjs'])copyFileSync(join(here,f),join(modules,f))
const report=readFileSync(join(here,'reports.mjs'),'utf8').split('export async function reportAPI')[0].replace("import {authContext} from './session.mjs'",'')
if(!report.includes('export function render(')||report.includes('authContext'))throw Error('report boundary')
writeFileSync(join(modules,'reports.mjs'),report)
for(const f of ['worker.mjs','common.mjs','reports.mjs','session.mjs','oidc.mjs','schema.sql','invite.mjs'])copyFileSync(join(here,f),join(dest,f))
writeFileSync(join(dest,'wrangler.example.json'),JSON.stringify({
 name:'notebook-'+app+'-staging',main:'worker.mjs',compatibility_date:'2025-12-01',
 assets:{directory:'./public',run_worker_first:['/v1/*']},
 vars:{APP:app,ORIGIN:'https://replace.invalid',CLIENT_ID:'REPLACE'},
 d1_databases:[{binding:'DB',database_name:'notebook-staging',database_id:'REPLACE'}]
},null,2))
