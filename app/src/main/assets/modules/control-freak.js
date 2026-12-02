"use strict";
(function(global){
const MS=global.MultiSynth||{},C=MS.ModuleContract,I=MS.ModuleIds;
if(!C||!I)return;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,Number(v)||0));
const PAD_COUNT=16,PAD_BASE=36;
const zeros=()=>Array(PAD_COUNT).fill(0);
const defaults=()=>({channel:1,octave:0,velocity:127,pitch:0,mod:0,expression:1,pressure:0,ribbon:.5,sustain:false,program:0,xyX:.5,xyY:.5,knobs:Array(8).fill(.5),faders:Array(8).fill(.75),pads:zeros(),padMappings:{}});
const transientReset=state=>{state.pitch=0;state.pressure=0;state.sustain=false;state.pads=zeros();state.xyX=.5;state.xyY=.5;return state};
const channelIndex=state=>Math.max(0,Math.min(15,(Number(state?.channel)||1)-1));
const statusFor=(state,command)=>command|channelIndex(state);
function emitMidi(u,state,command,data1=0,data2=0){
  if(!u)return false;
  const status=statusFor(state,command),packet={status,data1,data2,data:status>=0xf0?[status]:[status,data1,data2]};
  try{u.emit?.("midi",packet)}catch(_){}
  return true;
}
function allNotesOff(u,state){
  emitMidi(u,state,0xb0,123,0);
  emitMidi(u,state,0xb0,120,0);
  return true;
}
function releaseSustained(u,state){
  if(!u?.sustained?.size)return false;
  const pads=(state.pads||zeros()).slice();
  for(const key of [...u.sustained]){
    const note=Number(key),idx=note-PAD_BASE;
    if(idx>=0&&idx<PAD_COUNT)pads[idx]=0;
    emitMidi(u,state,0x80,note,0);
  }
  u.sustained.clear();
  state.pads=pads;
  return true;
}
function create(api){return{id:api.instanceId,state:api.state,emit:api.emit,held:new Set(),sustained:new Set()}}
function setState({runtime,state}){
  const u=runtime.user;if(!u)return;
  const wasSustain=!!u.state?.sustain;
  u.state=state;
  if(wasSustain&&!state.sustain)releaseSustained(u,state);
}
function panic({runtime,state}){
  const u=runtime.user,s=state||u?.state||defaults();
  u?.held?.clear();
  u?.sustained?.clear();
  transientReset(s);
  allNotesOff(u,s);
  return true;
}
function noteOn({runtime,state},note,velocity=127){
  const u=runtime.user;if(!u)return false;
  const n=clamp(Math.round(note),0,127),v=clamp(Math.round(velocity),1,127),key=String(n),idx=n-PAD_BASE;
  u.held.add(key);u.sustained.delete(key);
  if(idx>=0&&idx<PAD_COUNT){const pads=(state.pads||zeros()).slice();pads[idx]=v/127;state.pads=pads}
  return true;
}
function noteOff({runtime,state},note){
  const u=runtime.user;if(!u)return false;
  const n=clamp(Math.round(note),0,127),key=String(n),idx=n-PAD_BASE;
  u.held.delete(key);
  if(state.sustain){u.sustained.add(key);return true}
  u.sustained.delete(key);
  if(idx>=0&&idx<PAD_COUNT){const pads=(state.pads||zeros()).slice();pads[idx]=0;state.pads=pads}
  return true;
}
const OWNED_CC=new Set([1,11,12,13,64,74,120,123,...Array.from({length:16},(_,i)=>16+i)]);
function midiMessage({runtime,state},packet){
  const u=runtime.user;if(!u)return false;
  const status=Number(packet?.status)&255,command=status&0xf0,channel=status&0x0f;
  if(!(command>=0x80&&command<=0xe0))return false;
  const d1=Number(packet?.data1??packet?.note??packet?.control??packet?.program??0)&127;
  const d2=Number(packet?.data2??packet?.velocity??packet?.value??0)&127;
  if(command===0xb0&&!OWNED_CC.has(d1))return false;
  state.channel=channel+1;
  if(command===0x90&&d2>0)return noteOn({runtime,state},d1,d2);
  if(command===0x80||(command===0x90&&d2===0))return noteOff({runtime,state},d1);
  if(command===0xe0){
    const raw=(d2<<7)|d1,offset=raw-8192;
    state.pitch=clamp(offset<0?offset/8192:offset/8191,-1,1);
    return true;
  }
  if(command===0xd0){state.pressure=clamp(d1/127,0,1);return true}
  if(command===0xc0){state.program=clamp(Math.round(d1),0,127);return true}
  if(d1===1){state.mod=clamp(d2/127,0,1);return true}
  if(d1===11){state.expression=clamp(d2/127,0,1);return true}
  if(d1===12){state.xyX=clamp(d2/127,0,1);return true}
  if(d1===13){state.xyY=clamp(d2/127,0,1);return true}
  if(d1===64){
    const on=d2>=64,was=!!state.sustain;
    state.sustain=on;
    if(was&&!on)releaseSustained(u,state);
    return true;
  }
  if(d1===74){state.ribbon=clamp(d2/127,0,1);return true}
  if(d1>=16&&d1<=23){const knobs=(state.knobs||defaults().knobs).slice();knobs[d1-16]=clamp(d2/127,0,1);state.knobs=knobs;return true}
  if(d1>=24&&d1<=31){const faders=(state.faders||defaults().faders).slice();faders[d1-24]=clamp(d2/127,0,1);state.faders=faders;return true}
  if(d1===120||d1===123){panic({runtime,state});return true}
  return false;
}
function destroy({runtime}){
  const u=runtime.user;if(!u)return;
  u.held.clear();u.sustained.clear();u.emit=null;
}
const controls=[
{id:"channel",control:"encoder",state:"channel",label:"CHANNEL",value:{default:1,min:1,max:16,step:1},meta:{midi:{channel:true}}},
{id:"octave",control:"encoder",state:"octave",label:"OCTAVE",value:{default:0,min:-4,max:4,step:1}},
{id:"velocity",control:"knob",state:"velocity",label:"VELOCITY",value:{default:127,min:1,max:127,step:1},meta:{midi:{velocity:true}}},
{id:"pitch",control:"ribbon",state:"pitch",label:"PITCH",value:{default:0,min:-1,max:1,step:.001},meta:{midi:{pitchBend:true}}},
{id:"mod",control:"fader",state:"mod",label:"MOD",value:{default:0,min:0,max:1,step:.001},meta:{unit:"CC1",midi:{cc:1}}},
{id:"expression",control:"fader",state:"expression",label:"EXPRESSION",value:{default:1,min:0,max:1,step:.001},meta:{unit:"CC11",midi:{cc:11}}},
{id:"pressure",control:"fader",state:"pressure",label:"PRESSURE",value:{default:0,min:0,max:1,step:.001},meta:{unit:"CHANNEL PRESSURE",midi:{channelPressure:true}}},
{id:"ribbon",control:"ribbon",state:"ribbon",label:"RIBBON",value:{default:.5,min:0,max:1,step:.001},meta:{unit:"CC74",midi:{cc:74}}},
{id:"sustain",control:"switch",state:"sustain",label:"SUSTAIN",value:{default:false},meta:{unit:"CC64",midi:{cc:64}}},
{id:"program",control:"encoder",state:"program",label:"PROGRAM",value:{default:0,min:0,max:127,step:1},meta:{midi:{programChange:true}}},
{id:"xy",control:"xy",label:"XY",meta:{xState:"xyX",yState:"xyY",midi:{ccX:12,ccY:13}}},
...Array.from({length:8},(_,i)=>({id:`knob-${i+1}`,control:"knob",label:`KNOB ${i+1}`,value:{default:.5,min:0,max:1,step:.001},meta:{arrayState:"knobs",index:i,midiCC:16+i,midi:{cc:16+i}}})),
...Array.from({length:8},(_,i)=>({id:`fader-${i+1}`,control:"fader",label:`FADER ${i+1}`,value:{default:.75,min:0,max:1,step:.001},meta:{arrayState:"faders",index:i,midiCC:24+i,midi:{cc:24+i}}})),
...Array.from({length:PAD_COUNT},(_,i)=>({id:`pad-${i+1}`,control:"pad",label:String(i+1),meta:{padIndex:i,midiNote:PAD_BASE+i,midi:{note:PAD_BASE+i}}})),
{id:"panic",control:"button",label:"PANIC",meta:{midi:{cc:123}}}
];
// Control Freak is a MIDI generator, not a note consumer, so it does not declare the
// noteInput capability: hardware notes arrive through midiMessage and drive the pad
// state there. Registering noteOn/noteOff would claim a note-input bus it does not have.
C.define({type:I.CONTROL_FREAK,version:"real-midi-controller-1",resources:["midi"],description:"REAL-MIDI CONTROLLER SURFACE · HARDWARE MIDI LIAISON · NOTE/CC/PITCH BEND/PRESSURE/SUSTAIN/EXPRESSION/PROGRAM CHANGE",defaults:defaults(),create,setState,midiMessage,panic,destroy,serialize:({state})=>transientReset({...defaults(),...state}),restore:({saved})=>transientReset(Object.assign(defaults(),saved||{}))});
C.defineSurface(I.CONTROL_FREAK,{version:8,package:{id:I.CONTROL_FREAK,version:8,behavior:{role:"hardware-and-software-midi-controller",inputs:["native-midi-bridge"],outputs:["midi"],hardwareLiaison:"native-midi-bridge",performanceSurface:"control-keyboard.js",stateOwnership:"module",realtimeOwner:"father-time",ccMap:{mod:1,expression:11,xyX:12,xyY:13,knobs:"16-23",faders:"24-31",sustain:64,ribbon:74,panic:"120/123"},notes:"36-51",pressure:"channel-pressure",program:"program-change",pitch:"pitch-bend"}},faceplate:{livery:"controller-blue",primary:"#071527",secondary:"#75b7ff",tertiary:"#e1f1ff"},defaults:defaults(),controls,sources:[{id:"source.touch",type:"performanceInput"},{id:"source.hardwareMidi",type:"hardwareMidiLiaison",mode:"native-midi-bridge"}],actions:[{id:"action.midi",type:"midiOutput"}],nodes:{connections:[["source.touch","action.midi"],["source.hardwareMidi","action.midi"]]}});
})(window);

