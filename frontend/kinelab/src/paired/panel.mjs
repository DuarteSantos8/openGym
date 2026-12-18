import { alignClock, matchTime, stereoAngle, calibrate } from './math.mjs';
import { PhoneLink, showQR, decodeSignal } from './link.mjs';
import { Sensors } from './sensors.mjs';
import { ANGLE_DEFINITIONS, observedChain } from '../biomechanics/angle-calculations.mjs';
import { displayAngle } from '../biomechanics/angle-convention.mjs';

const corners=['near left bottom','near right bottom','near left top','near right top',
  'far left bottom','far right bottom','far left top','far right top'];
const now=()=>performance.now();
const el=id=>document.getElementById('pair-'+id);
const text=(id,v)=>{if(el(id).textContent!==v)el(id).textContent=v;};
const deg=n=>Number.isFinite(n)?Math.round(n)+'°':'—';

export function mountPair(video) {
  const sensors=new Sensors(v=>text('sensor-status',v));
  let peer,calibration=null,remote=null,clock=null,loop=null,ping=null,scan=null;
  let geometry='',samples=[],other=[],clicks=[],size=[],sent=-Infinity;
  const send=data=>peer?.send(data);
  const status=v=>text('status',v);
  const task=(id,fn,target='status')=>el(id).addEventListener('click',async()=>{
    try{await fn();}catch(e){text(target,e.message||'Unable to complete this step.');}
  });
  function clearReading(){
    samples=[];other=[];
    text('reading','—');
  }
  function invalidate(){
    calibration=null;clicks=[];clearReading();send({kind:'cal',cal:null});
    el('still').hidden=true;el('still').width=1;
    text('progress','Calibration needed.');
  }
  function receive(data) {
    const t=now();
    if(data.kind==='ping') send({kind:'pong',t0:data.t,t1:t,t2:now()});
    if(data.kind==='pong' && data.t0===ping) {
      const next=alignClock(ping,data.t1,data.t2,t);
      if(next && (!clock || t-clock.at>5000 || next.rtt<=clock.rtt))clock={...next,at:t};
    }
    if(data.kind==='cal'){
      remote=data.cal;clearReading();
    }
    if(data.kind==='pose'&&clock&&Number.isFinite(data.t)&&Array.isArray(data.points)&&data.points.length===3){
      other.push({time:data.t-clock.offset,key:data.key,points:data.points});
      if(other.length>20)other.shift();
    }
  }
  function disconnect(){
    const old=peer;peer=null;old?.close();remote=null;clock=null;ping=null;
    clearInterval(loop);clearInterval(scan);scan=null;clearReading();
    el('code').value='';el('qr').hidden=true;el('qr').width=1;
    status('Phones disconnected.');
  }
  async function signal(code){
    if(!code || (await decodeSignal(code)).type==='offer'){
      disconnect();
      const link=new PhoneLink(receive,connected=>{
        if(peer!==link)return;
        if(!connected){disconnect();return;}
        el('qr').hidden=true; el('code').value='';
        const sync=()=>{ping=now();send({kind:'ping',t:ping});send({kind:'cal',cal:calibration});};
        sync();loop=setInterval(()=>{ping=now();send({kind:'ping',t:ping});},1500);
        status('Connected. Keep both cameras fixed and select the same joint.');
      });
      peer=link;
    }
    if(!peer)throw Error('Create the invitation first.');
    const active=peer;
    status('Connecting…');
    const local=await active.signal(code);
    if(active!==peer||!local)return;
    el('code').value=local;
    status(code?'Return this answer to the first phone.':'Scan this invitation on the second phone.');
    try{await showQR(el('qr'),local);}catch{status('Copy the pairing code to the other phone.');}
  }
  task('invite',()=>signal(''));
  task('accept',()=>{const code=el('code').value.trim();if(!code)throw Error('Paste a pairing code first.');return signal(code);});
  task('copy',async()=>{await navigator.clipboard.writeText(el('code').value);status('Code copied.');});
  task('disconnect',disconnect);
  task('scan',()=>{
    if(!window.BarcodeDetector)throw Error('QR scanning unavailable. Paste the other phone’s code.');
    if(!video.srcObject)throw Error('Start the camera first.');
    const reader=new BarcodeDetector({formats:['qr_code']});
    clearInterval(scan);
    const start=now();
    let pending=false;
    status('Point the camera at the other phone’s QR code.');
    const timer=scan=setInterval(async()=>{
      if(now()-start>30000){clearInterval(scan);status('Scan timed out. Try copying the code.');return;}
      if(pending)return;
      pending=true;
      try{
        const codes=await reader.detect(video);
        if(scan!==timer)return;
        pending=false;
        const code=codes.find(c=>c.rawValue.startsWith('CC1.'))?.rawValue;
        if(code){clearInterval(scan);await signal(code);}
      }catch{clearInterval(scan);status('Scan failed. Copy the code instead.');}
    },500);
  });
  const canvas=el('still');
  function step(){
    if(clicks.length<8){text('progress','Mark '+corners[clicks.length]+' ('+(clicks.length+1)+'/8).');return;}
    const xyz=[],uv=[];
    clicks.forEach((v,i)=>{
      if(!v)return;
      xyz.push(size.map((d,j)=>((i>>j&1)-.5)*d));uv.push(v);
    });
    try{
      calibration={p:calibrate(xyz,uv),size};
      send({kind:'cal',cal:calibration});text('progress','Camera calibrated. Keep it fixed.');
      canvas.hidden=true;canvas.width=1;
    }catch(e){text('progress',e.message+' Capture again.');}
  }
  task('capture',()=>{
    invalidate();
    if(!video.videoWidth||!video.srcObject)throw Error('Start the camera first.');
    size=['width','height','depth'].map(id=>Number(el(id).value)/100);
    if(size.some(x=>!Number.isFinite(x)||x<.1||x>3))throw Error('Enter each dimension from 10 to 300 cm.');
    canvas.width=video.videoWidth;canvas.height=video.videoHeight;canvas.hidden=false;
    canvas.getContext('2d').drawImage(video,0,0);
    geometry=video.videoWidth+'x'+video.videoHeight;
    step();
  },'progress');
  for(const id of ['width','height','depth'])el(id).addEventListener('input',invalidate);
  canvas.addEventListener('click',e=>{
    if(clicks.length>=8)return;
    const rect=canvas.getBoundingClientRect();
    const x=(e.clientX-rect.left)/rect.width,y=(e.clientY-rect.top)/rect.height;
    clicks.push([x,y]);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#fc4';ctx.beginPath();ctx.arc(x*canvas.width,y*canvas.height,canvas.width/90,0,Math.PI*2);ctx.fill();
    step();
  });
  task('skip',()=>{
    if(canvas.hidden||clicks.length>=8||clicks.includes(null))return;
    clicks.push(null);step();
  });
  for(const part of ['thigh','shin'])task(part,()=>sensors.connect(part),'sensor-status');
  task('zero',()=>text('sensor-status',sensors.pair.zero(now())?'Starting position set.':'Need two recent synchronized samples.'),'sensor-status');
  task('remove',()=>sensors.close());
  el('joint').addEventListener('change',clearReading);
  function refresh(){
    const t=now();
    text('tilt',deg(sensors.pair.read(t)));
    if(!peer)return;
    const key=el('joint').value;
    let value=null,reason='Waiting for clock sync';
    if(clock&&t-clock.at<6000){
      reason='Calibrate both cameras with matching dimensions';
      if(calibration&&remote&&JSON.stringify(calibration.size)===JSON.stringify(remote.size)){
        reason='Show the same joint on both cameras';
        const b=other.at(-1);
        const a=b&&b.key===key&&samples.at(-1)?.points.every(Boolean)&&matchTime(samples,b.time,t);
        if(a&&a.key===key){
          const interior=stereoAngle([calibration.p,remote.p],[a.points,b.points]);
          value=displayAngle(key,interior,'clinical');
          reason=value===null?'Check view separation and corner order':'Frame difference '+Math.round(Math.abs(a.time-b.time))+' ms';
        }
      }
    }
    text('reading',deg(value)+' · '+reason);
  }
  setInterval(refresh,120);
  function reset(){
    invalidate();sent=-Infinity;
  }
  window.addEventListener('pagehide',()=>{disconnect();sensors.close();reset();});
  return {reset,observe(landmarks,time,blocked){
    if(geometry && geometry!==video.videoWidth+'x'+video.videoHeight){reset();geometry='';}
    if(!peer||!calibration||time-sent<30)return;
    sent=time;
    const key=el('joint').value,d=ANGLE_DEFINITIONS.find(def=>def.key===key);
    const points=d&&!blocked.includes(key)&&observedChain(d,landmarks)
      ?[d.from,d.joint,d.to].map(i=>[landmarks[i].x,landmarks[i].y]):[null,null,null];
    samples.push({key,time,points});if(samples.length>20)samples.shift();
    send({kind:'pose',t:time,key,points});
  }};
}
