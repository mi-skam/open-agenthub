import {chromium} from 'playwright'
import c from '@sparticuz/chromium'
const browser=await chromium.launch({args:['--no-sandbox','--disable-gpu'],executablePath:await c.executablePath()})
for(const width of [1440,390]) {
 const page=await browser.newPage({viewport:{width,height:width===390?844:900},hasTouch:width===390})
 for(const theme of ['dark','light']) for(const view of ['New','Edit','Admin','Personal']) for(const stage of ['before','after']){
  await page.goto('http://'+(stage==='before'?'[::1]:5768':'127.0.0.1:5173')+'/preview767.html?theme='+theme+'&view='+view)
  await page.waitForTimeout(500)
  if(['New','Edit'].includes(view)) await page.locator('[data-advanced]').evaluate(el=>el.scrollIntoView({block:'center'}))
  if(stage==='after'){
    const control=page.locator('.trailer')
    const box=await control.boundingBox({timeout:2000})
    if(!box||box.height<(width===390?44:24)||box.y+box.height>844)throw Error(JSON.stringify(box))
    await control.locator('input').focus()
    console.log(view,width,theme,box.height,await page.evaluate(()=>document.documentElement.scrollWidth))
  }
  await page.screenshot({path:'shots/'+[view,width,theme,stage].join('-')+'.png'})
 }
 await page.close()
}
await browser.close()
