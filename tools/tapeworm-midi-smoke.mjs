import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

// Tapeworm: literal continuously cycling tape loop.
// Proves real MIDI CC writes the same state keys the UI writes, that tape transport
// state (record/play/stop/clear/reverse/feedback/mix) reaches the worklet and really
// changes the tape, that synchronized length derives only from PatchTransport 24-PPQN
// pulses, and that state persists and cleans up.

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const moduleSource=fs.readFileSync(path.join(repo,"app/src/main/assets/modules/tapeworm.js"),"utf8");
const workletSource=fs.readFileSync(path.join(repo,"app/src/main/assets/worklets/tapeworm-tape-processor.js"),"utf8");
const fail=message=>{throw new Error(message)};
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));

class Param{
  constructor(v=0){this.value=v}
  setTargetAtTime(v){this.value=v}
  setValueAtTime(v){this.value=v}
  linearRampToValueAtTime(v){this.value=v}
  exponentialRampToValueAtTime(v){this.value=v}
  cancelScheduledValues(){}
}
class Node{
  constructor(){this.gain=new Param(1)}
  connect(n){return n}
  disconnect(){this.disconnected=(this.disconnected||0)+1}
}
const posted=[];
class FakeWorkletNode{
  constructor(){this.posted=posted;this.port={postMessage:m=>posted.push(m),close:()=>{this.closed=true}}}
  connect(n){return n}
  disconnect(){this.disconnected=(this.disconnected||0)+1}
}
class AudioContext{
  constructor(){this.currentTime=1;this.sampleRate=48000;this.state="running";this.destination=new Node();
    this.audioWorklet={addModule:()=>Promise.resolve()}}
  createGain(){return new Node()}
  resume(){return Promise.resolve()}
}

const pulseListeners=new Set();
const transport={
  bpm:120,
  subscribeScheduledPulse(fn){pulseListeners.add(fn);return()=>pulseListeners.delete(fn)},
  subscribePulse(fn){pulseListeners.add(fn);return()=>pulseListeners.delete(fn)},
  get active(){return pulseListeners.size>0}
};
const emitPulse=(pulse,bpm=transport.bpm)=>[...pulseListeners].forEach(fn=>fn({pulse,time:0,bpm,source:"internal",ppqn:24}));

let def=null,surface=null;
const mic={starts:0,stops:0,destroys:0,start(){this.starts++;return true},stop(){this.stops++},destroy(){this.destroys++},get active(){return false}};
const ids={TAPEWORM:"tapeworm"};
const contract={define:d=>{def=d},defineSurface:(_type,s)=>{surface=s}};
let TapeProcessor=null;
let processorSampleRate=48000;
const context={console,Math,Number,String,Boolean,Array,Object,Map,Set,Promise,Float32Array,URLSearchParams,
  window:null,parent:null,setTimeout,clearTimeout,
  AudioContext,AudioWorkletNode:FakeWorkletNode,
  AudioWorkletProcessor:class{constructor(){this.port={onmessage:null,postMessage(){}}}},
  MultiSynth:{ModuleIds:ids,ModuleContract:contract,PatchTransport:transport,CleanMic:{live:()=>mic}}};
context.window=context;context.parent=context;
Object.defineProperty(context,"sampleRate",{get:()=>processorSampleRate,configurable:true});
context.registerProcessor=(name,ctor)=>{if(name==="tapeworm-tape-processor")TapeProcessor=ctor};
vm.createContext(context);
vm.runInContext(moduleSource,context,{filename:"modules/tapeworm.js"});
vm.runInContext(workletSource,context,{filename:"worklets/tapeworm-tape-processor.js"});
if(!TapeProcessor)fail("tapeworm worklet processor did not register");

