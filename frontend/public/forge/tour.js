const reduce = matchMedia('(prefers-reduced-motion: reduce)')
const portrait = matchMedia('(max-aspect-ratio:4/5)')
const sections = [...document.querySelectorAll('section')]
const signs = [...document.querySelectorAll('.gantry')]
const button = document.createElement('button')
const clamp = x => Math.min(1, Math.max(0,x))
const smooth = x => clamp(x)**2 * (3-2*clamp(x))
// The scenes the flight stops on, on the editorial timeline. A hash names a scene: in the
// cinematic layout the fragment's document position is not that scene, because the sections
// are fixed on the screen and the page is one long scroll.
const stops=[0,4.65,6.55,9.8]
const scenes={'#strength':stops[1]}
const back=[...stops].reverse()
// The scene a place on the timeline belongs to: the stop nearest to it.
const nearest = t => stops.reduce((a,b)=>Math.abs(b-t)<Math.abs(a-t)?b:a)
// The keys that activate the button. They are the button's own, and not a scroll.
const activationKeys=['Enter',' ','Spacebar']
// How far a press may travel and still be the button's activation.
const drag=8
// The place the reader was on, and the place the next flight has to come back to. A flight
// that is built again comes back to the place: its class comes off, the page gets shorter and
// the browser clamps the scroll, so the scroll the reader was on does not mean the same place.
//
// The place is the reader's own position, not the scene nearest to it: the reader can be
// between two scenes, and a rebuild must bring them back to where they were, not to the stop
// that happens to be nearest.
let place=null, restore=null
function compose(t) {
  document.body.style.setProperty('--travel',t/9.8)
  signs.forEach((el,i)=>{
    const p=clamp((t-(i?1.3:.30))/(i?2.1:1.35))
    const z=1/(1-.91*p)
    el.style.opacity=smooth(p*4)*smooth((1-p)*5)
    el.style.transform='translate(-50%,-50%) translateY('+(-6*z)+'vh) scale('+(.44*z)+')'
  })
  const windows=[[0,1.2],[3.85,6.10],[5.95,7.75],[8.25,10.5]]
  sections.forEach((el,i)=>{
    const [start,end]=windows[i]
    const enter=i?smooth((t-start)/.45):1
    const fade=i ? .46 : .95
    const exit=smooth((t-end+fade)/fade)
    const shown=enter*(1-exit)
    el.style.opacity=shown
    if(i) {
      const p=el.querySelector('p'), a=el.querySelector('a')
      p.style.transform='translateY('+((1-smooth((t-start-.08)/.46))*28)+'px)'
      const link=smooth((enter-.5)*2)
      a.style.opacity=link
      // The link is interactive only once it can be seen. The section's own threshold and the
      // link's used to disagree, and a link that was still transparent stayed clickable.
      a.inert=link<1
    }
    el.inert=shown<.35
    el.style.transform='translateY('+((1-enter)*7-exit*(i?4:32))+'vh) scale('+(1-(1-enter)*.14+exit*(i?.12:1.6))+')'
  })
}
function motionDisabled() {
  try { return localStorage.getItem('iv_forge_static') === '1' } catch { return false }
}
let dispose=()=>{}
// The scene a hash asked for is applied once: a later reset must not pull the reader back.
let corrected=false
// The status the flight shows when it cannot go on: the reader gets a word and not a frozen
// page.
function status(text) {
  let el=document.querySelector('.flight-status')
  if(!text){ if(el) el.remove(); return }
  if(!el){
    el=document.createElement('span')
    el.className='flight-status'
    el.setAttribute('role','status')
    document.querySelector('header').insertBefore(el,button)
  }
  el.textContent=text
}
function reset() {
  // The flight is about to come apart. Its class comes off, the page gets shorter and the
  // browser clamps the scroll the reader was on, so the place on the timeline is remembered
  // before the flight comes apart.
  const was=place
  // The flight that is built again comes back to the place the reader was on: the page under
  // it is a new one, and a turn of the phone changes the geometry as well, so the scroll it
  // was on does not mean the same place in either. A restore that is already waiting is kept
  // as it is: a turn of the phone can ask for two rebuilds, and the second one must not lose
  // the place the first one remembered.
  //
  // A rebuild can ask for another one while this one is still running: taking the flight
  // apart changes the page's shape, and the shape is what the portrait and the height
  // queries watch. The restore belongs to the flight that is being built, so a rebuild that
  // is nested inside this one must not take it away.
  //
  // The ownership of the restore is the question of who may take the pending restore away.
  // It is not the question of whether a flight is coming back: that question is asked below,
  // on its own terms.
  const owns=restore===null
  if(owns) restore=was
  dispose()
  // The flight is not coming back: the motion is off, the data saver is on, or the browser has
  // no inert. These are preferences or a missing capability, and the place is not waiting for
  // a flight any more: it is cleared.
  if (reduce.matches || motionDisabled() || navigator.connection?.saveData ||
      !('inert' in HTMLElement.prototype)) {
    // The flight is gone for good, so the place goes with it — whatever rebuild left a
    // pending restore behind. The pending restore would bring the reader back to a scene
    // that no flight is coming back to, and the ordinary page has taken over: the reader's
    // scroll is theirs now. A rebuild that cannot run right now is not a flight that is gone
    // for good: the height can come back, and the reader is entitled to the place they were
    // on. That is why the two kinds are asked apart here, and not by the ownership.
    restore=null
    place=null
    return
  }
  // The flight cannot run right now, but it can: the viewport is too short, or the page is not
  // in the cinematic layout yet. The place the reader was on survives: the height can come
  // back and rebuild the flight, and the reader is then entitled to the place they were on.
  if (!signs.length || getComputedStyle(signs[0]).position!=='fixed' ||
      !matchMedia('(min-height:340px)').matches) return
  const film=document.createElement('video')
  const events=new AbortController()
  const on=(el,type,fn)=>el.addEventListener(type,fn,{signal:events.signal})
  let velocity=0, id, last, drawn=-1, position=0, playing=false, ready=false
  // The press on the button: where it started, which pointer it belongs to, and whether it
  // moved. A press that stays is the button's activation; a press that moves is a drag, and
  // the reader is scrolling.
  // A drag may produce a pointer click after release. Only a pointer click or a new press
  // consumes that suppression; keyboard and click-only activation do not depend on it.
  let press=null, dragged=false
  // The scroll the flight asked for.
  let driven=0
  // The scroll the flight is at. The browser does not always give the flight the scroll
  // it asked for: the page clamps the scroll at its ends, and a viewport that changes
  // under the flight moves the end with it. The flight is at the scroll it was given, and
  // a scroll that is not that one is the reader's.
  let at=0
  // The play attempt this flight is on. A rejection from an older attempt must not take the
  // flight down: the reader is watching the newer one. The counter moves only for an attempt
  // that starts a playback.
  let attempt=0
  // The claim the flight is on: every press that asks for a playback claims the flight, and
  // the last claim is the live one. A seek handler belongs to the claim that registered it: a
  // press the reader has paused, or a claim that is not the last one, must not start a
  // playback.
  let claim=0
  // The media clock, and the moment it last moved. The clock has to move while the flight
  // plays: a request that stays pending stops it, and the flight would wait for it for ever.
  const stall=3000
  let clock=-1, since=0
  // The start of the playback has a budget of its own. The media clock is not expected to
  // move before the playback begins: the browser may need a while to begin, and a start
  // that takes a while is not a media that stopped. This budget is the wait for a request
  // that never comes at all.
  const startBudget=8000
  // Whether the playback has begun. The stall clock runs only then: the time before the
  // playback begins is the start's own, and it has its own budget.
  let began=false
  // A seek that is still in flight, and the moment it started. A seek that never lands is the
  // same request that never comes, and the flight would ask for frames for ever.
  let seeking=false, seekSince=0
  // The flight is waiting for the media to settle on the place the reader left it at, and the
  // moment the wait started. The wait is not stall time: the clock is not expected to move
  // while a seek is in flight, and a slow seek is not a media that stopped.
  let settling=false, settleSince=0
  // The media is not going anywhere: the flight does not ask it for a frame any more.
  let broken=false
  const range=()=>Math.max(1,document.documentElement.scrollHeight-innerHeight)
  const duration=()=>film.duration-1/48
  const update=()=>{if(id==null) id=requestAnimationFrame(tick)}
  // The reader's pause: the flight stops, and the claim it was on is over. A seek handler
  // that is still armed must not start a playback.
  function pause(){
    claim++
    playing=false
    film.pause()
    button.textContent='Play tour'
  }
  // The flight stopped on its own, and the claim it was on is still live. The reader's own
  // input ends that claim: the reader who has moved on is not asking for the flight to start
  // again.
  let stopped=false
  // The flight's own stop: the media is not going anywhere. The claim is not over: the
  // reader's press still starts the flight, and a seek that lands late still starts it.
  function stop(){
    playing=false
    stopped=true
    film.pause()
    button.textContent='Play tour'
  }
  // A scroll that is not the one the flight asked for is the reader's: the flight drives the
  // page while it plays, and a reader's scroll takes the page over.
  const stolen=()=>Math.abs(scrollY-at)>2
  function tick(now){
    id=null
    if (!ready) return
    if (document.hidden){
      // A frame that runs while the tab is in the background asks for the next one all the
      // same: a flight that stops asking for frames does not come back when the reader does,
      // and the event that says the reader is back can be missed.
      //
      // The time the reader spends away is not the media's fault: the stall clock starts
      // again.
      since=now
      settleSince=now
      // The manual seek clock runs from the same place: a seek that is still in flight when
      // the reader comes back has not failed, and the time they spent away is not counted
      // against it.
      seekSince=now
      update()
      return
    }
    // The gap since the last frame that ran. The frames are far apart when the tab was in
    // the background: the frame loop is throttled there, and the event that says so can be
    // missed before the first frame after the return. The gap in the frames themselves is
    // the evidence, and the time the reader spent away is not the media's fault either: the
    // stall clock starts again.
    const gap=last ? now-last : 0
    if(gap>stall){ since=now; settleSince=now; seekSince=now }
    const dt=last && now-last<80 ? now-last : 16
    last=now
    if(playing){
      // The reader scrolled the page and the flight did not: the gesture takes the scroll over.
      if(stolen()){pause();return}
      if(settling){
        // The flight is waiting for the media to settle: the clock is not expected to move
        // while a seek is in flight, and the wait is not stall time. A seek that takes longer
        // than the timeout is a request that never comes: the media is not going anywhere, and
        // the flight stops with a word about it. The claim is not over: the reader's press
        // still starts the flight, and a seek that lands late still starts it.
        if(now-settleSince>stall){
          broken=true
          settling=false
          stop()
          status('The video stalled. The tour stopped.')
          return
        }
      }else{
        // The media clock has to move: a request that stays pending stops it, and the flight
        // would wait for it for ever, with the page under it and the reader over it. Before
        // the playback begins the clock is not expected to move at all, and the start has
        // its own budget.
        if(film.currentTime!==clock){
          // The media clock moved: the playback has begun, whatever the promise says, and the
          // stall clock runs from here.
          clock=film.currentTime
          since=now
          began=true
        }
        else if(now-since>(began?stall:startBudget)){
          // The playback never began, or it began and the media stopped: the flight stops
          // with a word about it either way.
          stop(); status('The video stalled. The tour stopped.'); return
        }
      }
      // The 48 fps media carries the speed ramp. Native playback never changes rate.
      velocity=0
      position=9.8*clamp(film.currentTime/duration())
      driven=range()*position/9.8
      scrollTo(0,driven)
      // The browser gives the flight the scroll it can: the page clamps the scroll at its
      // ends, and the end moves with the viewport. The flight is at the scroll it was
      // given, and a scroll that is not that one is the reader's.
      at=scrollY
      if(position>=9.8 || film.ended) pause()
      else update()
    }else{
      const target=9.8*clamp(scrollY/range())
      // Exact critically damped spring step. Carry velocity across touch events,
      // bounding it on direction changes so fast reversals cannot overshoot.
      const delta=position-target
      const omega=portrait.matches ? .017 : .015
      const decay=Math.exp(-omega*dt)
      const slope=Math.sign(delta)*Math.max(0,Math.min(Math.abs(delta)*omega,
        Math.sign(delta)*velocity+Math.abs(delta)*omega))
      position=target+(delta+slope*dt)*decay
      velocity=(slope-omega*(delta+slope*dt))*decay
      if(Math.abs(target-position)<.006) { position=target; velocity=0 }
      const time=position*duration()/9.8
      // A seek that never lands is the media that is not going anywhere: the request is
      // pending, and the flight would ask for frames for ever.
      if(film.seeking && !seeking){ seeking=true; seekSince=now }
      else if(!film.seeking) seeking=false
      else if(!broken && now-seekSince>stall){ broken=true; status('The video stalled. The tour stopped.') }
      if(!broken && !film.seeking && Math.abs(film.currentTime-time)>.018) film.currentTime=time
      if(position!==target || (film.seeking && !broken)) update()
    }
    if (position!==drawn) { compose(position); drawn=position; place=position }
  }
  button.onclick=e=>{
    // Pointer clicks have a click count, including legacy touch-generated MouseEvents.
    // Keyboard and click-only activation have detail 0, even if focus just moved here.
    if(dragged && e.detail>0){
      dragged=false
      return
    }
    if(playing){pause();return}
    if(position>9.7) { film.currentTime=0; position=0 }
    playing=true
    stopped=false
    driven=scrollY
    at=scrollY
    button.textContent='Pause'
    // The claim this press makes: the flight follows the last claim, and a seek handler
    // belongs to the claim that registered it.
    const mine=++claim
    // A new attempt starts from a clean state: the media that was not going anywhere is not
    // the media of this attempt, and the flight asks it for frames again.
    broken=false
    // The media is settled on the place the reader left the flight at before the playback
    // takes over. A seek that is still in flight would land during the playback and replace
    // the position, and the flight would follow the stale time: the camera would snap back to
    // an older frame the moment the reader pressed play.
    const time=position*duration()/9.8
    let begun=false
    const begin=()=>{
      // The handler belongs to the claim that registered it, and to no other: a press the
      // reader has paused, or a claim that is not the last one, cannot start a playback.
      if(begun || mine!==claim) return
      // The seek that landed is not necessarily the one this press asked for: a seek that
      // was already in flight can land first, and the media is then on another frame with
      // this press's own seek still on its way. The playback starts when the media is
      // settled where the reader left the flight and nothing else is in flight, so the
      // camera does not snap when the seek this press asked for lands.
      if(film.seeking || Math.abs(film.currentTime-time)>.018) return
      begun=true
      settling=false
      // A new playback has not begun yet: the media clock is not expected to move until
      // the browser starts it, and the start has its own budget.
      began=false
      // The playback starts, so the media is going somewhere: the flight asks it for frames
      // again.
      broken=false
      // The flight's own stop does not end the claim: the reader's press still starts the
      // flight, and a seek that lands late still starts it.
      playing=true
      stopped=false
      button.textContent='Pause'
      status('')
      // The playback starts, so the flight has to follow it: the page, the scene, the stall
      // check and the end stop all live in the animation frame, and a frame that is not
      // asked for is a flight that does not move.
      update()
      // The stall clock starts with the attempt: the time the reader spent paused does not
      // count toward the timeout, so a pause of any length does not make the first tick of
      // the new playback report a stall.
      clock=film.currentTime
      since=performance.now()
      // The attempt this flight is on. A rejection from an older attempt must not take the
      // flight down: the reader is watching the newer one.
      const live=++attempt
      film.play().then(()=>{
        // The playback began: the browser says so. The resolution belongs to the claim
        // that asked for it: a claim the reader has moved on from is not the flight they
        // are watching, and its clocks are not the ones the reader is looking at.
        if(events.signal.aborted || live!==attempt || mine!==claim) return
        // The media clock has to move from now on, and the start budget does not apply any
        // more. The stall clock runs from here, but only when the media has not moved yet:
        // a media that moved and then stopped is stalled, and its clock is the one that
        // says so.
        if(!began){ began=true; since=performance.now() }
      }).catch(()=>{
        // The rejection belongs to the claim that asked for the playback. A claim the
        // reader has moved on from is not the flight they are watching: the newer claim
        // has to be given its chance to play, and the older rejection must not take the
        // flight down under it.
        if(events.signal.aborted || live!==attempt || mine!==claim || !playing) return
        // The browser refused to play: the flight is gone for good, and the place it was
        // remembering is not waiting for a flight any more. The ordinary page takes over,
        // and the reader's scroll is theirs now: a flight that comes later must not pull
        // them back to a place they have moved on from.
        restore=null
        place=null
        dispose()
      })
    }
    if(film.seeking || Math.abs(film.currentTime-time)>.018){
      // The media is not settled where the reader left the flight: the playback waits for the
      // seek to land. The wait is not stall time, and the clock does not run while it lasts.
      settling=true
      settleSince=performance.now()
      film.currentTime=time
      on(film,'seeked',begin)
    }
    else begin()
    update()
  }
  on(film,'loadeddata',()=>{
    ready=true
    document.body.classList.add('flight')
    button.textContent='Play tour'
    document.querySelector('header').insertBefore(button,document.querySelector('header a'))
    position=9.8*clamp(scrollY/range())
    // The flight that is built again comes back to the scene the reader was on: the scroll it
    // was on does not mean the same place in the new page, and a turn of the phone changes the
    // geometry as well.
    if(restore!==null){
      const was=restore
      restore=null
      // A rebuild that left the reader in the same place does not move them: the scroll still
      // means the same place, and the flight is already there.
      //
      // The comparison is between the places, not between the scene names: a clamp can land
      // the reader a long way from the place they were on and still call it the same scene,
      // and then the reader would keep the clamped scroll instead of the place.
      if(Math.abs(position-was)>.02){
        position=was
        scrollTo(0,range()*was/9.8)
      }
    }
    // A hash that names a scene asks for that scene. The browser's fragment jump used the
    // section's document position, which the cinematic layout does not have, so the scroll is
    // put on the scene once, when the flight engages.
    const stop=scenes[location.hash]
    if(stop!==undefined && !corrected){
      corrected=true
      position=stop
      scrollTo(0,range()*stop/9.8)
    }
    update()
  })
  on(sections[0].querySelector('a'),'click',e=>{
    if(!ready || e.metaKey || e.ctrlKey || e.shiftKey)return
    e.preventDefault()
    pause()
    // The hash names the scene, so the reader can come back to it: a reload or the history
    // finds the strength scene again. The browser's own jump to the fragment would put the
    // page on the section's document position, which the cinematic layout does not have, so
    // the hash is written without the jump.
    try { history.pushState(null,'','#strength') } catch { location.hash='#strength' }
    // The hash is the tour's own now, and it has been honoured: a later rebuild must not
    // pull the reader back to it over the place they have moved to.
    corrected=true
    scrollTo(0,range()*scenes['#strength']/9.8)
  })
  on(window,'keydown',e=>{
    if (!ready || e.altKey || e.metaKey || e.ctrlKey || !['ArrowLeft','ArrowRight'].includes(e.key)) return
    e.preventDefault()
    pause()
    // The stops are searched from the scroll destination, not from the eased position that is
    // still catching up with it: a second press right after a step repeated the same stop or
    // fell back to the previous one.
    const target=9.8*clamp(scrollY/range())
    const next=e.key==='ArrowRight' ? stops.find(x=>x>target+.1) : back.find(x=>x<target-.1)
    if(next!==undefined) scrollTo(0,range()*next/9.8)
  })
  // The reader's input stops the playback. The button's own press is the one exception: it
  // activates the button, so it must not pause the playback it is about to toggle. The
  // exception is for the activation, not for the whole gesture that starts on the button.
  const interrupt = e => {
    // The press on the button may turn out to be an activation. It is not one yet: a press
    // that moves is a drag, and the drag is caught below. It does not end the claim either:
    // the reader's press still starts the flight.
    if(e.target===button && (e.type==='pointerdown' || e.type==='touchstart')) return
    if(playing){
      if(e.target===button && e.type==='keydown' && activationKeys.includes(e.key)) return
      pause()
      return
    }
    // The flight stopped on its own and the claim it was on is still live: the reader's own
    // input ends the claim, exactly as it ends it during a normal playback. The reader who
    // keeps scrolling is not asking for the flight to start again.
    if(stopped){ claim++; stopped=false }
  }
  for(const type of ['wheel','touchstart','keydown','pointerdown']) on(window,type,interrupt)
  // The press on the button is watched while it lasts. It is the button's activation while it
  // stays where it was, and a drag when it moves. The press belongs to the pointer that
  // started it: another finger must not turn it into a drag, and must not end it.
  // The identity an event carries: the pointer that carries it, or the touches that changed.
  // A touch event carries no pointer id, so the two families are kept apart by their own
  // name, and a touch is never taken for a pointer.
  const who = e => e.touches||e.changedTouches
    ? [...(e.changedTouches||[])].map(t=>'touch:'+t.identifier)
    : ['pointer:'+e.pointerId]
  // The point of the press: the touch that started it, and not the first one on the screen.
  const point = (e,id) => {
    if (e.touches||e.changedTouches) {
      const t=[...(e.touches||[]),...(e.changedTouches||[])].find(t=>'touch:'+t.identifier===id)
      return t ? [t.clientX||0,t.clientY||0] : [0,0]
    }
    return [e.clientX||0,e.clientY||0]
  }
  const start = e => {
    if(e.target!==button) return
    const id=who(e)[0]
    // The press belongs to the pointer that started it. Another finger is the reader's other
    // hand: it does not take this press's place, and it does not end it either. The same
    // pointer again is a new press, and it replaces the one that was lost.
    if(press && !press.ids.has(id)) return
    const [x,y]=point(e,id)
    press={x,y,ids:new Set([id]),drag:false}
    dragged=false
  }
  on(window,'pointerdown',start)
  on(window,'touchstart',start)
  // A press that moves is a drag: the reader is scrolling, so the flight must let go of the
  // page. The browser takes the gesture over for the scroll and stops the pointer stream, so
  // the takeover is a drag as well.
  const move = e => {
    if(!press || press.drag) return
    // The move belongs to this press only when it is the pointer that started it: another
    // finger on the screen is not a drag of this press.
    const id=who(e).find(id=>press.ids.has(id))
    if(id===undefined) return
    const [x,y]=point(e,id)
    if(Math.abs(x-press.x)<=drag && Math.abs(y-press.y)<=drag) return
    press.drag=true
    dragged=true
    pause()
  }
  on(window,'pointermove',move)
  on(window,'touchmove',move)
  // Release ends tracking but may still be followed by a click from the same gesture.
  const end = e => {
    if(!press) return
    // The end belongs to this press only when it is the pointer that started it: another
    // finger's release does not end this press.
    if(!who(e).some(id=>press.ids.has(id))) return
    press=null
  }
  on(window,'pointerup',end)
  on(window,'touchend',end)
  // The browser takes the gesture over for the scroll and stops the pointer stream: the
  // takeover is a drag as well, and the flight lets go of the page.
  const cancel = e => {
    if(!press) return
    if(!who(e).some(id=>press.ids.has(id))) return
    press=null
    dragged=true
    pause()
  }
  on(window,'pointercancel',cancel)
  on(window,'touchcancel',cancel)
  on(window,'scroll',()=>{
    // The flight drives the page while it plays, so its own scroll is expected. A scroll that
    // is not the one it asked for is the reader's, and the flight lets go of the page.
    if(playing){
      if(stolen()){pause();return}
    } else if(stopped && stolen()){
      // The flight stopped on its own and the claim it was on is still live: the reader's
      // scroll ends the claim. The reader who has moved on is not asking for the flight to
      // start again.
      claim++
      stopped=false
    }
    if(!playing) update()
  })
  on(document,'visibilitychange',()=>{pause();update()})
  on(window,'resize',update)
  dispose=()=>{
    events.abort()
    cancelAnimationFrame(id)
    pause()
    button.remove()
    document.body.classList.remove('flight')
    // The place the flight published goes with it: the flight that is built again publishes
    // its own, and a position from a flight that is gone means nothing.
    document.body.style.removeProperty('--travel')
    for(const el of [...sections,...signs]){el.inert=false; el.removeAttribute('style')}
    // The children go too: compose writes styles on the paragraphs and the links, and leaving
    // them behind kept the calls to action invisible on the ordinary page.
    for(const el of sections) for(const child of el.querySelectorAll('p,a')){
      child.inert=false
      child.style.opacity=''
      child.style.transform=''
    }
    film.remove()
    film.removeAttribute('src')
    film.load()
    // The status goes with the flight: a word about a flight that is not there is a lie.
    status('')
    // The place the reader was on stays with the rebuild that asked for this flight: the
    // rebuild has already taken the place with it, so a second rebuild — a turn of the phone
    // asks for two — still knows where the reader was. A flight that is gone for good clears
    // the place itself, before it comes apart: the ordinary page has taken over, and the
    // reader's scroll is theirs now.
  }
  // The media failed: the flight is gone for good, and the scene it was remembering is not
  // waiting for a flight any more. A flight that comes later must not pull the reader back
  // to it.
  on(film,'error',()=>{ restore=null; place=null; dispose() })
  film.muted=film.playsInline=true
  film.preload='auto'
  film.setAttribute('aria-hidden','true')
  film.src=portrait.matches?'tall.mp4':'wide.mp4'
  document.body.append(film)
}
reduce.addListener(()=>reset())
// The orientation and the viewport height are the resets a turn of the phone brings: they
// change the geometry the flight was on, so the flight has to come back to the scene.
portrait.addListener(()=>reset())
matchMedia('(min-height:340px)').addListener(()=>reset())
// The preferences are read live, not once at load: the motion switch is written to localStorage,
// which another tab can change (the storage event fires in the other tabs, not in this one), and
// the browser can turn the data saver on while this page is open. reset() takes the video out of
// the page when motion is off and puts it back when motion comes on.
window.addEventListener('storage', e => { if (e.key === null || e.key === 'iv_forge_static') reset() })
// The connection event also fires when the network quality changes, not only when the data saver
// does. reset() takes the video out of the page and puts it back, so a quality change must not
// restart it: only the data-saver preference is compared, and only a real change resets.
const connection = navigator.connection
let saveData = !!connection?.saveData
connection?.addEventListener?.('change', () => {
  const next = !!connection?.saveData
  if (next === saveData) return
  saveData = next
  reset()
})
reset()
