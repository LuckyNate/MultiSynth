import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

// Keyless88 contract: an alternative continuous performance surface with conventional
// real-MIDI semantics. Note On sets pitch/velocity amplitude, Note Off clears that hold
// without stopping the continuous source, Pitch Bend and standard CCs address the same
// authoritative state the XY surface writes, and MIDI OUT leaves only over patched routes.

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const assets=path.join(repo,"app/src/main/assets");
const source=fs.readFileSync(path.join(assets,"modules/keyless88.js"),"utf8");
let def=null,surface=null;

class Param{
  constructor(v=0){this.value=v}
  setTargetAtTime(v){this.value=v}
  setValueAtTime(v){this.value=v}
  cancelScheduledValues(){}
  setInterval(){}
}
class Node{
  constructor(){this.frequency=new Param(440);this.gain=new Param(1);this.detune=new Param(0);this.stopped=false;this.started=false}
  connect(n){return n}
  disconnect(){this.disconnected=true}
  start(){this.started=true}
  stop(){this.stopped=true}
}
class AudioContext{
  constructor(){this.currentTime=0;this.sampleRate=48000;this.state="running";this.destination=new Node()}
  createGain(){return new Node()}
  createOscillator(){return new Node()}
  createDynamicsCompressor(){return new Node()}
  createAnalyser(){return new Node()}
  resume(){return Promise.resolve()}
}
const ids={KEYLESS88:"keyless88"};
const contract={define:d=>{def=d},defineSurface:(_t,s)=>{surface=s}};
const S={oscillator:(ctx,type="sine",frequency=440)=>{const n=new Node();n.type=type;n.frequency.value=Number(frequency);return n}};
const context={console,Math,Number,String,Boolean,Array,Object,Map,Set,Float32Array,URLSearchParams,window:null,parent:null,MultiSynth:{ModuleIds:ids,ModuleContract:contract,DspSources:S}};
context.window=context;context.parent=context;
vm.createContext(context);
vm.runInContext(source,context,{filename:"modules/keyless88.js"});

if(!def)throw new Error("Keyless88 runtime definition missing");
if(!surface)throw new Error("Keyless88 surface missing");
if(def.version!=="keyless88-3-real-midi")throw new Error(`unexpected Keyless88 version ${def.version}`);
if(!def.resources?.includes("midi"))throw new Error("Keyless88 does not declare the MIDI resource");
for(const handler of ["noteOn","noteOff","midiMessage","panic","destroy","serialize","restore"])if(typeof def[handler]!=="function")throw new Error(`Keyless88 missing ${handler}`);
if(!surface.sources?.some(s=>s?.type==="midiInput"))throw new Error("Keyless88 surface is missing the real MIDI input source");
if(!surface.actions?.some(a=>a?.type==="midiOutput"))throw new Error("Keyless88 surface does not declare MIDI output");
if(surface.package?.behavior?.midiOut!=="patched-routes-only")throw new Error("Keyless88 MIDI OUT is not declared patched-routes-only");

// CC contract: every mapped CC must be a real MIDI controller with a UI control behind it.
const ccFor=id=>surface.controls.find(c=>c?.id===id)?.meta?.midi?.cc;
if(ccFor("modulation")!==1)throw new Error("MOD is not mapped to CC1");
if(ccFor("glide")!==5)throw new Error("GLIDE is not mapped to standard Portamento Time CC5");
if(ccFor("outLevel")!==7)throw new Error("OUT is not mapped to CC7");
for(const control of surface.controls)if(control?.meta?.midi?.cc!=null&&!control?.state)throw new Error(`${control.id} has a CC mapping without authoritative state`);
if(def.defaults.sustainPedal!=null)throw new Error("Keyless88 invented a sustain mechanism it does not own");

const ctx=new AudioContext();
const state={...def.defaults};
let input=null,output=null;
const user=def.create({context:ctx,state,node:{hasUpstream:false},setInput:n=>input=n,setOutput:n=>output=n});
const runtime={type:ids.KEYLESS88,user,node:{hasUpstream:false},context:ctx};
if(!input||!output)throw new Error("Keyless88 runtime endpoints missing");
if(!user.osc||!user.vibrato)throw new Error("Keyless88 continuous source missing");
const near=(actual,expected,tolerance,label)=>{if(Math.abs(actual-expected)>tolerance)throw new Error(`${label}: expected ${expected}, got ${actual}`)};
const hz=n=>440*Math.pow(2,(n-69)/12);
const midi=(status,data1,data2=0)=>def.midiMessage({runtime,state},{status,data1,data2});

// Note On sets pitch and velocity amplitude; the continuous source keeps running.
if(!def.noteOn({runtime,state},60,100))throw new Error("Note On was not consumed");
near(state.pitch,60,1e-9,"Note On pitch");
near(state.amp,100/127,1e-9,"Note On velocity amplitude");
if(state.touching!==true)throw new Error("Note On did not open the touch amplitude");
near(user.osc.frequency.value,hz(60),1e-6,"Note On frequency");
if(!user.osc.started)throw new Error("continuous source was never started");

