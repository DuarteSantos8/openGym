import { test, expect, seedOnNextLoad } from './fixtures.mjs'
import AxeBuilder from '@axe-core/playwright'

test('Forge navigation stays usable with motion disabled', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'})
  await seedOnNextLoad(page, () => {
    localStorage.setItem('gym_guest','1')
    localStorage.setItem('gym_tour_v1', JSON.stringify({done:1}))
    localStorage.setItem('gym_state_v1',JSON.stringify({lang:'en',langAuto:false,theme:'dark'}))
  })
  await page.goto('/#/home')
  await page.locator('[data-forge-entry]').click()
  const root = page.locator('.iv-forge')
  await expect(root).toBeVisible()
  await expect(root.locator('video')).toHaveCount(0)
  for (const [width,height] of [[320,568],[390,844],[430,932],[844,390],[768,1024],[1440,900]]) {
    await page.setViewportSize({width,height})
    await root.getByRole('button',{name:'Rep Buddy'}).click()
    await expect(root.locator('h1')).toHaveText('Rep Buddy')
    await expect(root.locator('.iv-forge-start')).toHaveAttribute('data-destination','/tools?repbuddy=1')
    if (process.env.FORGE_PROOF) await page.screenshot({path:test.info().outputPath('forge-'+width+'.png')})
    expect(await root.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  }
  const scan = await new AxeBuilder({page}).include('.iv-forge').analyze()
  expect(scan.violations.map(v=>v.id)).toEqual([])
  await root.getByRole('button',{name:'Gym floor'}).click()
  await root.locator('.iv-forge-map').getByRole('button',{name:'Strength'}).click()
  await root.locator('[data-destination="/library"]').click()
  await expect(page).toHaveURL(/#\/library/)
})

test('public tour keeps its entry when media fails',async({page})=>{
  await page.route('**/*.mp4',r=>r.abort())
  await page.goto('/forge/index.html')
  await expect(page.getByRole('link',{name:'Open IronVane'})).toBeVisible()
  await page.getByRole('link',{name:'Open IronVane'}).click()
  await expect(page).toHaveURL(/#\/home/)
})

test('cinematic tour scrubs both directions and honors reduced motion', async ({page,browserName})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  const video=page.locator('video')
  if(browserName==='chromium' && await page.evaluate(()=>!!document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"'))){
    await expect.poll(()=>video.evaluate(el=>el.readyState)).toBeGreaterThan(0)
    await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight))
    await expect.poll(()=>video.evaluate(el=>el.currentTime)).toBeGreaterThan(3)
    await page.evaluate(()=>window.scrollTo(0,0))
    await expect.poll(()=>video.evaluate(el=>el.currentTime)).toBeLessThan(.2)
  }
  await page.emulateMedia({reducedMotion:'reduce'})
  await expect(video).toHaveCount(0)
  await expect(page.getByRole('link',{name:'Open IronVane'})).toBeVisible()
})

test('Forge workout picker and Rep Buddy launch', async({page})=>{
  await seedOnNextLoad(page,()=>{
    localStorage.setItem('gym_guest','1')
    localStorage.setItem('gym_tour_v1',JSON.stringify({done:1}))
    localStorage.setItem('gym_state_v1',JSON.stringify({lang:'en',langAuto:false,theme:'dark'}))
  })
  await page.goto('/#/forge')
  const root=page.locator('.iv-forge')
  await expect(root).toBeVisible()
  await root.locator('.iv-forge-start').click()
  await expect(page.getByRole('dialog').first()).toBeVisible()
  await page.reload()
  await root.getByRole('button',{name:'Rep Buddy'}).click()
  await root.locator('[data-destination*="repbuddy"]').click()
  await expect(page).toHaveURL(/tools\?repbuddy=1/)
})

test('motion preference persists, rotation keeps selection and no camera opens',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await seedOnNextLoad(page,()=>{
    localStorage.setItem('gym_guest','1')
    localStorage.setItem('gym_tour_v1',JSON.stringify({done:1}))
    localStorage.setItem('gym_state_v1',JSON.stringify({lang:'en',langAuto:false,theme:'dark'}))
  })
  await page.addInitScript(()=>{
    window.forgeRequests=0
    if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=async()=>{window.forgeRequests++;throw Error('Camera denied')}
  })
  await page.goto('/#/forge')
  const root=page.locator('.iv-forge')
  await root.getByRole('button',{name:/Motion/}).click()
  await root.getByRole('button',{name:'Rep Buddy'}).click()
  await page.setViewportSize({width:844,height:390})
  await expect(root.locator('h1')).toHaveText('Rep Buddy')
  await expect(root.locator('video')).toHaveCount(0)
  expect(await page.evaluate(()=>window.forgeRequests)).toBe(0)
  await page.reload()
  await expect(root.locator('h1')).toHaveText('Rep Buddy')
  await expect(root.locator('video')).toHaveCount(0)
  await root.getByRole('button',{name:'Progress',exact:true}).click()
  await expect(root.locator('[data-destination="/stats"]')).toBeVisible()
  await root.getByRole('button',{name:'Recovery'}).click()
  await expect(root.locator('[data-destination="/muscles"]')).toBeVisible()
  await root.locator('.iv-forge-tour').click()
  await expect(page).toHaveURL(/forge\/index\.html/)
  await expect(page.locator('video')).toHaveCount(0)
})
