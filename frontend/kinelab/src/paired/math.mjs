const finite=Number.isFinite;
const vector=(x,n)=>Array.isArray(x)&&x.length===n&&x.every(finite);
const pixel=p=>vector(p,2)&&p.every(v=>v>=0&&v<=1);
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const diff=(a,b)=>a.map((x,i)=>x-b[i]);

// Small least-squares systems with partial pivoting. Reject degenerate geometry.
function solve(rows,y) {
  const columns=rows[0].map((_,i)=>rows.map(row=>row[i]));
  const a=columns.map(c=>[...columns.map(d=>dot(c,d)),dot(c,y)]);
  for(let i=0;i<a.length;i++) {
    let k=i;
    for(let j=i+1;j<a.length;j++) if(Math.abs(a[j][i])>Math.abs(a[k][i])) k=j;
    [a[k],a[i]]=[a[i],a[k]];
    const pivot=a[i][i];
    if(!finite(pivot)||Math.abs(pivot)<1e-9) return null;
    a[i]=a[i].map(v=>v/pivot);
    for(let j=0;j<a.length;j++) if(j!==i) {
      const scale=a[j][i];
      a[j]=a[j].map((v,col)=>v-scale*a[i][col]);
    }
  }
  return a.map(row=>row.at(-1));
}

export function project(p,x) {
  const v=[...x,1],z=dot(p.slice(8),v);
  if(!(z>0)) return null;
  return [dot(p.slice(0,4),v)/z,dot(p.slice(4,8),v)/z];
}

function fits(p,x,y,limit) {
  const q=project(p,x);
  return pixel(q)&&Math.hypot(...diff(q,y))<=limit;
}

export function calibrate(points,pixels) {
  if(points.length<7||points.length!==pixels.length||!points.every(x=>vector(x,3))||!pixels.every(pixel))
    throw Error('Mark at least seven corresponding corners.');
  const rows=[],y=[];
  points.forEach((x,i)=>{
    const [u,v]=pixels[i],h=[...x,1],zero=[0,0,0,0];
    rows.push([...h,...zero,...x.map(a=>-u*a)],[...zero,...h,...x.map(a=>-v*a)]);
    y.push(u,v);
  });
  const fit=solve(rows,y);
  if(!fit) throw Error('Calibration needs a view of three faces.');
  const p=[...fit,1];
  if(!points.every((x,i)=>fits(p,x,pixels[i],.012))) throw Error('Corner fit failed. Check order and dimensions.');
  return p;
}

export function solvePoint(models,points) {
  if(!Array.isArray(models)||models.length!==2||!models.every(p=>vector(p,12))||
      points.length!==2||!points.every(pixel)) return null;
  const rows=[],y=[],directions=[];
  models.forEach((p,i)=>{
    points[i].forEach((v,j)=>{
      const row=diff(p.slice(4*j,4*j+4),p.slice(8).map(n=>v*n));
      y.push(-row.pop());rows.push(row);
    });
    const a=rows.at(-2),b=rows.at(-1);
    const ray=a.map((_,k)=>a[(k+1)%3]*b[(k+2)%3]-a[(k+2)%3]*b[(k+1)%3]);
    directions.push(ray.map(n=>n/Math.hypot(...ray)));
  });
  if(!(Math.abs(dot(...directions))<.96)) return null;
  const x=solve(rows,y);
  return x&&models.every((p,i)=>fits(p,x,points[i],.025))?x:null;
}

export function stereoAngle(models,views) {
  if(views.length!==2||!views.every(v=>Array.isArray(v)&&v.length===3)) return null;
  const [a,b,c]=views[0].map((v,i)=>solvePoint(models,[v,views[1][i]]));
  if(!a||!b||!c) return null;
  const u=diff(a,b),v=diff(c,b);
  const l=Math.hypot(...u),r=Math.hypot(...v);
  if(Math.min(l,r)<.05||Math.max(l,r)>1.2) return null;
  return Math.acos(Math.max(-1,Math.min(1,dot(u,v)/(l*r))))*180/Math.PI;
}

export function alignClock(t0,t1,t2,t3) {
  const rtt=t3-t0-(t2-t1);
  if(![t0,t1,t2,t3].every(finite)||t2<t1||rtt<0||rtt>100) return null;
  return {rtt,offset:((t1-t0)+(t2-t3))/2};
}

export function matchTime(rows,time,now) {
  if(!finite(time)||!finite(now)||now-time>350||time>now+20) return null;
  let best=null,delta=51;
  for(const row of rows) {
    const d=Math.abs(row.time-time);
    if(finite(row.time)&&d<=50&&d<delta&&row.time<=now+20&&now-row.time<=350) {
      best=row;delta=d;
    }
  }
  return best;
}

export class TiltPair {
  constructor(){this.reset();}
  reset(){this.parts={};this.reference=null;}
  put(part,deg,time){
    if(!['thigh','shin'].includes(part)||!finite(deg)||Math.abs(deg)>180||!finite(time)||
        time<=(this.parts[part]?.time??-Infinity)) return false;
    this.parts[part]={deg,time};return true;
  }
  delta(now) {
    const {thigh:a,shin:b}=this.parts;
    if(!a||!b||!finite(now)||Math.abs(a.time-b.time)>50||
        [a,b].some(x=>now-x.time>200||now<x.time)) return null;
    return b.deg-a.deg;
  }
  zero(now){this.reference=this.delta(now);return this.reference!==null;}
  read(now){
    const d=this.delta(now);
    return d===null||this.reference===null?null:Math.abs((d-this.reference+900)%360-180);
  }
}

export function scorePairs(pairs) {
  const errors=pairs.filter(([a,b])=>finite(a)&&finite(b)).map(([a,b])=>b-a);
  const abs=errors.map(Math.abs).sort((a,b)=>a-b),n=abs.length;
  const mean=xs=>n?xs.reduce((s,x)=>s+x,0)/n:null;
  return {total:pairs.length,n,mae:mean(abs),bias:mean(errors),p95:abs[Math.ceil(.95*n)-1]??null};
}
