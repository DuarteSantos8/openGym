import { JointLocks, movementReport, movementDetail } from '../precision/portable.mjs';
import { displayAngle } from '../biomechanics/angle-convention.mjs';
import { ANGLE_DEFINITIONS } from '../biomechanics/angle-calculations.mjs';

const joints=['Knee','Hip','Shoulder','Elbow'];
const names={Knee:'Knee bend',Hip:'Trunk–thigh',Shoulder:'Arm elevation',Elbow:'Elbow bend'};
const label=key=>key.replace(/([A-Z])/,' $1');
const degrees=x=>Number.isFinite(x) ? Math.round(x)+'°' : '—';
const set=(node,value)=>{ if (node && node.textContent!==value) node.textContent=value; };

export function exerciseJoints(exercise) {
  switch (exercise) {
    case 'shoulder_flexion': case 'shoulder_abduction': return ['Shoulder','Elbow'];
    case 'squat': case 'lunge': case 'sit_to_stand': case 'single_leg_balance': return ['Knee','Hip'];
    default: return joints;
  }
}

export class PortablePanel {
  constructor(root) {
    this.locks=new JointLocks();
    this.root=root;
    this.cells={};
    for (const joint of joints) {
      const row=root.querySelector('tbody').insertRow();
      const title=document.createElement('th');
      title.scope='row'; title.textContent=names[joint]; row.append(title);
      for (const side of ['left','right']) this.cells[side+joint]=row.insertCell();
    }
    this.note=root.querySelector('p');
    this.reset();
  }

  reset() {
    this.locks.reset();
    clearTimeout(this.deadline);
    for (const cell of Object.values(this.cells)) {
      set(cell,'—');
      delete cell.dataset.lock;
    }
    set(this.note,'Hold still for a moment to set a starting position.');
  }

  render(states,exercise,quality) {
    clearTimeout(this.deadline);
    this.deadline=setTimeout(()=>this.reset(),650);
    const focus=exerciseJoints(exercise);
    const total=focus.length*2;
    const framing=focus.includes('Knee') && focus.includes('Shoulder')
      ? 'Keep shoulders, elbows, wrists, hips, knees and ankles in view.'
      : focus.includes('Knee') ? 'Keep hips, knees and ankles in view.'
      : 'Keep hips, shoulders, elbows and wrists in view.';
    let checked=0,ready=0,visible=0;
    for (const d of ANGLE_DEFINITIONS) {
      const row=states[d.key], cell=this.cells[d.key];
      if (cell.dataset.lock!==row.state) cell.dataset.lock=row.state;
      const baseline=displayAngle(d.key,row.baseline,'clinical');
      const score=Math.floor(row.confidence*100);
      const text=row.state==='locked' ? score+'%'+(baseline===null?'':' · '+degrees(baseline)) :
        ({hidden:'Hidden',check:'Check',recovering:'Recovering'})[row.state];
      set(cell,text);
      if (focus.some(j=>d.key.endsWith(j))) {
        if (row.inconsistent) checked++;
        if (row.state==='locked') {
          visible++;
          if (row.baseline!==null) ready++;
        }
      }
    }
    const light=quality?.issues?.find(x=>x.code==='backlit') ?? quality?.issues?.[0];
    set(this.note,checked ? 'Position changed unexpectedly. Check the camera view and hold still.' :
      light?.guidance && quality.level==='poor' ? light.guidance :
      visible<total ? ready+' of '+total+' starting angles ready. '+framing :
      ready ? ready+' of '+visible+' visible joints have a starting angle.' :
      'Hold still for a moment to set a starting position.');
  }
}

export function showMovementReport(session) {
  const target=document.getElementById('movement-report');
  if (!target) return;
  target.replaceChildren();
  if (!session?.frames?.length) return;
  const results=movementReport(session);
  const detail=document.createElement('li');
  detail.textContent=movementDetail(session);
  target.append(detail);
  for (const joint of exerciseJoints(session.exerciseId)) {
    for (const side of ['left','right']) {
      const key=side+joint, row=results[key];
      const line=document.createElement('li');
      line.textContent=label(key)+' · '+row.count+'/'+session.frames.length+' samples · '+
        (row.span===null?'Insufficient data':degrees(row.span)+' range')+
        (row.speed===null?'':' · '+degrees(row.speed)+'/s');
      target.append(line);
    }
  }
}

export function bindReview(current,store,isLive) {
  const button=document.getElementById('review-model');
  const message=document.getElementById('review-status');
  let job=null;
  const cancel=()=>{
    job?.abort();
    job=null;
    set(button,'Check saved video');
    set(message,'');
  };
  button?.addEventListener('click',async()=>{
    if (job) { cancel(); return; }
    const session=current();
    if (!session) return;
    if (isLive()) { set(message,'Stop the live camera first.');return; }
    const task=new AbortController();
    job=task;
    set(button,'Cancel review');
    set(message,'Loading a review model…');
    try {
      const {reviewRecording}=await import('../precision/review.mjs');
      const source=await store.getVideo(session.id);
      if (task.signal.aborted) return;
      const result=await reviewRecording(session,source,task.signal,
        t=>set(message,'Checking video · '+t+' s'));
      if (job!==task || current()!==session) return;
      const lines=[];
      for (const [key,values] of Object.entries(result.differences)) {
        values.sort((a,b)=>a-b);
        if (values.length>=3) lines.push(label(key)+' '+degrees(values[Math.floor(values.length/2)])+' ('+values.length+')');
      }
      set(message,(session.captureModel ?? 'Unknown capture')+' vs '+result.model+' · '+
        result.matched+'/'+result.count+' sampled frames matched. '+
        (lines.length ? 'Median 2D difference (samples) · '+lines.join(' · ') : 'Insufficient joint observations.'));
    } catch (error) {
      if (job===task) set(message,error.message || 'Unable to review video.');
    } finally {
      if (job===task) { job=null; set(button,'Check saved video'); }
    }
  });
  window.addEventListener('pagehide',cancel);
  document.addEventListener('visibilitychange',()=>{ if(document.hidden && job) cancel(); });
  return cancel;
}
