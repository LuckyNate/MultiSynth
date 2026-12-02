"use strict";
(function(global){
const MS=global.MultiSynth||{},C=MS.ModuleContract,I=MS.ModuleIds,S=MS.DspSources;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,Number(v)||0));
const MIN_MIDI=21,MAX_MIDI=108,MIDDLE_A=69,BEND_SEMITONES=2,VIBRATO_HZ=5.2;
// Continuous instrument: a Note On sets pitch and velocity amplitude, a Note Off
// clears that note's hold. The sine fallback source is never stopped by a note, so
// key release cannot hard-stop the instrument (PureSynth continuous-source rule).
const defaults={
  inLevel:.8,glide:0,yCurve:1,outLevel:.8,pitch:MIDDLE_A,pitchBend:0,
  modulation:0,expression:1,amp:0,touching:false
};
const hzFor=(state,pitch)=>440*Math.pow(2,((clamp(pitch,MIN_MIDI,MAX_MIDI)+clamp(state.pitchBend,-BEND_SEMITONES,BEND_SEMITONES))-MIDDLE_A)/12);
function apply(u,instant=false){
  const s=u.state,t=u.ctx.currentTime,tc=instant?.001:.008;
  const amp=s.touching?clamp(s.amp,-1,1):0;
  const hz=hzFor(s,s.pitch);
  u.inputGain.gain.setTargetAtTime(clamp(s.inLevel,0,1)*amp,t,tc);
  u.fallbackGain.gain.setTargetAtTime((u.hasUpstream?0:1)*amp,t,tc);
  u.out.gain.setTargetAtTime(clamp(s.outLevel,0,1)*clamp(s.expression??1,0,1),t,tc);
  u.osc.frequency.setTargetAtTime(hz,t,.001+clamp(s.glide,0,1)*.22);
  if(u.vibratoDepth)u.vibratoDepth.gain.setTargetAtTime(hz*.028*clamp(s.modulation??0,0,1),t,.01);
}
function create(api){
  const c=api.context,input=c.createGain(),inputGain=c.createGain(),fallbackGain=c.createGain(),out=c.createGain();
  const osc=S.oscillator(c,"sine",440),vibrato=S.oscillator(c,"sine",VIBRATO_HZ),vibratoDepth=c.createGain();
  vibratoDepth.gain.value=0;
  input.connect(inputGain).connect(out);
  vibrato.connect(vibratoDepth).connect(osc.frequency);
  osc.connect(fallbackGain).connect(out);
  osc.start();vibrato.start();
  api.setInput(input);api.setOutput(out);
  const u={ctx:c,input,inputGain,fallbackGain,out,osc,vibrato,vibratoDepth,state:api.state,hasUpstream:!!api.node?.hasUpstream,notes:[]};
  apply(u,true);
  return u;
}
function setState({runtime,state}){
  const u=runtime.user;if(!u)return;
  u.state=state;u.hasUpstream=!!runtime.node?.hasUpstream;
  apply(u);
}
function noteOn({runtime,state},note,velocity=127){
  const u=runtime.user;if(!u)return false;
  const n=clamp(Math.round(Number(note)),MIN_MIDI,MAX_MIDI),vel=clamp(Math.round(Number(velocity)),1,127);
  if(!Number.isFinite(Number(note)))return false;
  const at=u.notes.findIndex(x=>x.note===n);
  if(at>=0)u.notes.splice(at,1);
  u.notes.push({note:n,velocity:vel});
  state.pitch=n;state.amp=clamp(vel/127,.001,1);state.touching=true;
  apply(u);
  return true;
}
function noteOff({runtime,state},note){
  const u=runtime.user;if(!u)return false;
  const n=clamp(Math.round(Number(note)),MIN_MIDI,MAX_MIDI),at=u.notes.findIndex(x=>x.note===n);
  if(at<0)return false;
  u.notes.splice(at,1);
  const top=u.notes[u.notes.length-1];
  if(top){state.pitch=top.note;state.amp=clamp(top.velocity/127,.001,1);state.touching=true}
  else{state.amp=0;state.touching=false}
  apply(u);
  return true;
}
function panic({runtime,state}){
  const u=runtime.user;if(!u)return true;
  u.notes.length=0;
  if(state){state.amp=0;state.touching=false}
  apply(u);
  return true;
}
function midiMessage({runtime,state},packet){
  const u=runtime.user;if(!u)return false;
  const status=Number(packet?.status)&255,command=status&0xf0;
  const d1=Number(packet?.data1??packet?.note??packet?.control??0)&127;
  const d2=Number(packet?.data2??packet?.velocity??packet?.value??0)&127;
  if(command===0x90&&d2>0)return noteOn({runtime,state},d1,d2);
  if(command===0x80||(command===0x90&&d2===0))return noteOff({runtime,state},d1);
  if(command===0xe0){state.pitchBend=(Number((d2<<7)|d1)-8192)/8192*BEND_SEMITONES;apply(u);return true}
  if(command!==0xb0)return false;
  if(d1===1)state.modulation=d2/127;
  else if(d1===5)state.glide=d2/127;
  else if(d1===7)state.outLevel=d2/127;
  else if(d1===11)state.expression=d2/127;
  else if(d1===64)return false;
  else if(d1===120||d1===123)return panic({runtime,state});
  else return false;
  apply(u);
  return true;
}
function destroy({runtime}){
  const u=runtime.user;if(!u)return;
  u.notes.length=0;
  for(const n of[u.osc,u.vibrato])try{n.stop()}catch(_){}
  for(const n of[u.input,u.inputGain,u.fallbackGain,u.out,u.osc,u.vibrato,u.vibratoDepth])try{n.disconnect()}catch(_){}
}
C.define({
  type:I.KEYLESS88,
  version:"keyless88-3-real-midi",
  description:"CONTINUOUS A0–C8 TOUCH PERFORMANCE SURFACE · X PITCH · Y AMPLITUDE · REAL MIDI NOTE, PITCH BEND, CC1/5/7/11 · MIDI OUT OVER PATCHED ROUTES ONLY",
  defaults,
  resources:["midi"],
  create,setState,noteOn,noteOff,midiMessage,panic,destroy,
  serialize:({state})=>({...defaults,...state,touching:false,amp:0}),
  restore:({saved})=>({...defaults,...(saved||{}),pitchBend:0,expression:1,touching:false,amp:0})
});
C.defineSurface(I.KEYLESS88,{
  version:3,
  package:{id:I.KEYLESS88,version:3,behavior:{
    role:"continuous-touch-instrument",
    rangeMidi:[MIN_MIDI,MAX_MIDI],
    x:"continuous-pitch",
    y:"amplitude",
    carrier:"upstream-audio",
    fallbackCarrier:"sine",
    release:"hard-cut-amplitude-source-stays-running",
    midi:"note-on-off-velocity-pitch-bend-cc1-modulation-cc5-glide-cc7-level-cc11-expression",
    midiOut:"patched-routes-only",
    stateOwnership:"module"
  }},
  faceplate:{livery:"keyless88",primary:"#061015",secondary:"#7ee7ff",tertiary:"#ffffff"},
  defaults,
  controls:[
    {id:"performance",control:"xy",label:"PITCH / AMP",meta:{x:"continuous-pitch",y:"amplitude",transient:true,snapToZero:true},node:"controller.performance"},
    {id:"inLevel",control:"knob",state:"inLevel",label:"IN",value:{default:.8,min:0,max:1,step:.01},node:"controller.inLevel"},
    {id:"glide",control:"knob",state:"glide",label:"GLIDE",value:{default:0,min:0,max:1,step:.01},meta:{midi:{cc:5}},node:"controller.glide"},
    {id:"yCurve",control:"knob",state:"yCurve",label:"Y CURVE",value:{default:1,min:.25,max:4,step:.05},node:"controller.yCurve"},
    {id:"modulation",control:"knob",state:"modulation",label:"MOD",value:{default:0,min:0,max:1,step:.01},meta:{midi:{cc:1}},node:"controller.modulation"},
    {id:"outLevel",control:"knob",state:"outLevel",label:"OUT",value:{default:.8,min:0,max:1,step:.01},meta:{midi:{cc:7}},node:"controller.outLevel"}
  ],
  sources:[
    {id:"source.audio",type:"audioInput"},
    {id:"source.sine",type:"dspSource",primitive:"DspSources.oscillator",waveform:"sine"},
    {id:"source.midi",type:"midiInput",mode:"note-and-channel-messages"}
  ],
  actions:[
    {id:"action.touch",type:"continuousPitchAmplitudeSurface"},
    {id:"action.midi",type:"midiOutput",mode:"patched-routes-only"}
  ],
  nodes:{connections:[
    ["source.audio","action.touch"],["source.sine","action.touch"],["source.midi","action.touch"],
    ["controller.performance","action.touch"],["controller.performance","action.midi"],
    ["controller.glide","action.touch"],["controller.modulation","action.touch"],["controller.outLevel","action.touch"],
    ["action.touch","output.audio"]
  ]}
});
})(window);