(function(global){
if(global.parent===global)return;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,Number(v)||0));
const q=new URLSearchParams(location.search),instance=q.get("instance"),P=parent.MultiSynth||{},E=P.NodeGraphEngine,A=P.NodeAudioGraph,C=P.ModuleContract,R=global.MultiSynth?.ControlSurfaceRenderer,PK=global.MultiSynth?.PerformanceKeyboard,root=document.getElementById("controls"),keyboardHost=document.getElementById("performanceKeyboard"),screen=document.getElementById("screen");
if(!instance||!E||!A||!R||!root)return;
const module=E.getModule(instance);if(!module)return;
const getState=()=>E.getModule(instance)?.state||module.state||{};
const setState=patch=>E.setModuleState?.(instance,patch);
const channelStatus=cmd=>cmd|((clamp(getState().channel||1,1,16)-1)&15);
const send=(status,data1=0,data2=0)=>A.midiFrom?.(instance,{status,data1,data2,data:[status>=0xf0?status:[status,data1,data2]]});
const sendCC=(cc,value)=>send(channelStatus(0xb0),cc,Math.round(clamp(value,0,1)*127));
const sendPitch=value=>{const n=Math.round((clamp(value,-1,1)+1)*8191.5),lsb=n&127,msb=(n>>7)&127;send(channelStatus(0xe0),lsb,msb)};
const sendPressure=value=>send(channelStatus(0xd0),Math.round(clamp(value,0,1)*127),0);
const sendProgram=value=>send(channelStatus(0xc0),Math.round(clamp(value,0,127)),0);
const show=text=>{if(screen)screen.textContent=text};
const bank=title=>{const el=document.createElement("section");el.className="ms-module-bank";const h=document.createElement("div");h.className="cfMapModule";h.textContent=title;el.appendChild(h);root.appendChild(el);return el};
const mount=(host,spec,value)=>R.mount(host,{...spec,...(spec.value?{value:{...spec.value,value:value??spec.value.default}}:{})});
const paintSwitch=(node,on)=>{if(!node)return;node.dataset.on=on?"1":"0";node.dataset.active=on?"1":"0";node.commitSwitchState?.(!!on,{silent:true})};
root.innerHTML="";root.classList.add("ms-module-surface");
const state=getState(),performance=bank("PERFORMANCE"),expressionBank=bank("EXPRESSION · CC1 · CC11 · CC74 · CC64 · PRESSURE"),knobs=bank("KNOBS 1–8 · CC16–23"),faders=bank("FADERS 1–8 · CC24–31"),pads=bank("PADS 1–16 · NOTES 36–51"),utility=bank("UTILITY");
const specs=[
[performance,{id:"channel",control:"encoder",state:"channel",label:"CHANNEL",value:{default:1,min:1,max:16,step:1}},state.channel],
[performance,{id:"octave",control:"encoder",state:"octave",label:"OCTAVE",value:{default:0,min:-4,max:4,step:1}},state.octave],
[performance,{id:"velocity",control:"knob",state:"velocity",label:"VELOCITY",value:{default:127,min:1,max:127,step:1}},state.velocity],
[performance,{id:"pitch",control:"ribbon",state:"pitch",label:"PITCH",value:{default:0,min:-1,max:1,step:.001}},state.pitch],
[expressionBank,{id:"mod",control:"fader",state:"mod",label:"MOD · CC1",value:{default:0,min:0,max:1,step:.001}},state.mod],
[expressionBank,{id:"expression",control:"fader",state:"expression",label:"EXPRESSION · CC11",value:{default:1,min:0,max:1,step:.001}},state.expression],
[expressionBank,{id:"pressure",control:"fader",state:"pressure",label:"PRESSURE · CHANNEL",value:{default:0,min:0,max:1,step:.001}},state.pressure],
[expressionBank,{id:"ribbon",control:"ribbon",state:"ribbon",label:"RIBBON · CC74",value:{default:.5,min:0,max:1,step:.001}},state.ribbon],
[expressionBank,{id:"program",control:"encoder",state:"program",label:"PROGRAM",value:{default:0,min:0,max:127,step:1}},state.program],
[performance,{id:"xy",control:"xy",label:"XY · CC12/CC13"},null],
...Array.from({length:8},(_,i)=>[knobs,{id:`knob-${i+1}`,control:"knob",label:`KNOB ${i+1}`,value:{default:.5,min:0,max:1,step:.001}},state.knobs?.[i]??.5]),
...Array.from({length:8},(_,i)=>[faders,{id:`fader-${i+1}`,control:"fader",label:`FADER ${i+1}`,value:{default:.75,min:0,max:1,step:.001}},state.faders?.[i]??.75]),
...Array.from({length:16},(_,i)=>[pads,{id:`pad-${i+1}`,control:"pad",label:String(i+1),meta:{padIndex:i}},null]),
[utility,{id:"panic",control:"button",label:"PANIC"},null]
];
for(const [host,spec,value] of specs)mount(host,spec,value);
const sustainNode=mount(expressionBank,{id:"sustainControl",control:"switch",label:"SUSTAIN · CC64",value:{default:false}},null);
sustainNode?.addEventListener("click",()=>{const on=!getState().sustain;setState({sustain:on});paintSwitch(sustainNode,on);sendCC(64,on?1:0);show(`SUSTAIN ${on?"ON":"OFF"}`)});
paintSwitch(sustainNode,!!state.sustain);
const controlNode=id=>root.querySelector?.(`[data-control-id="${id}"]`);
root.addEventListener("multisynth-control-value-change",e=>{const id=e.detail?.controlId,v=Number(e.detail?.value);if(!id||!Number.isFinite(v))return;if(id==="channel"){setState({channel:Math.round(clamp(v,1,16))});show(`CHANNEL ${Math.round(clamp(v,1,16))}`);return}if(id==="octave"){setState({octave:Math.round(clamp(v,-4,4))});show(`OCTAVE ${Math.round(clamp(v,-4,4))}`);return}if(id==="velocity"){setState({velocity:Math.round(clamp(v,1,127))});show(`VELOCITY ${Math.round(clamp(v,1,127))}`);return}if(id==="program"){const n=Math.round(clamp(v,0,127));setState({program:n});sendProgram(n);show(`PROGRAM ${n}`);return}if(id==="pitch"){setState({pitch:v});sendPitch(v);show(`PITCH ${v.toFixed(3)}`);return}if(id==="mod"){setState({mod:v});sendCC(1,v);show(`MOD ${Math.round(v*127)}`);return}if(id==="expression"){setState({expression:v});sendCC(11,v);show(`EXPRESSION ${Math.round(v*127)}`);return}if(id==="pressure"){setState({pressure:v});sendPressure(v);show(`PRESSURE ${Math.round(v*127)}`);return}if(id==="ribbon"){setState({ribbon:v});sendCC(74,v);show(`RIBBON ${Math.round(v*127)}`);return}let m=id.match(/^knob-(\d+)$/);if(m){const i=Number(m[1])-1,a=(getState().knobs||Array(8).fill(.5)).slice();a[i]=v;setState({knobs:a});sendCC(16+i,v);show(`KNOB ${i+1} · CC${16+i} · ${Math.round(v*127)}`);return}m=id.match(/^fader-(\d+)$/);if(m){const i=Number(m[1])-1,a=(getState().faders||Array(8).fill(.75)).slice();a[i]=v;setState({faders:a});sendCC(24+i,v);show(`FADER ${i+1} · CC${24+i} · ${Math.round(v*127)}`)}});
const pitch=controlNode("pitch");
if(pitch){const center=()=>{setState({pitch:0});pitch.commitRibbonValue?.(0,{silent:true});sendPitch(0);show("PITCH 0")};pitch.addEventListener("pointerup",center);pitch.addEventListener("pointercancel",center);pitch.addEventListener("pointerleave",e=>{if(e.buttons)center()})}
const xy=controlNode("xy");
if(xy){let active=false;const update=e=>{if(!active)return;const r=xy.getBoundingClientRect(),x=clamp((e.clientX-r.left)/(r.width||1),0,1),y=clamp(1-(e.clientY-r.top)/(r.height||1),0,1);setState({xyX:x,xyY:y});sendCC(12,x);sendCC(13,y);show(`XY ${Math.round(x*127)} · ${Math.round(y*127)}`)};xy.addEventListener("pointerdown",e=>{active=true;xy.setPointerCapture?.(e.pointerId);update(e)});xy.addEventListener("pointermove",update);const end=e=>{active=false;try{xy.releasePointerCapture?.(e.pointerId)}catch(_){}};xy.addEventListener("pointerup",end);xy.addEventListener("pointercancel",end)}
for(let i=0;i<16;i++){const el=controlNode(`pad-${i+1}`);if(!el)continue;const note=36+i;let down=false;el.addEventListener("pointerdown",()=>{if(down)return;down=true;const v=Math.round(clamp(getState().velocity||127,1,127));const a=(getState().pads||Array(16).fill(0)).slice();a[i]=v/127;setState({pads:a});A.noteOnFrom?.(instance,note,v);el.commitPadState?.(true,{silent:true});show(`PAD ${i+1} · NOTE ${note} · VEL ${v}`)});const off=()=>{if(!down)return;down=false;const a=(getState().pads||Array(16).fill(0)).slice();a[i]=0;setState({pads:a});A.noteOffFrom?.(instance,note);el.commitPadState?.(false,{silent:true})};el.addEventListener("pointerup",off);el.addEventListener("pointercancel",off);el.addEventListener("pointerleave",e=>{if(e.buttons)off()})}
const panic=controlNode("panic");if(panic)panic.addEventListener("click",()=>{C?.panic?.(instance);show("PANIC · ALL NOTES OFF")});
if(keyboardHost){const held=new Map(),audio={resume:()=>A.resume?.(),noteOn:(n,v)=>{const out=n+12*(getState().octave||0),vel=Math.round(clamp(v??getState().velocity??127,1,127));held.set(n,out);A.noteOnFrom?.(instance,out,vel);show(`KEY ${out} · VEL ${vel}`)},noteOff:n=>{const out=held.get(n)??n+12*(getState().octave||0);held.delete(n);A.noteOffFrom?.(instance,out)},retuneNote:()=>0,panic:()=>C?.panic?.(instance)};PK?.mount?.(keyboardHost,{audio})}
global.addEventListener("multisynth-state-sync",e=>{
  const next={...getState(),...(e.detail||{})};
  const numeric=[["channel","commitEncoderValue"],["octave","commitEncoderValue"],["velocity","commitControlValue"],["pitch","commitRibbonValue"],["mod","commitFaderValue"],["expression","commitFaderValue"],["pressure","commitFaderValue"],["ribbon","commitRibbonValue"],["program","commitEncoderValue"]];
  for(const [key,method] of numeric){const node=controlNode(key);if(node&&Number.isFinite(Number(next[key])))node[method]?.(Number(next[key]),{silent:true})}
  for(let i=1;i<=8;i++){const k=controlNode(`knob-${i}`),f=controlNode(`fader-${i}`);if(k&&Number.isFinite(Number(next.knobs?.[i-1])))k.commitControlValue?.(Number(next.knobs[i-1]),{silent:true});if(f&&Number.isFinite(Number(next.faders?.[i-1])))f.commitFaderValue?.(Number(next.faders[i-1]),{silent:true})}
  for(let i=0;i<16;i++)controlNode(`pad-${i+1}`)?.commitPadState?.(Number(next.pads?.[i])>0,{silent:true});
  paintSwitch(sustainNode,!!next.sustain);
});
show("READY · SOFTWARE MIDI OUT");
})(window);
