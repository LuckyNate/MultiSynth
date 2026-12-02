import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

// MIDIchlorian contract: physical MIDI output for MIDI channel messages that
// arrive over explicitly patched MIDI routes. Father Time stays the only
// physical F8/FA/FB/FC bridge, so those statuses must never be forwarded.

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const source=fs.readFileSync(path.join(repo,"app/src/main/assets/modules/midichlorian.js"),"utf8");

let def=null,surface=null;
const contract={define:d=>{def=d},defineSurface:(_type,s)=>{surface=s}};
const ids={MIDICHLORIAN:"midichlorian"};

const sent=[];
const pulseSubscribers=new Set();
const transport={
  get bpm(){return 120},
  get pulse(){return 0},
  subscribeScheduledPulse(fn){pulseSubscribers.add(fn);return()=>pulseSubscribers.delete(fn)}
};
const dispatched=[];
const listeners=new Map();
const context={
  console,Math,JSON,Number,String,Boolean,Array,Object,Map,Set,Promise,URLSearchParams,
  performance:{now:()=>0},
  CustomEvent:class{constructor(type,o={}){this.type=type;this.detail=o.detail}},
  addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn)},
  removeEventListener(type,fn){listeners.get(type)?.delete(fn)},
  dispatchEvent(event){dispatched.push(event);listeners.get(event.type)?.forEach(fn=>fn(event));return true},
  MultiSynth:{
    ModuleIds:ids,
    ModuleContract:contract,
    PatchTransport:transport,
    Events:{MODULE:"multisynth-module"},
    NodeAudioGraph:{context:{currentTime:0}}
  },
  MultiSynthNativeMidi:{
    sendPacket(packet){sent.push({status:Number(packet.status)&255,data1:Number(packet.data1)&127,data2:Number(packet.data2)&127});return true},
    sendClockPulse(){sent.push({status:0xf8,clock:true});return true},
    sendStart(){sent.push({status:0xfa,clock:true});return true},
    sendStop(){sent.push({status:0xfc,clock:true});return true}
  }
};
context.window=context;context.parent=context;
vm.createContext(context);
vm.runInContext(source,context,{filename:"modules/midichlorian.js"});

const fail=message=>{throw new Error(message)};
const near=(a,b,label)=>{if(Math.abs(a-b)>1e-9)fail(`${label}: expected ${b}, got ${a}`)};

if(!def)fail("MIDIchlorian definition missing");
if(!surface)fail("MIDIchlorian surface missing");
if(def.version!=="real-midi-2-physical-output-recorder")fail(`unexpected MIDIchlorian version ${def.version}`);
if(!def.resources?.includes("midi"))fail("MIDIchlorian does not declare the MIDI resource");
if(typeof def.midiMessage!=="function")fail("MIDIchlorian has no real MIDI receiver");
if(typeof def.panic!=="function")fail("MIDIchlorian has no panic");
if(surface.package?.behavior?.realtimeOwner!=="father-time")fail("MIDIchlorian does not defer realtime clock to Father Time");
if(surface.package?.behavior?.midiBus!=="patched-routes-only")fail("MIDIchlorian is not declared as patched-routes-only");
if(surface.sources?.find(x=>x.id==="source.midi")?.type!=="midiInput")fail("MIDIchlorian surface is missing its patched MIDI input");

const ccByControl={enabled:16,recording:17,clear:18,playing:19,thru:20};
for(const [id,cc] of Object.entries(ccByControl)){
  const control=surface.controls.find(x=>x?.id===id);
  if(control?.meta?.midi?.cc!==cc)fail(`${id} control is missing its CC${cc} mapping`);
}
if(source.includes("setInterval")||source.includes("setTimeout"))fail("MIDIchlorian must not use a private timer for playback");

const state={...def.defaults,buffer:[]};
const user=def.create({instanceId:"midi-1",state});
const runtime={user,state,instanceId:"midi-1"};
const midi=(status,data1=0,data2=0)=>def.midiMessage({runtime,state},{status,data1,data2,data:[status,data1,data2]});
const send=()=>sent.length;
const last=()=>sent[sent.length-1];

// 1. Patched MIDI IN forwards real channel messages unchanged.
def.setState({runtime,state,patch:{}});
const before=send();
if(midi(0x90,60,100)!==true)fail("Note On was not consumed by MIDIchlorian");
if(send()!==before+1)fail("Note On did not reach the physical MIDI bridge");
if(last().status!==0x90||last().data1!==60||last().data2!==100)fail("forwarded Note On bytes are not real MIDI");
midi(0xb0,7,90);
if(last().status!==0xb0||last().data1!==7||last().data2!==90)fail("forwarded Control Change bytes are not real MIDI");
midi(0xe0,0,64);
if(last().status!==0xe0)fail("forwarded Pitch Bend is not a real MIDI message");
midi(0xc0,5,0);
if(last().status!==0xc0||last().data1!==5)fail("forwarded Program Change is not a real MIDI message");

// 2. Realtime and System statuses are never forwarded (Father Time owns them).
const guarded=send();
for(const status of [0xf8,0xfa,0xfb,0xfc,0xf0,0xf7,0xf2]){
  if(midi(status,0,0)!==false)fail(`status 0x${status.toString(16)} was consumed by MIDIchlorian`);
}
if(send()!==guarded)fail("MIDIchlorian forwarded a realtime/system status to hardware");

