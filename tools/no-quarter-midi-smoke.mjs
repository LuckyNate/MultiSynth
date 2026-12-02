import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

// No Quarter contract: electric-piano-style polyphonic instrument. Real MIDI controls
// notes, velocity, pitch, sustain, expression and its tone/character parameters, and a
// UI control and its MIDI mapping address the same authoritative module state.

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const assets=path.join(repo,"app/src/main/assets");
const read=rel=>fs.readFileSync(path.join(assets,rel),"utf8");

class Param{
  constructor(v=0){this.value=v}
  setTargetAtTime(v){this.value=v}
  setValueAtTime(v){this.value=v}
  linearRampToValueAtTime(v){this.value=v}
  exponentialRampToValueAtTime(v){this.value=v}
  cancelScheduledValues(){}
}
class Node{
  constructor(ctx){this.context=ctx;this.frequency=new Param(440);this.detune=new Param(0);this.gain=new Param(1);this.Q=new Param(1);this.delayTime=new Param(0);this.offset=new Param(0);this.threshold=new Param();this.knee=new Param();this.ratio=new Param();this.attack=new Param();this.release=new Param();this.playbackRate=new Param(1);this.curve=null;this.buffer=null;this.stoppedAt=null}
  connect(n){return n}
  disconnect(){}
  start(){}
  stop(t=0){this.stoppedAt=t}
  setPeriodicWave(){}
  getChannelData(){return new Float32Array(128)}
}
class AudioContext{
  constructor(){this.currentTime=1;this.sampleRate=48000;this.state="running";this.destination=new Node(this)}
  createGain(){return new Node(this)}
  createOscillator(){return new Node(this)}
  createBiquadFilter(){return new Node(this)}
  createWaveShaper(){return new Node(this)}
  createDelay(){return new Node(this)}
  createDynamicsCompressor(){return new Node(this)}
  createBufferSource(){return new Node(this)}
  createBuffer(){return {getChannelData:()=>new Float32Array(128)}}
  createPeriodicWave(){return {}}
  resume(){return Promise.resolve()}
}
const S={
  oscillator:(ctx,type="sine",frequency=null)=>{const n=new Node(ctx);n.type=["sine","square","triangle","sawtooth"].includes(type)?type:"sine";if(Number.isFinite(Number(frequency)))n.frequency.value=Number(frequency);return n},
  noise:(ctx)=>new Node(ctx),
  bufferSource:(ctx,buffer=null)=>{const n=new Node(ctx);n.buffer=buffer;return n},
  shapedBuffer:(_ctx,length,shape)=>({length,samples:Array.from({length},(_,i)=>shape(i,length))}),
  voiceEnvelope:(ctx,state)=>{const node=new Node(ctx);return{node,gateOn(){},gateOff(){return ctx.currentTime+Math.max(.001,Number(state.release)||.08)+.002},forceOff(){return ctx.currentTime},setState(){}}}
};
const ids={PURE_SYNTH:"puresynth",QUAD_SYNTH:"quadsynth",NO_QUARTER:"no-quarter",themeFor:x=>x};
const prefabs={ADSR_DEFAULTS:{attack:.005,decay:.08,sustain:1,release:.08},adsr:(o={})=>({id:"adsr",kind:"prefab",label:"ENVELOPE",controls:[
  {id:"adsr-attack",control:"knob",state:"attack",label:"ATTACK",value:{default:.005,min:0,max:10,step:.001},meta:{...(o.meta||{}),stage:"attack"}},
  {id:"adsr-decay",control:"knob",state:"decay",label:"DECAY",value:{default:.08,min:0,max:10,step:.001},meta:{...(o.meta||{}),stage:"decay"}},
  {id:"adsr-sustain",control:"knob",state:"sustain",label:"SUSTAIN",value:{default:1,min:0,max:1,step:.01},meta:{...(o.meta||{}),stage:"sustain"}},
  {id:"adsr-release",control:"knob",state:"release",label:"RELEASE",value:{default:.08,min:0,max:10,step:.001},meta:{...(o.meta||{}),stage:"release"}}
]}),performanceKeyboard:()=>({id:"keyboard",kind:"prefab",label:"KEYBOARD",meta:{}}),selector:o=>({id:o.id,kind:"prefab",controls:[]})};
const defs=new Map();let surface=null;
const contract={define:def=>defs.set(def.type,def),getDefinition:t=>defs.get(t)||{},defineSurface:(_t,s)=>{surface=s},getSurface:()=>surface};
const context={console,Math,Number,String,Boolean,Array,Object,Map,Set,Float32Array,Promise,setTimeout,clearTimeout,setInterval,clearInterval,window:null,MultiSynth:{ModuleIds:ids,ModuleContract:contract,ControlPrefabs:prefabs,DspSources:S}};
context.window=context;
vm.createContext(context);
const load=rel=>vm.runInContext(read(rel),context,{filename:rel});
load("modules/carrier-engine.js");
load("modules/no-quarter.js");

