"use strict";
(function(global){
const MS=global.MultiSynth||{},C=MS.ModuleContract,I=MS.ModuleIds,M=MS.CleanMic;
if(!C||!I)return;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,Number(v)||0));
const MIN_LOOP_TIME=1,MAX_LOOP_TIME=10;
// Shared transport is the only timing authority. A quarter note is 24 pulses at 24 PPQN.
const DIVISIONS=Object.freeze({"1/1":96,"1/2":48,"1/4":24,"1/8":12,"1/16":6,"1/32":3});
const clampBpm=v=>Math.max(20,Math.min(300,Number(v)||120));
const defaults={loopTime:4,erase:1,inputLevel:1,outputLevel:1,feedback:0,mix:1,playing:true,recording:false,reverse:false,sync:false,division:"1/4",micRecording:false};
const bool=(v,d)=>v==null?d:v===true||v==="true"||Number(v)>=.5;

function normalize(state){
  state.loopTime=Number(clamp(state.loopTime??state.length??defaults.loopTime,MIN_LOOP_TIME,MAX_LOOP_TIME).toFixed(3));
  state.erase=clamp(state.erase??1,0,1);
  state.inputLevel=clamp(state.inputLevel??state.micLevel??1,0,1);
  state.outputLevel=clamp(state.outputLevel??1,0,1);
  state.feedback=clamp(state.feedback??0,0,1);
  state.mix=clamp(state.mix??1,0,1);
  state.playing=bool(state.playing,true);
  state.recording=bool(state.recording,false);
  state.reverse=bool(state.reverse,false);
  state.sync=bool(state.sync,false);
  state.division=DIVISIONS[state.division]?state.division:"1/4";
  state.micRecording=bool(state.micRecording,false);
  delete state.length;delete state.speed;delete state.running;delete state.threshold;delete state.micLevel;
  return state
}

function effective(state){
  normalize(state);
  return {
    loopTime:state.loopTime,speed:1/state.loopTime,erase:state.erase,
    inputLevel:state.inputLevel,outputLevel:state.outputLevel,
    feedback:state.feedback,mix:state.mix,
    playing:state.playing,recording:state.recording,reverse:state.reverse
  }
}

function post(u,state){try{u.node?.port?.postMessage({type:"state",state:effective(state)})}catch(_){}}
function postClear(u){try{u.node?.port?.postMessage({type:"clear"})}catch(_){}}

// Synced loop time: pulses -> seconds at the shared effective tempo.
function divisionSeconds(division,bpm){const pulses=DIVISIONS[division]||DIVISIONS["1/4"];return pulses/24*(60/clampBpm(bpm))}
function syncedLoopTime(division,bpm){return Number(clamp(divisionSeconds(division,bpm),MIN_LOOP_TIME,MAX_LOOP_TIME).toFixed(3))}

function applySync(u,packet){
  const s=u?.state;
  if(!s||s.sync!==true)return false;
  const per=DIVISIONS[s.division]||DIVISIONS["1/4"],pulse=Math.max(0,Number(packet?.pulse)||0);
  if(pulse%per!==0)return false;
  const bpm=Number(packet?.bpm)||MS.PatchTransport?.bpm||120,next=syncedLoopTime(s.division,bpm);
  if(next===s.loopTime)return false;
  s.loopTime=next;
  post(u,s);
  return true
}

function attach(u){
  if(u.unsubscribe||!u.state||u.state.sync!==true)return;
  const T=MS.PatchTransport;
  if(!T?.subscribeScheduledPulse)return;
  u.unsubscribe=T.subscribeScheduledPulse(packet=>applySync(u,packet))||null
}
function detach(u){if(!u.unsubscribe)return;try{u.unsubscribe()}catch(_){}u.unsubscribe=null}

