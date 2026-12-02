import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

// Control Freak is the real-MIDI hardware liaison and controller surface.
// Proves: hardware MIDI updates the same authoritative state the UI writes,
// every CC-addressable control declares its CC, notes drive pads with sustain,
// panic clears everything and emits All Notes Off, state round-trips, and routed
// MIDI reaches exactly the patched consumers.

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const source=fs.readFileSync(path.join(repo,"app/src/main/assets/modules/control-freak.js"),"utf8");
const audioGraphSource=fs.readFileSync(path.join(repo,"app/src/main/assets/node-audio-graph.js"),"utf8");
let def=null,surface=null;

const ids={CONTROL_FREAK:"control-freak",ALCHEMY_MIXER:"alchemy-mixer",TAIL_GATOR:"tail-gator"};
const contract={define:d=>{def=d},defineSurface:(_type,s)=>{surface=s}};
const context={console,Math,Number,String,Boolean,Array,Object,Map,Set,URLSearchParams,window:null,parent:null,MultiSynth:{ModuleIds:ids,ModuleContract:contract}};
context.window=context;context.parent=context;
vm.createContext(context);
vm.runInContext(source,context,{filename:"modules/control-freak.js"});

const fail=message=>{throw new Error(message)};
const near=(actual,expected,tolerance,label)=>{if(Math.abs(actual-expected)>tolerance)fail(`${label}: expected ${expected}, got ${actual}`)};

if(!def)fail("Control Freak definition missing");
if(!surface)fail("Control Freak surface missing");
if(def.version!=="real-midi-controller-1")fail(`unexpected Control Freak version ${def.version}`);
if(!def.resources?.includes("midi"))fail("Control Freak does not declare the MIDI resource");
for(const handler of ["midiMessage","panic","serialize","restore","destroy"])if(typeof def[handler]!=="function")fail(`Control Freak is missing its ${handler} path`);
if(def.noteOn||def.noteOff)fail("Control Freak must not register note handlers without the noteInput capability");
if(surface.version!==8)fail(`unexpected Control Freak surface version ${surface.version}`);
if(surface.package?.behavior?.hardwareLiaison!=="native-midi-bridge")fail("Control Freak is not declared as the hardware MIDI liaison");

// Every CC-addressable control declares the exact same CC its UI movement sends.
const ccByControl={mod:1,expression:11,ribbon:74,sustain:64};
for(const [id,cc] of Object.entries(ccByControl)){
  const control=surface.controls.find(x=>x?.id===id);
  if(control?.meta?.midi?.cc!==cc)fail(`${id} control missing CC${cc} mapping`);
}
for(let i=0;i<8;i++){
  if(surface.controls.find(x=>x?.id===`knob-${i+1}`)?.meta?.midi?.cc!==16+i)fail(`knob ${i+1} missing CC${16+i}`);
  if(surface.controls.find(x=>x?.id===`fader-${i+1}`)?.meta?.midi?.cc!==24+i)fail(`fader ${i+1} missing CC${24+i}`);
}
if(surface.controls.find(x=>x?.id==="pitch")?.meta?.midi?.pitchBend!==true)fail("PITCH is not declared as pitch bend");
if(surface.controls.find(x=>x?.id==="pressure")?.meta?.midi?.channelPressure!==true)fail("PRESSURE is not declared as channel pressure");
if(surface.controls.find(x=>x?.id==="program")?.meta?.midi?.programChange!==true)fail("PROGRAM is not declared as Program Change");
if(surface.controls.find(x=>x?.id==="xy")?.meta?.midi?.ccX!==12)fail("XY horizontal axis is not CC12");
if(surface.controls.find(x=>x?.id==="xy")?.meta?.midi?.ccY!==13)fail("XY vertical axis is not CC13");
if(surface.controls.filter(x=>x?.control==="pad").length!==16)fail("Control Freak must expose 16 pads");
for(let i=0;i<16;i++)if(surface.controls.find(x=>x?.id===`pad-${i+1}`)?.meta?.midi?.note!==36+i)fail(`pad ${i+1} is not mapped to note ${36+i}`);
if(!surface.sources?.some(s=>s?.type==="hardwareMidiLiaison"))fail("Control Freak does not declare its hardware MIDI liaison source");

const state={...def.defaults};
const emitted=[];
const user=def.create({instanceId:"cf-smoke",state,emit:(type,payload)=>{if(type==="midi")emitted.push(payload)}});
const runtime={user,state};
const midi=(status,data1=0,data2=0)=>def.midiMessage({runtime,state},{status,data1,data2});
const last=()=>emitted[emitted.length-1]||{};