// A second note takes last-note priority; releasing it returns to the held note.
def.noteOn({runtime,state},64,64);
near(state.pitch,64,1e-9,"second Note On pitch");
def.noteOff({runtime,state},64);
near(state.pitch,60,1e-9,"last-note priority fallback pitch");
near(state.amp,100/127,1e-9,"last-note priority fallback amplitude");

// Note Off clears the hold but must not stop the continuous source.
def.noteOff({runtime,state},60);
if(state.touching!==false)throw new Error("Note Off left the touch amplitude open");
near(state.amp,0,1e-12,"Note Off amplitude");
if(user.osc.stopped)throw new Error("Note Off hard-stopped the continuous source");
if(user.notes.length)throw new Error("Note Off left the held-note stack populated");
if(def.noteOff({runtime,state},60)!==false)throw new Error("releasing an unheld note reported success");

// Pitch Bend is a real MIDI message and retunes the sounding pitch only.
if(!midi(0xe0,127,127))throw new Error("Pitch Bend was not consumed");
near(state.pitchBend,2,1e-3,"Pitch Bend range");
def.noteOn({runtime,state},60,127);
near(user.osc.frequency.value,hz(60+state.pitchBend),1e-6,"Pitch Bend retune");
midi(0xe0,0,64);
near(state.pitchBend,0,1e-9,"Pitch Bend centre");
near(user.osc.frequency.value,hz(60),1e-6,"Pitch Bend centre retune");
def.noteOff({runtime,state},60);

// Standard CCs address the same state the front panel writes.
if(!midi(0xb0,1,64))throw new Error("CC1 modulation was not consumed");
near(state.modulation,64/127,1e-9,"CC1 modulation");
if(!(user.vibratoDepth.gain.value>0))throw new Error("CC1 modulation did not reach the vibrato depth");
midi(0xb0,5,32);near(state.glide,32/127,1e-9,"CC5 glide");
midi(0xb0,7,32);near(state.outLevel,32/127,1e-9,"CC7 level");
near(user.out.gain.value,32/127,1e-6,"CC7 output gain");
midi(0xb0,11,96);near(state.expression,96/127,1e-9,"CC11 expression");
near(user.out.gain.value,(32/127)*(96/127),1e-6,"CC11 expression gain");
if(midi(0xb0,64,127)!==false)throw new Error("Keyless88 accepted CC64 even though it has no envelope or sustain mechanism");
if(state.sustainPedal!=null)throw new Error("CC64 created a sustain state Keyless88 does not own");
if(midi(0xb0,74,10)!==false)throw new Error("Keyless88 accepted an undefined CC");

// All Notes Off clears held notes and the amplitude without stopping the source.
def.noteOn({runtime,state},67,90);
if(!midi(0xb0,123,0))throw new Error("All Notes Off was not consumed");
if(user.notes.length||state.touching!==false)throw new Error("All Notes Off did not clear the performance state");
near(state.amp,0,1e-12,"All Notes Off amplitude");
if(user.osc.stopped)throw new Error("All Notes Off stopped the continuous source");

// Note On Off shorthand with velocity 0 must behave as a release.
def.noteOn({runtime,state},72,90);
midi(0x90,72,0);
if(user.notes.length)throw new Error("Note On velocity 0 did not release the note");

// Persistence restores playable settings and never stores transient touch state.
state.pitch=74;state.pitchBend=1.5;state.modulation=.5;state.glide=.4;state.touching=true;state.amp=.8;
const saved=def.serialize({state}),restored=def.restore({saved});
near(restored.pitch,74,1e-9,"pitch persistence");
near(restored.pitchBend,0,1e-12,"transient pitch bend dropped on restore");
near(restored.modulation,.5,1e-9,"modulation persistence");
near(restored.glide,.4,1e-9,"glide persistence");
if(restored.touching!==false||restored.amp!==0)throw new Error("restored transient touch state");

// Destroy stops and disconnects the continuous sources exactly once.
def.destroy({runtime});
if(!user.osc.stopped||!user.vibrato.stopped)throw new Error("destroy left a continuous source running");
for(const node of [user.input,user.inputGain,user.fallbackGain,user.out,user.vibratoDepth])if(!node.disconnected)throw new Error("destroy left a node connected");

// MIDI OUT must be patched-route only: the surface uses the module-scoped dispatchers and
// never the patch-wide performance broadcast.
for(const required of ["noteOnFrom?.(instance","noteOffFrom?.(instance","midiFrom?.(instance"])if(!source.includes(required))throw new Error(`Keyless88 surface is missing scoped MIDI OUT: ${required}`);
if(/\bA\.noteOn\s*\(|\bA\.noteOff\s*\(|audio\.noteOn\s*\(|audio\.noteOff\s*\(/.test(source))throw new Error("Keyless88 still broadcasts performance events patch-wide");
if(!source.includes("status:0xe0"))throw new Error("Keyless88 surface does not emit real Pitch Bend MIDI");

console.log("keyless88: continuous touch surface follows conventional real MIDI (note/velocity/pitch bend/CC1-5-7-11), Note Off never stops the source, and MIDI OUT leaves only over patched routes");
