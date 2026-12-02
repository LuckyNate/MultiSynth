import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const assets=path.join(repo,"app/src/main/assets");
const source=fs.readFileSync(path.join(assets,"modules/bluetooth-output.js"),"utf8");
const html=fs.readFileSync(path.join(assets,"bluetooth-output.html"),"utf8");
const routing=fs.readFileSync(path.join(assets,"tail-gator-routing.js"),"utf8");

class Param{
  constructor(v=0){this.value=v}
  cancelScheduledValues(){}
  setValueAtTime(v){this.value=v}
  setTargetAtTime(v){this.value=v}
  linearRampToValueAtTime(v){this.value=v}
}
class Node{
  constructor(){this.gain=new Param(1)}
  connect(n){return n}
  disconnect(){}
}
class AudioContext{
  constructor(){this.currentTime=0;this.state="running";this.destination=new Node()}
  createGain(){return new Node()}
  resume(){return Promise.resolve()}
}

let def=null,surface=null;
const routes=[],removals=[];
const sinks=[{deviceId:"bt-a",label:"Bluetooth speaker A"},{deviceId:"bt-b",label:"Bluetooth headset B"}];
const OutputRouting={
  outputs:()=>Promise.resolve(sinks.map(x=>({...x}))),
  routeBluetooth:(instanceId,node,preferred)=>{routes.push({instanceId,node,preferred});return Promise.resolve(true)},
  routeTailGator:()=>{throw new Error("Bluetooth Output must never use the car/Tail Gator routing gate")},
  remove:id=>removals.push(id)
};
const ids={BLUETOOTH_OUTPUT:"bluetooth-output"};
const contract={define:d=>{def=d},defineSurface:(_t,s)=>{surface=s}};
const context={console,Math,Number,String,Boolean,Array,Object,Map,Set,Promise,URLSearchParams,window:null,parent:null,
  MultiSynth:{ModuleIds:ids,ModuleContract:contract,OutputRouting}};
context.window=context;context.parent=context;
vm.createContext(context);
vm.runInContext(source,context,{filename:"modules/bluetooth-output.js"});

const fail=message=>{throw new Error(message)};
if(!def)fail("Bluetooth Output definition missing");
if(!surface)fail("Bluetooth Output surface missing");
if(def.version!=="real-midi-terminal-1")fail(`unexpected Bluetooth Output version ${def.version}`);
if(typeof def.midiMessage!=="function")fail("Bluetooth Output MIDI receiver missing");
if(def.resources?.includes("pcm")||def.resources?.includes("mic"))fail("Bluetooth Output must not claim capture resources");
if(!surface.sources?.some(s=>s.type==="midiInput"))fail("Bluetooth Output surface is missing its MIDI IN source");
if(surface.controls?.length<4)fail("Bluetooth Output exposes no usable controls");
const canonical=["knob","encoder","fader","ribbon","switch","button","screen","led","meter","oscilloscope","xy","pad","selector"];
for(const c of surface.controls){
  if(!canonical.includes(c.control))fail(`Bluetooth Output uses a non-canonical control: ${c.control}`);
  if(!c.meta?.midi?.cc&&c.control!=="screen")fail(`${c.id} has no MIDI CC mapping`);
}
const ccByControl={"level":7,"expression":11,"mute":16,"devicePrev":17,"deviceNext":18};
for(const [id,cc] of Object.entries(ccByControl)){
  const control=surface.controls.find(c=>c.id===id);
  if(control?.meta?.midi?.cc!==cc)fail(`${id} control is missing CC${cc}`);
}
const htmlBody=html.replace(/<script[\s\S]*?<\/script>/gi,"");
if(/<(?:input|select)\b|<button\b/i.test(htmlBody))fail("Bluetooth Output faceplate contains raw form/button hardware");
if(!html.includes("module-instrument-editor.js"))fail("Bluetooth Output faceplate does not use the shared module editor");
if(!html.includes("control-surface.css"))fail("Bluetooth Output faceplate does not load the shared control surface CSS");

