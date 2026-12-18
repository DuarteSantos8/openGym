import { TiltPair } from './math.mjs';

// Nordic UART TX notifications. Each packet contains one signed pitch in degrees.
const SERVICE='6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const TX='6e400003-b5a3-f393-e0a9-e50e24dcca9e';
export function parsePitch(packet) {
  if(!packet || packet.byteLength>20) return null;
  const text=new TextDecoder().decode(packet).trim();
  if(!/^[+-]?\d{1,3}(\.\d+)?$/.test(text)||Math.abs(Number(text))>180) return null;
  return Number(text);
}

export class Sensors {
  constructor(status) {
    this.status=status;
    this.pair=new TiltPair();
    this.devices=new Map();
    this.epoch=0;
  }
  async connect(part) {
    if(!navigator.bluetooth) throw Error('Bluetooth unavailable. Use a compatible browser or continue with cameras only.');
    const epoch=this.epoch;
    const device=await navigator.bluetooth.requestDevice({filters:[{services:[SERVICE]}]});
    if(epoch!==this.epoch) return;
    if([...this.devices.values()].includes(device)||this.devices.has(part)) throw Error('Choose a separate sensor for each segment.');
    this.devices.set(part,device);
    const active=()=>this.epoch===epoch && this.devices.get(part)===device;
    device.addEventListener('gattserverdisconnected',()=>{
      if(active()) this.close();
    },{once:true});
    try {
      const server=await device.gatt.connect();
      if(!active()){server.disconnect();return;}
      const service=await server.getPrimaryService(SERVICE);
      const tx=await service.getCharacteristic(TX);
      await tx.startNotifications();
      if(!active())return;
      tx.addEventListener('characteristicvaluechanged',e=>{
        if(!active())return;
        const pitch=parsePitch(e.target.value);
        if(pitch!==null)this.pair.put(part,pitch,performance.now());
      });
      this.status(this.devices.size===2?'Both sensors connected. Hold the starting position and zero.':part+' connected.');
    } catch(error) {
      if(active())this.close();
      throw error;
    }
  }
  close() {
    this.epoch++;
    for(const device of this.devices.values())device.gatt?.disconnect();
    this.devices.clear();this.pair.reset();this.status('Sensors disconnected.');
  }
}
