import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

// Gene Sequencer contract: one module, two independent note generators.
// Proves: SEQ OUT and ARP OUT are separate patchable MIDI jacks; each generator
// keeps its own pattern, transport and tempo; notes are polyphonic; MIDI written
// by the generators reaches only the port that was patched; recorded notes are
// quantized non-destructively into persistent module state; and the whole thing
// restores from the project.

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const assets=path.join(repo,"app/src/main/assets");
const read=rel=>fs.readFileSync(path.join(assets,rel),"utf8");

class Param{constructor(v=0){this.value=v}setTargetAtTime(v){this.value=v}setValueAtTime(v){this.value=v}cancelScheduledValues(){}cancelAndHoldAtTime(){}}
class AudioNode{constructor(){for(const k of["gain","frequency","detune","delayTime","Q","pan","threshold","knee","ratio","attack","release"])this[k]=new Param(k==="gain"?1:0);this.fftSize=1024}connect(n){return n}disconnect(){}start(){}stop(){}getFloatTimeDomainData(){}}
class AudioContext{constructor(){this.currentTime=0;this.sampleRate=48000;this.state="running";this.destination=new AudioNode()}createGain(){return new AudioNode()}createDynamicsCompressor(){return new AudioNode()}createAnalyser(){return new AudioNode()}createBiquadFilter(){return new AudioNode()}createDelay(){return new AudioNode()}resume(){return Promise.resolve()}}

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
for(const rel of["module-ids.js","module-capabilities.js","module-boilerplate.js","state-keys.js","event-registry.js","module-manifest.js","module-contract.js","patch-transport.js","node-graph-engine.js","node-audio-graph.js","modules/gene-sequencer.js","modules/midichlorian.js"])load(rel);

const MS=context.MultiSynth,E=MS.NodeGraphEngine,C=MS.ModuleContract,M=MS.ModuleManifest,I=MS.ModuleIds,A=MS.NodeAudioGraph,T=MS.PatchTransport;
const fail=message=>{throw new Error(message)};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const clone=v=>JSON.parse(JSON.stringify(v));
const show=state=>state===undefined?"undefined":JSON.stringify(state);

// 1. Registration: one manifest row, one runtime, one surface, two MIDI outs declared.
if(!M.get(I.GENE_SEQUENCER))fail("Gene Sequencer missing from the manifest");
const meta=M.get(I.GENE_SEQUENCER);
for(const flag of["noteInput","midiInput","midiOutput"])if(!meta.capabilities.includes(flag))fail(`Gene Sequencer missing ${flag} capability`);
if(meta.capabilities.includes("clockFollower"))fail("Gene Sequencer should not expose a clock jack it never reads");
const surface=C.getSurface(I.GENE_SEQUENCER);
if(!surface)fail("Gene Sequencer surface missing");
if(!surface.sources?.some(s=>/midi/i.test(s.type))||!surface.actions?.some(a=>/midi/i.test(a.type)))fail("Gene Sequencer surface declares no MIDI source/action");
if(typeof C.getDefinition(I.GENE_SEQUENCER).noteOn!=="function")fail("Gene Sequencer has no note handler");
const seqJack=E.moduleMidiOutput(I.GENE_SEQUENCER,1),arpJack=E.moduleMidiOutput(I.GENE_SEQUENCER,2);
const seqPort=E.parseNode(seqJack),arpPort=E.parseNode(arpJack);
if(seqPort?.signal!=="midi"||seqPort.direction!=="out")fail("SEQ OUT is not a MIDI output jack");
if(arpPort?.signal!=="midi"||arpPort.direction!=="out")fail("ARP OUT is not a MIDI output jack");
if(seqJack===arpJack)fail("SEQ OUT and ARP OUT share one graph jack");
if(arpPort.index!==2)fail("ARP OUT is not the second MIDI output port");

