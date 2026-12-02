import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const source=fs.readFileSync(path.join(repo,"app/src/main/assets/modules/hookworm.js"),"utf8");

class Param{constructor(v=0){this.value=v}setTargetAtTime(v){this.value=v}setValueAtTime(v){this.value=v}cancelScheduledValues(){}}
class Node{constructor(){this.gain=new Param(1)}connect(n){return n}disconnect(){}}

const posted=[],worklets=[];
class AudioWorkletNode{
  constructor(_ctx,_name,_options){
    this.port={postMessage:m=>posted.push(m),close:()=>{this.closed=true}};
    this.connected=[];
    worklets.push(this);
  }
  connect(n){this.connected.push(n);return n}
  disconnect(){this.disconnected=true}
}
class AudioContext{
  constructor(){this.currentTime=0;this.sampleRate=48000;this.state="running";this.destination=new Node();this.audioWorklet={addModule:()=>Promise.resolve()}}
  createGain(){return new Node()}
  resume(){return Promise.resolve()}
}

let def=null,surface=null;
const ids={HOOKWORM:"hookworm"};
const contract={define:d=>{def=d},defineSurface:(_t,s)=>{surface=s}};

let pulseListener=null,unsubscribed=0;
const transport={
  get bpm(){return 120},
  subscribeScheduledPulse(fn){pulseListener=fn;return()=>{unsubscribed++;if(pulseListener===fn)pulseListener=null}}
};

const micCalls={start:0,stop:0};
const cleanMic={live:()=>({start(){micCalls.start++;return true},stop(){micCalls.stop++},destroy(){},get active(){return false}})};

const context={console,Math,Number,String,Boolean,Array,Object,Map,Set,Promise,Float32Array,URLSearchParams,
  AudioContext,webkitAudioContext:AudioContext,AudioWorkletNode,queueMicrotask,
  MultiSynth:{ModuleIds:ids,ModuleContract:contract,CleanMic:cleanMic,PatchTransport:transport}};
context.window=context;
vm.createContext(context);
vm.runInContext(source,context,{filename:"modules/hookworm.js"});

const fail=m=>{throw new Error(m)};
const near=(a,b,t,label)=>{if(Math.abs(a-b)>t)fail(`${label}: expected ${b}, got ${a}`)};

if(!def)fail("Hookworm definition missing");
if(!surface)fail("Hookworm surface missing");
if(def.version!=="real-midi-1")fail(`unexpected Hookworm version ${def.version}`);
if(!def.resources?.includes("midi"))fail("Hookworm does not declare the MIDI resource");
if(typeof def.midiMessage!=="function")fail("Hookworm MIDI receiver missing");
if(typeof def.panic!=="function")fail("Hookworm panic missing");
if(surface.sources?.find(s=>s.id==="source.midi")?.type!=="midiInput")fail("Hookworm surface has no real MIDI input");
if(!surface.package?.behavior?.sync?.includes("patch-transport"))fail("Hookworm does not document shared-transport sync");
if(source.includes("setInterval"))fail("Hookworm must not use a private timer");

const ctx=new AudioContext(),state={...def.defaults};
let input=null,output=null;
const runtime={user:def.create({context:ctx,state,instanceId:"hw-1",setInput:n=>input=n,setOutput:n=>output=n})};
if(!input||!output)fail("Hookworm runtime endpoints missing");
await Promise.resolve();await Promise.resolve();
if(worklets.length!==1)fail("Hookworm worklet was not created");
const worklet=worklets[0];
if(!posted.some(m=>m.type==="state"))fail("Hookworm did not post its initial worklet state");

const midi=(status,data1,data2=0)=>def.midiMessage({runtime,state},{status,data1,data2});
const apply=patch=>{Object.assign(state,patch);def.setState({runtime,state,patch});};
const lastState=()=>[...posted].reverse().find(m=>m.type==="state")?.state;

// 1. Every declared CC lands in the same state key the surface control owns.
const mapped=(surface.controls||[]).filter(c=>c?.meta?.midi?.cc!=null);
if(mapped.length<10)fail(`expected the full Hookworm CC map, found ${mapped.length}`);
for(const c of mapped){
  const key=c.state||c.id;
  const before=posted.length;
  if(midi(0xb0,c.meta.midi.cc,100)!==true)fail(`CC${c.meta.midi.cc} (${key}) was not consumed`);
  if(!posted.slice(before).some(m=>m.type==="state"))fail(`CC${c.meta.midi.cc} did not reach the worklet`);
  if(!Number.isFinite(Number(state[key]))&&typeof state[key]!=="boolean")fail(`CC${c.meta.midi.cc} did not write ${key}`);
}
const ccToState=Object.fromEntries(mapped.map(c=>[c.meta.midi.cc,c.state||c.id]));
for(const cc of [7,11,16,17,18,19,20,21,22,23])if(!ccToState[cc])fail(`documented CC${cc} has no mapped control`);
if(ccToState[1])fail("mod-wheel feedback should be declared as an alias of CC21, not a second owner");