midi(0x93,60,100);
if(state.channel!==4)fail(`hardware MIDI did not adopt its channel (${state.channel})`);
midi(0xb0,1,64);near(state.mod,64/127,1e-12,"CC1 mod");
midi(0xb0,11,32);near(state.expression,32/127,1e-12,"CC11 expression");
midi(0xb0,12,100);near(state.xyX,100/127,1e-12,"CC12 XY horizontal");
midi(0xb0,13,20);near(state.xyY,20/127,1e-12,"CC13 XY vertical");
midi(0xb0,16,127);near(state.knobs[0],1,1e-12,"CC16 knob 1");
midi(0xb0,23,0);near(state.knobs[7],0,1e-12,"CC23 knob 8");
midi(0xb0,24,64);near(state.faders[0],64/127,1e-12,"CC24 fader 1");
midi(0xb0,31,127);near(state.faders[7],1,1e-12,"CC31 fader 8");
midi(0xb0,74,127);near(state.ribbon,1,1e-12,"CC74 ribbon");
midi(0xc0,5);if(state.program!==5)fail("Program Change did not update program state");
midi(0xd0,100);near(state.pressure,100/127,1e-12,"channel pressure");
if(midi(0xf8)!==false)fail("Control Freak consumed a realtime clock message");
if(midi(0xb0,7,20)!==false)fail("Control Freak consumed a CC it does not own");

// Pitch bend is a real 14-bit channel message, not a private value.
midi(0xe0,0,0);near(state.pitch,-1,1e-9,"pitch bend minimum");
midi(0xe0,0,64);near(state.pitch,0,1e-9,"pitch bend centre");
midi(0xe0,127,127);near(state.pitch,1,1e-9,"pitch bend maximum");

// Notes address the pads and the held set; Note Off clears them.
midi(0x90,36,100);
near(state.pads[0],100/127,1e-12,"pad 1 Note On level");
if(!user.held.has("36"))fail("Note On did not register the held note");
midi(0x80,36,0);
near(state.pads[0],0,1e-12,"pad 1 Note Off level");
if(user.held.has("36"))fail("Note Off did not release the held note");

// CC64 sustain holds a released note on any channel, then releases it with a real Note Off.
midi(0x95,37,90);
midi(0xb5,64,127);
if(!state.sustain)fail("CC64 did not engage sustain");
emitted.length=0;
midi(0x85,37,0);
if(!user.sustained.has("37"))fail("sustain did not retain the released note");
near(state.pads[1],90/127,1e-12,"sustained pad must stay lit");
if(emitted.length)fail("sustain hold must not emit a Note Off before the pedal lifts");
midi(0xb5,64,0);
if(state.sustain||user.sustained.size)fail("CC64 pedal-up did not clear sustain");
near(state.pads[1],0,1e-12,"sustained pad must clear on pedal-up");
const released=emitted.find(p=>(Number(p.status)&0xf0)===0x80&&Number(p.data1)===37);
if(!released)fail("pedal-up did not emit the sustained Note Off");
if((Number(released.status)&0x0f)!==5)fail("sustained Note Off did not use the message channel");

// UI sustain writes the same state and gets the same release behaviour.
const uiState={...def.defaults,sustain:true};
uiState.pads=uiState.pads.slice();uiState.pads[4]=.5;
const uiUser=def.create({instanceId:"cf-ui",state:uiState,emit:()=>{}});
const uiRuntime={user:uiUser,state:uiState};
uiUser.held.add("40");uiUser.sustained.add("40");
def.setState({runtime:uiRuntime,state:{...uiState,sustain:false}});
if(uiUser.sustained.size)fail("UI sustain release did not clear sustained notes");
if(uiRuntime.user.state.pads?.[4]!==0)fail("UI sustain release did not clear the sustained pad");

// All Notes Off / All Sound Off panic clears everything and emits real messages.
midi(0x90,40,110);
midi(0xb0,64,127);
midi(0x80,40,0);
emitted.length=0;
midi(0xb0,123,0);
if(user.held.size||user.sustained.size)fail("panic did not clear held/sustained notes");
if(state.sustain)fail("panic did not clear the sustain pedal");
if(state.pads.some(v=>v!==0))fail("panic did not clear the pads");
if(!emitted.some(p=>(Number(p.status)&0xf0)===0xb0&&Number(p.data1)===123))fail("panic did not emit All Notes Off");
if(!emitted.some(p=>(Number(p.status)&0xf0)===0xb0&&Number(p.data1)===120))fail("panic did not emit All Sound Off");