const ctx=new AudioContext(),state={...def.defaults};
let input=null,output=null;
const user=def.create({instanceId:"bt-1",context:ctx,state,setInput:n=>input=n,setOutput:n=>output=n});
const runtime={user,instanceId:"bt-1"};
const near=(actual,expected,label)=>{if(Math.abs(Number(actual)-Number(expected))>1e-9)fail(`${label}: expected ${expected}, got ${actual}`)};
const midi=(d1,d2,status=0xb0)=>def.midiMessage({runtime,state},{status,data1:d1,data2:d2});
const flush=()=>new Promise(resolve=>setTimeout(resolve,0));

if(!input||!output)fail("Bluetooth Output runtime endpoints missing");
if(!user.muteGain||!user.levelGain)fail("Bluetooth Output level/mute stages missing");
near(user.levelGain.gain.value,.8,"default level gain");
await flush();
if(!routes.length||routes[0].preferred!=="")fail("Bluetooth Output did not hand its preferred sink to the routing authority");

// UI and external MIDI write the same state keys, and the same audible consequence.
if(!midi(7,64))fail("CC7 was not consumed");
near(state.level,64/127,"CC7 level state");near(user.levelGain.gain.value,64/127,"CC7 level gain");
if(!midi(11,32))fail("CC11 was not consumed");
near(state.expression,32/127,"CC11 expression state");
near(user.levelGain.gain.value,(64/127)*(32/127),"CC11 expression gain");
if(!midi(16,127))fail("CC16 was not consumed");
if(!state.mute)fail("CC16 did not engage mute");
near(user.muteGain.gain.value,0,"CC16 mute gain");
if(!midi(16,0))fail("CC16 was not consumed on release");
near(user.muteGain.gain.value,1,"CC16 unmute gain");

// Device stepping is explicit module state, driven identically from the panel and from MIDI.
if(!midi(18,127))fail("CC18 device-next was not consumed");
if(state.deviceId!=="bt-a")fail(`first CC18 should select the first connected sink, got ${state.deviceId}`);
midi(18,127);
if(state.deviceId!=="bt-b")fail(`second CC18 should select the next connected sink, got ${state.deviceId}`);
await flush();
if(routes[routes.length-1].preferred!=="bt-b")fail("device change did not update the routing target");
midi(17,127);
if(state.deviceId!=="bt-a")fail(`CC17 should step back to the previous sink, got ${state.deviceId}`);
def.setState({runtime,state,patch:{deviceNext:true}});
if(state.deviceId!=="bt-b")fail("panel device-next did not write the same deviceId state as CC18");
def.setState({runtime,state,patch:{devicePrev:true}});
if(state.deviceId!=="bt-a")fail("panel device-prev did not write the same deviceId state as CC17");

// Panic silences this terminal through the same authoritative mute state.
midi(7,100);
if(!midi(123,0))fail("CC123 was not consumed");
if(!state.mute)fail("CC123 panic left the terminal unmuted");
near(user.muteGain.gain.value,0,"CC123 panic gain");
if(midi(1,64))fail("Bluetooth Output wrongly consumed CC1 (no modulation parameter exists)");

// Persistence and lifecycle.
const saved=def.serialize({state}),restored=def.restore({saved});
for(const key of ["deviceId","level","expression","mute"])if(restored[key]!==state[key])fail(`serialize/restore lost ${key}`);
const fresh=def.restore({saved:{}});
near(fresh.level,.8,"restore default level");if(fresh.mute!==false||fresh.deviceId!=="")fail("restore defaults are not explicit state");
if(Object.prototype.hasOwnProperty.call(saved,"devicePrev")||Object.prototype.hasOwnProperty.call(saved,"deviceNext"))fail("momentary device buttons leaked into persistent state");
def.destroy({runtime});
if(!removals.includes("bt-1"))fail("destroy did not remove the routing branch");

// Routing authority separation: additive non-car output, car endpoints stay Tail Gator's.
if(/routeBluetooth/.test(routing)===false)fail("routing authority lost its Bluetooth path");
if(/routeTailGator/.test(routing)===false)fail("routing authority lost its Tail Gator gate");
if(/\brouteTailGator\b/.test(source))fail("Bluetooth Output must not bypass into the Tail Gator car gate");

console.log("Bluetooth Output MIDI smoke passed — CC7/11/16/17/18 drive the same level, expression, mute and device state the panel writes, panic silences the terminal, state persists, and routing stays additive non-car");