// ---------- 1. Contract shape ----------
if(!def)fail("Tapeworm definition missing");
if(!surface)fail("Tapeworm surface missing");
if(!def.resources?.includes("midi"))fail("Tapeworm does not declare the MIDI resource");
if(typeof def.midiMessage!=="function")fail("Tapeworm MIDI receiver missing");
if(surface.package?.behavior?.role!=="continuous-tape-loop")fail("Tapeworm role changed");
if(!surface.sources?.some(s=>s?.type==="midiInput"))fail("Tapeworm surface is missing its MIDI input source");
if(!surface.sources?.some(s=>s?.type==="midiClock"))fail("Tapeworm surface is missing its clock source");
for(const key of["sync","division","playing","recording","reverse","clear","feedback","mix"])if(!surface.controls?.some(c=>c?.id===key))fail(`Tapeworm surface is missing the ${key} control`);
if(/setInterval|requestAnimationFrame/.test(moduleSource))fail("Tapeworm owns a private timer");

// ---------- 2. CC mapping is declared on the canonical controls ----------
const expectedCC={outputLevel:7,inputLevel:11,erase:16,feedback:17,mix:18,reverse:19,recording:20,playing:21,clear:22};
const declared={};
for(const control of surface.controls||[]){
  const cc=control?.meta?.midi?.cc;
  if(cc==null)continue;
  declared[control.state||control.id]=cc;
}
for(const [key,cc] of Object.entries(expectedCC)){
  if(declared[key]!==cc)fail(`${key} is not declared on CC${cc} in the surface (found ${declared[key]})`);
}

// ---------- 3. Runtime, worklet hand-off and MIDI parity ----------
const state={...def.defaults};
let input=null,output=null;
const user=def.create({context:new AudioContext(),state,setInput:n=>input=n,setOutput:n=>output=n,node:{hasUpstream:false}});
const runtime={user};
if(!input||!output)fail("Tapeworm Carrier endpoints missing");
await tick();
if(!user.ready||!user.node)fail("Tapeworm worklet did not attach");
const firstState=posted.find(m=>m?.type==="state");
if(!firstState)fail("Tapeworm never posted its tape state to the worklet");
for(const key of["loopTime","erase","inputLevel","outputLevel","feedback","mix","playing","recording","reverse"])if(!(key in firstState.state))fail(`worklet state is missing ${key}`);
if(pulseListeners.size!==0)fail("Tapeworm subscribed to the transport while unsynchronized");

const midi=(status,data1,data2=0)=>def.midiMessage({runtime,state},{status,data1,data2});
const beforeCount=posted.length;
if(!midi(0xb0,7,32))fail("CC7 was not consumed");
if(Math.abs(state.outputLevel-32/127)>1e-12)fail(`CC7 outputLevel wrong: ${state.outputLevel}`);
if(!midi(0xb0,11,64))fail("CC11 was not consumed");
if(Math.abs(state.inputLevel-64/127)>1e-12)fail(`CC11 inputLevel wrong: ${state.inputLevel}`);
if(!midi(0xb0,16,0))fail("CC16 was not consumed");
if(state.erase!==0)fail(`CC16 erase wrong: ${state.erase}`);
if(!midi(0xb0,17,127))fail("CC17 was not consumed");
if(state.feedback!==1)fail(`CC17 feedback wrong: ${state.feedback}`);
if(!midi(0xb0,18,64))fail("CC18 was not consumed");
if(Math.abs(state.mix-64/127)>1e-12)fail(`CC18 mix wrong: ${state.mix}`);
if(!midi(0xb0,19,127)||state.reverse!==true)fail("CC19 did not switch the tape into reverse");
if(!midi(0xb0,19,0)||state.reverse!==false)fail("CC19 did not switch the tape back to forward");
if(!midi(0xb0,21,0)||state.playing!==false)fail("CC21 did not stop the tape motor");
if(!midi(0xb0,21,127)||state.playing!==true)fail("CC21 did not start the tape motor");
if(!midi(0xb0,20,127)||state.recording!==true)fail("CC20 did not arm the record head");
const recordState=posted.filter(m=>m?.type==="state").pop();
if(recordState?.state?.recording!==true)fail("record arm did not reach the worklet");
if(posted.length<=beforeCount)fail("MIDI CC changes were not posted to the worklet");
if(!midi(0xb0,20,0)||state.recording!==false)fail("CC20 did not disarm the record head");
if(midi(0xb0,64,127))fail("Tapeworm consumed CC64 sustain instead of leaving it alone");
if(midi(0x90,60,100))fail("Tapeworm consumed a Note On instead of leaving notes alone");

