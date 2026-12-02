import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

// Phase 0 contract: MIDI is a first-class patch domain alongside Carrier and Clock.
// Proves: MIDI jacks exist for every declared MIDI capability, MIDI routes only
// OUT -> IN, MIDI never crosses into Carrier/Clock, MIDI routes persist with the
// patch, routed MIDI reaches only patched consumers, MIDI-written state is the same
// authoritative module state the graph persists, and Father Time remains the sole
// realtime clock bridge.

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const assets=path.join(repo,"app/src/main/assets");
const read=rel=>fs.readFileSync(path.join(assets,rel),"utf8");

class Param{constructor(v=0){this.value=v}setTargetAtTime(v){this.value=v}setValueAtTime(v){this.value=v}cancelScheduledValues(){}cancelAndHoldAtTime(){}}
class AudioNode{constructor(){for(const k of["gain","frequency","detune","delayTime","Q","pan","threshold","knee","ratio","attack","release","offset"])this[k]=new Param(k==="gain"?1:0);this.fftSize=1024}connect(n){return n}disconnect(){}start(){}stop(){}getFloatTimeDomainData(){}}
class AudioContext{constructor(){this.currentTime=0;this.sampleRate=48000;this.state="running";this.destination=new AudioNode()}createGain(){return new AudioNode()}createDynamicsCompressor(){return new AudioNode()}createAnalyser(){return new AudioNode()}createBiquadFilter(){return new AudioNode()}resume(){return Promise.resolve()}}

const listeners=new Map();
const context={
  console,Math,JSON,Date,Number,String,Boolean,Array,Object,Map,Set,WeakMap,Promise,Float32Array,
  URL,URLSearchParams,AudioContext,webkitAudioContext:AudioContext,
  location:{href:"file:///index.html",search:""},performance:{now:()=>0},
  queueMicrotask,setTimeout,clearTimeout,setInterval,clearInterval,
  CustomEvent:class{constructor(type,o={}){this.type=type;this.detail=o.detail}},
  addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn)},
  removeEventListener(type,fn){listeners.get(type)?.delete(fn)},
  dispatchEvent(e){listeners.get(e.type)?.forEach(fn=>fn(e));return true},
  localStorage:{getItem(){return null},setItem(){},removeItem(){}}
};
context.window=context;context.globalThis=context;context.parent=context;
vm.createContext(context);
const load=rel=>vm.runInContext(read(rel),context,{filename:rel});
for(const rel of ["module-ids.js","module-capabilities.js","module-boilerplate.js","state-keys.js","event-registry.js","module-manifest.js","module-contract.js","patch-transport.js","node-graph-engine.js","node-audio-graph.js","modules/father-time.js","modules/midichlorian.js"])load(rel);

const MS=context.MultiSynth,E=MS.NodeGraphEngine,C=MS.ModuleContract,M=MS.ModuleManifest,I=MS.ModuleIds,A=MS.NodeAudioGraph,T=MS.PatchTransport;
const fail=message=>{throw new Error(message)};

// 1. Every declared MIDI capability exposes a routable graph jack in the correct direction.
const midiModules=M.all.filter(m=>m.capabilities.includes("midiInput")||m.capabilities.includes("midiOutput"));
if(!midiModules.length)fail("no module declares a MIDI capability");
for(const m of midiModules){
  const surface=(()=>{try{return C.getSurface(m.id)}catch(_){return null}})();
  if(surface&&!surface.sources?.some(s=>/^midi/i.test(String(s?.type||"")))&&!surface.actions?.some(a=>/^midi/i.test(String(a?.type||""))))fail(`${m.id} declares MIDI capability without a MIDI source/action`);
  if(m.capabilities.includes("midiOutput")){
    let c=null;try{c=C.getDefinition(m.id)}catch(_){}
    const produces=typeof c?.midiMessage==="function"||typeof c?.noteOn==="function"||typeof c?.noteOff==="function"||surface?.actions?.some(a=>/^midi/i.test(String(a?.type||"")));
    if((c||surface)&&!produces)fail(`${m.id} declares MIDI OUT without a MIDI producing runtime path`);
  }
  if(m.capabilities.includes("midiInput")){
    const input=E.parseNode(E.moduleMidiIn(m.id));
    if(input?.signal!=="midi"||input?.direction!=="in")fail(`${m.id} MIDI IN jack is not a MIDI input`);
  }
  if(m.capabilities.includes("midiOutput")){
    const output=E.parseNode(E.moduleMidiOut(m.id));
    if(output?.signal!=="midi"||output?.direction!=="out")fail(`${m.id} MIDI OUT jack is not a MIDI output`);
  }
}

