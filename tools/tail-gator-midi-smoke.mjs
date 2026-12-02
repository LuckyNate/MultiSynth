import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

// Tail Gator contract smoke: a terminal Carrier router that is MIDI-addressable
// (level, expression, mute) but can never be armed by MIDI and never synthesizes.

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const source=fs.readFileSync(path.join(repo,"app/src/main/assets/modules/tail-gator.js"),"utf8");
const face=fs.readFileSync(path.join(repo,"app/src/main/assets/tail-gator.html"),"utf8");
let def=null,surface=null;
const routeCalls=[],removeCalls=[];

class Param{constructor(v=0){this.value=v}setTargetAtTime(v){this.value=v}setValueAtTime(v){this.value=v}cancelScheduledValues(){}}
class Node{
  constructor(){this.gain=new Param(1);this.threshold=new Param(0);this.knee=new Param(0);this.ratio=new Param(0);this.attack=new Param(0);this.release=new Param(0);this.disconnected=0}
  connect(n){return n}
  disconnect(){this.disconnected++}
}
class AudioContext{
  constructor(){this.currentTime=0;this.sampleRate=48000;this.state="running";this.destination=new Node()}
  createGain(){return new Node()}
  createDynamicsCompressor(){return new Node()}
  createOscillator(){throw new Error("Tail Gator must not synthesize")}
  createBufferSource(){throw new Error("Tail Gator must not synthesize")}
  resume(){return Promise.resolve()}
}

const ids={TAIL_GATOR:"tail-gator"};
const contract={define:d=>{def=d},defineSurface:(_t,s)=>{surface=s}};
const routing={routeTailGator:(id,node,sink,armed)=>routeCalls.push({id,sink,armed,node}),remove:id=>removeCalls.push(id),outputs:async()=>[]};
const context={console,Math,Number,String,Boolean,Array,Object,Map,Set,Promise,Float32Array,URLSearchParams,
  window:null,parent:null,queueMicrotask,
  MultiSynth:{ModuleIds:ids,ModuleContract:contract,OutputRouting:routing}};
context.window=context;context.parent=context;
vm.createContext(context);
vm.runInContext(source,context,{filename:"modules/tail-gator.js"});

const fail=m=>{throw new Error(m)};
if(!def||!surface)fail("Tail Gator contract missing");
if(def.version!=="real-midi-1-terminal-router")fail(`unexpected version ${def.version}`);
if(typeof def.midiMessage!=="function")fail("MIDI receiver missing");
if(!def.resources?.includes("midi"))fail("MIDI resource not declared");
if(surface.package?.behavior?.role!=="explicit-automotive-output-terminal")fail("wrong module role");
if(surface.package?.behavior?.synthesis!=="never")fail("Tail Gator must declare itself non-synthesizing");
if(surface.package?.behavior?.midiArm!=="never")fail("Tail Gator must declare MIDI cannot arm the route");
if(surface.sources?.find(x=>x.id==="source.midi")?.type!=="midiInput")fail("MIDI input source missing");
if(!surface.sources?.some(x=>x.type==="audioInput"))fail("Carrier input missing");

// CC -> state parity with the mounted controls.
const ccByControl={level:7,expression:11,mute:16};
for(const [id,cc] of Object.entries(ccByControl)){
  const control=surface.controls.find(x=>x?.id===id);
  if(!control)fail(`${id} control missing from the face`);
  if(control.meta?.midi?.cc!==cc)fail(`${id} control missing CC${cc} mapping`);
  if(!def.defaults||!(id in def.defaults))fail(`${id} is not persistent module state`);
}

const ctx=new AudioContext(),state={...def.defaults};
let input=null,output=null;
const user=def.create({context:ctx,state,setInput:n=>input=n,setOutput:n=>output=n});
const runtime={user,instanceId:"tail-1"};
await new Promise(resolve=>setImmediate(resolve));
if(!input||!output)fail("audio endpoints missing");
for(const key of ["normalizer","lift","level","expression","mute"])if(!user[key])fail(`${key} stage missing from the signal path`);
if(!routeCalls.length)fail("initial routing was never requested");
if(routeCalls[0].armed!==false)fail("a fresh Tail Gator must be disarmed");

