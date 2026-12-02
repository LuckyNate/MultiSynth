import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

// Unstable Diffusion real-MIDI performance smoke.
// Proves the musician-facing behavior named in modules.md: Note On/Off + velocity,
// Pitch Bend, modulation, expression, sustain and explicit parameter CCs all address
// the same authoritative state the UI binds to, and lifecycle/panic never leaves a
// stuck resonant voice.

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const source=fs.readFileSync(path.join(repo,"app/src/main/assets/modules/unstable-diffusion.js"),"utf8");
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
  constructor(ctx){this.context=ctx;this.gain=new Param(1);this.frequency=new Param(0);this.detune=new Param(0);this.Q=new Param(0);this.offset=new Param(0);this.curve=null;this.oversample="none";this.type="sine";this.fftSize=0}
  connect(n){return n}
  disconnect(){}
  start(){}
  stop(){}
}
class AudioContext{
  constructor(){this.currentTime=0;this.sampleRate=48000;this.state="running";this.destination=new Node(this)}
  createGain(){return new Node(this)}
  createOscillator(){return new Node(this)}
  createBiquadFilter(){return new Node(this)}
  createWaveShaper(){return new Node(this)}
  createAnalyser(){return new Node(this)}
  createScriptProcessor(){const n=new Node(this);n.onaudioprocess=null;return n}
  resume(){return Promise.resolve()}
}
const DspSources={
  oscillator:(ctx)=>{const n=new Node(ctx);n.__osc=true;return n},
  liveNoise:(ctx)=>{const n=new Node(ctx);n.__noise=true;n.onaudioprocess=()=>{};return n}
};
const ids={UNSTABLE_DIFFUSION:"unstable-diffusion"};
const prefabs={performanceKeyboard:()=>({kind:"prefab",id:"keyboard",controls:[]})};
const contract={define:d=>{def=d},defineSurface:(_t,s)=>{surface=s}};
const events=[];
const context={
  console,Math,Number,String,Boolean,Array,Object,Map,Set,Float32Array,Promise,
  CustomEvent:class{constructor(type,o={}){this.type=type;this.detail=o.detail}},
  dispatchEvent(e){events.push(e);return true},
  window:null,
  MultiSynth:{ModuleIds:ids,ModuleContract:contract,ControlPrefabs:prefabs,DspSources}
};
context.window=context;
vm.createContext(context);
vm.runInContext(source,context,{filename:"modules/unstable-diffusion.js"});

if(!def)throw new Error("Unstable Diffusion definition missing");
if(!surface)throw new Error("Unstable Diffusion surface missing");
if(def.version!=="module-builder-6-real-midi-performance")throw new Error(`unexpected Unstable Diffusion version ${def.version}`);
for(const handler of ["create","setState","noteOn","noteOff","midiMessage","panic","destroy","serialize","restore"])if(typeof def[handler]!=="function")throw new Error(`Unstable Diffusion is missing ${handler}`);
if(!def.resources?.includes("midi"))throw new Error("Unstable Diffusion does not declare the MIDI resource");
if(surface.package?.behavior?.role!=="generator-processor")throw new Error("Unstable Diffusion lost its generator/processor role");
if(surface.sources?.find(x=>x.id==="source.midi")?.type!=="midiInput")throw new Error("Unstable Diffusion surface is missing real MIDI input");

// The parameter CC map is explicit, complete and matches the surface bindings.
const CC_STATE={16:["pitchAttraction",0,100],17:["harmonicSelection",0,100],18:["focus",0,100],19:["noiseRejection",0,100],20:["phaseCoherence",0,100],21:["amplitudeShape",0,100],22:["temporalCoherence",0,100],23:["transient",0,100],24:["stepStrength",0,100],25:["noiseMix",0,1]};
for(const [cc,[key]] of Object.entries(CC_STATE)){
  const control=surface.controls.find(c=>c?.state===key);
  if(!control)throw new Error(`no UI control owns state ${key}`);
  if(control.meta?.midi?.cc!==Number(cc))throw new Error(`${key} is not mapped to CC${cc}`);
}
for(const [key,cc] of Object.entries({level:7})){
  const control=surface.controls.find(c=>c?.state===key);
  if(control?.meta?.midi?.cc!==cc)throw new Error(`${key} is not mapped to CC${cc}`);
}
const record=surface.controls.find(c=>c?.state==="recording");
if(record?.meta?.midi?.cc!==26)throw new Error("HOLD RECORD is not mapped to the CC26 gate");
if(surface.controls.find(c=>c?.state==="modulation")||surface.controls.find(c=>c?.state==="expression"))throw new Error("modulation/expression must be MIDI performance inputs, not extra front-panel controls");

