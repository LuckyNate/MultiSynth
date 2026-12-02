import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

// LOWRIDER LFO is the MIDI modulation generator: its real message stream is sampled
// from the shared PatchTransport scheduled-pulse lookahead, never from a private timer,
// and every CC it accepts writes the same module state its own controls write.

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const source=fs.readFileSync(path.join(repo,"app/src/main/assets/modules/lowrider-lfo.js"),"utf8");
let def=null,surface=null;
const contract={define:d=>{def=d},defineSurface:(_type,s)=>{surface=s}};

class Param{constructor(v=0){this.value=v}setTargetAtTime(v){this.value=v}setValueAtTime(v){this.value=v}cancelScheduledValues(){}}
class Node{
  constructor(){this.gain=new Param(1);this.frequency=new Param(440);this.detune=new Param(0);this.offset=new Param(0);this.type="sine";this.started=0;this.stopped=0;this.disconnected=0}
  connect(n){return n}start(){this.started++}stop(){this.stopped++}disconnect(){this.disconnected++}
}
const nodes=[];
const oscillator=()=>{const n=new Node();nodes.push(n);return n};
const constant=()=>{const n=new Node();nodes.push(n);return n};
class AudioContext{constructor(){this.currentTime=0}createGain(){const n=new Node();nodes.push(n);return n}}

let scheduled=null,unsubscribed=0;
const transport={bpm:120,subscribeScheduledPulse(fn){scheduled=fn;return()=>{unsubscribed++;scheduled=null}}};

const context={console,Math,Number,String,Boolean,Array,Object,Map,Set,JSON,Promise,URLSearchParams,window:null,parent:null,
  MultiSynth:{ModuleIds:{LOWRIDER_LFO:"lowrider-lfo"},ModuleContract:contract,DspSources:{oscillator,constant},PatchTransport:transport}};
context.window=context;context.parent=context;
vm.createContext(context);
vm.runInContext(source,context,{filename:"modules/lowrider-lfo.js"});

const fail=m=>{throw new Error(m)};
if(!def)fail("LOWRIDER LFO definition missing");
if(!surface)fail("LOWRIDER LFO surface missing");
if(def.version!=="real-midi-modulation-generator-1")fail(`unexpected runtime version ${def.version}`);
if(typeof def.cv!=="undefined")fail("retired cv() hook is still present");
if(!def.resources?.includes("midi"))fail("LOWRIDER LFO does not declare its MIDI resource");
if(typeof def.midiMessage!=="function")fail("LOWRIDER LFO has no real MIDI receiver");
if(typeof def.panic!=="function")fail("LOWRIDER LFO has no panic path");
if(!surface.sources?.some(s=>s?.type==="midiInput"))fail("LOWRIDER LFO surface is missing its MIDI input");
if(!surface.actions?.some(a=>/^midi/i.test(String(a?.type||""))))fail("LOWRIDER LFO surface is missing its MIDI output action");
if(/setInterval|setTimeout/.test(source))fail("LOWRIDER LFO uses a private timer instead of the shared transport");
if(!/subscribeScheduledPulse/.test(source))fail("LOWRIDER LFO does not schedule from the shared transport lookahead");

const cc={rate:76,depth:77,offset:16};
for(const [id,value] of Object.entries(cc)){
  const control=surface.controls.find(c=>c?.id===id);
  if(control?.meta?.midi?.cc!==value)fail(`${id} control is missing CC${value}`);
  if(!control.state)fail(`${id} control has no authoritative state key`);
}

const state={...def.defaults};
const emitted=[];
const api={context:new AudioContext(),state,setOutput(){},emit(type,packet){if(type!=="midi")fail(`unexpected emitted event type ${type}`);emitted.push(packet)} };
const user=def.create(api);
const runtime={user,instanceId:"lfo-1",node:{hasUpstream:false}};
if(!scheduled)fail("LOWRIDER LFO did not subscribe to scheduled transport pulses");
if(!user.o||!user.offset||!user.sum)fail("LOWRIDER LFO audio modulation path missing");
if(user)user.state=state;

const midi=(status,data1,data2=0)=>def.midiMessage({runtime,state},{status,data1,data2});
const near=(a,b,label)=>{if(Math.abs(a-b)>1e-9)fail(`${label}: expected ${b}, got ${a}`)};

// 1. UI parity: each declared CC writes the very state key its own control owns.
for(const [id,value] of Object.entries(cc)){
  const control=surface.controls.find(c=>c?.id===id);
  const before=state[control.state];
  if(!midi(0xb0,value,0))fail(`CC${value} was not consumed`);
  if(Object.is(state[control.state],before))fail(`CC${value} did not change ${control.state}`);
  if(!Number.isFinite(Number(state[control.state])))fail(`CC${value} produced a non-numeric ${control.state}`);
  if(!midi(0xb0,value,127))fail(`CC${value} was not consumed at maximum`);
}
near(state.rate,20000,"CC76 rate maximum");
midi(0xb0,77,0);near(state.depth,0,"CC77 depth minimum");
midi(0xb0,77,127);near(state.depth,100,"CC77 depth maximum");
midi(0xb0,16,0);near(state.offset,-100,"CC16 offset minimum");
midi(0xb0,16,127);near(state.offset,100,"CC16 offset maximum");
if(midi(0xb0,1,64)!==false)fail("LOWRIDER LFO hijacked CC1 instead of using standard LFO CCs");

