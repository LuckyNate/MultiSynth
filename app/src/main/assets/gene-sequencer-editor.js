"use strict";
(()=>{
const query=new URLSearchParams(location.search),instance=query.get("instance"),Host=parent.MultiSynth||{},Engine=Host.NodeGraphEngine,Contract=Host.ModuleContract,Renderer=window.MultiSynth?.ControlSurfaceRenderer,root=document.getElementById("controls");
if(!instance||!Engine||!Contract||!Renderer||!root)throw new Error("GENE SEQUENCER EDITOR UNAVAILABLE");
const module=Engine.getModule(instance);if(!module)throw new Error("GENE SEQUENCER INSTANCE NOT FOUND");
const def=Contract.getDefinition(module.type);
let state={...(def.defaults||{}),...(module.state||{})};
const history={seq:[],arp:[]},future={seq:[],arp:[]};
function recordHistory(){const k=key();history[k].push({pattern:copy(pattern()),activePattern:generator().activePattern});if(history[k].length>60)history[k].shift();future[k]=[]}
function undo(){const k=key(),stack=history[k];if(!stack.length)return;const snapshot=stack.pop();future[k].push({pattern:copy(pattern()),activePattern:generator().activePattern});editGenerator(g=>{g.patterns=g.patterns.map((p,index)=>index===snapshot.activePattern?snapshot.pattern:p);g.activePattern=clamp(snapshot.activePattern,0,g.patterns.length-1)})}
function redo(){const k=key(),stack=future[k];if(!stack.length)return;const snapshot=stack.pop();history[k].push({pattern:copy(pattern()),activePattern:generator().activePattern});editGenerator(g=>{g.patterns=g.patterns.map((p,index)=>index===snapshot.activePattern?snapshot.pattern:p);g.activePattern=clamp(snapshot.activePattern,0,g.patterns.length-1)})}

const DIVISIONS=["1/1","1/2","1/4","1/8","1/16","1/32","1/64","1/1T","1/2T","1/4T","1/8T","1/16T","1/32T","1/64T","1/1D","1/2D","1/4D","1/8D","1/16D","1/32D","1/64D"];
const GRID_PULSES={"1/1":96,"1/2":48,"1/4":24,"1/8":12,"1/16":6,"1/32":3,"1/64":1.5,"1/1T":64,"1/2T":32,"1/4T":16,"1/8T":8,"1/16T":4,"1/32T":2,"1/64T":1,"1/1D":144,"1/2D":72,"1/4D":36,"1/8D":18,"1/16D":9,"1/32D":4.5,"1/64D":2.25};
const SEQ_DIRECTIONS=["forward","reverse","pingpong"];
const ARP_DIRECTIONS=["up","down","updown","downup","played","random","custom"];
const KEYBOARD_MODES=["independent","trigger","transpose","chord"];
const RECORD_MODES=["replace","overdub","step","loop"];
const NOTE_NAMES=["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
const clamp=(v,a,b)=>{const n=Number(v);return Math.max(a,Math.min(b,Number.isFinite(n)?n:a))};
const copy=v=>v==null?v:JSON.parse(JSON.stringify(v));
const gridPulses=d=>GRID_PULSES[d]||6;
const noteName=n=>NOTE_NAMES[((Math.round(n)%12)+12)%12]+(Math.floor(Math.round(n)/12)-1);
const isBlack=n=>[1,3,6,8,10].includes(((Math.round(n)%12)+12)%12);
const key=()=>state.selected==="arp"?"arp":"seq";
const generator=()=>state[key()]||{};
function pattern(){const g=generator(),list=Array.isArray(g.patterns)&&g.patterns.length?g.patterns:[],index=clamp(Math.round(g.activePattern||0),0,Math.max(0,list.length-1));return list[index]||{name:"PATTERN",steps:16,division:"1/16",swing:0,direction:"forward",loop:true,octaves:1,gate:60,velocity:100,notes:[]}}
function editor(){const e=state.editor||{};return {mode:e.mode==="roll"?"roll":"step",selectedStep:clamp(Math.round(e.selectedStep||0),0,31),selectedNote:Math.round(Number(e.selectedNote)||-1),stepPitch:clamp(Math.round(e.stepPitch==null?60:e.stepPitch),0,127),stepVelocity:clamp(Math.round(e.stepVelocity==null?100:e.stepVelocity),1,127),stepLength:clamp(Number(e.stepLength||1),.25,32)}}
function send(patch){const next=Engine.setModuleState(instance,patch);if(next&&typeof next==="object")state=next;return next}
function editGenerator(fn){const g=copy(generator());fn(g);send({[key()]:g})}
function editPattern(fn){editGenerator(g=>{const list=Array.isArray(g.patterns)&&g.patterns.length?g.patterns:[pattern()];const index=clamp(Math.round(g.activePattern||0),0,list.length-1);fn(list[index],g);g.patterns=list})}
function editEditor(patch){send({editor:{...editor(),...patch}})}
function stepIndexFor(pos,p){return clamp(Math.floor(Number(pos)/Math.max(.25,gridPulses(p.division))),0,Math.max(0,p.steps-1))}
function selectedNote(){const e=editor(),p=pattern();return e.selectedNote>=0&&e.selectedNote<p.notes.length?{index:e.selectedNote,note:p.notes[e.selectedNote]}:null}
function quantizeValue(pos,grid,strength){const target=Math.round(pos/grid)*grid;return pos+(target-pos)*clamp(strength,0,100)/100}

root.innerHTML="";root.classList.add("ms-module-surface");
function bank(title,role,className=""){
  const section=document.createElement("section");section.className="ms-module-bank "+className;
  const heading=document.createElement("div");heading.className="ms-module-bank-title";heading.textContent=title;
  const grid=document.createElement("div");grid.className="ms-control-grid "+role;
  section.append(heading,grid);root.appendChild(section);return grid;
}
const mount=(parent,descriptor,visual={})=>Renderer.mount(parent,{...descriptor,meta:{...(descriptor.meta||{}),visual:{...(descriptor.meta?.visual||{}),...visual}}});
const paintables=[];
function setLabel(node,text){const label=node.querySelector(".ms-control-label");if(label)label.textContent=text;else node.setAttribute("aria-label",text)}

const switchers=[];
function toggle(parent,{id,label,get,set}){
  const node=mount(parent,{id,control:"switch",label},{variant:"rocker"});
  node.addEventListener("multisynth-control-switch-change",event=>{set(!!event.detail?.on);paintAll()});
  switchers.push({node,get});return node;
}
const knobs=[];
function knob(parent,{id,label,get,set,min,max,step,unit=""}){
  const node=mount(parent,{id,control:"knob",label,value:{default:clamp(get(),min,max),min,max,step},meta:{unit}},{variant:"cap",valueReadout:true});
  Renderer.bindKnob(node,{get value(){return clamp(get(),min,max)},set value(value){set(clamp(value,min,max))},get locked(){return false},set locked(_){}});
  knobs.push({node,get});return node;
}
const cyclers=[];
function cycle(parent,{id,label,get,options,set}){
  const node=mount(parent,{id,control:"button",label},{variant:"rect",height:44});
  node.addEventListener("multisynth-control-button-tap",()=>{const list=options(),current=list.indexOf(get()),next=list[(current+1)%Math.max(1,list.length)];if(next!=null)set(next);setLabel(node,label+" · "+next);paintAll()});
  cyclers.push({node,label,get});return node;
}
const buttons=[];
function action(parent,{id,label,onPress,height=48}){
  const node=mount(parent,{id,control:"button",label},{variant:"rect",height});
  node.addEventListener("multisynth-control-button-tap",()=>{onPress();paintAll()});
  buttons.push(node);return node;
}

/* ---------- generator selection ---------- */
const selectBank=bank("GENERATOR","ms-layout-transport");
const seqButton=mount(selectBank,{id:"select-seq",control:"button",label:"SEQ"},{variant:"rect",height:52});
const arpButton=mount(selectBank,{id:"select-arp",control:"button",label:"ARP"},{variant:"rect",height:52});
seqButton.addEventListener("multisynth-control-button-tap",()=>{send({selected:"seq"});paintAll()});
arpButton.addEventListener("multisynth-control-button-tap",()=>{send({selected:"arp"});paintAll()});
const status=document.createElement("div");status.className="gs-status";selectBank.parentElement.appendChild(status);

/* ---------- transport ---------- */
const transport=bank("TRANSPORT","ms-layout-transport");
toggle(transport,{id:"run",label:"RUN",get:()=>!!generator().running,set:on=>editGenerator(g=>{g.running=on;if(on&&g.recordMode==="replace"){g.__replaceReset=true}})});
toggle(transport,{id:"record",label:"RECORD",get:()=>!!generator().recording,set:on=>editGenerator(g=>{g.recording=on;if(on)g.__replaceReset=true})});
action(transport,{id:"stop",label:"STOP",onPress:()=>editGenerator(g=>{g.running=false;g.stopSerial=(Number(g.stopSerial)||0)+1})});
const recordMode=cycle(transport,{id:"record-mode",label:"REC MODE",get:()=>generator().recordMode||"replace",options:()=>RECORD_MODES,set:value=>editGenerator(g=>{g.recordMode=value})});

/* ---------- timing ---------- */
const timing=bank("TIMING","ms-layout-knobs");
knob(timing,{id:"bpm",label:"BPM",get:()=>generator().bpm||120,set:value=>editGenerator(g=>{g.bpm=Math.round(value)}),min:20,max:300,step:1});
cycle(timing,{id:"division",label:"DIV",get:()=>pattern().division,options:()=>DIVISIONS,set:value=>editPattern(p=>{p.division=value})});
knob(timing,{id:"length",label:"LENGTH",get:()=>pattern().steps||16,set:value=>editPattern(p=>{p.steps=Math.round(value)}),min:1,max:32,step:1});
knob(timing,{id:"swing",label:"SWING",get:()=>pattern().swing||0,set:value=>editPattern(p=>{p.swing=value}),min:0,max:100,step:1,unit:"%"});
cycle(timing,{id:"direction",label:"DIR",get:()=>pattern().direction,options:()=>key()==="arp"?ARP_DIRECTIONS:SEQ_DIRECTIONS,set:value=>editPattern(p=>{p.direction=value})});
knob(timing,{id:"ts-num",label:"TS NUM",get:()=>pattern().tsNum||4,set:value=>editPattern(p=>{p.tsNum=Math.round(value)}),min:1,max:16,step:1});
knob(timing,{id:"ts-den",label:"TS DEN",get:()=>pattern().tsDen||4,set:value=>editPattern(p=>{p.tsDen=[1,2,4,8,16].reduce((best,n)=>Math.abs(n-value)<Math.abs(best-value)?n:best,4)}),min:1,max:16,step:1});
toggle(timing,{id:"loop",label:"LOOP",get:()=>pattern().loop!==false,set:on=>editPattern(p=>{p.loop=on})});

/* ---------- keyboard interaction ---------- */
const keyboardBank=bank("KEYBOARD","ms-layout-params");
cycle(keyboardBank,{id:"keyboard-mode",label:"KEYS",get:()=>generator().keyboard||"independent",options:()=>KEYBOARD_MODES,set:value=>editGenerator(g=>{g.keyboard=value})});
toggle(keyboardBank,{id:"latch",label:"LATCH",get:()=>!!generator().latch,set:on=>editGenerator(g=>{g.latch=on})});
toggle(keyboardBank,{id:"retrigger",label:"RETRIG",get:()=>generator().retrigger!==false,set:on=>editGenerator(g=>{g.retrigger=on})});
const chordText=document.createElement("div");chordText.className="gs-hint";keyboardBank.parentElement.appendChild(chordText);

/* ---------- arpeggiator ---------- */
const arpBank=bank("ARPEGGIATOR","ms-layout-knobs","gs-arp-bank");
knob(arpBank,{id:"octaves",label:"OCTAVES",get:()=>pattern().octaves||1,set:value=>editPattern(p=>{p.octaves=Math.round(value)}),min:1,max:4,step:1});
knob(arpBank,{id:"gate",label:"GATE",get:()=>pattern().gate==null?60:pattern().gate,set:value=>editPattern(p=>{p.gate=value}),min:1,max:100,step:1,unit:"%"});
knob(arpBank,{id:"arp-velocity",label:"VELOCITY",get:()=>pattern().velocity||100,set:value=>editPattern(p=>{p.velocity=Math.round(value)}),min:1,max:127,step:1});

/* ---------- pattern bank ---------- */
const patternBank=bank("PATTERN","ms-layout-transport");
const patternName=document.createElement("div");patternName.className="gs-pattern-name";patternBank.parentElement.appendChild(patternName);
action(patternBank,{id:"prev-pattern",label:"‹ PREV",onPress:()=>editGenerator(g=>{g.activePattern=Math.max(0,(g.activePattern||0)-1)})});
action(patternBank,{id:"next-pattern",label:"NEXT ›",onPress:()=>editGenerator(g=>{g.activePattern=Math.min(g.patterns.length-1,(g.activePattern||0)+1)})});
action(patternBank,{id:"new-pattern",label:"NEW",onPress:()=>editGenerator(g=>{const base=copy(pattern());const list=g.patterns||[];base.name=(key()==="arp"?"ARP ":"SEQ ")+String.fromCharCode(65+list.length);base.notes=[];list.push(base);g.patterns=list;g.activePattern=list.length-1})});
action(patternBank,{id:"duplicate-pattern",label:"DUPLICATE",onPress:()=>editGenerator(g=>{const base=copy(pattern());const list=g.patterns||[];base.name=base.name+" COPY";list.push(base);g.patterns=list;g.activePattern=list.length-1;future[key()]=[]})});
action(patternBank,{id:"clear-pattern",label:"CLEAR",onPress:()=>{recordHistory();editPattern(p=>{p.notes=[]})}});

/* ---------- editor + selected note ---------- */
const editBank=bank("STEP / PIANO ROLL EDITOR","ms-layout-transport");
const modeStep=mount(editBank,{id:"mode-step",control:"button",label:"STEP"},{variant:"rect",height:44});
const modeRoll=mount(editBank,{id:"mode-roll",control:"button",label:"PIANO ROLL"},{variant:"rect",height:44});
modeStep.addEventListener("multisynth-control-button-tap",()=>{editEditor({mode:"step"});paintAll()});
modeRoll.addEventListener("multisynth-control-button-tap",()=>{editEditor({mode:"roll"});paintAll()});
action(editBank,{id:"undo",label:"UNDO",onPress:undo});
action(editBank,{id:"redo",label:"REDO",onPress:redo});
const noteBank=bank("SELECTED STEP / NOTE","ms-layout-params");
knob(noteBank,{id:"note-pitch",label:"PITCH",get:()=>{const s=selectedNote();return s?s.note.pitch:editor().stepPitch},set:value=>{const s=selectedNote();if(s){editPattern(p=>{p.notes[s.index].pitch=Math.round(value);p.notes[s.index].degree=Math.max(0,p.notes[s.index].degree)});setLabel(notePitchNode,"PITCH · "+noteName(value))}else editEditor({stepPitch:Math.round(value)})},min:0,max:127,step:1});
const notePitchNode=knobs[knobs.length-1].node;
knob(noteBank,{id:"note-velocity",label:"VELOCITY",get:()=>{const s=selectedNote();return s?s.note.velocity:editor().stepVelocity},set:value=>{const s=selectedNote();if(s)editPattern(p=>{p.notes[s.index].velocity=Math.round(value)});else editEditor({stepVelocity:Math.round(value)})},min:1,max:127,step:1});
knob(noteBank,{id:"note-length",label:"LENGTH",get:()=>{const s=selectedNote();const p=pattern();return s?Math.max(.25,s.note.duration/gridPulses(p.division)):editor().stepLength},set:value=>{const s=selectedNote(),p=pattern();if(s)editPattern(pp=>{pp.notes[s.index].duration=Math.max(.25,value*gridPulses(p.division))});else editEditor({stepLength:Math.max(.25,value)})},min:.25,max:32,step:.25});
action(noteBank,{id:"add-note",label:"ADD NOTE",onPress:()=>addNoteAtStep(false)});
action(noteBank,{id:"add-chord",label:"ADD CHORD",onPress:()=>addNoteAtStep(true)});
action(noteBank,{id:"delete-note",label:"DELETE NOTE",onPress:()=>{const s=selectedNote();if(!s)return;recordHistory();editPattern(p=>{p.notes.splice(s.index,1)});editEditor({selectedNote:-1})}});
action(noteBank,{id:"audition",label:"AUDITION",onPress:()=>{const s=selectedNote();if(!s)return;const pitch=generator().keyboard==="chord"&&(generator().chord||[]).length?(generator().chord[s.note.degree%(generator().chord.length)]):s.note.pitch;Host.NodeAudioGraph?.noteOnTo?.(instance,pitch,s.note.velocity);setTimeout(()=>Host.NodeAudioGraph?.noteOffTo?.(instance,pitch),180)}});

function addNoteAtStep(chord){
  recordHistory();
  const e=editor(),p=pattern();
  const start=e.selectedStep*gridPulses(p.division),length=Math.max(.25,e.stepLength*gridPulses(p.division));
  const chordNotes=generator().chord||[];
  editPattern(pp=>{
    const base={pitch:e.stepPitch,velocity:e.stepVelocity,start,duration:length,rawStart:null,rawDuration:null};
    if(chord){for(let degree=0;degree<3;degree++){const pitch=key()==="arp"||generator().keyboard==="chord"?(chordNotes[degree%Math.max(1,chordNotes.length)]??e.stepPitch+[0,4,7][degree]):e.stepPitch+[0,4,7][degree];pp.notes.push({...base,pitch:clamp(pitch,0,127),degree})}}
    else{const pitch=key()==="arp"||generator().keyboard==="chord"?(chordNotes[e.stepPitch%Math.max(1,chordNotes.length)]??e.stepPitch):e.stepPitch;pp.notes.push({...base,pitch:clamp(pitch,0,127),degree:key()==="arp"?e.stepPitch:0})}
  });
}

/* ---------- step grid ---------- */
const stepBank=bank("STEPS","ms-layout-steps gs-step-grid");
const stepNodes=[];
for(let index=0;index<32;index++){
  const node=mount(stepBank,{id:`step-${index}`,control:"button",label:String(index+1)},{variant:"rect",height:34,corner:5});
  node.addEventListener("multisynth-control-button-tap",()=>{const e=editor();if(e.selectedStep!==index){editEditor({selectedStep:index});return}toggleStep(index)});
  stepNodes.push(node);
}
function toggleStep(step){
  recordHistory();
  const p=pattern(),start=step*gridPulses(p.division),pitch=editor().stepPitch;
  editPattern(pp=>{
    const at=pp.notes.findIndex(n=>Math.abs(n.start-start)<.01&&(key()==="arp"?n.degree===pitch:n.pitch===pitch));
    if(at>=0)pp.notes.splice(at,1);else pp.notes.push({pitch:clamp(pitch,0,127),degree:key()==="arp"?pitch:0,velocity:editor().stepVelocity,start,duration:gridPulses(p.division),rawStart:null,rawDuration:null});
  });
}

/* ---------- piano roll ---------- */
const rollBank=bank("PIANO ROLL","ms-layout-fill");
const rollHost=document.createElement("div");rollHost.className="gs-roll";rollBank.appendChild(rollHost);
const rollViewport=document.createElement("div");rollViewport.className="gs-roll-viewport";
const rollKeys=document.createElement("div");rollKeys.className="gs-roll-keys";
const rollCanvas=document.createElement("div");rollCanvas.className="gs-roll-canvas";
const rollGrid=document.createElement("div");rollGrid.className="gs-roll-grid";
const rollBeats=document.createElement("div");rollBeats.className="gs-roll-beats";
rollCanvas.append(rollGrid,rollBeats);
rollViewport.appendChild(rollCanvas);rollHost.append(rollKeys,rollViewport);
const rollHint=document.createElement("div");rollHint.className="gs-hint";rollBank.parentElement.appendChild(rollHint);

const ROW_HEIGHT=18,COL_MIN=30;
let rollDrag=null;

function rollRows(){
  if(key()==="arp")return {low:0,count:Math.max(4,(generator().chord||[]).length,pattern().notes.reduce((max,n)=>Math.max(max,(n.degree||0)+1),0)),degree:true};
  return {low:clamp(editor().stepPitch-7,0,120),count:15,degree:false};
}
function pitchForRow(row,rows){return rows.degree?row:clamp(rows.low+(rows.count-1-row),0,127)}
function rowForPitch(pitch,rows){return rows.degree?clamp(Math.round(pitch),0,rows.count-1):clamp(rows.low+(rows.count-1-pitch),0,rows.count-1)}
function rollGeom(){
  const p=pattern(),rows=rollRows(),steps=Math.max(1,p.steps),width=Math.max(innerWidth-90,steps*COL_MIN),height=rows.count*ROW_HEIGHT,total=steps*gridPulses(p.division);
  return {p,rows,steps,width,height,total,beatWidth:24/total*width,colWidth:width/steps};
}

function paintRoll(){
  const g=rollGeom(),{p,rows,total,width,height}=g;
  if(innerWidth){rollCanvas.style.width=width+"px"}
  rollKeys.style.height=height+"px";
  rollCanvas.style.width=width+"px";rollCanvas.style.height=height+"px";
  rollGrid.style.setProperty("--gs-col-w",(gridPulses(p.division)/total*width)+"px");
  rollGrid.style.setProperty("--gs-row-h",ROW_HEIGHT+"px");
  rollBeats.style.setProperty("--gs-beat-w",g.beatWidth+"px");
  rollKeys.innerHTML="";
  for(let row=0;row<rows.count;row++){
    const label=document.createElement("div");label.className="gs-key-label";
    label.style.top=(row*ROW_HEIGHT)+"px";label.style.height=ROW_HEIGHT+"px";
    const pitch=pitchForRow(row,rows);
    label.textContent=rows.degree?"CH "+String(pitch+1):noteName(pitch);
    label.dataset.black=!rows.degree&&isBlack(pitch)?"1":"0";
    rollKeys.appendChild(label);
  }
  rollCanvas.querySelectorAll(".gs-note").forEach(n=>n.remove());
  p.notes.forEach((note,index)=>{
    const left=clamp(note.start/total,0,1)*width,w=Math.max(8,clamp(note.duration/total,0,1)*width);
    const row=rows.degree?clamp(note.degree||0,0,rows.count-1):rowForPitch(note.pitch,rows);
    const node=document.createElement("div");node.className="gs-note";node.dataset.index=String(index);
    node.dataset.selected=editor().selectedNote===index?"1":"0";
    node.style.left=left+"px";node.style.top=(row*ROW_HEIGHT+1)+"px";node.style.width=w+"px";node.style.height=(ROW_HEIGHT-2)+"px";
    const velocity=document.createElement("span");velocity.className="gs-note-velocity";const bar=document.createElement("i");bar.style.width=clamp(note.velocity,1,127)/127*100+"%";velocity.appendChild(bar);node.appendChild(velocity);
    node.addEventListener("pointerdown",event=>beginNoteDrag(event,index));
    rollCanvas.appendChild(node);
  });
  rollHint.textContent=key()==="arp"&&p.direction!=="custom"?"ARP DIRECTION IS "+String(p.direction).toUpperCase()+" — SET CUSTOM TO EDIT THE ARP PATTERN. ROLL SHOWS THE PROGRAMMED PATTERN.":"TAP TO ADD · DRAG TO MOVE · DRAG THE RIGHT EDGE TO LENGTHEN";
}

function snapTicks(value){const p=pattern(),q=generator().quantize||{};const grid=q.snap?gridPulses(q.grid):.25;return Math.max(0,Math.round(value/grid)*grid)}
function pointToCell(event){
  const g=rollGeom(),rect=rollCanvas.getBoundingClientRect(),x=clamp(event.clientX-rect.left,0,g.width-1),y=clamp(event.clientY-rect.top,0,g.height-1);
  return {ticks:x/g.width*g.total,row:clamp(Math.floor(y/ROW_HEIGHT),0,g.rows.count-1),x,y};
}
function beginNoteDrag(event,index){
  event.preventDefault();event.stopPropagation();
  const p=pattern(),note=p.notes[index],g=rollGeom();
  const rect=rollCanvas.getBoundingClientRect(),noteRight=(note.start+note.duration)/g.total*g.width,mode=event.clientX-rect.left>noteRight-10?"resize":"move";
  state.editor={...editor(),selectedNote:index};
  rollCanvas.querySelectorAll(".gs-note").forEach(node=>{node.dataset.selected=Number(node.dataset.index)===index?"1":"0"});
  rollDrag={index,mode,startX:event.clientX,startY:event.clientY,note:copy(note),originStart:note.start,originDuration:note.duration,originPitch:note.pitch,originDegree:note.degree||0,moved:false,element:event.currentTarget};
  event.currentTarget.setPointerCapture?.(event.pointerId);
  event.currentTarget.addEventListener("pointermove",moveNoteDrag);
  event.currentTarget.addEventListener("pointerup",endNoteDrag,{once:true});
  event.currentTarget.addEventListener("pointercancel",endNoteDrag,{once:true});
}
function moveNoteDrag(event){
  if(!rollDrag)return;
  const g=rollGeom(),note=rollDrag.note,dx=(event.clientX-rollDrag.startX)/g.width*g.total,dy=event.clientY-rollDrag.startY;
  if(Math.abs(dx)>0||Math.abs(dy)>1)rollDrag.moved=true;
  if(rollDrag.mode==="resize")note.duration=Math.max(.25,snapTicks(rollDrag.originDuration+dx));
  else{
    note.start=Math.max(0,snapTicks(rollDrag.originStart+dx));
    if(g.rows.degree)note.degree=clamp(Math.round(rollDrag.originDegree-Math.round(dy/ROW_HEIGHT)),0,g.rows.count-1);
    else note.pitch=pitchForRow(clamp(rowForPitch(rollDrag.originPitch,g.rows)-Math.round(dy/ROW_HEIGHT),0,g.rows.count-1),g.rows);
  }
  const total=g.total,width=g.width,row=g.rows.degree?clamp(rollDrag.note.degree||0,0,g.rows.count-1):rowForPitch(rollDrag.note.pitch,g.rows),element=rollDrag.element;
  if(element){element.style.left=(clamp(rollDrag.note.start,0,total)/total*width)+"px";element.style.width=(Math.max(8,clamp(rollDrag.note.duration,0,total)/total*width))+"px";element.style.top=(row*ROW_HEIGHT+1)+"px"}
}
function endNoteDrag(){
  if(!rollDrag)return;
  const drag=rollDrag,index=drag.index,rows=rollGeom().rows;
  rollDrag=null;
  if(drag.moved){recordHistory();editPattern(p=>{if(p.notes[index]){p.notes[index].start=Math.max(0,Math.round(drag.note.start*4)/4);p.notes[index].duration=Math.max(.25,Math.round(drag.note.duration*4)/4);if(rows.degree)p.notes[index].degree=clamp(Math.round(drag.note.degree||0),0,rows.count-1);else p.notes[index].pitch=clamp(Math.round(drag.note.pitch),0,127);p.notes[index].rawStart=null;p.notes[index].rawDuration=null}});}
  editEditor({selectedNote:index});
  paintRoll();
}
rollCanvas.addEventListener("pointerdown",event=>{
  if(event.target.closest(".gs-note"))return;
  recordHistory();
  const cell=pointToCell(event),p=pattern();
  const start=Math.max(0,snapTicks(cell.ticks)),row=cell.row,rows=rollGeom().rows,pitch=pitchForRow(row,rows);
  editPattern(pp=>{pp.notes.push({pitch:clamp(pitch,0,127),degree:rows.degree?row:0,velocity:editor().stepVelocity,start,duration:gridPulses(p.division),rawStart:null,rawDuration:null})});
  editEditor({selectedNote:p.notes.length});
  paintAll();
});

/* ---------- quantization ---------- */
const quantizeBank=bank("QUANTIZE","ms-layout-params");
cycle(quantizeBank,{id:"quant-grid",label:"GRID",get:()=>(generator().quantize||{}).grid||"1/16",options:()=>DIVISIONS,set:value=>editGenerator(g=>{g.quantize={...(g.quantize||{}),grid:value}})});
knob(quantizeBank,{id:"quant-strength",label:"STRENGTH",get:()=>(generator().quantize||{}).strength==null?100:generator().quantize.strength,set:value=>editGenerator(g=>{g.quantize={...(g.quantize||{}),strength:value}}),min:0,max:100,step:1,unit:"%"});
action(quantizeBank,{id:"quantize",label:"QUANTIZE",onPress:()=>quantizePattern(false)});
action(quantizeBank,{id:"quantize-durations",label:"QUANTIZE LENGTHS",onPress:()=>quantizePattern(true)});
action(quantizeBank,{id:"quantize-selected",label:"QUANTIZE SELECTED",onPress:quantizeSelected});
action(quantizeBank,{id:"unquantize",label:"UNQUANTIZE",onPress:()=>{recordHistory();editPattern(p=>{p.notes=p.notes.map(n=>({...n,start:n.rawStart==null?n.start:n.rawStart,duration:n.rawDuration==null?n.duration:n.rawDuration,rawStart:null,rawDuration:null}))})}});
toggle(quantizeBank,{id:"playback-quantize",label:"PLAYBACK Q",get:()=>!!(generator().quantize||{}).playback,set:on=>editGenerator(g=>{g.quantize={...(g.quantize||{}),playback:on}})});
toggle(quantizeBank,{id:"snap",label:"SNAP",get:()=>!!(generator().quantize||{}).snap,set:on=>editGenerator(g=>{g.quantize={...(g.quantize||{}),snap:on}})});
function quantizeSelected(){
  const s=selectedNote();if(!s)return;
  const q=generator().quantize||{},grid=gridPulses(q.grid||"1/16"),strength=clamp(q.strength==null?100:q.strength,0,100);
  recordHistory();
  editPattern(p=>{const note=p.notes[s.index];if(!note)return;const rawStart=note.rawStart==null?note.start:note.rawStart,rawDuration=note.rawDuration==null?note.duration:note.rawDuration;note.rawStart=rawStart;note.rawDuration=rawDuration;note.start=Math.max(0,quantizeValue(rawStart,grid,strength));note.duration=Math.max(.25,quantizeValue(rawDuration,grid,strength))});
}
function quantizePattern(durationsOnly){
  const q=generator().quantize||{};
  recordHistory();
  editPattern(p=>{p.notes=p.notes.map(note=>{
    const rawStart=note.rawStart==null?note.start:note.rawStart,rawDuration=note.rawDuration==null?note.duration:note.rawDuration;
    const grid=gridPulses(q.grid||"1/16"),strength=clamp(q.strength==null?100:q.strength,0,100);
    return {...note,rawStart,rawDuration,
      start:durationsOnly?rawStart:Math.max(0,quantizeValue(rawStart,grid,strength)),
      duration:Math.max(.25,quantizeValue(rawDuration,grid,strength))};
  })});
}

/* ---------- paint ---------- */
function paintAll(){
  const g=generator(),p=pattern(),e=editor();
  document.body.dataset.generator=key();
  for(const node of [seqButton,arpButton])node.dataset.selected="0";
  (key()==="arp"?arpButton:seqButton).dataset.selected="1";
  for(const item of switchers)item.node.commitSwitchState?.(!!item.get(),{silent:true});
  for(const item of knobs)item.node.setModuleValue?.(item.get());
  for(const item of cyclers)setLabel(item.node,item.label+" · "+String(item.get()));
  for(const node of buttons)node.dataset.pressed="0";
  modeStep.dataset.selected=e.mode==="step"?"1":"0";modeRoll.dataset.selected=e.mode==="roll"?"1":"0";
  const steps=p.steps||16;
  stepNodes.forEach((node,index)=>{node.hidden=index>=steps;node.dataset.current=index===e.selectedStep?"1":"0";node.commitButtonState?.((p.notes||[]).some(note=>stepIndexFor(note.start,p)===index),{silent:true})});
  status.innerHTML="";
  const line=document.createElement("span");
  line.innerHTML=`GEN <b>${key().toUpperCase()}</b> · ${p.name} · ${p.steps} STEPS · ${p.division} · ${p.direction.toUpperCase()} · ${Math.round(g.bpm||120)} BPM · ${p.tsNum||4}/${p.tsDen||4} · ${(g.quantize||{}).grid||"1/16"} @ ${Math.round((g.quantize||{}).strength==null?100:g.quantize.strength)}%${g.recording?" · <b>REC "+String(g.recordMode).toUpperCase()+"</b>":""}`;
  status.appendChild(line);
  chordText.textContent="CHORD · "+((g.chord||[]).map(noteName).join(" ")||"—");
  patternName.textContent=`PATTERN ${clamp(Math.round(g.activePattern||0),0,(g.patterns||[]).length-1)+1} / ${(g.patterns||[]).length} · ${p.name}`;
  setLabel(recordMode,"REC MODE · "+String(g.recordMode||"replace").toUpperCase());
  setLabel(notePitchNode,"PITCH · "+(selectedNote()?noteName(selectedNote().note.pitch):noteName(e.stepPitch)));
  stepBank.closest(".ms-module-bank").style.display=e.mode==="step"?"":"none";
  rollBank.closest(".ms-module-bank").style.display=e.mode==="roll"?"":"none";
  rollCanvas.style.pointerEvents=key()==="arp"&&p.direction!=="custom"?"none":"";
  arpBank.closest(".ms-module-bank").style.display=key()==="arp"?"":"none";
  paintRoll();
}
paintAll();
window.addEventListener("multisynth-state-sync",event=>{state={...(def.defaults||{}),...(event?.detail||{})};paintAll()});
window.addEventListener("pagehide",()=>{}, {once:true});
})();