function create(api){
  normalize(api.state);
  const c=api.context,input=c.createGain(),output=c.createGain(),bypass=c.createGain();
  bypass.gain.value=1;
  input.connect(bypass);bypass.connect(output);
  api.setInput(input);api.setOutput(output);
  const u={id:api.instanceId,ctx:c,input,output,bypass,node:null,state:api.state,ready:false,unsubscribe:null,
    mic:M?.live?.(api.instanceId,c,input,{onError:e=>console.error(I.displayNameFor(I.TAPEWORM)+" mic",e)})||null};
  if(c?.audioWorklet&&global.AudioWorkletNode){
    c.audioWorklet.addModule("worklets/tapeworm-tape-processor.js").then(()=>{
      if(u.ready)return;
      const node=new AudioWorkletNode(c,"tapeworm-tape-processor",{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
      input.connect(node);node.connect(output);
      bypass.gain.setTargetAtTime(0,c.currentTime,.01);
      u.node=node;u.ready=true;
      post(u,u.state)
    }).catch(err=>console.error(I.displayNameFor(I.TAPEWORM)+" worklet",err))
  }
  attach(u);
  if(api.state.micRecording)u.mic?.start();
  return u
}

function setState({runtime,state,patch}){
  const u=runtime.user;
  if(!u)return;
  normalize(state);
  u.state=state;
  post(u,state);
  if(patch&&"micRecording" in patch)(state.micRecording?u.mic?.start():u.mic?.stop());
  if(patch&&"sync" in patch)(state.sync?attach:detach)(u);
  if(patch&&patch.clear===true)postClear(u)
}

function midiMessage({runtime,state},packet){
  const status=Number(packet?.status)&255,command=status&0xf0;
  if(command!==0xb0)return false;
  const cc=Number(packet?.data1??packet?.control??0)&127,value=Number(packet?.data2??packet?.value??0)&127;
  if(cc===7)state.outputLevel=clamp(value/127,0,1);
  else if(cc===11)state.inputLevel=clamp(value/127,0,1);
  else if(cc===16)state.erase=clamp(value/127,0,1);
  else if(cc===17)state.feedback=clamp(value/127,0,1);
  else if(cc===18)state.mix=clamp(value/127,0,1);
  else if(cc===19)state.reverse=value>=64;
  else if(cc===20)state.recording=value>=64;
  else if(cc===21)state.playing=value>=64;
  else if(cc===22){if(value>=64)postClear(runtime.user)}
  else if(cc===120||cc===123)return panic({runtime,state});
  else return false;
  normalize(state);
  runtime.user.state=state;
  post(runtime.user,state);
  return true
}

function panic({runtime,state}){
  const u=runtime.user;
  if(!u)return true;
  if(state)state.recording=false;
  else if(u.state)u.state.recording=false;
  post(u,u.state||state||defaults);
  return true
}

function destroy({runtime}){
  const u=runtime.user;
  if(!u)return;
  detach(u);
  u.mic?.destroy();
  try{u.input.disconnect();u.bypass.disconnect();u.node?.disconnect();u.output.disconnect()}catch(_){}
  try{u.node?.port?.close?.()}catch(_){}
}

C.define({
  type:I.TAPEWORM,
  version:"real-midi-tape-transport-1",
  description:"LITERAL CONTINUOUSLY CYCLING TAPE LOOP · 1–10 SECOND REVOLUTION · RECORD / PLAY / STOP / CLEAR / REVERSE / FEEDBACK / MIX · REAL MIDI · TRANSPORT-SYNCHRONIZED LENGTH",
  defaults:{...defaults},
  resources:["mic","storage","midi"],
  create,setState,midiMessage,panic,destroy,
  serialize:({state})=>({...normalize(state),recording:false,micRecording:false}),
  restore:({saved})=>{const s={...(saved||{})};if(s.inputLevel==null&&s.micLevel!=null)s.inputLevel=s.micLevel;if(s.loopTime==null&&s.length!=null)s.loopTime=s.length;return normalize({...defaults,...s,recording:false,micRecording:false})}
});

C.defineSurface(I.TAPEWORM,{
  version:7,
  package:{id:I.TAPEWORM,version:7,behavior:{
    role:"continuous-tape-loop",alwaysRunning:true,stateOwnership:"module",
    physicalTapeLength:"fixed-1s-at-max-speed",recordHead:"just-after-playback-erase",
    transport:"record-and-playback-heads-share-current-speed",
    relationship:"audibleLoopSeconds=loopTime; tapeSpeed=1/loopTime",
    range:"1s-per-revolution-to-10s-per-revolution",
    recordingRule:"material-recorded-and-replayed-at-the-same-settled-speed-sounds-normal",
    pitchBehavior:"existing-tape-varispeeds-only-when-loop-time-changes",
    midi:"cc7-output-cc11-input-cc16-falloff-cc17-feedback-cc18-mix-cc19-reverse-cc20-record-cc21-play-cc22-clear-cc120-123-panic",
    timing:"loop-time-follows-patch-transport-24ppqn-when-synced"
  }},
  faceplate:{livery:"pink-reel-to-reel",primary:"#241018",secondary:"#f58ab3",tertiary:"#ffe0ec"},
  defaults:{...defaults},
  controls:[
    {id:"reels",control:"turntable",label:"TAPE REELS",meta:{displayAndScrub:true},node:"controller.reels"},
    {id:"loopTime",control:"encoder",state:"loopTime",label:"LOOP TIME",value:{default:4,min:1,max:10,step:.01},meta:{unit:"s",size:"large",velocityAcceleration:true},node:"controller.loopTime"},
    {id:"sync",control:"switch",state:"sync",label:"SYNC",value:{default:false},node:"controller.sync"},
    {id:"division",control:"selector",state:"division",label:"DIVISION",value:{default:"1/4",options:["1/1","1/2","1/4","1/8","1/16","1/32"]},meta:{synced:true},node:"controller.division"},
    {id:"playing",control:"switch",state:"playing",label:"PLAY",value:{default:true},meta:{midi:{cc:21}},node:"controller.playing"},
    {id:"recording",control:"switch",state:"recording",label:"RECORD",value:{default:false},meta:{momentary:false,midi:{cc:20}},node:"controller.recording"},
    {id:"reverse",control:"switch",state:"reverse",label:"REVERSE",value:{default:false},meta:{midi:{cc:19}},node:"controller.reverse"},
    {id:"clear",control:"button",label:"CLEAR TAPE",meta:{midi:{cc:22}},node:"controller.clear"},
    {id:"feedback",control:"knob",state:"feedback",label:"FEEDBACK",value:{default:0,min:0,max:1,step:.01},meta:{midi:{cc:17}},node:"controller.feedback"},
    {id:"mix",control:"knob",state:"mix",label:"TAPE ↔ DRY",value:{default:1,min:0,max:1,step:.01},meta:{left:"DRY",right:"TAPE",midi:{cc:18}},node:"controller.mix"},
    {id:"erase",control:"knob",state:"erase",label:"FALLOFF",value:{default:1,min:0,max:1,step:.01},meta:{midi:{cc:16}},node:"controller.erase"},
    {id:"inputLevel",control:"knob",state:"inputLevel",label:"INPUT LEVEL",value:{default:1,min:0,max:1,step:.01},meta:{midi:{cc:11}},node:"controller.inputLevel"},
    {id:"outputLevel",control:"knob",state:"outputLevel",label:"OUTPUT LEVEL",value:{default:1,min:0,max:1,step:.01},meta:{midi:{cc:7}},node:"controller.outputLevel"},
    {id:"mic",control:"switch",state:"micRecording",label:"MIC",node:"controller.mic"},
    {id:"scope",control:"oscilloscope",label:"TAPE CONTENT",meta:{displayOnly:true},node:"indicator.scope"}
  ],
  sources:[
    {id:"source.audio",type:"audioInput"},
    {id:"source.mic",type:"mic"},
    {id:"source.midi",type:"midiInput",mode:"channel-messages"},
    {id:"source.clock",type:"midiClock",mode:"patch-24ppqn"}
  ],
  actions:[
    {id:"action.tape",type:"continuousTapeLoop"},
    {id:"action.transport",type:"midiTransportFollower"}
  ],
  nodes:{connections:[
    ["source.audio","action.tape"],["source.mic","action.tape"],
    ["source.clock","action.transport"],["controller.sync","action.transport"],["controller.division","action.transport"],
    ["controller.loopTime","action.tape"],["controller.playing","action.tape"],["controller.recording","action.tape"],
    ["controller.reverse","action.tape"],["controller.clear","action.tape"],["controller.feedback","action.tape"],
    ["controller.mix","action.tape"],["controller.erase","action.tape"],["controller.inputLevel","action.tape"],
    ["controller.outputLevel","action.tape"],["controller.mic","action.tape"],
    ["action.tape","indicator.scope"]
  ]}
})
})(window);
