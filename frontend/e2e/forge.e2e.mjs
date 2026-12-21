import { test, expect, seedOnNextLoad } from './fixtures.mjs'
import AxeBuilder from '@axe-core/playwright'

// The flight needs the film. A browser without the codec cannot play it, and the flight never
// engages there: the reader gets the ordinary page, with its stills and its links. The journeys
// below run on every browser that can play the film, and the ones that cannot assert the page
// they really get instead of standing down.
const canFly = page => page.evaluate(()=>!!document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"'))
// The page a reader without the codec gets: the ordinary one, with its sections and its links.
const ordinaryPage = async (page, extra) => {
  await expect.poll(()=>page.evaluate(()=>document.body.classList.contains('flight'))).toBe(false)
  await expect(page.locator('video')).toHaveCount(0)
  await expect(page.locator('section[inert]')).toHaveCount(0)
  await expect(page.locator('section a[inert]')).toHaveCount(0)
  await expect(page.getByRole('link',{name:'Open IronVane'})).toBeVisible()
  await expect(page.getByRole('link',{name:'Enter Forge'})).toBeVisible()
  if(extra) await extra()
}
// Whether the film follows the reader. A browser can have the codec and still leave the media
// request pending: the headless WebKit on a loaded machine does that now and then, and the
// film never plays. The wait gives up and says no, and the journey asserts what the flight
// does about it.
const filmFollows = async (page, read, timeout=8000) => {
  const until = Date.now()+timeout
  while(Date.now()<until){
    if(await read()) return true
    await page.waitForTimeout(100)
  }
  return false
}
// The flight's own answer to a film that is not going anywhere: it stops, and it says so.
const stalled = page => expect(page.locator('.flight-status')).toBeVisible()

// The Forge is a module (lib/modules.js), off by default: the tests that want it ask for it in
// the seeded state, and one journey proves that with it off there is no entry and no route.

test('Forge navigation stays usable with motion disabled', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'})
  await seedOnNextLoad(page, () => {
    localStorage.setItem('gym_guest','1')
    localStorage.setItem('gym_tour_v1', JSON.stringify({done:1}))
    localStorage.setItem('gym_state_v1',JSON.stringify({lang:'en',langAuto:false,theme:'dark',modules:{forge:true}}))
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
    // The action is on screen and inside the stage: the stage clips its overflow, so the
    // root's scrollWidth cannot see what runs past it. Measure the stage itself.
    const start = root.locator('.iv-forge-start')
    await expect(start).toBeVisible()
    await expect(start).toHaveAttribute('data-destination','/tools?repbuddy=1')
    const stage = root.locator('.iv-forge-stage')
    const box = await stage.evaluate(el => {
      const s = el.getBoundingClientRect()
      const b = el.querySelector('.iv-forge-start')?.getBoundingClientRect()
      return {
        scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
        left: s.left, right: s.right,
        btn: b ? { left: b.left, right: b.right, width: b.width, height: b.height } : null,
        innerWidth: window.innerWidth,
      }
    })
    // Nothing is clipped by the stage …
    expect(box.scrollWidth, `stage content is clipped at ${width}px`).toBeLessThanOrEqual(box.clientWidth + 1)
    // … the stage is inside the viewport …
    expect(box.left).toBeGreaterThanOrEqual(-1)
    expect(box.right).toBeLessThanOrEqual(box.innerWidth + 1)
    // … and the action is a real, visible button inside it.
    expect(box.btn).not.toBeNull()
    expect(box.btn.width).toBeGreaterThan(0)
    expect(box.btn.height).toBeGreaterThanOrEqual(44)
    expect(box.btn.left).toBeGreaterThanOrEqual(box.left - 1)
    expect(box.btn.right).toBeLessThanOrEqual(box.right + 1)
    // The station nav is inside the root, at every tested width.
    for (const b of await root.locator('nav button').all()) {
      const r = await b.boundingBox()
      expect(r).not.toBeNull()
      expect(r.x).toBeGreaterThanOrEqual(-1)
      expect(r.x + r.width).toBeLessThanOrEqual(width + 1)
    }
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

test('the Forge follows its module: off, there is no entry and the route is Home', async ({page}) => {
  await seedOnNextLoad(page, () => {
    localStorage.setItem('gym_guest','1')
    localStorage.setItem('gym_tour_v1', JSON.stringify({done:1}))
    localStorage.setItem('gym_state_v1',JSON.stringify({lang:'en',langAuto:false,theme:'dark',modules:{forge:false}}))
  })
  await page.goto('/#/home')
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
  await expect(page.locator('[data-forge-entry]')).toHaveCount(0)
  await page.goto('/#/forge')
  await expect(page).toHaveURL(/#\/home/)
  await expect(page.locator('.iv-forge')).toHaveCount(0)
})

test('public tour keeps its entry when media fails',async({page})=>{
  await page.route('**/*.mp4',r=>r.abort())
  await page.goto('/forge/index.html')
  await expect(page.getByRole('link',{name:'Open IronVane'})).toBeVisible()
  await page.getByRole('link',{name:'Open IronVane'}).click()
  await expect(page).toHaveURL(/#\/home/)
})

test('the public tour opens the Forge for a profile that has not enabled it', async ({page}) => {
  await seedOnNextLoad(page, () => {
    localStorage.setItem('gym_guest','1')
    localStorage.setItem('gym_tour_v1', JSON.stringify({done:1}))
    // No modules: the Forge is off by default and this profile never chose it.
    localStorage.setItem('gym_state_v1',JSON.stringify({lang:'en',langAuto:false,theme:'dark'}))
  })
  await page.goto('/forge/index.html')
  // The tour is a flight: the last section, and the link in it, are on screen at the end of
  // the scroll.
  await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight))
  await page.getByRole('link',{name:'Enter Forge'}).click()
  // The tour's last link turns the module on and opens the explorer: it does not fall through
  // to Home the way a bare /forge does for a profile without the module.
  await expect(page).toHaveURL(/#\/forge/)
  await expect(page.locator('.iv-forge')).toBeVisible()
})

test('cinematic tour scrubs both directions and honors reduced motion', async ({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  const video=page.locator('video')
  // The film is scrubbed in both directions on every browser that can play it.
  if(await canFly(page)){
    await expect.poll(()=>video.evaluate(el=>el.readyState)).toBeGreaterThan(0)
    await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight))
    // The film follows the scroll, or the browser left the request pending: the flight stops
    // and says so.
    if(await filmFollows(page,()=>video.evaluate(el=>el.currentTime>3))){
      await page.evaluate(()=>window.scrollTo(0,0))
      await expect.poll(()=>video.evaluate(el=>el.currentTime)).toBeLessThan(.2)
    }else await stalled(page)
  }
  await page.emulateMedia({reducedMotion:'reduce'})
  await expect(video).toHaveCount(0)
  await expect(page.getByRole('link',{name:'Open IronVane'})).toBeVisible()
})

test('Forge workout picker and Rep Buddy launch', async({page})=>{
  await seedOnNextLoad(page,()=>{
    localStorage.setItem('gym_guest','1')
    localStorage.setItem('gym_tour_v1',JSON.stringify({done:1}))
    localStorage.setItem('gym_state_v1',JSON.stringify({lang:'en',langAuto:false,theme:'dark',modules:{forge:true}}))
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
    localStorage.setItem('gym_state_v1',JSON.stringify({lang:'en',langAuto:false,theme:'dark',modules:{forge:true}}))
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

test('guided flight pauses, reverses and restores ordinary sections',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  // Without the codec there is no flight: the reader gets the ordinary page and its links.
  if(!await canFly(page)) return ordinaryPage(page)
  await page.getByRole('button',{name:'Play tour'}).click()
  const video=page.locator('video')
  // The film plays, or the browser leaves the request pending and the flight stops with a
  // word about it: the reader is not left with a frozen page either way.
  if(!await filmFollows(page,()=>video.evaluate(v=>v.currentTime>.6))) return stalled(page)
  await expect.poll(()=>video.evaluate(v=>v.currentTime)).toBeGreaterThan(.6)
  await page.getByRole('button',{name:'Pause'}).click()
  await expect.poll(()=>video.evaluate(v=>v.paused)).toBe(true)
  await page.evaluate(()=>scrollTo(0,0))
  await expect.poll(()=>video.evaluate(v=>v.currentTime)).toBeLessThan(.1)
  await page.emulateMedia({reducedMotion:'reduce'})
  await expect(page.locator('section a')).toHaveCount(4)
  await expect(page.locator('section[inert]')).toHaveCount(0)
})

// The position of the flight, read off the timeline the script publishes.
const flightPosition = page => page.evaluate(()=>Number(getComputedStyle(document.body).getPropertyValue('--travel'))*9.8)
// The scroll that lands on a scene of the timeline.
const toScene = (page,stop) => page.evaluate(stop=>{
  const range=document.documentElement.scrollHeight-innerHeight
  scrollTo(0,range*stop/9.8)
},stop)

test('a link that cannot be seen is not clickable',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  // Without the codec there is no flight, and no link is hidden: every one of them is out.
  if(!await canFly(page)) return ordinaryPage(page,async()=>{
    for(const link of await page.locator('section a').all())
      expect(await link.evaluate(el=>Number(getComputedStyle(el).opacity))).toBe(1)
  })
  await expect.poll(()=>page.evaluate(()=>document.body.classList.contains('flight'))).toBe(true)
  // The middle of a section's entrance: the section is opaque enough to be interactive, but its
  // link has not come out of the fade yet.
  await toScene(page,4.05)
  await expect.poll(()=>flightPosition(page)).toBeCloseTo(4.05,2)
  const state=await page.evaluate(()=>{
    const section=document.querySelectorAll('section')[1]
    const link=section.querySelector('a')
    return {
      shown:Number(getComputedStyle(section).opacity),
      link:Number(getComputedStyle(link).opacity),
      sectionInert:section.hasAttribute('inert'),
      linkInert:link.hasAttribute('inert'),
    }
  })
  expect(state.shown).toBeGreaterThan(.35)
  expect(state.shown).toBeLessThan(.5)
  expect(state.link).toBe(0)
  expect(state.sectionInert).toBe(false)
  // The invisible link is not a target: the reader cannot see where the click would go.
  expect(state.linkInert).toBe(true)
})

test('the flight answers the hash and the arrow keys',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html#strength')
  // Without the codec the hash names a scene the flight does not have: the ordinary page stays
  // the ordinary page.
  if(!await canFly(page)) return ordinaryPage(page)
  await expect.poll(()=>page.evaluate(()=>document.body.classList.contains('flight'))).toBe(true)
  // The hash names a scene, and the scene is where the flight lands: the document position of
  // the section the fragment points at is nothing in the cinematic layout.
  await expect.poll(()=>flightPosition(page)).toBeCloseTo(4.65,2)
  await expect.poll(()=>page.evaluate(()=>Number(getComputedStyle(document.querySelectorAll('section')[1]).opacity))).toBeGreaterThan(.9)
  // Two steps, one after the other: the stops are searched from the scroll destination, not
  // from the position that is still easing towards it.
  await toScene(page,0)
  await expect.poll(()=>flightPosition(page)).toBeCloseTo(0,2)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect.poll(()=>flightPosition(page)).toBeCloseTo(6.55,2)
})

test('the reader\'s scroll pauses the playback',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  // Without the codec there is no flight, and so no play button to scroll over.
  if(!await canFly(page)) return ordinaryPage(page,async()=>{
    await expect(page.getByRole('button',{name:'Play tour'})).toHaveCount(0)
  })
  await page.getByRole('button',{name:'Play tour'}).click()
  const pause=page.getByRole('button',{name:'Pause'})
  await expect(pause).toBeVisible()
  // The pointer stays over the button after the click, so the wheel is aimed at it: the
  // exemption is for the button's own press, not for the reader scrolling.
  const box=await pause.boundingBox()
  try{
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
    await page.mouse.wheel(0,120)
  }catch{
    // Mobile WebKit has no wheel at all: the reader scrolls with a finger there, and the
    // flight listens for the touch. The finger lands on the page, not on the button, because
    // the button's own press is the reader's activation and not a scroll.
    await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2+200)
  }
  await expect.poll(()=>page.locator('video').evaluate(v=>v.paused)).toBe(true)
  await expect(page.getByRole('button',{name:'Play tour'})).toBeVisible()
})

test('a drag that starts on the play button pauses the playback',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  // Without the codec there is no flight, and so no play button to drag.
  if(!await canFly(page)) return ordinaryPage(page,async()=>{
    await expect(page.getByRole('button',{name:'Play tour'})).toHaveCount(0)
  })
  await page.getByRole('button',{name:'Play tour'}).click()
  const pause=page.getByRole('button',{name:'Pause'})
  await expect(pause).toBeVisible()
  // The drag starts on the button. The press is the button's own, but the movement that
  // follows is the reader scrolling, and the flight has to let go of the page.
  const box=await pause.boundingBox()
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
  await page.mouse.down()
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2+140,{steps:8})
  await page.mouse.up()
  await expect.poll(()=>page.locator('video').evaluate(v=>v.paused)).toBe(true)
  await expect(page.getByRole('button',{name:'Play tour'})).toBeVisible()
})

test('Play tour accepts the first click-only activation after a touch drag',async({page},testInfo)=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  if(!await canFly(page)) return ordinaryPage(page,async()=>{
    await expect(page.getByRole('button',{name:'Play tour'})).toHaveCount(0)
  })
  const play=page.locator('header').getByRole('button',{name:/^(Play tour|Pause)$/})
  await expect(play).toHaveText('Play tour')
  await play.evaluate(button=>{
    const down={identifier:1,clientX:100,clientY:100}
    const moved={...down,clientY:200}
    // Replay the touch-only stream without a click from release. Touchend keeps the
    // original target, even though the touch moved off the button.
    for(const [type,touches,changedTouches] of [
      ['touchstart',[down],[down]], ['touchmove',[moved],[moved]], ['touchend',[],[moved]],
    ]) button.dispatchEvent(Object.assign(new Event(type,{bubbles:true}),{touches,changedTouches}))
  })
  await expect(play).toHaveText('Play tour')
  await play.focus()
  await expect(play).toBeFocused()
  await play.evaluate(button=>button.click())
  await expect(play).toHaveText('Pause')

  await page.keyboard.press('Enter')
  await expect(play).toHaveText('Play tour')
  await page.keyboard.press('Space')
  await expect(play).toHaveText('Pause')
  if(testInfo.project.use.hasTouch) await play.tap()
  else await play.click()
  await expect(play).toHaveText('Play tour')
})

