import {chromium} from 'playwright'
import c from '@sparticuz/chromium'
const browser=await chromium.launch({args:['--no-sandbox','--disable-gpu'],executablePath:await c.executablePath()})
for(const edition of ['community','enterprise','off']) for(const width of [1440,390]) {
 const page=await browser.newPage({viewport:{width,height:width===390?844:900},hasTouch:width===390})
 page.setDefaultTimeout(4500)
 page.on('pageerror',e=>console.log(e.message))
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url()).pathname
  const fixtures={'/api/config':{authMode:'insecureDev'},'/api/admin/access':{isAdmin:true},'/api/session-defaults':{autoApprove:true,chartDefault:true},'/api/session-defaults/trailer':{instance:edition!=='off',personal:true,enterprise:edition!=='community'}}
  return route.fulfill({json:fixtures[url]||[]})
 })
 for(const theme of ['dark','light']) for(const view of ['Admin','Personal','New','Edit']){
  await page.addInitScript(t=>localStorage.setItem('agenthub.theme',t),theme)
  const settings=['Admin','Personal'].includes(view)
  await page.goto('http://127.0.0.1:5767/'+(settings?'settings/session-defaults':'preview767.html?theme='+theme+'&view='+view+(edition==='community'?'':'&edition='+edition)))
  if(view==='Personal') await page.locator('[data-settings-tab=interface]').click()
  await page.waitForTimeout(600)
  const control=page.locator('.trailer')
  await control.evaluate(el=>el.scrollIntoView({block:'center'}))
  const input=control.locator('input')
  const locked=edition!=='community' && view!=='Admin'
  if(await input.isDisabled()!==locked || await input.isChecked()!==(edition!=='off')) throw Error('policy mismatch')
  if(locked && !(await control.innerText()).includes('Set by your administrator')) throw Error('missing hint')
  await input.focus()
  await page.evaluate(()=>document.fonts.ready)
  const cd=await page.context().newCDPSession(page)
  await cd.send('DOM.enable')
  await cd.send('CSS.enable')
  const {root}=await cd.send('DOM.getDocument')
  const {nodeId}=await cd.send('DOM.querySelector',{nodeId:root.nodeId,selector:'.trailer code'})
  const {fonts}=await cd.send('CSS.getPlatformFontsForNode',{nodeId})
  if(!fonts.some(f=>f.familyName==='JetBrains Mono')) throw Error('missing app font')
  await cd.detach()
  const box=await control.boundingBox()
  if(box.height<(width===390?44:24)) throw Error('target too small')
  console.log(edition,view,width,theme,box,await page.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.dataset.theme]))
  await page.screenshot({path:'shots/'+[view,width,theme,edition,'final'].join('-')+'.png'})
 }
 await page.close()
}
await browser.close()