const def=defs.get(ids.NO_QUARTER);
if(!def)throw new Error("No Quarter runtime definition missing");
if(typeof def.midiMessage!=="function")throw new Error("No Quarter has no real MIDI receiver");
if(typeof def.noteOn!=="function"||typeof def.noteOff!=="function")throw new Error("No Quarter has no MIDI note handlers");
if(!surface)throw new Error("No Quarter surface missing");

// The face must consume the canonical surface, not the retired ModuleBuilder catalog.
const uiSource=read("no-quarter-ui.js");
if(uiSource.includes("ModuleBuilderDefinitions"))throw new Error("No Quarter face still reads the retired ModuleBuilder catalog");
if(!uiSource.includes("getSurface"))throw new Error("No Quarter face does not read its ModuleContract surface");

// Every user-facing parameter carries its CC mapping, and no defined standard CC is repurposed.
const EXPECTED_CC={clean:17,bell:18,bark:19,noise:20,crackle:21,crackleMicro:22,crackleTick:23,cracklePop:24,crackleDust:25,crackleArc:26,haunt:71,darkness:74,current:76,water:77,carrier:27,level:7};
const flat=[];for(const c of surface.controls||[])if(c?.kind==="prefab"){for(const child of c.controls||[])flat.push(child)}else flat.push(c);
const ccOf=id=>flat.find(c=>c?.id===id||c?.state===id)?.meta?.midi?.cc;
for(const [id,cc] of Object.entries(EXPECTED_CC))if(ccOf(id)!==cc)throw new Error(`${id} control is missing CC${cc}`);
for(const [stage,cc] of Object.entries({attack:73,decay:75,sustain:16,release:72}))if(ccOf(stage)!==cc)throw new Error(`${stage} envelope control is missing CC${cc}`);
if(flat.some(c=>c?.meta?.midi?.cc===70))throw new Error("No Quarter assigns a parameter to CC70 Sound Variation");
if(flat.every(c=>!c?.label))throw new Error("No Quarter surface has no face controls");

const ctx=new AudioContext();
const state={...def.defaults};
let input=null,output=null;
const user=def.create({context:ctx,state,setInput:n=>input=n,setOutput:n=>output=n});
const runtime={type:ids.NO_QUARTER,user,node:{hasUpstream:false}};
if(!input||!output)throw new Error("No Quarter runtime endpoints missing");
if(!user.nq)throw new Error("No Quarter tine/tonebar voice chain missing");
const midi=(status,data1,data2=0)=>def.midiMessage({runtime,state},{status,data1,data2});
const near=(actual,expected,tolerance,label)=>{if(Math.abs(actual-expected)>tolerance)throw new Error(`${label}: expected ${expected}, got ${actual}`)};

// Notes + velocity.
if(!def.noteOn({runtime,state},60,20))throw new Error("Note On was not consumed");
const soft=user.voices.get("60");
if(!soft)throw new Error("Note On did not create a note-keyed voice");
if(soft.sources.length<4)throw new Error(`Rhodes voice must create tine/tonebar/upper/hammer partials, got ${soft.sources.length}`);
near(soft.velocity,20/127,1e-9,"soft velocity");
const softTine=soft.gains[0].gain.value;
def.noteOff({runtime,state},60);
if(user.voices.has("60"))throw new Error("Note Off left the voice registered");
if(soft.sources.every(o=>o.stoppedAt==null))throw new Error("Note Off did not stop the voice sources");
def.noteOn({runtime,state},61,120);
const hard=user.voices.get("61");
near(hard.velocity,120/127,1e-9,"hard velocity");
if(!(hard.gains[0].gain.value>softTine))throw new Error("velocity did not scale the tine amplitude");
def.noteOff({runtime,state},61);

// Sustain pedal holds released notes, pedal-up releases them.
def.noteOn({runtime,state},62,100);
midi(0xb0,64,127);
if(!state.sustainPedal)throw new Error("CC64 did not engage sustain pedal");
def.noteOff({runtime,state},62);
if(!user.voices.has("62")||!user.sustained.has("62"))throw new Error("sustain pedal did not hold the released note");
midi(0xb0,64,0);
if(user.voices.has("62")||user.sustained.has("62"))throw new Error("pedal-up did not release the sustained note");

