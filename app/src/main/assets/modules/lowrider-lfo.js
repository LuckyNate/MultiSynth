"use strict";
(function(global){
const MS=global.MultiSynth||{},C=MS.ModuleContract,I=MS.ModuleIds,S=MS.DspSources;if(!C||!I||!S)throw new Error("ModuleContract, ModuleIds and DspSources required");
const MIN=1/60,MAX=20000,SHAPES=["sine","triangle","sawtooth","square"],TARGETS=["cc","pitchbend","pressure"],DIVISIONS=Object.freeze({"1/1":96,"1/2":48,"1/4":24,"1/8":12,"1/16":6,"1/32":3});
// A MIDI control stream is sampled from the shared transport lookahead grid, never from a private timer.
// 30 messages/second is the ceiling for a channel-message modulation stream on Android.
const MIDI_RATE_HZ=30,MIDI_INTERVAL=1/MIDI_RATE_HZ;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,Number(v)||0));
const defaults=Object.freeze({rate:1,shape:"sine",depth:100,offset:0,phase:0,running:true,sync:false,division:"1/4",midiOut:true,midiTarget:"cc",midiCC:1,channel:1});
const channelStatus=(command,state)=>command|((Math.round(clamp(state.channel??1,1,16))-1)&15);
function waveSample(shape,phase){const p=((phase%1)+1)%1,type=SHAPES.includes(shape)?shape:"sine";if(type==="triangle")return 1-4*Math.abs(p-.5);if(type==="sawtooth")return p*2-1;if(type==="square")return p<.5?1:-1;return Math.sin(p*Math.PI*2)}
function modulationValue(state,phase){const wave=waveSample(state.shape,phase+clamp(state.phase??0,0,360)/360),depth=clamp(state.depth??100,0,100)/100,offset=clamp(state.offset??0,-100,100)/100;return clamp(wave*depth+offset,-1,1)}
function buildPacket(state,modulationValueIn){
  const target=TARGETS.includes(state.midiTarget)?state.midiTarget:"cc";
  if(target==="pitchbend"){const n=Math.max(0,Math.min(16383,Math.round(8192+modulationValueIn*8191))),status=channelStatus(0xe0,state);return{type:"pitchBend",status,data1:n&127,data2:(n>>7)&127,data:[status,n&127,(n>>7)&127],value:n}}
  if(target==="pressure"){const status=channelStatus(0xd0,state),pressure=Math.round(((modulationValueIn+1)/2)*127);return{type:"channelPressure",status,data1:pressure,data2:0,data:[status,pressure],value:pressure}}
  const status=channelStatus(0xb0,state),control=Math.round(clamp(state.midiCC??1,0,127)),value=Math.round(64+modulationValueIn*63.5);return{type:"controlChange",status,data1:control,data2:value,data:[status,control,value],control,value}
}
function phaseFromTransport(state,pulse,time){if(state.sync===true){const per=DIVISIONS[state.division]||DIVISIONS["1/4"],p=Math.max(0,Number(pulse)||0);return (p%per)/per}const seconds=Number(time),rate=clamp(state.rate||1,MIN,MAX);return Number.isFinite(seconds)?((seconds*rate)%1+1)%1:0}
function apply(u,instant=false){const s=u.state,now=u.ctx.currentTime,t=instant?.001:.015;u.o.type=SHAPES.includes(s.shape)?s.shape:"sine";u.o.frequency.setTargetAtTime(clamp(s.rate||1,MIN,MAX),now,t);u.o.detune.setTargetAtTime(clamp(s.phase||0,0,360)/360*1200,now,t);u.g.gain.setTargetAtTime((s.running===false?0:1)*clamp(s.depth??100,0,100)/100,now,t);u.offset.offset.setTargetAtTime(clamp(s.offset??0,-100,100)/100,now,t)}
function emitPulse(u,packet){if(!u?.state||u.state.running===false||u.state.midiOut===false)return false;const time=Number(packet?.time);if(!Number.isFinite(time))return false;if(time-u.lastEmit<MIDI_INTERVAL-1e-9)return false;const modulation=modulationValue(u.state,phaseFromTransport(u.state,packet?.pulse,time)),out=buildPacket(u.state,modulation);u.lastEmit=time;u.lastPacket=out;u.emitted=(u.emitted||0)+1;u.emit?.("midi",out);return true}
function attach(u){if(u.unsubscribe||!u.state||u.state.running===false)return;const T=MS.PatchTransport;if(!T?.subscribeScheduledPulse)return;u.unsubscribe=T.subscribeScheduledPulse(packet=>emitPulse(u,packet))||null}
function detach(u){if(!u.unsubscribe)return;try{u.unsubscribe()}catch(_){}u.unsubscribe=null}
function create(api){const c=api.context,o=S.oscillator(c,api.state.shape||"sine",clamp(api.state.rate||1,MIN,MAX)),g=c.createGain(),offset=S.constant(c,clamp(api.state.offset??0,-100,100)/100),sum=c.createGain();g.gain.value=(api.state.running===false?0:1)*clamp(api.state.depth??100,0,100)/100;o.connect(g).connect(sum);offset.connect(sum);api.setOutput(sum);const u={ctx:c,o,g,offset,sum,state:api.state,emit:api.emit,unsubscribe:null,lastEmit:-Infinity,lastPacket:null,emitted:0};o.start();offset.start();apply(u,true);attach(u);return u}
function setState({runtime,state,patch}){const u=runtime.user;if(!u)return;u.state=state;apply(u);if(patch&&"running" in patch)(state.running===false?detach:attach)(u);if(patch&&"midiOut" in patch)u.lastEmit=-Infinity}
function midiMessage({runtime,state},packet){const status=Number(packet?.status)&255,command=status&0xf0,d1=Number(packet?.data1??packet?.control??0)&127,d2=Number(packet?.data2??packet?.value??0)&127;if(command!==0xb0)return false;if(d1===76)state.rate=clamp(MIN*Math.pow(MAX/MIN,d2/127),MIN,MAX);else if(d1===77)state.depth=clamp(d2/127*100,0,100);else if(d1===16)state.offset=clamp(d2/127*200-100,-100,100);else if(d1===120||d1===123)return panic({runtime,state});else return false;runtime.user.state=state;apply(runtime.user);return true}
function panic({runtime,state}){const u=runtime.user;if(!u)return true;const neutral=clamp(clamp((state||u.state||defaults).offset??0,-100,100)/100,-1,1),out=buildPacket(u.state||state||defaults,neutral);u.emit?.("midi",out);return true}
function destroy({runtime}){const u=runtime.user;detach(u);for(const n of[u.o,u.g,u.offset,u.sum])try{n.stop?.();n.disconnect?.()}catch(_){}}
C.define({type:I.LOWRIDER_LFO,version:"real-midi-modulation-generator-1",description:"ULTRA-WIDE LFO / AUDIO-RATE MODULATOR · 1/60 HZ TO 20 KHZ · REAL MIDI CC / PITCH BEND / CHANNEL PRESSURE OUTPUT · TRANSPORT-LOCKED PHASE",defaults:{...defaults},resources:["midi"],create,setState,midiMessage,panic,destroy,serialize:({state})=>({...defaults,...(state||{})}),restore:({saved})=>({...defaults,...(saved||{})})});
C.defineSurface(I.LOWRIDER_LFO,{version:3,package:{id:I.LOWRIDER_LFO,version:3,behavior:{role:"midi-modulation-generator",rangeHz:[MIN,MAX],rateScale:"logarithmic",output:"carrier-and-real-midi-modulation",midiOutput:"cc-pitchbend-channel-pressure",midiInput:"cc76-rate-cc77-depth-cc16-offset",phaseSource:"patch-transport-scheduled-pulse",stateOwnership:"module",sourceLayer:"DspSources",sourceOwnership:"shared-bottom-layer"}},faceplate:{livery:"lowrider-lfo",primary:"#071a36",secondary:"#d6aa3c",tertiary:"#fff1a8"},defaults:{...defaults},controls:[
{id:"rate",control:"encoder",state:"rate",label:"RATE",value:{default:1,min:MIN,max:MAX,step:0},meta:{unit:"Hz",scale:"logarithmic",visual:"chain-steering-wheel",midi:{cc:76}},node:"controller.rate"},
{id:"shape",control:"selector",state:"shape",label:"SHAPE",value:{default:"sine",options:["sine","triangle","sawtooth","square"],labels:["SINE","TRIANGLE","SAW","SQUARE"]},node:"controller.shape"},
{id:"depth",control:"knob",state:"depth",label:"DEPTH",value:{default:100,min:0,max:100,step:1},meta:{unit:"%",midi:{cc:77}},node:"controller.depth"},
{id:"offset",control:"knob",state:"offset",label:"OFFSET",value:{default:0,min:-100,max:100,step:1},meta:{unit:"%",midi:{cc:16}},node:"controller.offset"},
{id:"phase",control:"encoder",state:"phase",label:"PHASE",value:{default:0,min:0,max:360,step:1},meta:{unit:"°",cyclical:true},node:"controller.phase"},
{id:"running",control:"switch",state:"running",label:"RUN",value:{default:true},node:"controller.running"},
{id:"sync",control:"switch",state:"sync",label:"SYNC",value:{default:false},node:"controller.sync"},
{id:"division",control:"selector",state:"division",label:"DIVISION",value:{default:"1/4",options:["1/1","1/2","1/4","1/8","1/16","1/32"]},meta:{synced:true},node:"controller.division"},
{id:"midiOut",control:"switch",state:"midiOut",label:"MIDI OUT",value:{default:true},node:"controller.midiOut"},
{id:"midiTarget",control:"selector",state:"midiTarget",label:"MIDI TARGET",value:{default:"cc",options:["cc","pitchbend","pressure"],labels:["CC","PITCH BEND","PRESSURE"]},node:"controller.midiTarget"},
{id:"midiCC",control:"encoder",state:"midiCC",label:"CC NUMBER",value:{default:1,min:0,max:127,step:1},meta:{integer:true},node:"controller.midiCC"},
{id:"channel",control:"encoder",state:"channel",label:"CHANNEL",value:{default:1,min:1,max:16,step:1},meta:{integer:true},node:"controller.channel"}
],sources:[
{id:"source.osc",type:"dspSource",primitive:"DspSources.oscillator",mode:"continuous"},
{id:"source.offset",type:"dspSource",primitive:"DspSources.constant",mode:"continuous"},
{id:"source.midi",type:"midiInput",mode:"channel-messages"}
],actions:[
{id:"action.output",type:"modulationOutput"},
{id:"action.midi",type:"midiOutput",mode:"cc-pitchbend-channel-pressure"}
],nodes:{connections:[
["source.osc","action.output"],["source.offset","action.output"],
["controller.rate","action.output"],["controller.shape","action.output"],["controller.depth","action.output"],
["controller.offset","action.output"],["controller.phase","action.output"],["controller.running","action.output"],
["source.midi","action.midi"],["controller.sync","action.midi"],["controller.division","action.midi"],
["controller.midiOut","action.midi"],["controller.midiTarget","action.midi"],["controller.midiCC","action.midi"],["controller.channel","action.midi"]
]}})
})(window);