test('the tour comes back to the same scene after the phone turns',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  // Without the codec there is no flight to turn: the ordinary page stays the ordinary page.
  if(!await canFly(page)) return ordinaryPage(page,async()=>{
    await page.setViewportSize({width:844,height:390})
    await expect(page.locator('video')).toHaveCount(0)
  })
  await expect.poll(()=>page.evaluate(()=>document.body.classList.contains('flight'))).toBe(true)
  await toScene(page,4.65)
  await expect.poll(()=>flightPosition(page)).toBeCloseTo(4.65,2)
  // The phone turns: the film and the layout change with it, so the flight is made again.
  await page.evaluate(()=>{document.querySelector('video').dataset.mark='before'})
  await page.setViewportSize({width:844,height:390})
  await expect.poll(()=>page.evaluate(()=>{
    const video=document.querySelector('video')
    return !!video && !video.dataset.mark
  })).toBe(true)
  // The reader is on the same scene, and not on a scroll position that the new geometry does
  // not mean.
  await expect.poll(()=>page.evaluate(()=>{
    const range=document.documentElement.scrollHeight-innerHeight
    return Math.abs(scrollY-range*4.65/9.8)<6
  })).toBe(true)
})

test('leaving the flight gives the ordinary page its links back',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  // Without the codec the links were never hidden: they are all out, and they are all there.
  if(!await canFly(page)) return ordinaryPage(page,async()=>{
    for(const link of await page.locator('section a').all())
      expect(await link.evaluate(el=>Number(getComputedStyle(el).opacity))).toBe(1)
  })
  await expect.poll(()=>page.evaluate(()=>document.body.classList.contains('flight'))).toBe(true)
  await toScene(page,4.05)
  await expect.poll(()=>flightPosition(page)).toBeCloseTo(4.05,2)
  await page.emulateMedia({reducedMotion:'reduce'})
  await expect(page.locator('section[inert]')).toHaveCount(0)
  await expect(page.locator('section a[inert]')).toHaveCount(0)
  // Every call to action is back: the flight wrote styles on the links and the paragraphs, and
  // the ordinary page has none of them.
  for(const link of await page.locator('section a').all())
    expect(await link.evaluate(el=>Number(getComputedStyle(el).opacity))).toBe(1)
  for(const para of await page.locator('section p').all())
    expect(await para.evaluate(el=>getComputedStyle(el).transform)).toBe('none')
})

