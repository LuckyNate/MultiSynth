"use strict";
(function(global){
const MS=global.MultiSynth||{},C=MS.ModuleContract,I=MS.ModuleIds;
if(!C||!I)return;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,Number(v)||0));
const CC=Object.freeze({LEVEL:7,EXPRESSION:11,MUTE:16,DEVICE_PREV:17,DEVICE_NEXT:18});
const defaults=()=>({deviceId:"",level:.8,expression:1,mute:false});
function gainOf(u,state){return clamp(state?.level??.8,0,1)*clamp(state?.expression??1,0,1)}
function apply(u,state){if(!u?.ctx)return;const now=u.ctx.currentTime;u.muteGain.gain.setTargetAtTime(state?.mute?0:1,now,.01);u.levelGain.gain.setTargetAtTime(gainOf(u,state),now,.01)}
function sinks(u){return Array.isArray(u?.sinks)?u.sinks:[]}
function currentIndex(u,state){const list=sinks(u);return list.findIndex(d=>String(d.deviceId)===String(state?.deviceId||""))}
function stepDevice(u,state,dir){
  const list=sinks(u);
  if(!list.length)return String(state?.deviceId||"");
  const at=currentIndex(u,state),next=at<0?(dir>0?0:list.length-1):(at+dir+list.length)%list.length;
  return String(list[next].deviceId||"");
}
function refreshSinks(u){
  let pending=null;
  try{pending=MS.OutputRouting?.outputs?.()}catch(_){pending=null}
  if(!pending||typeof pending.then!=="function")return Promise.resolve(sinks(u));
  return pending.then(list=>{
    u.sinks=(Array.isArray(list)?list:[]).filter(d=>d&&d.deviceId).map(d=>({deviceId:String(d.deviceId),label:String(d.label||"")}));
    return u.sinks;
  }).catch(()=>sinks(u));
}
// The routing authority owns sink discovery and the branch lifecycle. This module only
// states which connected sink it prefers; automatic selection remains the fallback.
function route(u,state){try{return MS.OutputRouting?.routeBluetooth?.(u.instanceId,u.output,String(state?.deviceId||""))}catch(e){console.warn("Bluetooth output route",e);return false}}
function create(api){
  const c=api.context,input=c.createGain(),muteGain=c.createGain(),levelGain=c.createGain(),output=c.createGain();
  muteGain.gain.value=api.state.mute?0:1;
  levelGain.gain.value=gainOf(null,api.state);
  input.connect(muteGain).connect(levelGain).connect(output);
  api.setInput(input);api.setOutput(output);
  const u={instanceId:api.instanceId,ctx:c,input,muteGain,levelGain,output,state:api.state,sinks:[]};
  refreshSinks(u).then(()=>route(u,u.state));
  return u;
}
function setState({runtime,state,patch}){
  const u=runtime.user;if(!u)return;
  const p=patch||{};
  const deviceChanged=Object.prototype.hasOwnProperty.call(p,"deviceId");
  if(p.devicePrev===true)state.deviceId=stepDevice(u,state,-1);
  else if(p.deviceNext===true)state.deviceId=stepDevice(u,state,1);
  else if(!deviceChanged&&!Object.prototype.hasOwnProperty.call(p,"level")&&!Object.prototype.hasOwnProperty.call(p,"expression")&&!Object.prototype.hasOwnProperty.call(p,"mute")){
    return;
  }
  u.state=state;
  apply(u,state);
  if(deviceChanged||p.devicePrev===true||p.deviceNext===true)refreshSinks(u).then(()=>route(u,state));
}
function panic({runtime,state}){const u=runtime.user;if(!u||!state)return true;state.mute=true;u.state=state;apply(u,state);return true}
function midiMessage({runtime,state},packet){
  const status=Number(packet?.status)&255,command=status&0xf0;
  if(command!==0xb0)return false;
  const u=runtime.user,d1=Number(packet?.data1??packet?.control??0)&127,d2=Number(packet?.data2??packet?.value??0)&127;
  if(d1===CC.LEVEL)state.level=d2/127;
  else if(d1===CC.EXPRESSION)state.expression=d2/127;
  else if(d1===CC.MUTE)state.mute=d2>=64;
  else if(d1===CC.DEVICE_PREV||d1===CC.DEVICE_NEXT){
    state.deviceId=stepDevice(u,state,d1===CC.DEVICE_NEXT?1:-1);
    u.state=state;refreshSinks(u).then(()=>route(u,state));
    return true;
  }else if(d1===120||d1===123){return panic({runtime,state})}
  else return false;
  u.state=state;apply(u,state);
  return true;
}
function destroy({runtime}){
  const u=runtime.user;if(!u)return;
  try{MS.OutputRouting?.remove?.(runtime.instanceId)}catch(_){}
  for(const n of [u.input,u.muteGain,u.levelGain,u.output])try{n.disconnect()}catch(_){}
}
const clean=s=>({deviceId:String(s?.deviceId||""),level:clamp(s?.level??.8,0,1),expression:clamp(s?.expression??1,0,1),mute:!!s?.mute});
C.define({type:I.BLUETOOTH_OUTPUT,version:"real-midi-terminal-1",description:"GENERAL BLUETOOTH / SYSTEM CARRIER OUTPUT · CONNECTED MEANS PLAYING · EXPLICIT LEVEL, MUTE AND DEVICE STATE",defaults:defaults(),resources:["nativeAudio","midi"],create,setState,midiMessage,panic,destroy,serialize:({state})=>clean(state),restore:({saved})=>({...defaults(),...clean(saved)})});
C.defineSurface(I.BLUETOOTH_OUTPUT,{family:"SIGNAL PROCESSORS",version:2,package:{id:I.BLUETOOTH_OUTPUT,version:2,behavior:{role:"general-bluetooth-output-terminal",routing:"additive-non-car-bluetooth-output",activation:"automatic-when-bluetooth-connected",midi:"cc7-level-cc11-expression-cc16-mute-cc17-previous-sink-cc18-next-sink-cc120-cc123-panic",carSafety:"car-endpoints-remain-tail-gator-gated",stateOwnership:"module",synthesis:"none",timing:"none"}},faceplate:{livery:"bluetooth-output",primary:"#07131f",secondary:"#6fb7ff",tertiary:"#e6f3ff"},defaults:defaults(),controls:[
  {id:"device",control:"screen",state:"deviceId",label:"OUTPUT DEVICE",meta:{audioSinkBrowser:true,scroll:true,displayOnly:true}},
  {id:"devicePrev",control:"button",state:"devicePrev",label:"PREV DEVICE",meta:{momentary:true,midi:{cc:CC.DEVICE_PREV}}},
  {id:"deviceNext",control:"button",state:"deviceNext",label:"NEXT DEVICE",meta:{momentary:true,midi:{cc:CC.DEVICE_NEXT}}},
  {id:"level",control:"knob",state:"level",label:"LEVEL",value:{default:.8,min:0,max:1,step:.01},meta:{midi:{cc:CC.LEVEL}}},
  {id:"expression",control:"knob",state:"expression",label:"EXPRESSION",value:{default:1,min:0,max:1,step:.01},meta:{midi:{cc:CC.EXPRESSION}}},
  {id:"mute",control:"switch",state:"mute",label:"MUTE",value:{default:false},meta:{midi:{cc:CC.MUTE}}}
],sources:[{id:"source.audio",type:"audioInput",mode:"required-carrier"},{id:"source.midi",type:"midiInput",mode:"cc-terminal-control"}],actions:[{id:"action.route",type:"terminalSystemBluetoothRoute",mode:"automatic"},{id:"action.midi",type:"midiTerminalControl"}],nodes:{connections:[["source.audio","action.route"],["source.midi","action.midi"],["action.midi","action.route"],["controller.level","action.route"],["controller.expression","action.route"],["controller.mute","action.route"],["controller.devicePrev","action.midi"],["controller.deviceNext","action.midi"]]}});
})(window);