// 3. The retired patch-wide broadcast is gone: an unrelated module event must not reach hardware.
const broadcastBefore=send();
context.dispatchEvent(new context.CustomEvent("multisynth-module",{detail:{instanceId:"someone-else",type:"midi",payload:{status:0x90,data1:1,data2:2}}}));
if(send()!==broadcastBefore)fail("MIDIchlorian still forwards unpatched module broadcasts to hardware");

// 4. Channel filter.
state.channel=2;
const filteredBefore=send();
if(midi(0x90,64,64)!==false)fail("channel filter consumed a message on the wrong channel");
if(send()!==filteredBefore)fail("channel filter forwarded a message on the wrong channel");
midi(0x91,64,64);
if(last().status!==0x91||last().data1!==64)fail("channel filter blocked the selected channel");
state.channel=0;

// 5. CC mapping writes the same state the UI controls own.
midi(0xb0,16,0);if(state.enabled!==false)fail("CC16 did not disable MIDI OUT");
midi(0xb0,16,127);if(state.enabled!==true)fail("CC16 did not re-enable MIDI OUT");
midi(0xb0,20,0);if(state.thru!==false)fail("CC20 did not disable THRU");
if(midi(0x90,66,99)!==false)fail("THRU off still consumed a forwardable message");
midi(0xb0,20,127);if(state.thru!==true)fail("CC20 did not re-enable THRU");
midi(0xb0,17,127);if(state.recording!==true)fail("CC17 did not arm recording");

// 6. Recording captures real MIDI identity and timing.
context.MultiSynth.NodeAudioGraph.context.currentTime=0;
midi(0x90,60,100);
context.MultiSynth.NodeAudioGraph.context.currentTime=0.5;
midi(0x80,60,0);
context.MultiSynth.NodeAudioGraph.context.currentTime=1;
midi(0xb0,1,64);
if(state.buffer.length!==3)fail(`recorder captured ${state.buffer.length}/3 messages`);
if(state.buffer[0].status!==0x90||state.buffer[1].status!==0x80||state.buffer[2].status!==0xb0)fail("recorder changed real MIDI statuses");
near(state.buffer[1].time,0.5,"recorded timestamp");

// 7. Playback replays recorded messages in order from the shared transport's scheduled pulses.
midi(0xb0,17,0);if(state.recording!==false)fail("CC17 did not disarm recording");
midi(0xb0,18,127);if(state.buffer.length!==0)fail("CC18 did not clear the recorded buffer");
const tick=pulse=>{for(const fn of [...pulseSubscribers])fn({pulse,bpm:120})};
midi(0xb0,19,127);
if(state.playing!==false)fail("CC19 played an empty recording");
midi(0xb0,19,0);
context.MultiSynth.NodeAudioGraph.context.currentTime=0;
midi(0xb0,17,127);
midi(0x90,60,100);
context.MultiSynth.NodeAudioGraph.context.currentTime=0.5;
midi(0x80,60,0);
context.MultiSynth.NodeAudioGraph.context.currentTime=1;
midi(0xb0,1,64);
midi(0xb0,17,0);
if(state.buffer.length!==3)fail("recorder did not capture the playback fixture");
const replayStart=send();
midi(0xb0,19,127);
if(state.playing!==true)fail("CC19 did not start playback");
if(pulseSubscribers.size!==1)fail("playback did not subscribe to the shared transport pulses");
tick(0);tick(23);
if(send()-replayStart!==1)fail("playback fired early: the 0.5 s gap must wait for the 24th pulse");
tick(24);
if(send()-replayStart!==2)fail("playback did not fire the 0.5 s event on pulse 24");
tick(47);
if(send()-replayStart!==2)fail("playback fired the 1 s event early");
tick(48);
const replay=sent.slice(replayStart);
if(replay.length!==3)fail(`playback replayed ${replay.length}/3 messages`);
if(replay[0].status!==0x90||replay[1].status!==0x80||replay[2].status!==0xb0)fail("playback reordered recorded messages");
if(replay[0].data1!==60||replay[1].data1!==60||replay[2].data2!==64)fail("playback changed recorded MIDI data");
if(state.playing!==false)fail("playback did not stop at the end of the recording");
if(pulseSubscribers.size!==0)fail("playback left its transport subscription behind");

// 8. Persistence keeps routing state and the recorded buffer, never an armed recorder.
state.channel=3;
state.buffer=[{status:0x90,data1:61,data2:88,time:0}];
const saved=def.serialize({state}),restored=def.restore({saved});
if(restored.channel!==3)fail("channel filter did not persist");
if(restored.recording!==false)fail("restore armed the recorder");
if(restored.buffer.length!==1||restored.buffer[0].status!==0x90||restored.buffer[0].data1!==61)fail("recorded buffer did not persist");
if(def.restore({saved:{buffer:[]}}).playing!==false)fail("restore resumed playback");

// 9. Panic silences the physical device and stops playback.
midi(0xb0,19,127);
def.panic({runtime,state});
if(state.playing!==false)fail("panic did not stop playback");
if(pulseSubscribers.size!==0)fail("panic left the playback subscription active");
if((last().status&0xf0)!==0xb0||last().data1!==123)fail("panic did not send All Notes Off to the device");

// 10. Destroy releases the transport subscription.
midi(0xb0,19,127);
def.destroy({runtime});
if(pulseSubscribers.size!==0)fail("destroy left the playback subscription active");

console.log(`MIDIchlorian MIDI smoke passed — patched channel messages forward to hardware (${sent.length} real bytes), F8/FA/FB/FC never leave Father Time, channel filter/recorder/transport playback/persistence all hold`);