test('guided flight keeps a native clock through the rack and crane', async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  // Without the codec there is no native clock: the ordinary page and its last link are what
  // the reader gets.
  if(!await canFly(page)) return ordinaryPage(page)
  const video=page.locator('video')
  await page.getByRole('button',{name:'Play tour'}).click()
  await expect.poll(()=>video.evaluate(v=>v.duration)).toBeCloseTo(9.8,1)
  await video.evaluate(v=>{
    v.dataset.changes='0'
    v.addEventListener('ratechange',()=>v.dataset.changes=String(Number(v.dataset.changes)+1))
  })
  // The clock runs, or the browser left the request pending: the flight stops with a word
  // about it, and the rate never changed either way.
  if(!await filmFollows(page,async()=> (await flightPosition(page))>1)){
    await stalled(page)
    expect(await video.evaluate(v=>[v.playbackRate,v.dataset.changes])).toEqual([1,'0'])
    return
  }
  await expect.poll(()=>flightPosition(page),{timeout:15000}).toBeGreaterThan(9.7)
  expect(await video.evaluate(v=>[v.playbackRate,v.dataset.changes])).toEqual([1,'0'])
  await expect(page.getByRole('link',{name:'Enter Forge'})).toBeVisible()
  await page.keyboard.press('ArrowLeft')
  await expect.poll(()=>flightPosition(page)).toBeCloseTo(6.55,2)
})