const midi=(cc,value)=>def.midiMessage({runtime,state},{status:0xb0,data1:cc,data2:value});
const near=(a,b,label)=>{if(Math.abs(a-b)>1e-9)fail(`${label}: ${a} != ${b}`)};

midi(7,127);near(state.level,2,"CC7 level state");near(user.level.gain.value,2,"CC7 level gain node");
midi(7,32);near(state.level,32/127*2,"CC7 partial level");near(user.level.gain.value,32/127*2,"CC7 partial gain");
midi(11,64);near(state.expression,64/127,"CC11 expression state");near(user.expression.gain.value,64/127,"CC11 expression gain");
midi(16,127);if(state.mute!==true)fail("CC16 did not mute");near(user.mute.gain.value,0,"CC16 mute gain");
midi(16,0);if(state.mute!==false)fail("CC16 did not unmute");near(user.mute.gain.value,1,"CC16 unmute gain");

// Carrier path stays routed rather than synthesized, and MIDI level keeps the meter live.
if(def.midiMessage({runtime,state},{status:0x90,data1:60,data2:127})!==false)fail("Note On must be ignored");
if(def.midiMessage({runtime,state},{status:0xb0,data1:64,data2:127})!==false)fail("CC64 must be ignored");
if(def.midiMessage({runtime,state},{status:0xf8,data1:0,data2:0})!==false)fail("Clock must not enter a terminal router");

// MIDI can never arm the external output.
const armedBefore=routeCalls.length;
for(let cc=0;cc<128;cc++)def.midiMessage({runtime,state},{status:0xb0,data1:cc,data2:127});
if(state.armed!==false)fail("MIDI armed the external output");
if(routeCalls.slice(armedBefore).some(c=>c.armed===true))fail("a MIDI CC armed the external route");
if(routeCalls.slice(armedBefore).some(c=>c.sink!==""))fail("MIDI changed the output destination");

// Panic mutes and disarms, and never re-arms.
state.armed=false;
const beforePanic=removeCalls.length;
if(def.midiMessage({runtime,state},{status:0xb0,data1:123,data2:0})!==true)fail("All Notes Off was not handled");
if(state.mute!==true||state.armed!==false)fail("panic did not mute and disarm");
near(user.mute.gain.value,0,"panic mute gain");
if(removeCalls.length<=beforePanic)fail("panic did not remove the external route");

// Persistence: routing state survives, external output always restores disarmed.
state.armed=true;state.level=.25;state.mute=true;state.sinkId="car-audio";
const saved=def.serialize({state});
if(saved.armed!==false)fail("serialize kept the external output armed");
const restored=def.restore({saved});
if(restored.armed!==false)fail("restore armed the external output");
near(restored.level,.25,"level persistence");
near(restored.tailLift,160,"tailLift persistence");
if(restored.sinkId!=="car-audio")fail("destination persistence lost");
if(restored.mute!==true)fail("mute persistence lost");
if(restored.normalize!==true||restored.expression===undefined)fail("normalize/expression state lost");

// Destruction removes the external branch and disconnects the path.
const removedBefore=removeCalls.length;
def.destroy({runtime});
if(removeCalls.length<=removedBefore)fail("destroy did not remove the external route");
for(const key of ["input","normalizer","lift","level","expression","mute","output"]){
  if(!user[key].disconnected)fail(`destroy left ${key} connected`);
}

// No private synthesis anywhere in the runtime.
if(/createOscillator|createBufferSource|AudioBufferSourceNode/.test(source))fail("Tail Gator runtime contains a synthesis source");

// The faceplate actually mounts the shared editor, otherwise the UI could not
// write the same state the MIDI receiver writes.
if(!face.includes('data-module-type="tail-gator"'))fail("faceplate does not declare its module type for the shared editor");
if(!face.includes("module-instrument-editor.js"))fail("faceplate does not mount the shared module editor");
if(!face.includes("control-surface.css"))fail("faceplate does not load the shared control surface CSS");

console.log("Tail Gator MIDI smoke passed — CC7 level, CC11 expression and CC16 mute write the faceplate's own state and gains, MIDI can never arm the external route, panic mutes/disarms, restore is disarmed, destroy tears the branch down, and the terminal still routes rather than synthesizes");