// 2. Minimal real definitions for the routing test modules.
const define=(type,{midi=true,note=false}={})=>{
  C.define({type,defaults:{received:-1,lastStatus:0},create:()=>({}),
    ...(note?{noteOn({runtime,state},n,v){state.received=n;state.lastStatus=0x90;return true},
             noteOff({runtime,state},n){state.received=n;state.lastStatus=0x80;return true}}:{}),
    ...(midi&&!note?{midiMessage({state},packet){state.received=Number(packet.data1);state.lastStatus=Number(packet.status);return true}}:{}),
    serialize:({state})=>({...state}),restore:({saved})=>({received:-1,lastStatus:0,...(saved||{})})});
  C.defineSurface(type,{version:1,controls:[{id:"level",control:"knob",state:"level",label:"LEVEL",value:{default:.5,min:0,max:1,step:.01},meta:{midi:{cc:7}}}]});
};
define(I.CONTROL_FREAK,{note:true});
define(I.ECHO_CANYON,{midi:true});
define(I.TAIL_GATOR,{midi:true});

const controller=E.addModule(I.CONTROL_FREAK);
const echo=E.addModule(I.ECHO_CANYON);
const tail=E.addModule(I.TAIL_GATOR);

// 3. MIDI cables connect OUT -> IN only and cannot cross Carrier or Clock.
const connectMidi=(from,to)=>{const id=E.connectNodes(from,to);return E.graph().connections.find(c=>c.id===id)||null};
const edge=connectMidi(E.moduleMidiOut(controller),E.moduleMidiIn(echo));
if(edge?.type!=="midi")fail("MIDI patch did not create a MIDI connection");
const expectReject=(fn,label)=>{let threw=false;try{fn()}catch(_){threw=true}if(!threw)fail(label)};
expectReject(()=>E.connectNodes(E.moduleMidiOut(controller),E.moduleIn(echo)),"MIDI OUT was allowed into a Carrier input");
expectReject(()=>E.connectNodes(E.moduleMidiOut(controller),E.moduleClockIn(echo)),"MIDI OUT was allowed into a Clock input");
expectReject(()=>E.connectNodes(E.moduleOut(controller),E.moduleMidiIn(echo)),"Carrier OUT was allowed into a MIDI input");
expectReject(()=>E.connectNodes(E.moduleClockOut(controller),E.moduleMidiIn(echo)),"Clock OUT was allowed into a MIDI input");
expectReject(()=>E.connectNodes(E.moduleMidiIn(echo),E.moduleMidiIn(tail)),"MIDI IN was allowed to act as a source");
expectReject(()=>E.connectNodes(E.moduleMidiOut(controller),E.moduleMidiIn(echo)),"MIDI input accepted a second cable");

// 4. MIDI OUT may fan out to several consumers.
const fanOut=connectMidi(E.moduleMidiOut(controller),E.moduleMidiIn(tail));
if(fanOut?.type!=="midi")fail("MIDI OUT could not fan out to a second consumer");

// 5. Routed MIDI reaches only patched consumers, and lands in authoritative module state.
if(A.noteOnFrom(controller,64,111)!==2)fail("routed Note On did not reach exactly the two patched consumers");
if(E.getModule(echo).state.received!==64||E.getModule(tail).state.received!==64)fail("routed Note On did not update module state");
if(E.getModule(echo).state.lastStatus!==0x90)fail("routed Note On did not preserve MIDI Note On status");
const unpatched=E.addModule(I.ECHO_CANYON);
A.noteOnFrom(controller,60,100);
if(E.getModule(unpatched).state.received!==-1)fail("unpatched consumer received routed MIDI");
E.removeModule(unpatched);