test('a flight that is built again comes back to the scene the reader was on',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  // Without the codec there is no flight to build again.
  if(!await canFly(page)) return ordinaryPage(page)
  await expect.poll(()=>page.evaluate(()=>document.body.classList.contains('flight'))).toBe(true)
  await toScene(page,6.55)
  await expect.poll(()=>flightPosition(page)).toBeCloseTo(6.55,2)
  // The flight comes apart and is built again: its class comes off, the page gets shorter and
  // the browser clamps the scroll the reader was on.
  await page.evaluate(()=>{document.querySelector('video').dataset.mark='before'})
  await page.evaluate(()=>window.dispatchEvent(new StorageEvent('storage',{key:null})))
  await expect.poll(()=>page.evaluate(()=>{
    const video=document.querySelector('video')
    return !!video && !video.dataset.mark
  })).toBe(true)
  // The reader is on the same scene, and not on the scroll the shorter page left behind.
  await expect.poll(()=>page.evaluate(()=>{
    const range=document.documentElement.scrollHeight-innerHeight
    return Math.abs(scrollY-range*6.55/9.8)<6
  })).toBe(true)
  await expect.poll(()=>flightPosition(page)).toBeCloseTo(6.55,2)
})

test('a flight that is built again comes back to the scene when the clamp lands short',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  // Without the codec there is no flight to build again.
  if(!await canFly(page)) return ordinaryPage(page)
  await expect.poll(()=>page.evaluate(()=>document.body.classList.contains('flight'))).toBe(true)
  await toScene(page,6.55)
  await expect.poll(()=>flightPosition(page)).toBeCloseTo(6.55,2)
  // The flight comes apart and is built again. The page under it is shorter, and the browser
  // clamps the scroll the reader was on — the clamp can land a long way from the scene and
  // still be the same scene, which is what this journey is about: the reader comes back to
  // the scene, not to the scroll the clamp left behind.
  await page.evaluate(()=>{document.querySelector('video').dataset.mark='before'})
  await page.evaluate(()=>{
    // The clamp the browser applies when the page gets shorter.
    const range=document.documentElement.scrollHeight-innerHeight
    scrollTo(0,Math.min(range*6.55/9.8,range*.62))
    window.dispatchEvent(new StorageEvent('storage',{key:null}))
  })
  await expect.poll(()=>page.evaluate(()=>{
    const video=document.querySelector('video')
    return !!video && !video.dataset.mark
  })).toBe(true)
  // The reader is back on the scene, and not on the clamped scroll.
  await expect.poll(()=>page.evaluate(()=>{
    const range=document.documentElement.scrollHeight-innerHeight
    return Math.abs(scrollY-range*6.55/9.8)<6
  })).toBe(true)
  await expect.poll(()=>flightPosition(page)).toBeCloseTo(6.55,2)
})