(function(global){
if(global.parent===global)return;
const q=new URLSearchParams(global.location?global.location.search:""),instance=q.get("instance"),P=global.parent?.MultiSynth||{},E=P.NodeGraphEngine,A=P.NodeAudioGraph,MS=global.MultiSynth||{},R=MS.ControlSurfaceRenderer,K=MS.ControlSurface?.CONTROL,stage=global.document?.getElementById("keyless-xy-stage"),host=global.document?.getElementById("keyless-xy-host");
if(!instance||!E||!R||!K||!stage||!host)return;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,Number(v)||0));
const xy=R.mount(host,{id:"keyless-xy",control:K.XY,label:"PITCH / AMP"},{freewheel:true});
function fitXY(){xy.style.transform="";xy.style.transformOrigin="top center";const r=stage.getBoundingClientRect(),remaining=Math.max(180,global.innerHeight-r.top-12);stage.style.height=`${remaining}px`;const baseW=Math.max(1,xy.offsetWidth),baseH=Math.max(1,xy.offsetHeight),scale=Math.min(stage.clientWidth/baseW,stage.clientHeight/baseH);xy.style.transform=`scale(${scale})`}
fitXY();global.addEventListener("resize",fitXY);
const anchors=new Map();
function surface(){const x=clamp(xy.dataset.x,-1,1),y=clamp(xy.dataset.y,-1,1),pitch=21+((x+1)*.5)*87,amp=y;return{pitch,amp}}
function push(touching){const s=surface();try{E.setModuleState(instance,{pitch:s.pitch,amp:s.amp,touching})}catch(err){console.error(err)}return s}
// MIDI OUT leaves this module only over explicitly patched routes; noteOnFrom/noteOffFrom/midiFrom
// dispatch through NodeGraphEngine MIDI connections. There is no patch-wide broadcast here.
function velocity127(amp){return clamp(Math.round(Math.abs(amp)*127),1,127)}
function bendPacket(semitones){const raw=clamp(8192+clamp(semitones,-2,2)/2*8191.5,0,16383),v=Math.round(raw);return{status:0xe0,data1:v&127,data2:(v>>7)&127,data:[0xe0,v&127,(v>>7)&127]}}
function emitBend(s){const anchor=anchors.get(s.id);if(anchor==null)return;A?.midiFrom?.(instance,bendPacket(s.pitch-anchor))}
function down(e){const s=push(true),note=clamp(Math.round(s.pitch),21,108);anchors.set(e.pointerId,note);A?.noteOnFrom?.(instance,note,velocity127(s.amp))}
function move(e){if(!anchors.has(e.pointerId))return;const s=push(true);emitBend({id:e.pointerId,pitch:s.pitch})}
function up(e){const note=anchors.get(e.pointerId);push(false);if(note==null)return;anchors.delete(e.pointerId);A?.noteOffFrom?.(instance,note);A?.midiFrom?.(instance,bendPacket(0))}
xy.addEventListener("pointerdown",e=>{A?.resume?.();down(e)});
xy.addEventListener("pointermove",e=>{if(e.buttons===0&&e.pressure===0)return;move(e)});
xy.addEventListener("pointerup",up);
xy.addEventListener("pointercancel",up);
xy.addEventListener("lostpointercapture",e=>{if(anchors.has(e.pointerId))up(e);else push(false)});
})(window);
