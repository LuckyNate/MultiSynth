"use strict";
(function(global){
const MS=global.MultiSynth||{},C=MS.ModuleContract,I=MS.ModuleIds;if(!C||!I)return;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,Number(v)||0));
const defaults={armed:false,sinkId:"",normalize:true,tailLift:160,level:1,expression:1,mute:false};
const levelFromMidi=v=>clamp(v,0,127)/127*2;
function apply(u,s){if(!u?.ctx)return;const on=s.normalize!==false,now=u.ctx.currentTime;u.normalizer.threshold.setTargetAtTime(on?-20:0,now,.01);u.normalizer.knee.setTargetAtTime(on?12:0,now,.01);u.normalizer.ratio.setTargetAtTime(on?3:1,now,.01);u.lift.gain.setTargetAtTime(clamp(s.tailLift??160,100,250)/100,now,.015);u.level.gain.setTargetAtTime(clamp(s.level??1,0,2),now,.015);u.expression.gain.setTargetAtTime(clamp(s.expression??1,0,1),now,.015);u.mute.gain.setTargetAtTime(s.mute?0:1,now,.01)}
function route(u,state){MS.OutputRouting?.routeTailGator?.(u.instanceId,u.output,String(state.sinkId||""),!!state.armed)}
function create(api){const c=api.context,input=c.createGain(),normalizer=c.createDynamicsCompressor(),lift=c.createGain(),level=c.createGain(),expression=c.createGain(),mute=c.createGain(),output=c.createGain();normalizer.threshold.value=-20;normalizer.knee.value=12;normalizer.ratio.value=3;normalizer.attack.value=.004;normalizer.release.value=.2;input.connect(normalizer).connect(lift).connect(level).connect(expression).connect(mute).connect(output);api.setInput(input);api.setOutput(output);const u={ctx:c,input,normalizer,lift,level,expression,mute,output,instanceId:api.instanceId,state:api.state};apply(u,api.state);queueMicrotask(()=>route(u,api.state));return u}
function setState({runtime,state}){const u=runtime.user;if(!u)return;u.state=state;apply(u,state);route(u,state)}
function panic({runtime,state}){const u=runtime.user;if(!u)return true;state.mute=true;state.armed=false;apply(u,state);MS.OutputRouting?.remove?.(u.instanceId);route(u,state);return true}
function midiMessage({runtime,state},packet){const status=Number(packet?.status)&255,command=status&0xf0,d1=Number(packet?.data1??packet?.control??0)&127,d2=Number(packet?.data2??packet?.value??0)&127;if(command!==0xb0)return false;if(d1===7)state.level=levelFromMidi(d2);else if(d1===11)state.expression=clamp(d2,0,127)/127;else if(d1===16)state.mute=d2>=64;else if(d1===120||d1===123)return panic({runtime,state});else return false;apply(runtime.user,state);return true}
function destroy({runtime}){const u=runtime.user;if(!u)return;MS.OutputRouting?.remove?.(runtime.instanceId);for(const n of [u.input,u.normalizer,u.lift,u.level,u.expression,u.mute,u.output])try{n.disconnect()}catch(_){}}

C.define({type:I.TAIL_GATOR,version:"real-midi-1-terminal-router",description:"TERMINAL CAR / EXTERNAL OUTPUT · NORMALIZED PARTY LEVEL · MIDI-ADDRESSABLE LEVEL AND MUTE",defaults,resources:["midi"],create,setState,midiMessage,panic,destroy,serialize:({state})=>({...defaults,...state,armed:false}),restore:({saved})=>({...defaults,...(saved||{}),armed:false})});

C.defineSurface(I.TAIL_GATOR,{version:2,package:{id:I.TAIL_GATOR,version:2,behavior:{role:"explicit-automotive-output-terminal",routing:"additive-car-bluetooth-output",safety:"disarmed-on-restore",synthesis:"never",midi:"cc7-level-cc11-expression-cc16-mute-cc120-123-panic",midiArm:"never",stateOwnership:"module"}},faceplate:{livery:"tailgate-party",primary:"#0d1e12",secondary:"#5aa66f",tertiary:"#daf5df"},defaults,controls:[
{id:"device",control:"screen",state:"sinkId",label:"OUTPUT DEVICE",meta:{audioSinkBrowser:true,scroll:true},node:"controller.device"},
{id:"armed",control:"switch",state:"armed",label:"ARM EXTERNAL OUTPUT",meta:{safetyCritical:true,frontPanelOnly:true},node:"controller.armed"},
{id:"normalize",control:"switch",state:"normalize",label:"NORMALIZE",node:"controller.normalize"},
{id:"tailLift",control:"encoder",state:"tailLift",label:"TAIL LIFT",value:{default:160,min:100,max:250,step:1},meta:{unit:"%",visual:"big-party-volume"},node:"controller.tailLift"},
{id:"level",control:"knob",state:"level",label:"LEVEL",value:{default:1,min:0,max:2,step:.01},meta:{unit:"×",midi:{cc:7}},node:"controller.level"},
{id:"expression",control:"knob",state:"expression",label:"EXPRESSION",value:{default:1,min:0,max:1,step:.01},meta:{midi:{cc:11}},node:"controller.expression"},
{id:"mute",control:"switch",state:"mute",label:"MUTE",meta:{midi:{cc:16}},node:"controller.mute"},
{id:"meter",control:"meter",label:"OUTPUT METER",meta:{meter:"peak-rms"},node:"indicator.meter"}
],sources:[{id:"source.audio",type:"audioInput"},{id:"source.midi",type:"midiInput",mode:"channel-control"}],actions:[{id:"action.normalize",type:"terminalNormalize"},{id:"action.level",type:"terminalLevelAndMute"},{id:"action.route",type:"externalSinkRoute"}],nodes:{connections:[
["source.audio","action.normalize"],["controller.normalize","action.normalize"],["controller.tailLift","action.normalize"],
["action.normalize","action.level"],["controller.level","action.level"],["controller.expression","action.level"],["controller.mute","action.level"],
["source.midi","action.level"],["controller.device","action.route"],["controller.armed","action.route"],["action.level","indicator.meter"]
]}})
})(window);