test('the link to the strength scene puts it in the address',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  // Without the codec the flight never engages, and the link is the ordinary one: the browser
  // follows it and the hash is the strength scene.
  if(!await canFly(page)) return ordinaryPage(page,async()=>{
    await page.getByRole('link',{name:/Explore the gym/}).click()
    await expect.poll(()=>page.evaluate(()=>location.hash)).toBe('#strength')
  })
  await expect.poll(()=>page.evaluate(()=>document.body.classList.contains('flight'))).toBe(true)
  await page.getByRole('link',{name:/Explore the gym/}).click()
  // The hash names the scene, so a reload or the history finds it again.
  await expect.poll(()=>page.evaluate(()=>location.hash)).toBe('#strength')
  // And the flight is on that scene.
  await expect.poll(()=>flightPosition(page)).toBeCloseTo(4.65,2)
})

test('a browser without the codec gets the ordinary page',async({page})=>{
  // A browser that cannot decode the film: the request fails, the flight never engages, and
  // the reader gets the ordinary page with its stills and its links.
  await page.addInitScript(()=>{
    const media=HTMLMediaElement.prototype
    const can=media.canPlayType
    media.canPlayType=function(type){ return /mp4/.test(type) ? '' : can.call(this,type) }
  })
  await page.route('**/*.mp4',r=>r.abort())
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/forge/index.html')
  await expect.poll(()=>page.evaluate(()=>document.body.classList.contains('flight'))).toBe(false)
  await expect(page.locator('video')).toHaveCount(0)
  await expect(page.locator('section[inert]')).toHaveCount(0)
  await expect(page.locator('section a[inert]')).toHaveCount(0)
  await expect(page.getByRole('link',{name:'Open IronVane'})).toBeVisible()
  await expect(page.getByRole('link',{name:'Enter Forge'})).toBeVisible()
  // The still is the picture the reader gets.
  await expect(page.locator('picture img')).toHaveCount(1)
  // And there is no flight to drive: no play button, and the link to the strength scene is the
  // ordinary one, so the browser follows it and the hash is the strength scene.
  await expect(page.getByRole('button',{name:'Play tour'})).toHaveCount(0)
  await page.getByRole('link',{name:/Explore the gym/}).click()
  await expect.poll(()=>page.evaluate(()=>location.hash)).toBe('#strength')
})