const ctx=new AudioContext(),state={...def.defaults};
let input=null,output=null;
const user=def.create({context:ctx,state,setInput:n=>input=n,setOutput:n=>output=n});
const runtime={instanceId:"ud-smoke",type:ids.UNSTABLE_DIFFUSION,user};
if(!input||!output)throw new Error("Unstable Diffusion runtime endpoints missing");
if(!user.gate||!user.mixBus)throw new Error("Unstable Diffusion performance gate is missing from the signal path");
if(user.gate.gain.value!==0)throw new Error("Unstable Diffusion started with an open performance gate");
if(user.filters.length!==8)throw new Error("the 8-band diffusion bank is missing");
if(typeof user.noise.onaudioprocess!=="function")throw new Error("the live-noise carrier fallback is missing");

const midi=(status,data1,data2=0)=>def.midiMessage({runtime,state},{status,data1,data2});
const near=(actual,expected,tolerance,label)=>{if(Math.abs(actual-expected)>tolerance)throw new Error(`${label}: expected ${expected}, got ${actual}`)};
const hz=note=>440*Math.pow(2,(note-69)/12);

// 1. Note On creates a velocity-bearing voice, opens the gate and tunes the bank.
if(midi(0x90,60,100)!==true)throw new Error("Note On was not consumed");
if(user.voices.size!==1||!user.held.has("60"))throw new Error("Note On did not register a held voice");
if(user.voices.get("60").velocity!==100)throw new Error("Note On velocity did not reach the voice");
near(user.gate.gain.value,100/127,1e-12,"velocity gate");
near(user.filters[0].filter.frequency.value,hz(60),1e-6,"band 1 tuned to the played note");
near(user.filters[3].filter.frequency.value,hz(60)*4,1e-6,"band 4 tuned to its harmonic");

// 2. Note Off releases the voice, closes the gate and leaves no stuck resonance.
if(midi(0x80,60,0)!==true)throw new Error("Note Off was not consumed");
if(user.voices.size||user.held.size)throw new Error("Note Off left a stuck voice");
if(user.gate.gain.value!==0)throw new Error("Note Off left the resonant gate open");

// 3. CC64 sustain holds a released note until the pedal is released.
midi(0x90,64,90);
midi(0xb0,64,127);
if(!state.sustainPedal)throw new Error("CC64 did not engage the sustain pedal");
midi(0x80,64,0);
if(user.voices.size!==1||!user.sustained.has("64"))throw new Error("CC64 did not hold the released note");
if(user.gate.gain.value===0)throw new Error("CC64 sustain closed the gate for a held note");
midi(0xb0,64,0);
if(state.sustainPedal||user.voices.size||user.sustained.size)throw new Error("CC64 pedal-up did not release the sustained note");
if(user.gate.gain.value!==0)throw new Error("CC64 pedal-up left the gate open");

// 4. Pitch Bend updates authoritative state and retunes active voices.
midi(0x90,60,100);
const beforeBend=user.filters[0].filter.frequency.value;
midi(0xe0,127,127);
if(state.pitchBend<1.98)throw new Error(`Pitch Bend state did not reach +2 semitones (${state.pitchBend})`);
near(user.filters[0].filter.frequency.value,hz(62),0.6,"bent band retune");
if(!(user.filters[0].filter.frequency.value>beforeBend))throw new Error("Pitch Bend did not raise the resonant band");
midi(0xe0,0,0);
if(state.pitchBend>-1.98)throw new Error(`Pitch Bend state did not reach -2 semitones (${state.pitchBend})`);
near(user.filters[0].filter.frequency.value,hz(58),0.6,"negative bent band retune");
midi(0xe0,0,64);
near(state.pitchBend,0,1e-12,"pitch bend centre");

