"use strict";
(function(global){
const MS=global.MultiSynth||{},C=MS.ModuleContract,I=MS.ModuleIds,T=MS.PatchTransport;
if(!C||!I||!T)throw new Error("Gene Sequencer requires ModuleContract, ModuleIds and PatchTransport");

const PPQ=24,SEQ_PORT=1,ARP_PORT=2;
const GRID_PULSES=Object.freeze({
  "1/1":96,"1/2":48,"1/4":24,"1/8":12,"1/16":6,"1/32":3,"1/64":1.5,
  "1/1T":64,"1/2T":32,"1/4T":16,"1/8T":8,"1/16T":4,"1/32T":2,"1/64T":1,
  "1/1D":144,"1/2D":72,"1/4D":36,"1/8D":18,"1/16D":9,"1/32D":4.5,"1/64D":2.25
});
const DIVISIONS=Object.freeze(["1/1","1/2","1/4","1/8","1/16","1/32","1/64","1/1T","1/2T","1/4T","1/8T","1/16T","1/32T","1/64T","1/1D","1/2D","1/4D","1/8D","1/16D","1/32D","1/64D"]);
const DIRECTIONS=Object.freeze(["forward","reverse","pingpong"]);
const ARP_DIRECTIONS=Object.freeze(["up","down","updown","downup","played","random","custom"]);
const KEYBOARD_MODES=Object.freeze(["independent","trigger","transpose","chord"]);
const RECORD_MODES=Object.freeze(["replace","overdub","step","loop"]);
const NOTE_NAMES=Object.freeze(["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"]);
const clamp=(v,a,b)=>{const n=Number(v);return Math.max(a,Math.min(b,Number.isFinite(n)?n:a))};
const copy=v=>v==null?v:JSON.parse(JSON.stringify(v));
const pick=(list,value,fallback)=>list.includes(value)?value:fallback;
const noteName=n=>NOTE_NAMES[((Math.round(Number(n)||0)%12)+12)%12]+(Math.floor((Math.round(Number(n)||0))/12)-1);
const gridPulses=division=>GRID_PULSES[division]||6;
const stepIndexFor=(pos,stepPulses)=>Math.max(0,Math.floor((Number(pos)||0)/Math.max(.25,stepPulses)));

function emptyNote(){return {pitch:60,degree:0,velocity:100,start:0,duration:6,rawStart:null,rawDuration:null}}
function normalizeNote(source,index){
  const note={...emptyNote(),...(source||{})};
  note.pitch=clamp(Math.round(note.pitch),0,127);
  note.degree=Math.max(0,Math.round(Number(note.degree)||0));
  note.velocity=clamp(Math.round(note.velocity),1,127);
  note.start=Math.max(0,Number(note.start)||0);
  note.duration=Math.max(.25,Number(note.duration)||.25);
  note.rawStart=Number.isFinite(Number(note.rawStart))?Number(note.rawStart):null;
  note.rawDuration=Number.isFinite(Number(note.rawDuration))?Number(note.rawDuration):null;
  note.id=String(note.id||`n${index}-${Math.round(note.start*4)}-${note.pitch}`);
  return note;
}
function emptyPattern(arp){return {name:arp?"ARP A":"SEQ A",steps:arp?8:16,division:"1/16",swing:0,direction:arp?"up":"forward",loop:true,tsNum:4,tsDen:4,octaves:1,gate:60,velocity:100,notes:[]}}
function normalizePattern(source,arp){
  const base=emptyPattern(arp),p={...base,...(source||{})};
  const directions=arp?ARP_DIRECTIONS:DIRECTIONS;
  p.name=String(p.name||base.name).slice(0,40);
  p.steps=clamp(Math.round(p.steps||base.steps),1,32);
  p.division=pick(DIVISIONS,p.division,base.division);
  p.swing=clamp(p.swing,0,100);
  p.direction=pick(directions,p.direction,base.direction);
  p.loop=p.loop!==false;
  p.tsNum=clamp(Math.round(p.tsNum||4),1,16);
  p.tsDen=pick([1,2,4,8,16],Number(p.tsDen)||4,4);
  p.octaves=clamp(Math.round(p.octaves||1),1,4);
  p.gate=clamp(p.gate==null?60:p.gate,1,100);
  p.velocity=clamp(Math.round(p.velocity||100),1,127);
  p.notes=(Array.isArray(p.notes)?p.notes:[]).map(normalizeNote);
  return p;
}
function emptyGenerator(arp){
  return {bpm:120,keyboard:arp?"chord":"independent",latch:false,retrigger:true,running:false,recording:false,recordMode:"replace",
    quantize:{grid:"1/16",strength:100,durations:false,playback:false,snap:false},activePattern:0,chord:[60,64,67],root:60,patterns:[emptyPattern(arp)]};
}
function normalizeQuantize(source){
  const q={grid:"1/16",strength:100,durations:false,playback:false,snap:false,...(source||{})};
  q.grid=pick(DIVISIONS,q.grid,"1/16");q.strength=clamp(q.strength,0,100);
  q.durations=!!q.durations;q.playback=!!q.playback;q.snap=!!q.snap;
  return q;
}
function normalizeGenerator(source,arp){
  const base=emptyGenerator(arp),s=source||{};
  const patterns=(Array.isArray(s.patterns)&&s.patterns.length?s.patterns:[emptyPattern(arp)]).map(p=>normalizePattern(p,arp));
  return {bpm:clamp(s.bpm||120,20,300),
    keyboard:pick(KEYBOARD_MODES,s.keyboard,base.keyboard),
    recordMode:pick(RECORD_MODES,s.recordMode,base.recordMode),
    latch:!!s.latch,retrigger:s.retrigger!==false,running:!!s.running,recording:!!s.recording,
    root:clamp(Math.round(s.root||60),0,127),
    chord:Array.isArray(s.chord)?[...new Set(s.chord.map(n=>clamp(Math.round(n),0,127)))].sort((a,b)=>a-b):base.chord.slice(),
    quantize:normalizeQuantize(s.quantize),
    patterns,activePattern:clamp(Math.round(s.activePattern||0),0,patterns.length-1),
    stopSerial:Math.max(0,Math.round(Number(s.stopSerial)||0))};
}
function defaults(){
  return {selected:"seq",editor:{mode:"step",selectedStep:0,selectedNote:-1,stepPitch:60,stepVelocity:100,stepLength:1},seq:emptyGenerator(false),arp:emptyGenerator(true)};
}
function normalizeEditor(source){
  const e=source||{};
  return {mode:e.mode==="roll"?"roll":"step",selectedStep:clamp(Math.round(e.selectedStep||0),0,31),selectedNote:Math.round(Number(e.selectedNote)||-1),stepPitch:clamp(Math.round(e.stepPitch==null?60:e.stepPitch),0,127),stepVelocity:clamp(Math.round(e.stepVelocity==null?100:e.stepVelocity),1,127),stepLength:clamp(Number(e.stepLength||1),.25,32)};
}
function normalizedState(saved={}){
  return {selected:saved.selected==="arp"?"arp":"seq",editor:normalizeEditor(saved.editor),seq:normalizeGenerator(saved.seq,false),arp:normalizeGenerator(saved.arp,true)};
}

const activePattern=g=>g.patterns[clamp(Math.round(g.activePattern||0),0,g.patterns.length-1)];
const loopTicks=p=>Math.max(1,p.steps*gridPulses(p.division));
const stepPulses=p=>gridPulses(p.division);
function chordFor(u,g){const live=u.chord.length?u.chord:[];if(g.keyboard==="independent")return (g.chord||[]).slice();return live.length?live.slice():(g.chord||[]).slice()}
function degreeFor(u,g,pitch){const chord=chordFor(u,g);const at=chord.indexOf(pitch);return at<0?0:at}
function pitchFor(u,g,note){
  const chord=chordFor(u,g);
  if(g.keyboard==="chord"&&chord.length)return chord[Math.abs(Math.round(note.degree)||0)%chord.length];
  if(g.keyboard==="transpose"){const root=clamp(Math.round(u.lastNote??g.root??60),0,127);return clamp(root+(Math.round(note.pitch)-60),0,127)}
  return clamp(Math.round(note.pitch),0,127);
}
function arpPitch(u,g,note,custom){
  const chord=chordFor(u,g);
  if(custom){if(!chord.length)return null;return chord[Math.abs(Math.round(note.degree)||0)%chord.length]}
  return clamp(Math.round(note.pitch),0,127);
}
function quantizeValue(pos,grid,strength){const target=Math.round(pos/grid)*grid;return pos+(target-pos)*clamp(strength,0,100)/100}
function quantizeNotes(notes,{grid="1/16",strength=100,starts=true,durations=false}={}){
  const slice=Math.max(.25,gridPulses(grid));
  return notes.map(n=>{
    const rawStart=n.rawStart==null?n.start:n.rawStart,rawDuration=n.rawDuration==null?n.duration:n.rawDuration;
    return {...n,rawStart,rawDuration,
      start:starts?Math.max(0,quantizeValue(rawStart,slice,strength)):rawStart,
      duration:durations?Math.max(.25,quantizeValue(rawDuration,slice,strength)):rawDuration};
  });
}
function playbackNotes(p,g){
  const q=g.quantize||{};
  if(!q.playback)return p.notes;
  return quantizeNotes(p.notes,{grid:q.grid,strength:q.strength});
}
function shuffle(list){const out=list.slice();for(let i=out.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[out[i],out[j]]=[out[j],out[i]]}return out}
function chordPool(u,g,p){
  const base=chordFor(u,g).slice();
  if(!base.length)return [];
  let order=base.slice().sort((a,b)=>a-b);
  if(p.direction==="played"&&u.played.length){const played=u.played.filter(n=>base.includes(n));if(played.length)order=played}
  else if(p.direction==="random")order=shuffle(order);
  else if(p.direction==="down")order.reverse();
  const octaves=clamp(Math.round(p.octaves||1),1,4),pool=[];
  for(let o=0;o<octaves;o++)for(const n of order)pool.push(clamp(n+12*o,0,127));
  if(p.direction==="updown"||p.direction==="downup"){const back=pool.slice(1,-1).reverse();for(const n of back)pool.push(n)}
  return pool;
}
function arpPlan(u,g,p){
  if(p.direction==="custom")return p.notes;
  const step=stepPulses(p),pool=chordPool(u,g,p),notes=[];
  if(!pool.length)return notes;
  for(let i=0;i<p.steps;i++){const pitch=pool[i%pool.length];notes.push({pitch,degree:i%pool.length,velocity:p.velocity,start:i*step,duration:Math.max(.25,step*clamp(p.gate,1,100)/100),rawStart:null,rawDuration:null})}
  return notes;
}
function patternNotes(u,key,g,p){
  if(key==="seq")return playbackNotes(p,g);
  if(p.direction!=="custom")return arpPlan(u,g,p);
  const q=g.quantize||{};
  return q.playback?quantizeNotes(p.notes,{grid:q.grid,strength:q.strength}):p.notes;
}

function nowSeconds(){const t=MS.NodeAudioGraph?.context?.currentTime;return Number.isFinite(t)?t:0}
function emitPacket(u,port,status,pitch,velocity,time){
  const packet={status,data1:pitch,data2:velocity,note:pitch,velocity,port,source:I.GENE_SEQUENCER,time};
  try{u.emit?.("midi",packet)}catch(error){console.error("Gene Sequencer MIDI emit",error)}
}
function at(track,when,fn){
  const delay=Math.max(0,(Number(when)||0)-nowSeconds())*1000;
  if(!Number.isFinite(delay)||delay<=1){fn();return null}
  const timer=setTimeout(()=>{track.timers.delete(timer);fn()},delay);
  track.timers.add(timer);return timer;
}
function releaseTrack(u,key){
  const track=u[key];
  for(const timer of track.timers)clearTimeout(timer);
  track.timers.clear();
  for(const note of track.active)emitPacket(u,key==="seq"?SEQ_PORT:ARP_PORT,0x80,note.pitch,0,nowSeconds());
  track.active.length=0;
}
function stopTrack(u,key,{persist=false}={}){
  const g=u.state[key],track=u[key];
  releaseTrack(u,key);
  track.pos=0;track.loopIndex=0;track.plan=null;track.planLoop=-1;track.recording.clear();
  if(g&&g.running){g.running=false;if(persist)MS.NodeGraphEngine?.syncModuleState?.(u.id)}
}

function fireNote(u,key,g,pitch,velocity,when,durationSeconds){
  if(pitch==null||!Number.isFinite(pitch))return false;
  const track=u[key],port=key==="seq"?SEQ_PORT:ARP_PORT,level=clamp(Math.round(velocity)||100,1,127),entry={pitch,key,velocity:level};
  track.active.push(entry);
  at(track,when,()=>{if(u.dead)return;emitPacket(u,port,0x90,pitch,level,when)});
  at(track,when+durationSeconds,()=>{
    if(u.dead)return;
    emitPacket(u,port,0x80,pitch,0,when+durationSeconds);
    track.active=track.active.filter(note=>note!==entry);
  });
  return true;
}

function schedulePattern(u,key,packet){
  const g=u.state[key],p=activePattern(g),track=u[key];
  if(!g.running||!u.transportRunning)return;
  const transportBpm=clamp(Number(packet?.bpm)||Number(T.bpm)||120,20,300),genBpm=clamp(g.bpm,20,300);
  const ratio=genBpm/transportBpm,tickSeconds=60/(genBpm*PPQ),span=loopTicks(p),step=stepPulses(p);
  const time0=Number.isFinite(Number(packet?.time))?Number(packet.time):nowSeconds();
  const notes=patternNotes(u,key,g,p);
  let pos=track.pos,time=time0,remaining=ratio,guard=0;
  while(remaining>1e-9&&guard++<16){
    if(pos>=span-1e-9)pos=0;
    const end=Math.min(span,pos+remaining);
    for(const note of notes){
      const start=Math.max(0,Number(note.start)||0);
      if(start<pos-1e-9||start>=end-1e-9)continue;
      const swing=p.swing>0&&stepIndexFor(start,step)%2===1?step*.5*(clamp(p.swing,0,100)/100):0;
      const when=time+(start-pos)*tickSeconds+swing*tickSeconds;
      const pitch=key==="seq"?pitchFor(u,g,note):arpPitch(u,g,note,p.direction==="custom");
      fireNote(u,key,g,pitch,note.velocity,when,Math.max(.02,(Number(note.duration)||step)*tickSeconds));
    }
    const advance=end-pos;
    time+=advance*tickSeconds;remaining-=advance;pos=end;
    if(pos>=span-1e-9){
      if(p.loop===false){stopTrack(u,key,{persist:true});break}
      track.loopIndex++;track.plan=null;pos=0;
    }
  }
  track.pos=pos;
}

function onTransport(u,event={}){
  const status=Number(event.status)&255;
  if(status===0xfa){u.transportRunning=true;u.seq.pos=0;u.arp.pos=0;u.seq.loopIndex=0;u.arp.loopIndex=0;return}
  if(status===0xfb){u.transportRunning=true;return}
  if(status===0xfc){u.transportRunning=false;releaseTrack(u,"seq");releaseTrack(u,"arp")}
}

function chordChanged(u){
  const merged=[...u.chord].sort((a,b)=>a-b);
  for(const key of["seq","arp"]){const g=u.state[key];if(g)g.chord=merged.slice()}
  if((u.state.seq?.latch||u.state.arp?.latch)&&merged.length)MS.NodeGraphEngine?.syncModuleState?.(u.id);
}
function keyDown(u,pitch){
  if(!u.physical.size)u.latchArmed=true;
  if(u.latchArmed&&(u.state.seq?.latch||u.state.arp?.latch))u.chord=[];
  u.latchArmed=false;
  u.physical.add(pitch);
  u.played=u.played.filter(n=>n!==pitch).concat(pitch);
  if(!u.chord.includes(pitch))u.chord.push(pitch);
  u.lastNote=pitch;
  chordChanged(u);
}
function keyUp(u,pitch){
  u.physical.delete(pitch);
  const latched=!!(u.state.seq?.latch||u.state.arp?.latch);
  if(!latched)u.chord=u.chord.filter(n=>n!==pitch);
  if(!u.physical.size)u.latchArmed=true;
  chordChanged(u);
}

function beginRecording(u,key,pitch,velocity){
  const g=u.state[key],p=activePattern(g),track=u[key];
  if(!g.recording)return false;
  if(g.recordMode==="step"){
    const step=clamp(Math.round(u.state.editor?.selectedStep||0),0,p.steps-1),start=step*stepPulses(p);
    const note={pitch,degree:degreeFor(u,g,pitch),velocity,start,duration:stepPulses(p),rawStart:null,rawDuration:null,id:`n${Date.now()}-${Math.random().toString(36).slice(2,7)}`};
    p.notes=g.recordMode==="replace"&&!p.notes.length?[note]:p.notes.concat(note);
    u.state.editor={...u.state.editor,selectedStep:(step+1)%p.steps};
    MS.NodeGraphEngine?.syncModuleState?.(u.id);
    return true;
  }
  if(g.recordMode==="replace"&&!track.recording.size&&!track.replaceCleared){p.notes=[];track.replaceCleared=true}
  const start=track.pos;
  track.recording.set(pitch,{pitch,degree:degreeFor(u,g,pitch),velocity,start,when:nowSeconds()});
  return true;
}
function endRecording(u,key,pitch){
  const g=u.state[key],p=activePattern(g),track=u[key],open=track.recording.get(pitch);
  if(!open)return false;
  track.recording.delete(pitch);
  const span=loopTicks(p);
  let duration=track.pos-open.start;if(duration<=0)duration+=span;
  duration=Math.max(.25,duration);
  let note={pitch:open.pitch,degree:open.degree,velocity:open.velocity,start:open.start,duration,rawStart:null,rawDuration:null,id:`n${Date.now()}-${Math.random().toString(36).slice(2,7)}`};
  if(g.quantize?.grid)note=quantizeNotes([note],{grid:g.quantize.grid,strength:g.quantize.strength})[0];
  p.notes=p.notes.concat(note);
  MS.NodeGraphEngine?.syncModuleState?.(u.id);
  return true;
}

function create(api){
  const u={id:api.instanceId,state:api.state,emit:api.emit,transportRunning:T.running===true,dead:false,
    chord:[],physical:new Set(),played:[],lastNote:60,latchArmed:true,unsubPulse:null,unsubMidi:null,
    seq:{pos:0,loopIndex:0,plan:null,planLoop:-1,active:[],timers:new Set(),recording:new Map(),replaceCleared:false},
    arp:{pos:0,loopIndex:0,plan:null,planLoop:-1,active:[],timers:new Set(),recording:new Map(),replaceCleared:false}};
  u.chord=(api.state.seq?.chord||[]).slice();
  u.unsubPulse=T.subscribeScheduledPulse(packet=>{schedulePattern(u,"seq",packet);schedulePattern(u,"arp",packet)})||null;
  u.unsubMidi=T.subscribeMidi(event=>onTransport(u,event))||null;
  return u;
}
function noteOn({runtime},note,velocity=127){
  const u=runtime.user;if(!u)return false;
  const pitch=clamp(Math.round(note),0,127),level=clamp(Math.round(velocity),1,127);
  keyDown(u,pitch);
  for(const key of["seq","arp"]){
    const g=u.state[key],track=u[key];
    if(!g)continue;
    if(g.keyboard==="trigger"&&!g.running){g.running=true;track.pos=0;track.loopIndex=0;MS.NodeGraphEngine?.syncModuleState?.(u.id)}
    else if(g.retrigger&&g.keyboard!=="independent"&&g.running){releaseTrack(u,key);track.pos=0;track.loopIndex=0;track.plan=null}
    if(g.recording)beginRecording(u,key,pitch,level);
  }
  return true;
}
function noteOff({runtime},note){
  const u=runtime.user;if(!u)return false;
  const pitch=clamp(Math.round(note),0,127);
  keyUp(u,pitch);
  for(const key of["seq","arp"])if(u.state[key]?.recording)endRecording(u,key,pitch);
  return true;
}
function midiMessage({runtime,state},packet){
  const u=runtime.user;if(!u)return false;
  const status=Number(packet?.status)&255,command=status&0xf0,d1=Number(packet?.data1)||0,d2=Number(packet?.data2)||0;
  if(command===0x90&&d2>0)return noteOn({runtime},d1,d2);
  if(command===0x80||(command===0x90&&d2===0))return noteOff({runtime},d1);
  if(command===0xb0&&(d1===120||d1===123))return panic({runtime});
  return false;
}
function panic({runtime}){
  const u=runtime.user;if(!u)return true;
  stopTrack(u,"seq");stopTrack(u,"arp");
  return true;
}
function setState({runtime,state,patch}){
  const u=runtime.user;if(!u)return;
  u.state=state;
  for(const key of["seq","arp"]){
    const p=patch?.[key];if(!p)continue;
    const track=u[key];
    if(p.running===false)releaseTrack(u,key);
    if(p.running===true)track.pos=track.pos||0;
    if(Number(p.stopSerial)>0&&Number(p.stopSerial)!==Number(u.lastStop?.[key])){
      releaseTrack(u,key);track.pos=0;track.loopIndex=0;track.plan=null;
    }
    if(p.recording===true){track.replaceCleared=false}
    if(p.recording===false){track.recording.clear();track.replaceCleared=true}
    if(p.patterns||p.division||p.steps||p.swing||p.direction||p.octaves||p.gate)track.plan=null;
  }
  u.lastStop={seq:Number(state.seq?.stopSerial)||0,arp:Number(state.arp?.stopSerial)||0};
}
function destroy({runtime}){
  const u=runtime.user;if(!u)return;
  u.dead=true;
  try{u.unsubPulse?.()}catch(_){}try{u.unsubMidi?.()}catch(_){}
  for(const key of["seq","arp"]){releaseTrack(u,key)}
}
function serialize({state}){return normalizedState(state)}
function restore({saved}){return normalizedState(saved||{})}

C.define({type:I.GENE_SEQUENCER,version:"sequencer-arp-1",
  description:"DUAL POLYPHONIC SEQUENCER + ARPEGGIATOR · INDEPENDENT TRANSPORT · SEQ OUT + ARP OUT · PATCH-TRANSPORT TIMING",
  defaults:defaults(),resources:["midi","storage"],create,setState,noteOn,noteOff,midiMessage,panic,destroy,serialize,restore});
C.defineSurface(I.GENE_SEQUENCER,{version:1,
  package:{id:I.GENE_SEQUENCER,version:1,behavior:{role:"dual-sequencer-and-arpeggiator",generators:"seq-and-arp",outputs:"seq-out-and-arp-out",timing:"patch-transport-derived-independent-tempos",stateOwnership:"module",midi:"note-on-off-velocity",keyboard:"independent-trigger-transpose-chord",recording:"replace-overdub-step-loop",quantize:"input-playback-selection-pattern-duration"}},
  faceplate:{livery:"dual-generator",primary:"#0d1226",secondary:"#7c5cff",tertiary:"#d9d2ff"},
  defaults:defaults(),
  controls:[
    {id:"selected",control:"button",label:"SEQ / ARP",meta:{generatorSelector:true}},
    {id:"running",control:"switch",label:"RUN",meta:{perGenerator:true}},
    {id:"recording",control:"switch",label:"RECORD",meta:{perGenerator:true}},
    {id:"bpm",control:"knob",label:"BPM",value:{default:120,min:20,max:300,step:1},meta:{perGenerator:true}},
    {id:"division",control:"button",label:"DIVISION",meta:{perGenerator:true,cycles:DIVISIONS}},
    {id:"length",control:"knob",label:"LENGTH",value:{default:16,min:1,max:32,step:1},meta:{perGenerator:true}},
    {id:"swing",control:"knob",label:"SWING",value:{default:0,min:0,max:100,step:1},meta:{perGenerator:true,unit:"%"}},
    {id:"direction",control:"button",label:"DIRECTION",meta:{perGenerator:true}},
    {id:"keyboard",control:"button",label:"KEYBOARD",meta:{perGenerator:true}},
    {id:"latch",control:"switch",label:"LATCH",meta:{perGenerator:true}},
    {id:"retrigger",control:"switch",label:"RETRIGGER",meta:{perGenerator:true}},
    {id:"octaves",control:"knob",label:"OCTAVES",value:{default:1,min:1,max:4,step:1},meta:{perGenerator:true}},
    {id:"gate",control:"knob",label:"GATE",value:{default:60,min:1,max:100,step:1},meta:{perGenerator:true,unit:"%"}},
    {id:"quantize-strength",control:"knob",label:"QUANT STRENGTH",value:{default:100,min:0,max:100,step:1},meta:{unit:"%"}},
    {id:"step-grid",kind:"prefab",label:"STEPS",controls:Array.from({length:32},(_,i)=>({id:`step-${i}`,control:"button",label:String(i+1),meta:{stepIndex:i}}))},
    {id:"piano-roll",control:"screen",label:"PIANO ROLL",meta:{scroll:true}}
  ],
  sources:[{id:"source.midi",type:"midiInput",mode:"note-performance-and-chord"},{id:"source.note",type:"noteInput",mode:"keyboard-performance"},{id:"source.clock",type:"midiClock",mode:"patch-24ppqn"}],
  actions:[{id:"action.seq",type:"midiOutput",mode:"seq-out"},{id:"action.arp",type:"midiOutput",mode:"arp-out"},{id:"action.quantize",type:"quantizePattern"}],
  nodes:{connections:[["source.note","action.seq"],["source.note","action.arp"],["source.midi","action.seq"],["source.midi","action.arp"],["source.clock","action.seq"],["source.clock","action.arp"],["action.seq","action.quantize"],["action.arp","action.quantize"]]}});
})(window);
