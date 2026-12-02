import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

// RanDrone real-MIDI contract smoke. Proves the generative instrument follows
// standard MIDI performance semantics (Note On/Off + velocity, Pitch Bend, CC1,
// CC7, CC11, All Notes Off) and that its explicit parameter CCs address the same
// authoritative state the front panel writes. Transport-synced events must come
// from PatchTransport lookahead pulses, never a module-local timer.

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const source=fs.readFileSync(path.join(repo,"app/src/main/assets/modules/randrone.js"),"utf8");
const fail=message=>{throw new Error(message)};
const near=(actual,expected,tolerance,label)=>{if(Math.abs(actual-expected)>tolerance)fail(`${label}: expected ${expected}, got ${actual}`)};

class Param{
  constructor(v=0){this.value=v;this.ramps=[]}
  setValueAtTime(v){this.value=v;return this}
  setTargetAtTime(v){this.value=v;return this}
  linearRampToValueAtTime(v){this.value=v;return this}
  exponentialRampToValueAtTime(v){this.value=v;this.ramps.push(v);return this}
  cancelScheduledValues(){return this}
}
class Node{
  constructor(ctx){this.context=ctx;this.frequency=new Param(440);this.detune=new Param(0);this.gain=new Param(1);this.Q=new Param(1);this.delayTime=new Param(0);this.type="sine";this.started=false;this.stopped=false;this.disconnected=false;this.onended=null}
  connect(n){return n}
  disconnect(){this.disconnected=true}
  start(){this.started=true}
  stop(){this.stopped=true}
  setPeriodicWave(){}
}
class AudioContext{
  constructor(){this.currentTime=0;this.sampleRate=48000}
  createGain(){return new Node(this)}
  createOscillator(){return new Node(this)}
  createBiquadFilter(){return new Node(this)}
  createDelay(){return new Node(this)}
  createPeriodicWave(real,imag){return{real:Array.from(real||[]),imag:Array.from(imag||[])}}
}

const deterministicMath=Object.create(Math);
deterministicMath.random=()=>0.5;

let def=null,surface=null;
const handlers=new Set();
const ids={RANDRONE:"randrone"};
const contract={define:d=>{def=d},defineSurface:(_type,s)=>{surface=s}};
const prefabs={ADSR_DEFAULTS:{attack:.005,decay:.08,sustain:1,release:.08},adsr:()=>({kind:"prefab",id:"adsr",controls:[]}),performanceKeyboard:()=>({kind:"prefab",id:"keyboard",controls:[]}),selector:o=>({kind:"prefab",id:o.id,controls:(o.options||[]).map(v=>({id:`${o.id}-${v}`,control:"button",state:o.state,label:v,value:{value:v},meta:{}}))})};
const dsp={
  oscillator:(ctx,type="sine",frequency=null)=>{const n=new Node(ctx);n.type=type;if(Number.isFinite(Number(frequency)))n.frequency.value=Number(frequency);return n},
  noise:(ctx)=>new Node(ctx),
  bufferSource:(ctx)=>new Node(ctx)
};
const transport={subscribeScheduledPulse(fn){handlers.add(fn);return()=>handlers.delete(fn)}};
const context={console,Math:deterministicMath,Number,String,Boolean,Array,Object,Map,Set,Float32Array,window:null,
  MultiSynth:{ModuleIds:ids,ModuleContract:contract,ControlPrefabs:prefabs,DspSources:dsp,PatchTransport:transport}};
context.window=context;
vm.createContext(context);
vm.runInContext(source,context,{filename:"modules/randrone.js"});

if(!def)fail("Randrone runtime definition missing");
if(!surface)fail("Randrone surface missing");
if(def.version!=="real-midi-5")fail(`unexpected Randrone runtime version ${def.version}`);
if(surface.version!==7)fail(`unexpected Randrone surface version ${surface.version}`);
if(!def.resources?.includes("midi"))fail("Randrone does not declare the MIDI resource");
if(typeof def.midiMessage!=="function")fail("Randrone has no real MIDI receiver");
if(!surface.sources?.some(s=>s?.type==="midiInput"))fail("Randrone surface is missing a real MIDI input source");

const controls=new Map();
const collect=(list)=>{for(const c of list||[]){if(c?.kind==="prefab"){collect(c.controls);continue}if(c?.state)controls.set(c.state,c)}};
collect(surface.controls);
const CC_TABLE={1:"chaos",7:"level",11:"expression",16:"activity",17:"density",18:"length",19:"pitch",20:"bright",21:"noise",22:"drift",23:"probability"};
for(const [cc,key] of Object.entries(CC_TABLE)){
  const control=controls.get(key);
  if(!control)fail(`Randrone is missing the ${key} control`);
  if(Number(control.meta?.midi?.cc)!==Number(cc))fail(`${key} is not mapped to CC${cc} (found ${control.meta?.midi?.cc})`);
}

const ctx=new AudioContext();
const state={...def.defaults,running:true,division:"1/8",probability:100,density:4};
let input=null,output=null;
const user=def.create({context:ctx,state,setInput:n=>input=n,setOutput:n=>output=n});
const runtime={type:ids.RANDRONE,user,node:{hasUpstream:false},state};
if(!input||!output)fail("Randrone runtime endpoints missing");
if(!user.expression?.gain)fail("Randrone expression stage missing");
if(handlers.size!==1)fail(`Randrone must hold exactly one transport subscription, got ${handlers.size}`);
const midi=(status,data1,data2=0)=>def.midiMessage({runtime,state},{status,data1,data2});

