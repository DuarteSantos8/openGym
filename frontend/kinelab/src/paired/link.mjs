// Direct LAN data channel. The two devices exchange descriptions out of band.
export async function encodeSignal(description) {
  const bytes=new Blob([JSON.stringify(description)]).stream().pipeThrough(new CompressionStream('gzip'));
  return 'CC1.'+btoa(String.fromCharCode(...new Uint8Array(await new Response(bytes).arrayBuffer())));
}

export async function decodeSignal(text) {
  if (!text.startsWith('CC1.')||text.length>6000) throw Error('Invalid pairing code.');
  const stream=new Blob([Uint8Array.from(atob(text.slice(4)),c=>c.charCodeAt(0))]).stream()
    .pipeThrough(new DecompressionStream('gzip'));
  const reader=stream.getReader();
  let size=0;
  const chunks=[];
  for (;;) {
    const {done,value}=await reader.read();
    if(done) break;
    size+=value.length;
    if(size>32768) { await reader.cancel(); throw Error('Pairing code too large.'); }
    chunks.push(value);
  }
  const {type,sdp}=JSON.parse(await new Blob(chunks).text());
  if(!['offer','answer'].includes(type)||typeof sdp!=='string'||!sdp.startsWith('v=0')) throw Error('Invalid description.');
  return {type,sdp};
}

export async function showQR(canvas,code) {
  const {default:qr}=await import('./qr.mjs');
  const grid=qr(0,'L');
  grid.addData(code,'Byte');grid.make();
  const n=grid.getModuleCount(),ctx=canvas.getContext('2d');
  canvas.width=canvas.height=(n+8)*6;
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#000';
  for(let y=0;y<n;y++) for(let x=0;x<n;x++) if(grid.isDark(y,x)) ctx.fillRect((x+4)*6,(y+4)*6,6,6);
  canvas.hidden=false;
}

export class PhoneLink {
  constructor(receive,status) {
    this.status=status;
    this.receive=receive;
    this.pc=new RTCPeerConnection({iceServers:[]});
    this.pc.ondatachannel=e=>this.bind(e.channel);
    this.pc.onconnectionstatechange=()=>{
      if(['failed','disconnected'].includes(this.pc.connectionState)) this.close();
    };
  }
  bind(channel) {
    this.channel=channel;
    channel.onopen=()=>this.status(true);
    channel.onclose=()=>this.close();
    channel.onmessage=e=>{
      if(typeof e.data!=='string'||e.data.length>4096) return;
      try { this.receive(JSON.parse(e.data)); } catch { /* discard invalid samples */ }
    };
  }
  async signal(code) {
    if(code) {
      const remote=await decodeSignal(code);
      if(remote.type==='answer') {
        await this.pc.setRemoteDescription(remote);
        return null;
      }
      await this.pc.setRemoteDescription(remote);
    } else this.bind(this.pc.createDataChannel('clearcam-v1'));
    await this.pc.setLocalDescription(code?await this.pc.createAnswer():await this.pc.createOffer());
    for(let i=0;i<60&&this.pc.iceGatheringState!=='complete';i++) await new Promise(r=>setTimeout(r,100));
    if(this.pc.iceGatheringState!=='complete'||!this.pc.localDescription) throw Error('Network setup timed out. Reconnect on the same Wi-Fi.');
    return encodeSignal(this.pc.localDescription);
  }
  send(value) {
    if(this.channel?.readyState==='open'&&this.channel.bufferedAmount<8192)
      this.channel.send(JSON.stringify(value));
  }
  close(){
    if(this.closed)return;
    this.closed=true;
    this.channel?.close();this.pc.close();this.status(false);
  }
}