// Persistence keeps the pad mappings and static controls, resets transients.
state.padMappings={pad0:{moduleId:"node-1",moduleName:"Time Bandits",action:{kind:"toggle",path:["running"],label:"START / STOP"}}};
state.pitch=.8;state.xyX=.9;state.xyY=.1;state.channel=9;state.knobs[2]=.125;
const saved=def.serialize({state});
if(saved.padMappings?.pad0?.moduleName!=="Time Bandits")fail("serialize dropped pad mappings");
if(saved.pitch!==0||saved.pressure!==0||saved.sustain||saved.xyX!==.5||saved.xyY!==.5)fail("serialize kept transient performance state");
const restored=def.restore({saved});
if(restored.padMappings?.pad0?.moduleName!=="Time Bandits")fail("restore dropped pad mappings");
if(restored.channel!==9)fail("restore dropped the channel");
near(restored.knobs[2],.125,1e-12,"restore dropped knob state");
if(restored.pitch!==0||restored.pads.some(v=>v!==0)||restored.sustain)fail("restore kept transient performance state");

// Hardware MIDI enters through Control Freak and reaches only patched consumers.
const routedA={state:{...def.defaults},runtime:null};
const routedB={state:{...def.defaults},runtime:null};
for(const rec of [routedA,routedB]){
  const u=def.create({instanceId:"adsr",state:rec.state,emit:()=>{}});
  rec.runtime={user:u,state:rec.state};
}
const modules=[{id:"cf",type:"control-freak",enabled:true},{id:"a",type:"tail-gator",enabled:true},{id:"b",type:"tail-gator",enabled:true}];
const connections=[{id:"midi-edge",type:"midi",from:"module:cf:midi-out",to:"module:a:midi-in"}];
const runtimes=new Map([["cf",{user,state}],["a",routedA.runtime],["b",routedB.runtime]]);
const states=new Map([["cf",state],["a",routedA.state],["b",routedB.state]]);
const parseNode=value=>{const m=/^module:(.+):(midi-in|midi-out)$/.exec(String(value||""));return m?{id:m[1],signal:"midi",direction:m[2].endsWith("out")?"out":"in"}:null};
const routeMS={NodeGraphEngine:{graph:()=>({modules,connections}),getModule:id=>modules.find(m=>m.id===id),on(){},createModuleRuntime:id=>runtimes.get(id),parseNode,moduleMidiOut:id=>`module:${id}:midi-out`,moduleMidiOutput:(id,n)=>n>1?`module:${id}:midi-out-${n}`:`module:${id}:midi-out`},ModuleContract:{getRuntime:id=>runtimes.get(id),midi:(id,packet)=>states.has(id)?def.midiMessage({runtime:runtimes.get(id),state:states.get(id)},packet):false,panic:()=>true,update:()=>true},ModuleManifest:{get:()=>({capabilities:[]})},ModuleIds:ids};
class RouteParam{constructor(v=0){this.value=v}setTargetAtTime(v){this.value=v}setValueAtTime(v){this.value=v}cancelScheduledValues(){}}
class RouteNode{constructor(){for(const k of["gain","frequency","threshold","knee","ratio","attack","release","Q","delayTime","pan","offset","detune","playbackRate"])this[k]=new RouteParam(k==="gain"?1:0);this.fftSize=1024}connect(n){return n}disconnect(){}}
class RouteAudioContext{constructor(){this.currentTime=0;this.sampleRate=48000;this.state="running";this.destination=new RouteNode()}createGain(){return new RouteNode()}createDynamicsCompressor(){return new RouteNode()}createAnalyser(){return new RouteNode()}resume(){return Promise.resolve()}}
const routeContext={console,Math,Promise,Map,Set,WeakMap,URL,queueMicrotask,location:{href:"file:///index.html"},AudioContext:RouteAudioContext,webkitAudioContext:RouteAudioContext,MultiSynth:routeMS};
routeContext.window=routeContext;
vm.createContext(routeContext);
vm.runInContext(audioGraphSource,routeContext,{filename:"node-audio-graph.js"});
const A=routeContext.MultiSynth.NodeAudioGraph;
if(A.midi({status:0x90,data1:44,data2:90})!==1)fail("hardware MIDI did not enter through Control Freak into exactly one patched consumer");
near(routedA.state.pads?.[8]??0,90/127,1e-12,"patched consumer did not see the hardware note");
if(routedB.state.pads?.some?.(v=>v!==0))fail("unpatched module received hardware MIDI");

console.log("Control Freak MIDI smoke passed — hardware and UI write one state, CC/notes/pitch/pressure/sustain/program are real MIDI, panic and persistence hold, routing is patch-only");