// 6. MIDI state survives serialize/restore exactly like Carrier and Clock state.
const saved=E.serialize({smoke:"midi-domain"});
E.clear();
if(E.graph().connections.some(c=>c.type==="midi"))fail("clear left MIDI connections behind");
E.restore(saved);
const restored=E.graph();
const midiEdges=restored.connections.filter(c=>c.type==="midi");
if(midiEdges.length!==2)fail(`MIDI connections did not persist (${midiEdges.length}/2)`);
if(midiEdges.some(c=>E.parseNode(c.from)?.signal!=="midi"||E.parseNode(c.to)?.signal!=="midi"))fail("restored MIDI connection changed domain");
const restoredEcho=restored.modules.find(m=>m.type===I.ECHO_CANYON);
if(restoredEcho?.state?.received!==60)fail("MIDI-written module state did not persist with the patch");

// 7. A hand-edited cross-domain edge is refused rather than restored into a broken domain.
const poisoned=JSON.parse(saved);
poisoned.connections.push({id:"poison",type:"midi",from:`module:${restoredEcho.id}:midi-out`,to:`module:${restoredEcho.id}:carrier-in`});
E.restore(poisoned);
if(E.graph().connections.some(c=>c.id==="poison"))fail("cross-domain MIDI edge was restored");

// 8. Father Time is the only physical realtime bridge; MIDIchlorian never emits F8/FA/FB/FC.
const physical=[];
context.MultiSynthNativeMidi={sendClockPulse:()=>physical.push("f8"),sendStart:()=>physical.push("fa"),sendContinue:()=>physical.push("fb"),sendStop:()=>physical.push("fc"),sendPacket:p=>{physical.push(Number(p?.status)&255);return true}};
const father=E.addModule(I.FATHER_TIME);
E.createModuleRuntime(father,{audioContext:new AudioContext()});
T.start();
T.receiveMidi?.(0xfa,{source:"external-midi",time:0});
if(!physical.includes("fa")&&!physical.includes("f8"))fail("Father Time did not bridge realtime transport to hardware MIDI");
const before=physical.length;
const chl=E.addModule(I.MIDICHLORIAN);
const chlRuntime=E.createModuleRuntime(chl,{audioContext:new AudioContext()});
for(const status of [0xf8,0xfa,0xfb,0xfc])C.midi(chl,{status,data1:0,data2:0});
const chlPhysical=physical.slice(before);
if(chlPhysical.some(v=>v==="f8"||v==="fa"||v==="fb"||v==="fc"||(v>=0xf8&&v<=0xff)))fail("MIDIchlorian duplicated Father Time realtime clock/transport output");
if(C.midi(chl,{status:0x90,data1:60,data2:100})!==true)fail("MIDIchlorian refused an ordinary channel message");
if(!chlRuntime)fail("MIDIchlorian runtime missing");

// 9. Hardware MIDI enters through Control Freak and only leaves over patched MIDI routes.
E.clear();
const cf=E.addModule(I.CONTROL_FREAK),consumer=E.addModule(I.ECHO_CANYON);
E.createModuleRuntime(cf,{audioContext:new AudioContext()});
E.createModuleRuntime(consumer,{audioContext:new AudioContext()});
E.connectNodes(E.moduleMidiOut(cf),E.moduleMidiIn(consumer));
if(A.midi({status:0x90,data1:72,data2:99})!==1)fail("hardware MIDI did not enter through Control Freak and reach its patched route");
if(E.getModule(consumer).state.received!==72)fail("hardware MIDI route did not update consumer state");

console.log(`MIDI patch domain smoke passed — ${midiModules.length} MIDI-capable modules expose jacks, ${midiEdges.length} routed MIDI connections persist, cross-domain crossing refused, hardware MIDI enters through Control Freak only`);