// 5. CC1/CC7/CC11 are real MIDI performance controls over the same state.
midi(0xb0,1,64);
near(state.modulation,64/127,1e-12,"CC1 modulation state");
midi(0xb0,7,32);
near(state.level,32/127,1e-12,"CC7 level state");
midi(0xb0,11,96);
near(state.expression,96/127,1e-12,"CC11 expression state");
near(user.out.gain.value,(32/127)*(96/127),2e-3,"CC7/CC11 output gain");
midi(0xb0,7,127);midi(0xb0,11,127);

// 6. Every explicit parameter CC writes its authoritative state key.
for(const [cc,[key,min,max]] of Object.entries(CC_STATE)){
  midi(0xb0,Number(cc),127);
  near(state[key],max,1e-9,`CC${cc} ${key} maximum`);
  midi(0xb0,Number(cc),0);
  near(state[key],min,1e-9,`CC${cc} ${key} minimum`);
}
// CC25 drives the equal-power jack/noise carrier mix itself, not just its state.
midi(0xb0,25,127);
near(state.noiseMix,1,1e-12,"CC25 noise mix state");
near(user.noiseGain.gain.value,1,1e-9,"CC25 full noise carrier");
near(user.inputGain.gain.value,0,1e-9,"CC25 silent jack carrier");
midi(0xb0,25,0);
near(user.inputGain.gain.value,1,1e-9,"CC25 jack-only carrier");
// A UI write and the CC mapping address the same key: the surface step still applies.
state.focus=77;
def.setState({runtime,state,patch:{focus:77}});
near(user.state.focus,77,1e-12,"UI state write reaches the runtime");

// 7. CC26 gates the existing hold-record action instead of inventing a new one.
events.length=0;
midi(0xb0,26,127);
if(!state.recording||!events.some(e=>e.detail?.recording===true))throw new Error("CC26 did not start PCM recording");
midi(0xb0,26,0);
if(state.recording||!events.some(e=>e.detail?.recording===false))throw new Error("CC26 did not stop PCM recording");

// 8. Panic clears held/sustained/voices and the gate, but the instrument keeps working.
midi(0x90,67,120);midi(0xb0,64,127);midi(0x80,67,0);
if(!user.voices.size||!user.sustained.size)throw new Error("panic setup failed");
if(midi(0xb0,123,0)!==true)throw new Error("All Notes Off was not consumed");
if(user.voices.size||user.held.size||user.sustained.size||state.sustainPedal)throw new Error("All Notes Off left performance state behind");
if(user.gate.gain.value!==0)throw new Error("All Notes Off left the gate open");
midi(0x90,69,80);
if(user.gate.gain.value===0)throw new Error("the instrument stopped responding to notes after panic");
def.panic({runtime,state});

// 9. Persistence keeps parameters, drops transient performance state.
midi(0x90,70,100);
midi(0xe0,127,127);
state.recording=true;
const saved=def.serialize({state}),restored=def.restore({saved});
if(restored.recording!==false)throw new Error("recording was persisted");
if(restored.pitchBend!==0)throw new Error("pitch bend was persisted as a stuck bend");
near(restored.focus,state.focus,1e-12,"focus persistence");
near(restored.noiseMix,state.noiseMix,1e-12,"noiseMix persistence");
near(restored.level,state.level,1e-12,"level persistence");
if(Object.prototype.hasOwnProperty.call(restored,"seed"))throw new Error("transient noise seed was persisted");

// 10. Destroy stops the bank, clears the performance set and never throws.
def.destroy({runtime});
if(user.voices.size||user.held.size||user.sustained.size)throw new Error("destroy left performance state behind");

console.log("unstable diffusion: real MIDI Note On/Off + velocity, CC1/7/11/64, Pitch Bend, parameter CC16–CC25 and CC26 record gate drive the same authoritative state the UI writes; panic/persist/destroy leave no stuck voice");
