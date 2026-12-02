"use strict";
(function(global){
  const MS=global.MultiSynth=global.MultiSynth||{},C=MS.ModuleContract,I=MS.ModuleIds;
  if(!C||!I)return;

  // MIDIchlorian owns the ordinary physical MIDI channel-message path.
  // Father Time remains the sole physical F8/FA/FB/FC realtime bridge, so this
  // module refuses every system/realtime status instead of duplicating it.
  const MAX_BUFFER=512,SYSTEM_FLOOR=0xf0;
  const defaults=()=>({enabled:true,thru:true,channel:0,recording:false,playing:false,buffer:[],playbackIndex:0});
  const clampInt=(v,a,b)=>Math.max(a,Math.min(b,Math.round(Number(v)||0)));
  const clone=v=>v==null?v:JSON.parse(JSON.stringify(v));

  function statusOf(packet){return Number(packet?.status??packet?.data?.[0])&255}
  function isChannelMessage(status){const command=status&0xf0;return status>=0x80&&status<SYSTEM_FLOOR&&command>=0x80&&command<=0xe0}
  function bytesOf(packet,status){
    const command=status&0xf0,
      d1=Number(packet?.data1??packet?.note??packet?.control??packet?.program??packet?.data?.[1]??0)&127,
      d2=Number(packet?.data2??packet?.velocity??packet?.value??packet?.data?.[2]??0)&127;
    return command===0xc0||command===0xd0?[status,d1]:[status,d1,d2];
  }
  function channelAllowed(state,status){const wanted=clampInt(state?.channel??0,0,16);return !wanted||((status&0x0f)+1)===wanted}
  function nowSeconds(){const t=MS.NodeAudioGraph?.context?.currentTime;return Number.isFinite(Number(t))?Number(t):(global.performance?.now?.()||0)/1000}

  // Every outbound byte becomes a real MIDI channel message on the native bridge.
  function forward(state,packet){
    const status=statusOf(packet);
    if(!isChannelMessage(status))return false;
    if(!channelAllowed(state,status))return false;
    const bytes=bytesOf(packet,status),
      payload={status:bytes[0],data1:bytes[1],data2:bytes[2]??0,data:bytes};
    return global.MultiSynthNativeMidi?.sendPacket?.(payload)===true;
  }
  function recordMessage(state,bytes){
    const entry={status:bytes[0],data1:bytes[1],data2:bytes[2]??0,time:nowSeconds()},
      buffer=Array.isArray(state.buffer)?state.buffer.slice():[];
    buffer.push(entry);
    while(buffer.length>MAX_BUFFER)buffer.shift();
    state.buffer=buffer;
    return entry;
  }
  function clearBuffer(state){
    state.buffer=[];
    state.playbackIndex=0;
  }

  // Playback is scheduled from the shared transport's scheduled-pulse lookahead,
  // never a private timer. Recorded wall-clock gaps become 24-PPQN pulses.
  function playbackStop(user,state){
    if(user.stopPlayback){try{user.stopPlayback()}catch(_){}user.stopPlayback=null}
    if(state)state.playing=false;
  }
  function playbackStart(user,state){
    if(user.stopPlayback)return true;
    const buffer=Array.isArray(state.buffer)?state.buffer.slice():[],
      T=MS.PatchTransport;
    if(!buffer.length||typeof T?.subscribeScheduledPulse!=="function"){state.playing=false;return false}
    const pulsesPerSecond=(Number(T.bpm)||120)/60*24,base=Number(buffer[0]?.time)||0,
      schedule=buffer.map(ev=>{
        const at=Number(ev.time);
        return{p:Number.isFinite(at)?Math.max(0,Math.round((at-base)*pulsesPerSecond)):0,
          status:Number(ev.status)&255,data1:Number(ev.data1)&127,data2:Number(ev.data2)&127};
      }).sort((a,b)=>a.p-b.p);
    let startPulse=null,index=0;
    state.playing=true;
    state.playbackIndex=0;
    user.stopPlayback=T.subscribeScheduledPulse(packet=>{
      const pulse=Number(packet?.pulse);
      if(!Number.isFinite(pulse))return;
      if(startPulse===null)startPulse=pulse;
      const elapsed=pulse-startPulse;
      while(index<schedule.length&&schedule[index].p<=elapsed){
        const ev=schedule[index++];
        forward(state,{status:ev.status,data1:ev.data1,data2:ev.data2});
      }
      state.playbackIndex=index;
      if(index>=schedule.length)playbackStop(user,state);
    })||null;
    return !!user.stopPlayback;
  }

  function create(api){return{state:api.state,stopPlayback:null,instanceId:api.instanceId}}
  function setState({runtime,state,patch}){
    const user=runtime.user;
    if(!user)return;
    user.state=state;
    state.enabled=state.enabled!==false;
    state.thru=state.thru!==false;
    state.channel=clampInt(state.channel??0,0,16);
    state.recording=!!state.recording;
    if(Array.isArray(state.buffer))state.buffer=state.buffer.slice(-MAX_BUFFER);
    else state.buffer=[];
    state.playbackIndex=clampInt(state.playbackIndex??0,0,state.buffer.length);
    state.playing=!!state.playing;
    const p=patch||{};
    if(Object.prototype.hasOwnProperty.call(p,"clear")||p.clearBuffer===true){
      clearBuffer(state);
      delete state.clear;
      delete state.clearBuffer;
    }
    if(state.recording)playbackStop(user,state);
    if(Object.prototype.hasOwnProperty.call(p,"playing")){
      if(state.playing)playbackStart(user,state);
      else playbackStop(user,state);
    }
  }
  function midiMessage({runtime,state},packet){
    const user=runtime.user;
    if(!user)return false;
    user.state=state;
    const status=statusOf(packet);
    // System Common / System Real Time never leaves through this module.
    if(!isChannelMessage(status))return false;
    const bytes=bytesOf(packet,status),command=status&0xf0,d1=bytes[1],d2=bytes[2]??0;
    if(command===0xb0){
      if(d1===16){state.enabled=d2>=64;return true}
      if(d1===17){state.recording=d2>=64;if(state.recording)playbackStop(user,state);return true}
      if(d1===18){if(d2>=64)clearBuffer(state);return true}
      if(d1===19){const on=d2>=64;state.playing=on;if(on)playbackStart(user,state);else playbackStop(user,state);return true}
      if(d1===20){state.thru=d2>=64;return true}
    }
    if(!channelAllowed(state,status))return false;
    if(state.recording)recordMessage(state,bytes);
    if(state.enabled&&state.thru)return forward(state,packet)||state.recording;
    return state.recording;
  }
  function panic({runtime,state}){
    const user=runtime.user;
    if(!user)return true;
    playbackStop(user,state||user.state);
    const s=state||user.state||defaults(),
      channel=clampInt(s.channel??0,0,16);
    if(channel)forward({channel},{status:0xb0|(channel-1),data1:123,data2:0});
    else for(let ch=0;ch<16;ch++)forward({channel:0},{status:0xb0|ch,data1:123,data2:0});
    return true;
  }
  function destroy({runtime}){
    const user=runtime.user;
    if(!user)return;
    playbackStop(user,user.state);
    user.state=null;
  }

  C.define({
    type:I.MIDICHLORIAN,
    version:"real-midi-2-physical-output-recorder",
    category:"routing",
    description:"MIDIchlorian · physical MIDI output for patched real MIDI channel messages · channel filter · event recorder and transport-scheduled playback · F8/FA/FB/FC remain Father Time's",
    defaults:defaults(),
    resources:["midi"],
    create,setState,midiMessage,panic,destroy,
    serialize:({state})=>({
      enabled:state?.enabled!==false,
      thru:state?.thru!==false,
      channel:clampInt(state?.channel??0,0,16),
      buffer:(Array.isArray(state?.buffer)?state.buffer:[]).slice(-MAX_BUFFER).map(ev=>({
        status:Number(ev?.status)&255,data1:Number(ev?.data1)&127,data2:Number(ev?.data2)&127,time:Number(ev?.time)||0
      }))
    }),
    restore:({saved})=>({
      ...defaults(),
      enabled:saved?.enabled!==false,
      thru:saved?.thru!==false,
      channel:clampInt(saved?.channel??0,0,16),
      recording:false,
      playing:false,
      playbackIndex:0,
      buffer:Array.isArray(saved?.buffer)?clone(saved.buffer).slice(-MAX_BUFFER):[]
    })
  });

  C.defineSurface(I.MIDICHLORIAN,{
    version:3,
    package:{id:I.MIDICHLORIAN,version:3,behavior:{
      role:"physical-midi-output",
      midiBus:"patched-routes-only",
      realtimeOwner:"father-time",
      filter:"channel-0-is-omni",
      recorder:"bounded-512-channel-messages",
      playback:"patch-transport-scheduled-pulses",
      stateOwnership:"module"
    }},
    faceplate:{livery:"midichlorian",primary:"#132215",secondary:"#8bcf7a",tertiary:"#dfffd9"},
    defaults:defaults(),
    controls:[
      {id:"enabled",control:"switch",state:"enabled",label:"MIDI OUT",value:{default:true},meta:{midi:{cc:16}},node:"controller.enabled"},
      {id:"thru",control:"switch",state:"thru",label:"THRU",value:{default:true},meta:{midi:{cc:20}},node:"controller.thru"},
      {id:"channel",control:"encoder",state:"channel",label:"CHANNEL",value:{default:0,min:0,max:16,step:1},meta:{unit:"",zeroLabel:"OMNI"},node:"controller.channel"},
      {id:"recording",control:"switch",state:"recording",label:"RECORD",value:{default:false},meta:{midi:{cc:17}},node:"controller.record"},
      {id:"playing",control:"switch",state:"playing",label:"PLAY",value:{default:false},meta:{midi:{cc:19}},node:"controller.play"},
      {id:"clear",control:"button",state:"clear",label:"CLEAR BUFFER",meta:{momentary:true,midi:{cc:18}},node:"controller.clear"},
      {id:"buffer",control:"screen",state:"buffer",label:"RECORDED",meta:{displayOnly:true},node:"indicator.buffer"}
    ],
    sources:[{id:"source.midi",type:"midiInput",mode:"patched-channel-messages"}],
    actions:[
      {id:"action.physicalOut",type:"midiHardwareOutput",mode:"channel-messages-only"},
      {id:"action.recorder",type:"midiEventRecorder"},
      {id:"action.playback",type:"transportScheduledPlayback"}
    ],
    nodes:{connections:[
      ["source.midi","action.physicalOut"],
      ["source.midi","action.recorder"],
      ["action.recorder","action.playback"],
      ["controller.enabled","action.physicalOut"],
      ["controller.thru","action.physicalOut"],
      ["controller.channel","action.physicalOut"],
      ["controller.record","action.recorder"],
      ["controller.clear","action.recorder"],
      ["controller.play","action.playback"],
      ["action.recorder","indicator.buffer"]
    ]}
  });
})(window);
