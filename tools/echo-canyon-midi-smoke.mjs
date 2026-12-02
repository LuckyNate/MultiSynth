import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

// Echo Canyon: delay processor with free and synchronized operation.
// Proves real MIDI CC writes the same state keys the UI writes, that synchronized
// delay times derive only from PatchTransport 24-PPQN pulses (no private timer),
// that free operation ignores transport tempo, and that state persists and cleans up.

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const source=fs.readFileSync(path.join(repo,"app/src/main/assets/modules/echo-canyon.js"),"utf8");
let def=null,surface=null;

class Param{
  constructor(v=0){this.value=v}
  cancelScheduledValues(){}
  setValueAtTime(v){this.value=v}
  setTargetAtTime(v){this.value=v}
  linearRampToValueAtTime(v){this.value=v}
  exponentialRampToValueAtTime(v){this.value=v}
}
class Node{
  constructor(){this.gain=new Param(1);this.frequency=new Param(350);this.delayTime=new Param(0);this.pan=new Param(0);this.type="lowpass";this.Q=new Param(0)}
  connect(n){return n}
  disconnect(){this.disconnected=(this.disconnected||0)+1}
}
class AudioContext{
  constructor(){this.currentTime=1;this.sampleRate=48000;this.state="running";this.destination=new Node()}
  createGain(){return new Node()}
  createDelay(){return new Node()}
  createBiquadFilter(){return new Node()}
  createStereoPanner(){return new Node()}
  resume(){return Promise.resolve()}
}

const pulseListeners=new Set();
const transport={bpm:120,
  subscribeScheduledPulse(fn){pulseListeners.add(fn);return()=>pulseListeners.delete(fn)},
  subscribePulse(fn){pulseListeners.add(fn);return()=>pulseListeners.delete(fn)},
  get active(){return pulseListeners.size>0}};
const emitPulse=pulse=>[...pulseListeners].forEach(fn=>fn({pulse,time:0,bpm:transport.bpm,source:"internal",ppqn:24}));

const ids={ECHO_CANYON:"echo-canyon"};
const contract={define:d=>{def=d},defineSurface:(_type,s)=>{surface=s}};
const context={console,Math,Number,String,Boolean,Array,Object,Map,Set,URLSearchParams,Float32Array,window:null,parent:null,MultiSynth:{ModuleIds:ids,ModuleContract:contract,PatchTransport:transport}};
context.window=context;context.parent=context;
vm.createContext(context);
vm.runInContext(source,context,{filename:"modules/echo-canyon.js"});

const fail=message=>{throw new Error(message)};
const near=(actual,expected,tolerance,label)=>{if(!(Math.abs(Number(actual)-expected)<=tolerance))fail(`${label}: expected ${expected}, got ${actual}`)};

if(!def)fail("Echo Canyon definition missing");
if(!surface)fail("Echo Canyon surface missing");
if(!def.resources?.includes("midi"))fail("Echo Canyon does not declare the MIDI resource");
if(typeof def.midiMessage!=="function")fail("Echo Canyon MIDI receiver missing");
if(surface.package?.behavior?.role!=="environment-acoustic-echo")fail("Echo Canyon role changed");
if(!surface.sources?.some(s=>s?.type==="midiInput"))fail("Echo Canyon surface is missing its MIDI input source");
if(!surface.controls?.some(c=>c?.state==="sync")||!surface.controls?.some(c=>c?.state==="division"))fail("Echo Canyon surface is missing synchronized controls");
if(/setInterval|requestAnimationFrame/.test(source))fail("Echo Canyon still owns a private timer");

// UI control <-> MIDI CC mapping is declared on the canonical controls.
const ccByState={};
for(const control of surface.controls||[]){
  const cc=control?.meta?.midi?.cc;
  if(cc==null)continue;
  if(ccByState[control.state])fail(`duplicate CC mapping for ${control.state}`);
  ccByState[control.state]=cc;
}
for(const [stateKey,cc] of Object.entries({wetness:16,openness:17,distance:18,reflections:19,level:7}))if(ccByState[stateKey]!==cc)fail(`${stateKey} control is not mapped to CC${cc}`);

const state={...def.defaults};
let input=null,output=null;
const user=def.create({context:new AudioContext(),state,setInput:n=>input=n,setOutput:n=>output=n,node:{hasUpstream:false}});
const runtime={user};
if(!input||!output)fail("Echo Canyon Carrier endpoints missing");
if(user.taps.length!==16)fail("Echo Canyon reflection taps missing");
if(pulseListeners.size!==1)fail(`Echo Canyon should hold exactly one transport subscription, holds ${pulseListeners.size}`);

const midi=(status,data1,data2=0)=>def.midiMessage({runtime,state},{status,data1,data2});