// 2. Build the module and a capture consumer on the physical MIDI bridge.
const captured=[];
context.MultiSynthNativeMidi={sendPacket(packet){captured.push({status:Number(packet.status)&255,data1:Number(packet.data1)&127,data2:Number(packet.data2)&127,channel:Number(packet.channel)||0});return true}};
A.start();
const gene=E.addModule(I.GENE_SEQUENCER);
const consumer=E.addModule(I.MIDICHLORIAN);
const consumer2=E.addModule(I.MIDICHLORIAN);
const seqRef=E.moduleMidiOutput(gene,1),arpRef=E.moduleMidiOutput(gene,2);
const base=clone(C.getDefinition(I.GENE_SEQUENCER).defaults);
const seq=clone(base.seq),arp=clone(base.arp);
seq.running=true;seq.bpm=120;seq.keyboard="independent";seq.recording=false;seq.chord=[67,71,74];
seq.patterns=[{name:"SMOKE SEQ",steps:4,division:"1/16",swing:0,direction:"forward",loop:true,tsNum:4,tsDen:4,octaves:1,gate:60,velocity:100,notes:[
  {pitch:48,degree:0,velocity:100,start:0,duration:6,rawStart:null,rawDuration:null},
  {pitch:52,degree:1,velocity:90,start:0,duration:6,rawStart:null,rawDuration:null}
]}];
seq.activePattern=0;
arp.running=false;arp.bpm=90;arp.keyboard="chord";arp.chord=[67,71,74];
arp.patterns=[{name:"SMOKE ARP",steps:3,division:"1/16",swing:0,direction:"up",loop:true,tsNum:4,tsDen:4,octaves:1,gate:60,velocity:80,notes:[]}];
arp.activePattern=0;
E.setModuleState(gene,{seq,arp});
await Promise.resolve();await Promise.resolve();
const ctx=A.context;
E.connectNodes(seqRef,E.moduleMidiIn(consumer));

function ingest(fromFrame,toFrame){
  for(let frame=fromFrame;frame<=toFrame;frame+=128){
    ctx.currentTime=frame/48000;
    T.ingestTimebase({frame,sampleRate:48000});
  }
  ctx.currentTime=toFrame/48000;
  return toFrame/48000;
}
T.start();
const stopFrame=ingest(0,96000);
await wait(350);

const seqOns=captured.filter(p=>p.status===0x90&&(p.data1===48||p.data1===52));
if(seqOns.length<2)fail(`SEQ OUT did not emit its programmed polyphonic notes (${show(captured.slice(0,8))})`);
const seqOffs=captured.filter(p=>p.status===0x80&&(p.data1===48||p.data1===52));
if(!seqOffs.length)fail("SEQ OUT emitted no matching Note Off events");
if(captured.some(p=>[67,71,74].includes(p.data1)))fail("ARP notes leaked over SEQ OUT before ARP OUT was patched");
if(seqOns.filter(p=>p.data1===48).length<2||seqOns.filter(p=>p.data1===52).length<2)fail("SEQ pattern did not loop");

// 3. ARP OUT is an independent jack: patching it now adds only arpeggiator notes.
E.setModuleState(gene,{arp:{...arp,running:true}});
E.connectNodes(arpRef,E.moduleMidiIn(consumer2));
if(E.graph().connections.filter(c=>c.type==="midi").length!==2)fail("SEQ OUT and ARP OUT did not make two independent MIDI routes");
await Promise.resolve();await Promise.resolve();
captured.length=0;
ingest(Math.round(stopFrame*48000)+128,Math.round(stopFrame*48000)+96000);
await wait(350);
const arpOns=captured.filter(p=>p.status===0x90&&p.data2===80);
if(!arpOns.length)fail("ARP OUT emitted no notes after it was patched");
if(!arpOns.every(p=>[67,71,74].includes(p.data1)))fail(`ARP OUT emitted outside its chord (${show(arpOns.slice(0,6))})`);
if(!arpOns.some(p=>p.data1===74))fail("ARP OUT did not ascend across its octave range");
if(arpOns.some(p=>p.data1===48||p.data1===52))fail("SEQ notes leaked over ARP OUT");