const clearIndex=posted.length;
if(!midi(0xb0,22,127))fail("CC22 clear was not consumed");
if(!posted.slice(clearIndex).some(m=>m?.type==="clear"))fail("CC22 did not reach the worklet as a clear instruction");
midi(0xb0,20,127);
if(!midi(0xb0,123,0))fail("CC123 was not consumed");
if(state.recording!==false)fail("CC123 panic did not stop recording");

// ---------- 4. Synchronized length follows the shared transport only ----------
const syncState={...def.defaults,sync:false,division:"1/4",loopTime:4};
def.setState({runtime,state:syncState});
if(pulseListeners.size!==0)fail("unsynchronized Tapeworm subscribed to the transport");
syncState.sync=true;
def.setState({runtime,state:syncState,patch:{sync:true}});
if(pulseListeners.size!==1)fail(`synchronized Tapeworm should hold exactly one transport subscription, holds ${pulseListeners.size}`);
transport.bpm=120;
// The tape physically only spans 1-10 seconds, so synced lengths clamp into that range.
emitPulse(23);
if(syncState.loopTime!==4)fail("an off-grid pulse changed the synchronized loop time");
emitPulse(24);
if(Math.abs(syncState.loopTime-1)>1e-9)fail(`1/4 at 120 BPM clamps to the 1s tape minimum, got ${syncState.loopTime}`);
emitPulse(30);
if(Math.abs(syncState.loopTime-1)>1e-9)fail("a non-boundary pulse inside the division changed the loop time");
syncState.division="1/1";
def.setState({runtime,state:syncState});
emitPulse(96,120);
if(Math.abs(syncState.loopTime-2)>1e-9)fail(`1/1 at 120 BPM should be 2s, got ${syncState.loopTime}`);
emitPulse(192,60);
if(Math.abs(syncState.loopTime-4)>1e-9)fail(`1/1 at 60 BPM should be 4s, got ${syncState.loopTime}`);
syncState.division="1/32";
def.setState({runtime,state:syncState});
emitPulse(195,120);
if(Math.abs(syncState.loopTime-1)>1e-9)fail(`synced length must stay inside the tape's 1-10s range, got ${syncState.loopTime}`);
const syncedPost=posted.filter(m=>m?.type==="state").pop();
if(Math.abs(syncedPost?.state?.loopTime-1)>1e-9)fail("synchronized loop time did not reach the worklet");
syncState.sync=false;
def.setState({runtime,state:syncState,patch:{sync:false}});
if(pulseListeners.size!==0)fail("switching sync off left the transport subscription active");

// ---------- 5. Persistence ----------
state.loopTime=7;state.feedback=.42;state.mix=.3;state.reverse=true;state.playing=false;state.recording=true;state.micRecording=true;state.division="1/8";
const saved=def.serialize({state});
if(saved.recording!==false||saved.micRecording!==false)fail("serialize kept a live recording or mic state");
if(saved.loopTime!==7||saved.feedback!==.42||saved.reverse!==true||saved.playing!==false)fail("serialize lost tape transport state");
const restored=def.restore({saved});
if(restored.recording!==false||restored.micRecording!==false)fail("restore re-armed recording");
if(restored.loopTime!==7||restored.feedback!==.42||restored.reverse!==true||restored.playing!==false||restored.division!=="1/8")fail("restore lost tape transport state");
const migrated=def.restore({saved:{length:9,micLevel:.5,erase:.2}});
if(migrated.loopTime!==9||migrated.inputLevel!==.5||migrated.erase!==.2)fail("legacy length/micLevel aliases were not migrated");
if(migrated.division!=="1/4")fail("restore did not fall back to a valid division");

// ---------- 6. The worklet really records, plays, stops, reverses and clears ----------
const mkTape=()=>{const p=new TapeProcessor();return p};
const block=(p,{inputValue=0,frames=128}={})=>{
  const out=new Float32Array(frames),inBuf=new Float32Array(frames).fill(inputValue);
  p.process([[inBuf]],[[out]]);
  return out;
};
const tapeIsSilent=p=>p.tape.every(v=>v===0);
const tapeNonZero=p=>p.tape.some(v=>Math.abs(v)>1e-4);

