// Run with Playwright and Chromium. All requests are intercepted locally.
const {chromium}=require('playwright')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
async function main(){
 const root=path.resolve(process.argv[2]||'../..')
 const html=(await import('./build-dev.mjs')).build(fs.readFileSync(path.join(root,'index.html'),'utf8'))
 const app=html.includes('bootEnglish()')?'english':'kobun'
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM})
 try{
 for(const width of [320,1280]){
  const page=await browser.newPage({viewport:{width,height:640},serviceWorkers:'block'})
  page.setDefaultTimeout(4500)
  let quota=1,puts=0
  const origin='https://test.invalid'
  await page.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url()),p=url.pathname
   if(url.origin!==origin)return route.abort()
   if(req.method()==='PUT'){puts++;return route.fulfill({status:507,json:{}})}
   if(p==='/v1/session')return route.fulfill({json:{app,uid:'fixture',csrf:'test'}})
   if(p==='/v1/records')return route.fulfill({json:{app,uid:'fixture',epoch:1,rev:0,quota,used:0}})
   if(p==='/')return route.fulfill({contentType:'text/html',body:html})
   const module=p.startsWith('/prototype/cloud-sync/')
   const file=path.join(module?__dirname:root,path.basename(p))
   if(!fs.existsSync(file))return route.fulfill({status:404})
   return route.fulfill({path:file,...(/\.m?js$/.test(p)?{contentType:'text/javascript'}:{})})
  })
  await page.goto(origin)
  await page.evaluate(()=>window.openNotebookSync())
  const dlg=page.locator('dialog[open]'),status=dlg.locator('[role=status]')
  const click=name=>dlg.getByRole('button',{name,exact:true}).click()
  const wait=text=>status.filter({hasText:text}).waitFor()
  await wait('空き容量が足りません')
  assert.ok(await dlg.evaluate(d=>d.scrollWidth<=d.clientWidth&&d.getBoundingClientRect().width<=innerWidth))
  await click('この端末の記録を送る')
  await wait('送信していません')
  assert.equal(puts,0)
  assert.equal(await page.evaluate(a=>localStorage.getItem('sync-owner:'+a),app),null)
  async function download(){
   const [file]=await Promise.all([page.waitForEvent('download'),click('端末の記録を書き出す')])
   const raw=fs.readFileSync(await file.path(),'utf8')
   assert.equal((await (await import('./common.mjs')).preview(raw)).app,app)
   return raw
  }
  const before=await download()
  quota=67108864
  await click('共有版を再取得')
  await wait('回保存できます')
  page.once('dialog',d=>d.accept())
  await click('この端末の記録を送る')
  await wait('共有履歴の容量上限')
  assert.equal(puts,1)
  assert.equal(await download(),before)
  await click('閉じる')
  await dlg.waitFor({state:'detached'})
  console.log(app,width,'OK',Buffer.byteLength(before))
  await page.close()
 }
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