// 2. Real MIDI OUT shapes, and only while enabled.
const pulseAt=(time,pulse)=>{if(!scheduled)fail("transport subscription lost");scheduled({time,pulse,bpm:120,source:"internal",ppqn:24})};
Object.assign(state,{...def.defaults,shape:"sawtooth",sync:true,division:"1/4",depth:100,offset:0,midiOut:true,midiTarget:"cc",midiCC:7,channel:3,running:true});
user.state=state;user.lastEmit=-Infinity;
emitted.length=0;
for(let pulse=0;pulse<=24;pulse++)pulseAt(pulse/30,pulse);
if(!emitted.length)fail("LOWRIDER LFO emitted no MIDI while enabled");
for(const packet of emitted){
  if(packet.status!==0xb2)fail(`CC packet used status 0x${packet.status.toString(16)} instead of channel 3 CC`);
  if(packet.data1!==7)fail(`CC packet used CC${packet.data1} instead of CC7`);
  if(!(packet.data2>=0&&packet.data2<=127))fail(`CC value out of range: ${packet.data2}`);
  if(!Array.isArray(packet.data)||packet.data.length!==3)fail("CC packet is not a real 3-byte MIDI message");
}
if(emitted[0].data2!==1||emitted[24].data2!==1)fail("synced 1/4 cycle did not restart on the transport pulse grid");
const midpoint=emitted.find(p=>p.data2===64);
if(!midpoint)fail("synced sawtooth never crossed the CC midpoint on the pulse grid");
if(!emitted.some((p,i)=>i>0&&p.data2!==emitted[i-1].data2))fail("synced modulation did not move between pulses");

Object.assign(state,{midiTarget:"pitchbend"});
user.state=state;user.lastEmit=-Infinity;emitted.length=0;
for(let pulse=0;pulse<=24;pulse++)pulseAt(2+pulse/30,pulse);
for(const packet of emitted){
  if((packet.status&0xf0)!==0xe0)fail("pitch bend target did not emit a real pitch bend status");
  if(packet.data1+packet.data2*128!==packet.value)fail("pitch bend bytes are not a 14-bit value");
  if(packet.value<0||packet.value>16383)fail("pitch bend value out of 14-bit range");
}
if(!emitted.some(p=>Math.abs(p.value-8192)<200))fail("pitch bend never passed through centre");

Object.assign(state,{midiTarget:"pressure"});
user.state=state;user.lastEmit=-Infinity;emitted.length=0;
for(let pulse=0;pulse<=24;pulse++)pulseAt(4+pulse/30,pulse);
if(!emitted.length)fail("channel pressure target emitted nothing");
for(const packet of emitted){
  if((packet.status&0xf0)!==0xd0)fail("pressure target did not emit a real channel pressure status");
  if(!(packet.data1>=0&&packet.data1<=127))fail("channel pressure value out of range");
  if(packet.data.length!==2)fail("channel pressure is not a real 2-byte MIDI message");
}

Object.assign(state,{midiTarget:"cc",midiOut:false});
user.state=state;user.lastEmit=-Infinity;emitted.length=0;
for(let pulse=0;pulse<=24;pulse++)pulseAt(6+pulse/30,pulse);
if(emitted.length)fail("LOWRIDER LFO emitted MIDI with MIDI OUT switched off");

// 3. Free rate comes from the transport clock in Hz, not from a private scheduler.
Object.assign(state,{...def.defaults,shape:"sawtooth",sync:false,rate:1,depth:100,offset:0,midiOut:true,midiTarget:"cc",midiCC:1,channel:1});
user.state=state;user.lastEmit=-Infinity;emitted.length=0;
for(const time of [0,.25,.5,.75])pulseAt(time,time*30);
const freeValues=emitted.map(p=>p.data2);
if(freeValues.length!==4)fail(`free-rate modulation emitted ${freeValues.length}/4 samples`);
if(!(freeValues[0]<freeValues[1]&&freeValues[1]<freeValues[2]&&freeValues[2]<freeValues[3]))fail("free-rate modulation did not advance with transport time in Hz");
if(freeValues[0]!==1)fail("free-rate phase did not start at the transport origin");

// 4. Message rate is throttled for Android safety.
emitted.length=0;user.lastEmit=-Infinity;
for(let i=0;i<100;i++)pulseAt(10+i*.005,i);
if(emitted.length>17)fail(`emitted ${emitted.length} messages in 0.5s, above the 30/second ceiling`);

// 5. Persistence, restore and lifecycle.
Object.assign(state,{sync:true,division:"1/8",midiOut:false,midiTarget:"pressure",midiCC:74,channel:9});
const saved=def.serialize({state}),restored=def.restore({saved});
for(const key of ["sync","division","midiOut","midiTarget","midiCC","channel","rate","depth","offset"])if(!(key in restored))fail(`restore lost ${key}`);
if(restored.division!=="1/8"||restored.midiTarget!=="pressure"||restored.channel!==9)fail("restore did not preserve MIDI output configuration");
const fresh=def.restore({saved:{}});
if(fresh.midiOut!==true||fresh.midiTarget!=="cc"||fresh.channel!==1)fail("restore without saved state did not fall back to defaults");

// 6. Panic returns modulation to the offset centre instead of leaving a stuck value.
Object.assign(state,{...def.defaults,midiTarget:"cc",midiCC:1,channel:1,offset:0});
user.state=state;emitted.length=0;
if(def.panic({runtime,state})!==true)fail("panic did not report success");
if(emitted.at(-1)?.data2!==64)fail("panic did not release modulation to centre");

const before=nodes.length;
def.destroy({runtime});
if(unsubscribed!==1)fail(`destroy did not release the transport subscription (${unsubscribed})`);
if(!nodes.slice(0,before).every(n=>n.stopped===1||n.stopped===0))fail("destroy left nodes running");
if(!nodes.some(n=>n.disconnected>0))fail("destroy did not disconnect the modulation nodes");

console.log("LOWRIDER LFO MIDI smoke passed — CC76/77/16 write the UI's own state, real CC/pitch-bend/pressure output rides the shared transport grid, throttled, persistent and clean on destroy");