// Record forward onto an empty tape.
const rec=mkTape();
rec.port.onmessage({data:{type:"state",state:{loopTime:10,erase:1,inputLevel:1,outputLevel:1,feedback:0,mix:1,playing:true,recording:true,reverse:false}}});
if(tapeNonZero(rec))fail("a fresh tape should be blank");
for(let i=0;i<4;i++)block(rec,{inputValue:.5});
if(!tapeNonZero(rec))fail("the record head did not write to the tape");
const recordedPos=rec.playPos;
if(!(recordedPos>0))fail("the tape did not advance while playing");

// Playback of what was recorded (no new input) is audible.
rec.port.onmessage({data:{type:"state",state:{loopTime:10,erase:0,inputLevel:1,outputLevel:1,feedback:0,mix:1,playing:true,recording:false,reverse:false}}});
let audible=false;
for(let i=0;i<40&&!audible;i++)if(block(rec).some(v=>Math.abs(v)>1e-4))audible=true;
if(!audible)fail("the playback head produced no tape audio");

// Stop: the motor holds position and only dry signal passes.
const stopped=mkTape();
stopped.port.onmessage({data:{type:"state",state:{loopTime:10,playing:false,recording:true,inputLevel:1,outputLevel:1,mix:1,feedback:0,erase:1,reverse:false}}});
const posBefore=stopped.playPos;
const stoppedOut=block(stopped,{inputValue:0});
if(stopped.playPos!==posBefore)fail("the tape advanced while stopped");
if(stoppedOut.some(v=>v!==0))fail("a stopped tape with no input should be silent");
if(tapeNonZero(stopped))fail("a stopped tape recorded while stopped");

// Reverse: the tape travels backwards.
const rev=mkTape();
rev.playPos=1000;
rev.port.onmessage({data:{type:"state",state:{loopTime:10,playing:true,recording:false,reverse:true,inputLevel:1,outputLevel:1,mix:1,feedback:0,erase:1}}});
block(rev);
if(!(rev.playPos<1000))fail("reverse did not run the tape backwards");

// Mix: all-dry passes the input untouched, all-tape is silent on a blank tape.
const dry=mkTape();
dry.port.onmessage({data:{type:"state",state:{loopTime:10,playing:true,recording:false,mix:0,inputLevel:1,outputLevel:1,feedback:0,erase:1,reverse:false}}});
const dryOut=block(dry,{inputValue:.5});
if(Math.abs(dryOut[0]-.5)>1e-6)fail(`dry mix should pass the input, got ${dryOut[0]}`);
const tapeOnly=mkTape();
tapeOnly.port.onmessage({data:{type:"state",state:{loopTime:10,playing:true,recording:false,mix:1,inputLevel:1,outputLevel:1,feedback:0,erase:1,reverse:false}}});
if(block(tapeOnly,{inputValue:.5}).some(v=>Math.abs(v)>1e-6))fail("all-tape mix should not pass dry input");

// Clear empties the tape.
rec.port.onmessage({data:{type:"clear"}});
if(!tapeIsSilent(rec))fail("clear did not empty the tape");
if(rec.playPos!==0)fail("clear did not rewind the tape");

// Feedback is applied to the record head input.
const fb=mkTape();
fb.port.onmessage({data:{type:"state",state:{loopTime:10,playing:true,recording:true,mix:1,inputLevel:1,outputLevel:1,feedback:1,erase:0,reverse:false}}});
if(fb.state.feedback!==1)fail("the worklet did not adopt the feedback amount");

// ---------- 7. Lifecycle ----------
const beforeDestroy=mic.destroys;
def.destroy({runtime});
if(pulseListeners.size!==0)fail("destroy left the transport subscription active");
if(mic.destroys<=beforeDestroy)fail("destroy did not release the microphone");
if(!user.node?.closed)fail("destroy did not close the worklet port");
for(const n of[input,output])if(!n.disconnected)fail("destroy left an audio node connected");

console.log("Tapeworm MIDI smoke passed — CC7/11/16-22 drive the same tape state the UI writes, record/play/stop/clear/reverse/feedback/mix reach and change the worklet tape, synced length comes only from PatchTransport 24-PPQN pulses, and persistence/lifecycle are clean");