// Pitch Bend retunes active voices.
def.noteOn({runtime,state},64,110);
const bendVoice=user.voices.get("64"),bendSource=bendVoice.sources.find(o=>Number(o.frequency.value)>0),before=Number(bendSource.frequency.value);
midi(0xe0,127,127);
if(state.pitchBend<1.9||state.pitchBend>2.01)throw new Error("Pitch Bend range/state failed");
if(!(Number(bendSource.frequency.value)>before))throw new Error("Pitch Bend did not retune the active voice");

// Expression, level, modulation.
midi(0xb0,11,80);near(state.expression,80/127,1e-9,"CC11 expression");
midi(0xb0,7,48);near(state.level,48/127,1e-9,"CC7 level");
midi(0xb0,1,90);near(state.modulation,90/127,1e-9,"CC1 modulation");

// Character parameters over real MIDI CC.
for(const [cc,key] of Object.entries({17:"clean",18:"bell",19:"bark",20:"noise",21:"crackle",22:"crackleMicro",23:"crackleTick",24:"cracklePop",25:"crackleDust",26:"crackleArc",71:"haunt",76:"current",77:"water"})){
  def.setState({runtime,state});
  midi(0xb0,Number(cc),64);
  near(state[key],64/127*100,1e-9,`CC${cc} ${key}`);
}
midi(0xb0,74,0);near(state.darkness,100,1e-9,"CC74 brightness 0 is full darkness");
midi(0xb0,74,127);near(state.darkness,0,1e-9,"CC74 full brightness is no darkness");
midi(0xb0,16,64);near(state.sustain,64/127,1e-9,"CC16 sustain level");
midi(0xb0,27,32);near(state.carrier,32/127,1e-9,"CC27 carrier blend");
midi(0xb0,73,64);near(state.attack,64/127*4,1e-9,"CC73 attack");
midi(0xb0,72,32);near(state.release,32/127*4,1e-9,"CC72 release");
midi(0xb0,75,96);near(state.decay,96/127*4,1e-9,"CC75 decay");

// CC70 Sound Variation must never act as a No Quarter parameter.
const sustainBefore=state.sustain;
if(midi(0xb0,70,0)!==false)throw new Error("No Quarter accepted CC70 Sound Variation as a parameter");
near(state.sustain,sustainBefore,1e-12,"CC70 left sustain untouched");

// Character state reaches the live DSP, and UI state and MIDI state are the same state.
state.haunt=100;state.darkness=80;state.water=60;state.current=40;
def.setState({runtime,state});
near(user.nq.dark.frequency.value,520+Math.pow(.2,2.3)*18500,1e-6,"darkness reached the filter");
if(!(user.nq.feedback.gain.value>0))throw new Error("haunt did not reach the pickup feedback path");
if(!(user.nq.wet.gain.value>0))throw new Error("water did not reach the wet stage");
if(!(user.nq.lfo.frequency.value>0))throw new Error("current did not reach the movement LFO");

// All Notes Off clears held and sustained notes and closes the pedal.
midi(0x90,66,100);midi(0xb0,64,127);midi(0x80,66,0);
if(!user.sustained.size)throw new Error("panic setup did not sustain a note");
midi(0xb0,123,0);
if(user.voices.size||user.sustained.size||state.sustainPedal)throw new Error("All Notes Off did not clear voices and sustain");
midi(0x90,67,100);
if(!user.voices.has("67"))throw new Error("No Quarter stopped accepting notes after panic");
midi(0xb0,120,0);
if(user.voices.size)throw new Error("All Sound Off did not clear voices");

// Persistence: the authoritative state round-trips, including every character parameter.
const saved=def.serialize({state}),restored=def.restore({saved});
for(const key of ["clean","bell","bark","noise","crackle","crackleMicro","crackleTick","cracklePop","crackleDust","crackleArc","water","current","haunt","darkness","carrier","level","sustain","attack","decay","release"])near(restored[key],state[key],1e-12,`${key} persistence`);

// Lifecycle: destroy stops voices and releases the crackle schedulers.
def.noteOn({runtime,state},70,100);
def.destroy({runtime});
if(user.voices.size)throw new Error("destroy left voices registered");
if(Object.keys(user.crackleTimers||{}).length)throw new Error("destroy left crackle schedulers running");

console.log("No Quarter MIDI smoke passed — Rhodes voice per note with velocity, sustain/pitch/expression, character CCs on the same state the face writes, defined standard CCs respected, persistence and panic clean");