// 2. Real values: mix, gate, reverse, segment length range.
midi(0xb0,7,64);near(state.mix,64/127,1e-9,"CC7 mix");near(lastState().mix,64/127,1e-9,"worklet mix");
midi(0xb0,22,127);if(state.loopGate!==true||lastState().loopGate!==true)fail("CC22 did not open the record/loop gate");
midi(0xb0,22,0);if(state.loopGate!==false||lastState().loopGate!==false)fail("CC22 did not close the record/loop gate");
midi(0xb0,23,127);if(state.reverse!==true)fail("CC23 did not engage reverse");
midi(0xb0,23,0);if(state.reverse!==false)fail("CC23 did not disengage reverse");
midi(0xb0,16,0);near(state.segmentLength,5,1e-9,"CC16 minimum segment length");
midi(0xb0,16,127);near(state.segmentLength,2000,1e-6,"CC16 maximum segment length");
midi(0xb0,17,0);near(state.repeats,1,0,"CC17 minimum repeats");
midi(0xb0,17,127);near(state.repeats,64,0,"CC17 maximum repeats");
midi(0xb0,19,127);near(state.segmentSpeed,4,1e-9,"CC19 maximum speed");
midi(0xb0,11,127);near(state.inputLevel,2,1e-9,"CC11 input level");
midi(0xb0,21,32);near(state.feedback,32/127,1e-9,"CC21 feedback");
midi(0xb0,1,96);near(state.feedback,96/127,1e-9,"CC1 feedback alias");
if(midi(0x90,60,100)!==false)fail("Hookworm must not consume note messages");
if(midi(0xb0,64,127)!==false)fail("Hookworm must not invent sustain-pedal semantics");
if(midi(0xb0,74,10)!==false)fail("Hookworm consumed an undeclared CC");
midi(0xb0,22,127);

// 3. Synchronized grid derives from shared transport pulses, never a timer.
apply({sync:true});
if(!pulseListener)fail("SYNC did not subscribe to the shared transport");
const grids=()=>posted.filter(m=>m.type==="grid");
const before=grids().length;
pulseListener({pulse:24,bpm:120,time:0});
const grid=grids().at(-1);
if(grids().length<=before)fail("quarter-note pulse did not post a transport grid");
near(grid.segmentLength,500,1e-6,"1/4 grid at 120 BPM");
if(state.segmentLength===500)fail("the transport grid must not overwrite the module's free segment length");
pulseListener({pulse:12,bpm:120,time:0});
if(grids().length!==before+1)fail("off-division pulse posted a grid change");
apply({division:"1/8"});
pulseListener({pulse:12,bpm:120,time:0});
near(grids().at(-1).segmentLength,250,1e-6,"1/8 grid at 120 BPM");
apply({sync:false});
if(!unsubscribed)fail("disengaging SYNC did not release the transport subscription");
const afterFree=grids().length;
if(pulseListener)pulseListener({pulse:96,bpm:120,time:0});
if(grids().length!==afterFree)fail("free mode kept posting transport grids");

// 4. Panic clears the loop, mic and worklet content.
apply({micRecording:true});
if(micCalls.start<1)fail("MIC state did not start mic capture");
midi(0xb0,123,0);
if(posted.filter(m=>m.type==="clear").length!==1)fail("CC123 did not clear the loop");
if(state.loopGate!==false||state.micRecording!==false)fail("CC123 did not clear the loop gate and mic state");
if(micCalls.stop<1)fail("CC123 did not stop mic capture");
midi(0xb0,120,0);
if(posted.filter(m=>m.type==="clear").length!==2)fail("CC120 did not clear the loop");

// 5. Persistence keeps settings, never restores a live mic.
state.sync=true;state.division="1/16";state.feedback=.73;state.grainDensity=22;state.micRecording=true;
const saved=def.serialize({state}),restored=def.restore({saved});
if(restored.micRecording!==false)fail("restore revived microphone recording");
near(restored.feedback,.73,1e-9,"feedback persistence");
near(restored.grainDensity,22,1e-9,"grain density persistence");
if(restored.sync!==true||restored.division!=="1/16")fail("sync/division did not persist");
if(def.restore({saved:{loops:9}}).repeats!==9)fail("legacy repeats alias was not migrated");

// 6. Lifecycle.
def.destroy({runtime});
if(!worklet.closed)fail("destroy did not close the worklet port");
if(!unsubscribed)fail("destroy did not release the transport subscription");
if(!worklet.disconnected)fail("destroy did not disconnect the worklet");

console.log("Hookworm MIDI smoke passed — CC control writes the UI's own state and reaches the worklet, transport-locked divisions drive the grain grid, panic clears the loop, persistence and lifecycle are clean");