// Every mapped CC must write the same authoritative state key the UI control owns.
for(const [stateKey,cc] of Object.entries(ccByState)){
  const before=state[stateKey];
  if(!midi(0xb0,cc,32))fail(`CC${cc} was not consumed for ${stateKey}`);
  if(state[stateKey]===before)fail(`CC${cc} did not change ${stateKey}`);
  if(state[stateKey]!==Object.keys(ccByState).length&&state[stateKey]==null)fail(`CC${cc} left ${stateKey} undefined`);
}
near(state.wetness,32/127,1e-12,"CC16 wetness");
near(state.openness,32/127,1e-12,"CC17 openness");
if(state.distance!==Math.round(1+(32/127)*599))fail(`CC18 distance mapping wrong: ${state.distance}`);
if(state.reflections!==Math.round(1+(32/127)*15))fail(`CC19 reflections mapping wrong: ${state.reflections}`);
near(state.level,32/127,1e-12,"CC7 level");
midi(0xb0,11,96);near(state.expression,96/127,1e-12,"CC11 expression");
if(midi(0x90,60,100))fail("Echo Canyon consumed a Note On instead of leaving notes alone");
if(midi(0xb0,64,127))fail("Echo Canyon consumed CC64 sustain");

// Free operation: delay spacing is the acoustic round trip and ignores transport tempo.
const uiState={...def.defaults,distance:45,openness:.55,wetness:.38,reflections:6,level:1,expression:1,sync:false,division:"1/8"};
def.setState({runtime,state:{...uiState}});
const freeDelay=user.taps[0].d.delayTime.value;
const freeExpected=Math.min(5.8,Math.max(.002,(2*45/343)*1+((0%3)-1)*.012*(1-.55)+((0%2)?1:-1)*.004*.55));
near(freeDelay,freeExpected,1e-9,"free acoustic delay");
transport.bpm=60;
def.setState({runtime,state:{...uiState}});
near(user.taps[0].d.delayTime.value,freeDelay,1e-9,"free delay must ignore transport tempo");

// Synchronized operation: quarter note = 24 PPQN pulses, division derived from transport.
transport.bpm=120;
def.setState({runtime,state:{...uiState,sync:true,division:"1/8"}});
near(user.taps[0].d.delayTime.value,0.25,1e-9,"1/8 at 120 BPM");
near(user.taps[1].d.delayTime.value,0.25*(1+(.22*(1-.55)+.78*.55+.16)),1e-9,"second reflection keeps the acoustic spacing ratio");

transport.bpm=60;
emitPulse(24);
near(user.taps[0].d.delayTime.value,0.5,1e-9,"1/8 at 60 BPM after a transport quarter boundary");
transport.bpm=90;
emitPulse(25);
near(user.taps[0].d.delayTime.value,0.5,1e-9,"off-grid pulses must not advance the synchronized delay");
emitPulse(48);
near(user.taps[0].d.delayTime.value,12/24*(60/90),1e-9,"next quarter boundary applies the new transport tempo");

def.setState({runtime,state:{...uiState,sync:true,division:"1/16"}});
transport.bpm=120;
emitPulse(72);
near(user.taps[0].d.delayTime.value,0.125,1e-9,"1/16 at 120 BPM");
def.setState({runtime,state:{...uiState,sync:true,division:"1/1"}});
transport.bpm=240;
emitPulse(96);
near(user.taps[0].d.delayTime.value,1,1e-9,"1/1 at 240 BPM");

// Persistence keeps free/synchronized mode, division and the MIDI-written values.
const persisted={...user.state,wetness:.42};
const saved=def.serialize({state:persisted});
const restored=def.restore({saved});
if(restored.sync!==true||restored.division!=="1/1")fail("synchronized state did not persist");
near(restored.wetness,.42,1e-12,"wetness persistence");
near(restored.level,persisted.level,1e-12,"level persistence");
const migrated=def.restore({saved:{wetness:.2,openness:.3,environment:.9,mix:.7}});
near(migrated.wetness,.2,1e-12,"legacy mix alias");
if(migrated.division!=="1/8")fail("restore did not fall back to a valid division");

// Lifecycle: destroy releases the transport subscription and disconnects every tap.
def.destroy({runtime});
if(pulseListeners.size!==0)fail("destroy left the transport subscription active");
const nodes=[user.input,user.direct,user.echoBus,user.output,...user.taps.flatMap(t=>[t.d,t.f,t.g,t.p])];
if(nodes.some(n=>!n.disconnected))fail("destroy left an audio node connected");

console.log("Echo Canyon MIDI smoke passed — CC7/CC11/CC16-19 write module state, synchronized divisions derive only from PatchTransport 24-PPQN pulses, free mode ignores tempo, state persists, lifecycle cleans up");