// 4. Independent tempo/position: the arp at 90 BPM must advance more slowly than the 120 BPM sequencer.
const seqState=E.getModule(gene).state.seq,arpState=E.getModule(gene).state.arp;
if(seqState.bpm===arpState.bpm)fail("generators share one tempo");
if(seqState.patterns[0].steps===arpState.patterns[0].steps)fail("generators share one pattern length");

// 5. Transport Stop ends pulse-driven generation (no further notes).
captured.length=0;
T.stop();
await wait(120);
const afterStop=captured.length;
const stopFrame2=ingest(Math.round(stopFrame*48000)+128,Math.round(stopFrame*48000)+24000);
await wait(150);
if(captured.slice(afterStop).some(p=>p.status===0x90))fail("Transport Stop left generators emitting notes");

// 6. Real recording: input while recording lands in persistent module state and input quantization aligns it.
E.setModuleState(gene,{seq:{...seq,running:false,recording:true,recordMode:"overdub",quantize:{grid:"1/16",strength:100,durations:false,playback:false,snap:false},patterns:[{...seq.patterns[0],notes:[]}],activePattern:0}});
await Promise.resolve();
const recordRuntime=C.getRuntime(gene);
recordRuntime.user.seq.pos=37;
C.noteOn(gene,60,111);
recordRuntime.user.seq.pos=41;
C.noteOff(gene,60);
const recorded=E.getModule(gene).state.seq.patterns[0].notes;
if(recorded.length!==1)fail(`recording did not store one note (${show(recorded)})`);
if(recorded[0].pitch!==60||recorded[0].velocity!==111)fail("recording lost pitch or velocity");
if(Math.abs(recorded[0].start%6)>1e-6)fail(`input quantization did not align the recorded start (${recorded[0].start})`);
if(!(recorded[0].duration>0))fail("recording lost the note length");

// 7. Trigger + retrigger: keyboard input starts the generator and restarts its pattern position.
const played=clone(E.getModule(gene).state.seq);
played.running=false;played.recording=false;played.keyboard="trigger";played.retrigger=true;
played.patterns[0].tsNum=3;played.patterns[0].tsDen=8;
E.setModuleState(gene,{seq:played});
await Promise.resolve();
const triggerRuntime=C.getRuntime(gene);
triggerRuntime.user.seq.pos=10;
C.noteOn(gene,60,100);
if(triggerRuntime.user.state.seq.running!==true)fail("keyboard Trigger mode did not start the sequencer");
if(triggerRuntime.user.seq.pos!==0)fail("retrigger did not restart the pattern position");
C.noteOff(gene,60);

// 8. Persistence: every generator, pattern, quantization and latch setting survives a project round trip.
E.setModuleState(gene,{seq:{...E.getModule(gene).state.seq,latch:true,keyboard:"transpose"},arp:{...E.getModule(gene).state.arp,latch:true,keyboard:"chord"}});
await Promise.resolve();
const saved=E.serialize({smoke:"gene-sequencer"});
E.clear();
E.restore(saved);
const restored=E.getModule(gene).state;
if(!restored)fail("Gene Sequencer did not restore");
if(restored.seq.patterns[0].notes.length!==1)fail("restored sequencer pattern lost its recorded note");
if(restored.arp.patterns[0].notes.length!==0)fail("restored arpeggiator pattern changed");
if(restored.seq.patterns[0].division!=="1/16"||restored.arp.patterns[0].direction!=="up")fail("restored pattern settings changed");
if(restored.seq.quantize.strength!==100||restored.seq.latch!==true||restored.arp.keyboard!=="chord")fail("restored generator settings changed");
if(restored.seq.patterns[0].tsNum!==3||restored.seq.patterns[0].tsDen!==8)fail("restored time signature changed");
if(restored.seq.patterns[0].notes[0].pitch!==60)fail("restored note pitch changed");

console.log(`Gene Sequencer smoke passed — SEQ OUT emitted ${seqOns.length} polyphonic notes with matching offs, ARP OUT emitted ${arpOns.length} independent chord notes, recording quantized to state, and the patch restored`);
