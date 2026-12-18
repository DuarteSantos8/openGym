import { invalidObservation } from './joint-angle-stabilizer.mjs';
import { ANGLE_DEFINITIONS, observedChain, angleAt } from '../biomechanics/angle-calculations.mjs';
import { offlineSessionFrames } from '../sessions/offline-analysis.mjs';

const median = values => [...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
const valid = v => Number.isFinite(v) && v >= 0 && v <= 180;
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const ids = d => [d.from,d.joint,d.to];

function lengths(d,world) {
  const [a,b,c] = ids(d).map(i=>world?.[i]);
  if (![a,b,c].every(p=>p && [p.x,p.y,p.z].every(Number.isFinite) &&
      (p.visibility ?? 1)>=.7 && (p.presence ?? 1)>=.7)) return null;
  const pair=[distance(a,b),distance(b,c)];
  return pair.every(n=>n>.02) ? pair : null;
}

// Session-local references only. Never project a reference into a missing frame.
export class JointLocks {
  constructor() { this.reset(); }
  reset() { this.history=new Map(); this.last=null; this.missingSince=null; }

  update({timeMs,landmarks,world,angles,swapped=false,validity,lighting,blocked=[]}) {
    if (this.last!==null && (timeMs<this.last || timeMs-this.last>1500)) this.reset();
    if (!landmarks) {
      this.missingSince ??= timeMs;
      if (timeMs-this.missingSince>=1500) this.reset();
    } else this.missingSince=null;
    this.last=timeMs;
    const result={};
    for (const d of ANGLE_DEFINITIONS) {
      const key=d.key;
      const h=this.history.get(key) ?? {samples:[],seen:null,base:null};
      this.history.set(key,h);
      // A partial loss can persist while the other side remains in view.
      if (h.seen!==null && timeMs-h.seen>=1500) {
        h.base=null;
        h.samples=[];
        h.seen=null;
      }
      const visible=observedChain(d,landmarks) && ids(d).every(i=>!landmarks[i].wasOutlier);
      const confidence=visible ? Math.min(...ids(d).map(i=>Math.min(landmarks[i].visibility ?? 1,landmarks[i].presence ?? 1))) : null;
      const pair=visible ? lengths(d,world) : null;
      const changed=pair && h.base && pair.some((n,i)=>Math.abs(n/h.base.lengths[i]-1)>.45);
      let state='locked';
      if (swapped || changed || (visible && invalidObservation(ids(d),validity))) state='check';
      else if (!visible || blocked.includes(key) || !valid(angles?.[key])) {
        state=h.seen!==null && timeMs-h.seen<=250 ? 'recovering' : visible ? 'check' : 'hidden';
      }
      if (state==='locked') h.seen=timeMs;
      if (!h.base) {
        if (state!=='locked' || !pair || lighting==='poor') h.samples=[];
        else {
          const samples=h.samples;
          if (samples.length && timeMs-samples.at(-1).time>250) samples.length=0;
          if (samples.at(-1)?.time!==timeMs) samples.push({time:timeMs,angle:angles[key],pair});
          while (samples.length>360 || timeMs-samples[0].time>1400) samples.shift();
          if (samples.length>=8 && timeMs-samples[0].time>=1000) {
            const values=samples.map(s=>s.angle);
            const reference=[0,1].map(i=>median(samples.map(s=>s.pair[i])));
            if (Math.max(...values)-Math.min(...values)<=6 &&
                samples.every(s=>s.pair.every((n,i)=>Math.abs(n/reference[i]-1)<.12))) {
              h.base={angle:median(values),lengths:reference};
              h.samples=[];
            }
          }
        }
      }
      result[key]={state,confidence,baseline:h.base?.angle ?? null,
        value:state==='locked'?angles[key]:null, inconsistent:Boolean(changed)};
    }
    return result;
  }
}

function unpack(frame) {
  return frame.landmarks?.map(p=>p && ({x:p[0],y:p[1],visibility:p[3],presence:p[3]}));
}

function accepted(frame,d,points) {
  return !frame.rejected && !frame.rejectedAngles?.includes(d.key) &&
    valid(frame.angles?.[d.key]) && observedChain(d,points);
}

export function movementReport(session) {
  const frames=session.frames;
  // Mask before smoothing too. Otherwise a hidden raw value can pull its neighbours.
  const masked=frames.map(frame=>{
    const points=unpack(frame);
    const rejectedAngles=ANGLE_DEFINITIONS.filter(d=>!accepted(frame,d,points)).map(d=>d.key);
    return {...frame,rejectedAngles};
  });
  const refined=offlineSessionFrames(masked).frames;
  const rows=Object.fromEntries(ANGLE_DEFINITIONS.map(d=>[d.key,{values:[],speeds:[],previous:null}]));
  frames.forEach((frame,i)=>{
    const points=unpack(frame);
    for (const d of ANGLE_DEFINITIONS) {
      const row=rows[d.key], value=refined[i].angles?.[d.key];
      if (!accepted(frame,d,points) || !valid(value)) { row.previous=null; continue; }
      row.values.push(value);
      const dt=frame.timeMs-row.previous?.time;
      if (dt>0 && dt<=250) row.speeds.push(Math.abs(value-row.previous.value)*1000/dt);
      row.previous={time:frame.timeMs,value};
    }
  });
  return Object.fromEntries(Object.entries(rows).map(([key,{values,speeds}])=>{
    values.sort((a,b)=>a-b);
    const count=values.length;
    const span=count>=10 ? values[Math.ceil(.95*count)-1]-values[Math.floor(.05*count)] : null;
    return [key,{count,span,speed:speeds.length>=5?median(speeds):null}];
  }));
}

// Compare like-for-like 2D projections. Neither model is a reference instrument.
export function compareObservation(frame,other,width,height) {
  const points=unpack(frame), deltas={};
  for (const d of ANGLE_DEFINITIONS) {
    if (!accepted(frame,d,points) || !observedChain(d,other)) continue;
    const project=p=>angleAt(p[d.from],p[d.joint],p[d.to],width,height,.7);
    const a=project(points),b=project(other);
    if (valid(a)&&valid(b)) deltas[d.key]=Math.abs(a-b);
  }
  return deltas;
}

/** Descriptive paired observations. Avoid comparing two independent maxima. */
export function movementDetail({frames,exerciseId}) {
  const lower=['squat','sit_to_stand'].includes(exerciseId);
  const arms=['shoulder_abduction','shoulder_flexion'].includes(exerciseId);
  const joint=arms?'Shoulder':'Knee';
  const defs=ANGLE_DEFINITIONS.filter(d=>d.key.endsWith(joint));
  const values=[];
  let cropped=0;
  let left=0,right=0;
  for (const frame of frames) {
    if (frame.rejected || !frame.landmarks) continue;
    const points=unpack(frame);
    if (exerciseId==='single_leg_balance') {
      if (![23,24].every(i=>points[i] && points[i].visibility>=.7 &&
          points[i].x>=0 && points[i].x<=1 && points[i].y>=0 && points[i].y<=1)) continue;
      values.push(50*(points[23].x+points[24].x));
    } else if (exerciseId==='free') {
      if ([11,12].some(i=>observedChain({from:i,joint:i,to:i+2},points) &&
          !observedChain({from:i,joint:i+2,to:i+12},points))) cropped++;
      values.push(ANGLE_DEFINITIONS.filter(d=>accepted(frame,d,points)).length);
    } else if (defs.every(d=>accepted(frame,d,points))) {
      const difference=frame.angles['left'+joint]-frame.angles['right'+joint];
      if (difference<0) left++;
      if (difference>0) right++;
      values.push(Math.abs(difference));
    }
  }
  if (values.length<10) return 'Too few matched samples for a movement summary.';
  if (exerciseId==='single_leg_balance') {
    values.sort((a,b)=>a-b);
    const drift=values[Math.floor(.95*values.length)]-values[Math.floor(.05*values.length)];
    return 'Hip midpoint travel across the image (middle 90%) · '+drift.toFixed(1)+'% of frame width. Camera movement affects this value.';
  }
  if (exerciseId==='free') return 'Median visible joint angles per accepted sample · '+median(values)+
    (cropped ? '. In '+cropped+' samples an upper arm was visible without a reliable hip. Tilt is relative to screen vertical. Show the elbow, shoulder and same-side hip for shoulder elevation.' : '');
  if (exerciseId==='lunge') return 'More flexed knee in paired samples · left '+left+' · right '+right+' · equal '+(values.length-left-right);
  if (!lower && !arms) return '';
  return 'Median left–right '+joint.toLowerCase()+' difference · '+median(values).toFixed(1)+'° across '+values.length+' paired samples.';
}