// Note On creates exactly one velocity-shaped random event; Note Off is consumed.
state.level=100;
const before=user.nodes.length;
if(!def.noteOn({runtime,state},60,127))fail("Note On was not consumed");
if(user.nodes.length<=before)fail("Note On did not create a random event");
near(user.velocityScale,1,1e-12,"Note On velocity scale");
const peakFull=user.lastPeak;
if(!(peakFull>0))fail("Note On event produced no audible peak");
def.noteOn({runtime,state},60,20);
near(user.velocityScale,20/127,1e-12,"low Note On velocity scale");
near(user.lastPeak/peakFull,20/127,1e-9,"velocity must scale the event peak linearly");
if(def.noteOff({runtime,state},60)!==true)fail("Note Off was not consumed");

// Pitch Bend is real 14-bit and retunes generated material.
if(!midi(0xe0,127,127))fail("Pitch Bend was not consumed");
near(state.pitchBend,2,1e-3,"Pitch Bend state");
const centerHzOf=()=>{const start=user.nodes.length;def.noteOn({runtime,state},60,127);const osc=user.nodes.slice(start).find(n=>n.frequency&&n.frequency.value>0);return osc?osc.frequency.value:null};
const bentHz=centerHzOf();
state.pitchBend=0;
const plainHz=centerHzOf();
const ratio=bentHz/plainHz;
if(!(ratio>3.9&&ratio<4.1))fail(`Pitch Bend did not transpose generated material by two octaves at full bend (ratio ${ratio})`);
if(!midi(0xe0,0,64))fail("Pitch Bend centre was not consumed");
near(state.pitchBend,0,1e-3,"Pitch Bend centre");

// Standard continuous controllers address the module's own state.
if(!midi(0xb0,1,64))fail("CC1 was not consumed");
near(state.chaos,64/127*100,1e-9,"CC1 chaos");
if(!midi(0xb0,7,32))fail("CC7 was not consumed");
near(state.level,32/127*100,1e-9,"CC7 level");
if(!midi(0xb0,11,96))fail("CC11 was not consumed");
near(state.expression,96/127,1e-12,"CC11 expression");
near(user.expression.gain.value,96/127,1e-9,"CC11 expression gain");

// Explicit parameter CCs write exactly their own authoritative state key.
const PARAM_CC={16:["activity",100],17:["density",8],18:["length",100],19:["pitch",100],20:["bright",100],21:["noise",100],22:["drift",100],23:["probability",100]};
for(const [cc,[key,expected]] of Object.entries(PARAM_CC)){
  if(!midi(0xb0,Number(cc),127))fail(`CC${cc} (${key}) was not consumed`);
  near(Number(state[key]),expected,1e-9,`CC${cc} ${key}`);
}
if(midi(0xb0,64,127)!==false)fail("CC64 sustain must be refused (random events have no sustain mechanism)");
if(midi(0xb0,99,64)!==false)fail("an unmapped CC was incorrectly consumed");

// All Notes Off / All Sound Off panic stops generated voices.
def.noteOn({runtime,state},62,127);
if(!user.nodes.length)fail("panic setup failed");
if(!midi(0xb0,123,0))fail("All Notes Off was not consumed");
if(user.nodes.length)fail("All Notes Off left generated nodes running");
if(state.running!==true)fail("panic must not stop the generator's RUN state");
if(midi(0xb0,120,0)!==true)fail("All Sound Off was not consumed");

// Transport pulses are the only event clock: division-locked, probability-gated.
state.division="1/4";state.probability=100;state.density=4;
user.nodes.length=0;
for(const fn of handlers)fn({pulse:12,time:1.0});
if(user.nodes.length)fail("a non-division transport pulse started an event");
for(const fn of handlers)fn({pulse:24,time:2.0});
if(!user.nodes.length)fail("a division-locked transport pulse did not start an event");
state.probability=0;user.nodes.length=0;
for(const fn of handlers)fn({pulse:48,time:3.0});
if(user.nodes.length)fail("PROBABILITY 0 still generated an event");

// Persistence and lifecycle.
state.level=41;state.division="1/16";state.pitchBend=1.5;
const saved=def.serialize({state});
const restored=def.restore({saved});
near(restored.level,41,1e-9,"level persistence");
if(restored.division!=="1/16")fail("division persistence failed");
near(restored.pitchBend,0,1e-12,"transient pitch bend must reset on restore");
for(const key of ["activity","density","length","pitch","bright","noise","drift","probability"])if(!(key in restored))fail(`restore dropped ${key}`);
def.destroy({runtime});
if(handlers.size!==0)fail("destroy left the transport subscription attached");
if(!user.input.disconnected||!user.expression.disconnected)fail("destroy did not disconnect the module nodes");

console.log("randrone: real MIDI note/velocity/pitch-bend/CC performance and parameter CCs drive one state; event timing comes only from shared transport pulses; panic, persistence and destroy are clean");
