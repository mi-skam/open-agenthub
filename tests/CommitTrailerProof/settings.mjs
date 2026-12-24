import {chromium} from 'playwright'
import c from '@sparticuz/chromium'
const browser=await chromium.launch({args:['--no-sandbox','--disable-gpu'],executablePath:await c.executablePath()})
for(const width of [1440,390]) {
 const page=await browser.newPage({viewport:{width,height:width===390?844:900},hasTouch:width===390})
 page.setDefaultTimeout(4500)
 page.on('pageerror',e=>console.log(e.message))
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url()).pathname
  const fixtures={'/api/config':{authMode:'insecureDev'},'/api/admin/access':{isAdmin:true},'/api/session-defaults':{autoApprove:true,chartDefault:true},'/api/session-defaults/trailer':{instance:true,personal:true,enterprise:false}}
  return route.fulfill({json:fixtures[url]||[]})
 })
 for(const theme of ['dark','light']) for(const view of ['Admin','Personal','New','Edit']){
  await page.addInitScript(t=>localStorage.setItem('agenthub.theme',t),theme)
  const settings=['Admin','Personal'].includes(view)
  await page.goto('http://127.0.0.1:5173/'+(settings?'settings/session-defaults':'preview767.html?theme='+theme+'&view='+view))
  if(view==='Personal') await page.locator('[data-settings-tab=interface]').click()
  await page.waitForTimeout(600)
  const control=page.locator('.trailer')
  await control.evaluate(el=>el.scrollIntoView({block:'center'}))
  await control.locator('input').focus()
  const box=await control.boundingBox()
  console.log(view,width,theme,box,await page.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.dataset.theme]))
  await page.screenshot({path:'shots/'+[view,width,theme,'v2'].join('-')+'.png'})
 }
 await page.close()
}
await browser.close()
