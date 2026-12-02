"use strict";
(function(){
const MS=parent!==window?(parent.MultiSynth||{}):(window.MultiSynth||{});
const U=MS.UserModules||window.MultiSynth?.UserModules;
const canvas=document.getElementById("wsCanvas"),wires=document.getElementById("wsWires"),scroll=document.getElementById("wsScroll");
const statusEl=document.getElementById("wsStatus"),nameEl=document.getElementById("wsName"),colorEl=document.getElementById("wsColor"),loadEl=document.getElementById("wsLoad");
const scriptEl=document.getElementById("wsScript"),selectedEl=document.getElementById("wsSelected"),deleteBtn=document.getElementById("wsDelete");
const saveBtn=document.getElementById("wsSave"),auditionBtn=document.getElementById("wsAudition"),snapPreview=document.getElementById("wsSnapPreview");
if(!U||!canvas||!wires)return;
const SNAP=22;
const embedded=parent!==window;
const PARAM_META=Object.freeze({
  osc:{wave:{label:"WAVE",choices:["sine","square","sawtooth","triangle"]},frequency:{label:"FREQ",min:20,max:20000,step:1,unit:"Hz"},detune:{label:"DETUNE",min:-1200,max:1200,step:1,unit:"ct"}},
  noise:{level:{label:"LEVEL",min:0,max:1,step:.01}},
  filter:{type:{label:"MODE",choices:["lowpass","highpass","bandpass","notch"]},cutoff:{label:"CUTOFF",min:40,max:18000,step:1,unit:"Hz"},q:{label:"Q",min:.1,max:24,step:.1}},
  gain:{gain:{label:"GAIN",min:0,max:1,step:.01}},
  delay:{time:{label:"TIME",min:.01,max:1,step:.01,unit:"s"},feedback:{label:"FDBK",min:0,max:.95,step:.01},wet:{label:"WET",min:0,max:1,step:.01}},
  output:{level:{label:"LEVEL",min:0,max:1,step:.01}}
});
const NODE_DEFAULTS=Object.freeze({
  osc:{wave:"sawtooth",frequency:110,detune:0},noise:{level:.35},filter:{type:"lowpass",cutoff:1200,q:1},
  gain:{gain:.55},delay:{time:.25,feedback:.3,wet:.3},output:{level:.8}
});
const esc=v=>String(v==null?"":v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const clone=v=>JSON.parse(JSON.stringify(v));
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const labelFor=type=>String(type).toUpperCase();
let model=blank(),selectedId=null,armedPort=null,preview=null,drag=null;
function blank(){
  const narrow=window.matchMedia?.("(max-width:760px)")?.matches;
  const at=narrow?{level:[22,22],osc:[22,216],filter:[22,372],gain:[22,528],output:[22,684]}:{level:[30,52],osc:[250,52],filter:[250,224],gain:[500,224],output:[750,224]};
  return{
    id:U.uid(),name:"NEW MODULE",color:"#8fd6c8",createdAt:new Date().toISOString(),
    controls:[{id:"level",control:"knob",label:"LEVEL",min:0,max:1,default:.6,step:.01,unit:"",x:at.level[0],y:at.level[1]}],
    graph:{nodes:[
      {id:"osc1",type:"osc",x:at.osc[0],y:at.osc[1],params:{...NODE_DEFAULTS.osc}},
      {id:"filter1",type:"filter",x:at.filter[0],y:at.filter[1],params:{...NODE_DEFAULTS.filter}},
      {id:"gain1",type:"gain",x:at.gain[0],y:at.gain[1],params:{...NODE_DEFAULTS.gain}},
      {id:"output1",type:"output",x:at.output[0],y:at.output[1],params:{...NODE_DEFAULTS.output}}
    ],wires:[
      {kind:"audio",from:"osc1",to:"filter1"},{kind:"audio",from:"filter1",to:"gain1"},
      {kind:"audio",from:"gain1",to:"output1"},{kind:"control",from:"level",to:"gain1",param:"gain"}
    ]},
    script:""
  };
}
function setStatus(msg,kind=""){statusEl.textContent=msg;statusEl.className=kind}
function stopPreview(){
  if(!preview)return;
  try{preview.rt?.destroy?.()}catch(_){}
  try{preview.ctx?.close?.()}catch(_){}
  preview=null;auditionBtn.textContent="AUDITION";auditionBtn.classList.remove("primary");
}
function touch(){stopPreview()}
function unique(prefix,values){let i=1;const used=new Set(values);while(used.has(prefix+i))i++;return prefix+i}
function control(id){return model.controls.find(c=>c.id===id)}
function graphNode(id){return model.graph.nodes.find(n=>n.id===id)}
function port(kind,id,param){
  if(kind==="control")return`control:${id}:out`;
  if(kind==="param")return`param:${id}:${param}`;
  if(kind==="audio-out")return`audio-out:${id}`;
  return`audio-in:${id}`;
}
function paramRow(node,key,spec){
  const value=node.params[key];
  const field=spec.choices
    ?`<select data-node-param="${esc(key)}" data-node-id="${esc(node.id)}">${spec.choices.map(c=>`<option value="${esc(c)}"${String(value)===c?" selected":""}>${esc(c)}</option>`).join("")}</select>`
    :`<input type="number" data-node-param="${esc(key)}" data-node-id="${esc(node.id)}" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${esc(value)}">`;
  return`<div class="wsRow hasPort"><button type="button" class="wsPort param control" data-port="${port("param",node.id,key)}" aria-label="${esc(spec.label)} input"></button><label>${esc(spec.label)}</label>${field}</div>`;
}
function functionNode(node){
  const meta=PARAM_META[node.type]||{};
  const rows=Object.entries(meta).map(([key,spec])=>paramRow(node,key,spec)).join("");
  const audioIn=node.type==="output"||node.type==="filter"||node.type==="gain"||node.type==="delay"
    ?`<button type="button" class="wsPort audio audio-in" data-port="${port("audio-in",node.id)}" aria-label="audio input"></button>`:"";
  const audioOut=node.type==="output"?"":`<button type="button" class="wsPort audio audio-out" data-port="${port("audio-out",node.id)}" aria-label="audio output"></button>`;
  return`<div class="wsNode ${node.type==="output"?"output":""}${selectedId===node.id?" selected":""}" data-node="fn:${esc(node.id)}" data-kind="node" data-id="${esc(node.id)}" style="left:${node.x}px;top:${node.y}px">
    ${audioIn}${audioOut}
    <div class="wsNodeHead">${esc(U.JOB[node.type]||node.type)}<small>${esc(node.id)}</small><button type="button" class="wsDeleteNode" data-delete-node="${esc(node.id)}" aria-label="delete ${esc(node.id)}">×</button></div>
    <div class="wsNodeBody">${rows}</div>
  </div>`;
}
function controlNode(c){
  const step=Number(c.step)>0?c.step:.01;
  return`<div class="wsNode control${selectedId===c.id?" selected":""}" data-node="ctl:${esc(c.id)}" data-kind="control" data-id="${esc(c.id)}" style="left:${c.x}px;top:${c.y}px">
    <button type="button" class="wsPort control control-out" data-port="${port("control",c.id)}" aria-label="control output"></button>
    <div class="wsNodeHead">${esc(c.control).toUpperCase()}<small>${esc(c.id)}</small><button type="button" class="wsDeleteNode" data-delete-control="${esc(c.id)}" aria-label="delete ${esc(c.id)}">×</button></div>
    <div class="wsNodeBody">
      <label class="wsControlLabel">LABEL<input data-ctl-field="label" data-ctl-id="${esc(c.id)}" value="${esc(c.label)}" maxlength="18"></label>
      <div class="wsRow"><label>MIN</label><input type="number" data-ctl-field="min" data-ctl-id="${esc(c.id)}" step="${step}" value="${esc(c.min)}"></div>
      <div class="wsRow"><label>MAX</label><input type="number" data-ctl-field="max" data-ctl-id="${esc(c.id)}" step="${step}" value="${esc(c.max)}"></div>
      <div class="wsValue"><input type="range" data-ctl-default="${esc(c.id)}" min="${esc(c.min)}" max="${esc(c.max)}" step="${step}" value="${esc(c.default)}"><output data-ctl-out="${esc(c.id)}">${esc(c.default)}</output></div>
    </div>
  </div>`;
}
function renderNodes(){
  canvas.querySelectorAll(".wsNode").forEach(n=>n.remove());
  canvas.insertAdjacentHTML("beforeend",model.controls.map(controlNode).join("")+model.graph.nodes.map(functionNode).join(""));
  drawWires();drawSelected();syncPalette();
}
function drawWires(){
  wires.innerHTML="";
  for(const w of model.graph.wires){
    const a=w.kind==="control"?`control:${w.from}:out`:`audio-out:${w.from}`;
    const b=w.kind==="control"?`param:${w.to}:${w.param}`:`audio-in:${w.to}`;
    const ap=findPort(a),bp=findPort(b);if(!ap||!bp)continue;
    const ar=ap.getBoundingClientRect(),br=bp.getBoundingClientRect(),cr=canvas.getBoundingClientRect();
    const x1=ar.left-cr.left+ar.width/2,y1=ar.top-cr.top+ar.height/2,x2=br.left-cr.left+br.width/2,y2=br.top-cr.top+br.height/2;
    const dx=Math.max(42,Math.abs(x2-x1)*.45);
    const path=document.createElementNS("http://www.w3.org/2000/svg","path");
    path.setAttribute("d",`M ${x1} ${y1} C ${x1+dx} ${y1}, ${x2-dx} ${y2}, ${x2} ${y2}`);
    path.setAttribute("class","wsWire "+w.kind);wires.appendChild(path);
  }
}
function findPort(key){return[...canvas.querySelectorAll("[data-port]")].find(x=>x.dataset.port===key)||null}
function drawSelected(){
  const c=control(selectedId),n=graphNode(selectedId);
  if(c){selectedEl.textContent=`${c.control.toUpperCase()} · ${c.label} · id ${c.id}`;deleteBtn.disabled=false}
  else if(n){selectedEl.textContent=`${(U.JOB[n.type]||n.type).toUpperCase()} · id ${n.id}`;deleteBtn.disabled=false}
  else{selectedEl.textContent="Tap a primitive to select it. Tap an output jack, then an input jack, to wire.";deleteBtn.disabled=true}
}
function select(id){selectedId=id;canvas.querySelectorAll(".wsNode").forEach(n=>n.classList.toggle("selected",n.dataset.id===id));drawSelected()}
function snapped(v){return Math.round(Number(v||0)/SNAP)*SNAP}
function placeAt(x,y,w,h){
  const maxX=Math.max(0,Math.floor((canvas.clientWidth-w)/SNAP)*SNAP),maxY=Math.max(0,Math.floor((canvas.clientHeight-h)/SNAP)*SNAP),minX=Math.min(SNAP,maxX);
  return{x:clamp(snapped(x),minX,maxX),y:clamp(snapped(y),0,maxY)};
}
function addControl(type,at){
  const id=unique(type,model.controls.map(c=>c.id)),n=model.controls.length,narrow=window.matchMedia?.("(max-width:760px)")?.matches;
  const p=at?placeAt(at.x,at.y,194,174):placeAt(narrow?22:26,narrow?52+(n%4)*150:52+(n%4)*142,194,174);
  model.controls.push({id,control:type,label:(type.toUpperCase()+" "+(n+1)).trim(),min:0,max:1,default:type==="button"||type==="switch"?0:.5,step:.01,unit:"",x:p.x,y:p.y});
  selectedId=id;touch();renderNodes();setStatus(`${type.toUpperCase()} ADDED · WIRE IT TO A PARAMETER`,"ok");
}
function addNode(type,at){
  if(type==="output"&&model.graph.nodes.some(n=>n.type==="output")){setStatus("ONLY ONE OUTPUT IS ALLOWED","error");return}
  const id=unique(type,model.graph.nodes.map(n=>n.id)),n=model.graph.nodes.length,narrow=window.matchMedia?.("(max-width:760px)")?.matches;
  const p=at?placeAt(at.x,at.y,194,type==="output"?86:166):placeAt(narrow?22:270+(n%3)*246,narrow?70+n*156:52+Math.floor(n/3)*166,194,166);
  model.graph.nodes.push({id,type,x:p.x,y:p.y,params:{...NODE_DEFAULTS[type]}});
  selectedId=id;touch();renderNodes();setStatus(`${labelFor(type)} ADDED`,"ok");
}
function syncPalette(){
  const output=document.querySelector('[data-add-node="output"]');
  if(!output)return;
  const exists=model.graph.nodes.some(n=>n.type==="output");
  output.disabled=exists;output.title=exists?"Delete the existing OUTPUT first":"Drag OUTPUT onto the board";
}
function deleteId(id){
  const c=control(id),n=graphNode(id);if(!c&&!n)return;
  if(c)model.controls=model.controls.filter(x=>x.id!==id);
  if(n)model.graph.nodes=model.graph.nodes.filter(x=>x.id!==id);
  model.graph.wires=model.graph.wires.filter(w=>w.from!==id&&w.to!==id);
  if(selectedId===id)selectedId=null;
  touch();renderNodes();setStatus("PRIMITIVE REMOVED");
}
function connect(a,b){
  let A=a.split(":"),B=b.split(":"),kind=null;
  if(A[0]==="param"&&B[0]==="control"){[A,B]=[B,A]}
  if(A[0]==="audio-in"&&B[0]==="audio-out"){[A,B]=[B,A]}
  if(A[0]==="control"&&B[0]==="param")kind="control";
  else if(A[0]==="audio-out"&&B[0]==="audio-in")kind="audio";
  if(!kind){setStatus("THOSE JACKS DO NOT SHARE A SIGNAL TYPE","error");return false}
  const from=A[1],to=B[1];
  if(from===to){setStatus("A PRIMITIVE CANNOT PATCH INTO ITSELF","error");return false}
  if(kind==="control"){
    const param=B[2];if(!graphNode(to)||!control(from))return false;
    model.graph.wires=model.graph.wires.filter(w=>!(w.kind==="control"&&w.to===to&&w.param===param));
    model.graph.wires.push({kind:"control",from,to,param});
  }else{
    if(!graphNode(from)||!graphNode(to))return false;
    model.graph.wires=model.graph.wires.filter(w=>!(w.kind==="audio"&&w.to===to));
    model.graph.wires.push({kind:"audio",from,to});
  }
  touch();armedPort=null;renderNodes();
  setStatus(kind==="control"?`${from.toUpperCase()} → ${to}.${B[2]} PATCHED`:`${from.toUpperCase()} → ${to} PATCHED`,"ok");
  return true;
}
function handlePort(btn){
  const p=btn.dataset.port;
  if(!armedPort){armedPort=p;canvas.querySelectorAll(".wsPort.armed").forEach(x=>x.classList.remove("armed"));btn.classList.add("armed");setStatus("NOW TAP THE MATCHING INPUT JACK");return}
  if(armedPort===p){armedPort=null;btn.classList.remove("armed");setStatus("PATCH CANCELLED");return}
  const previous=armedPort;armedPort=null;
  canvas.querySelectorAll(".wsPort.armed").forEach(x=>x.classList.remove("armed"));
  if(!connect(previous,p)){btn.classList.add("armed");armedPort=previous}
}
function renderList(){
  const items=U.list();loadEl.innerHTML=`<option value="">NEW MODULE</option>`+items.map(x=>`<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("");
  loadEl.value=items.some(x=>x.id===model.id)?model.id:"";
}
function loadModel(def){
  stopPreview();model=U.normalize(deep(def));selectedId=null;armedPort=null;nameEl.value=model.name;colorEl.value=model.color;scriptEl.value=model.script||"";renderList();renderNodes();setStatus("MODULE LOADED");
}
function deep(v){return JSON.parse(JSON.stringify(v))}
function saveModule(){
  try{
    stopPreview();const saved=U.save(model);model=U.normalize(saved);nameEl.value=model.name;colorEl.value=model.color;renderList();renderNodes();
    setStatus("SAVED · RETURNING TO PATCH","ok");
    setTimeout(()=>{if(embedded&&parent.MultiSynth?.NodeWorkshop)parent.MultiSynth.NodeWorkshop.close(true);else location.href="nodebuilder.html"},700);
  }catch(e){setStatus(String(e.message||e).toUpperCase(),"error")}
}
async function audition(){
  if(preview){stopPreview();setStatus("AUDITION STOPPED");return}
  try{
    const def=U.normalize(model);U.validate(def);
    const Ctx=window.AudioContext||window.webkitAudioContext;if(!Ctx)throw new Error("Web Audio unavailable");
    const ctx=new Ctx(),master=ctx.createGain();master.gain.value=.28;master.connect(ctx.destination);
    const rt=U.build(def,{context:ctx,connectOutput:n=>n.connect(master)});
    if(ctx.state==="suspended")await ctx.resume();
    preview={ctx,rt,master};auditionBtn.textContent="STOP AUDITION";auditionBtn.classList.add("primary");setStatus("AUDITIONING · SAVED MODULE WILL USE THIS GRAPH","ok");
    setTimeout(()=>{if(preview?.rt===rt&&rt.scriptError)setStatus("SCRIPT: "+String(rt.scriptError).toUpperCase(),"error")},600);
  }catch(e){stopPreview();setStatus(String(e.message||e).toUpperCase(),"error")}
}
canvas.addEventListener("pointerdown",e=>{
  const portBtn=e.target.closest(".wsPort");
  const node=e.target.closest(".wsNode");
  if(!node)return;
  const id=node.dataset.id;
  if(portBtn){e.preventDefault();e.stopPropagation();select(id);handlePort(portBtn);return}
  if(e.target.closest("input,select,button,textarea,label")){select(id);return}
  e.preventDefault();select(id);
  const c=control(id),n=graphNode(id);if(!c&&!n)return;
  const cr=canvas.getBoundingClientRect();
  drag={id,kind:c?"control":"fn",dx:e.clientX-(cr.left+(c?c.x:n.x)),dy:e.clientY-(cr.top+(c?c.y:n.y))};
  node.classList.add("dragging");
  try{node.setPointerCapture(e.pointerId)}catch(_){}
},{passive:false});
canvas.addEventListener("pointermove",e=>{
  if(!drag)return;
  const cr=canvas.getBoundingClientRect(),c=control(drag.id),n=graphNode(drag.id);
  const p=placeAt(e.clientX-cr.left-drag.dx,e.clientY-cr.top-drag.dy,194,60),x=p.x,y=p.y;
  if(drag.kind==="control"&&c){c.x=x;c.y=y}else if(n){n.x=x;n.y=y}
  const el=canvas.querySelector(`.wsNode[data-id="${drag.id}"]`);if(el){el.style.left=x+"px";el.style.top=y+"px"}
  drawWires();
},{passive:false});
function endDrag(){drag=null;canvas.querySelectorAll(".wsNode.dragging").forEach(n=>n.classList.remove("dragging"))}
canvas.addEventListener("pointerup",endDrag);canvas.addEventListener("pointercancel",endDrag);
canvas.addEventListener("click",e=>{
  const del=e.target.closest("[data-delete-control],[data-delete-node]");
  if(del){e.preventDefault();deleteId(del.dataset.deleteControl||del.dataset.deleteNode);return}
  const node=e.target.closest(".wsNode");if(node)select(node.dataset.id);
});
canvas.addEventListener("input",e=>{
  const t=e.target;
  if(t.dataset.ctlDefault){const c=control(t.dataset.ctlDefault);if(c){c.default=Number(t.value);const out=canvas.querySelector(`[data-ctl-out="${c.id}"]`);if(out)out.textContent=t.value;touch()}}
});
canvas.addEventListener("change",e=>{
  const t=e.target,c=t.dataset.ctlId?control(t.dataset.ctlId):null,n=t.dataset.nodeId?graphNode(t.dataset.nodeId):null;
  if(c&&t.dataset.ctlField){const f=t.dataset.ctlField;if(f==="label")c.label=t.value;else c[f]=Number(t.value);if(f==="min"&&c.max<c.min)c.max=c.min;if(f==="max"&&c.min>c.max)c.min=c.max;c.default=clamp(Number(c.default),Number(c.min),Number(c.max));touch();renderNodes();return}
  if(n&&t.dataset.nodeParam){const k=t.dataset.nodeParam,spec=(PARAM_META[n.type]||{})[k];n.params[k]=spec?.choices?t.value:Number(t.value);touch();renderNodes();return}
});
nameEl.addEventListener("input",()=>{model.name=nameEl.value});
colorEl.addEventListener("input",()=>{model.color=colorEl.value});
scriptEl.addEventListener("input",()=>{model.script=scriptEl.value;setStatus("SCRIPT CHANGED · SAVE TO APPLY")});
let partDrag=null,partGhost=null,suppressPartClick=false;
function partInfo(btn){
  const c=btn.dataset.addControl,n=btn.dataset.addNode;
  return{kind:c?"control":"node",id:c||n,label:(btn.querySelector("span:last-child")?.textContent||btn.textContent).trim(),icon:(btn.querySelector(".wsPartIcon")?.textContent||"◆").trim()};
}
function partSize(info){return{width:194,height:info.kind==="control"?174:(info.id==="output"?86:166)}}
function dropPoint(clientX,clientY,info){
  const r=canvas.getBoundingClientRect();
  if(clientX<r.left||clientX>r.right||clientY<r.top||clientY>r.bottom)return null;
  const size=partSize(info);
  return placeAt(clientX-r.left,clientY-r.top,size.width,size.height);
}
function showSnap(info,clientX,clientY){
  const p=dropPoint(clientX,clientY,info);
  if(!p){snapPreview.hidden=true;return null}
  const size=partSize(info);
  snapPreview.hidden=false;snapPreview.style.left=p.x+"px";snapPreview.style.top=p.y+"px";snapPreview.style.width=size.width+"px";snapPreview.style.height=size.height+"px";
  return p;
}
function clearPartVisuals(){
  snapPreview.hidden=true;document.body.classList.remove("wsDraggingPart");
  if(partGhost){partGhost.remove();partGhost=null}
  if(partDrag?.btn){partDrag.btn.classList.remove("dragging");try{partDrag.btn.releasePointerCapture(partDrag.pointerId)}catch(_){}}
}
function beginPartDrag(e){
  const btn=e.currentTarget;if(!btn||btn.disabled)return;
  if(e.pointerType==="mouse"&&e.button!==0)return;
  const info=partInfo(btn);
  partDrag={btn,info,startX:e.clientX,startY:e.clientY,pointerId:e.pointerId,active:false};
  try{btn.setPointerCapture(e.pointerId)}catch(_){}
}
function movePartDrag(e){
  if(!partDrag||e.pointerId!==partDrag.pointerId)return;
  if(!partDrag.active){
    if(Math.hypot(e.clientX-partDrag.startX,e.clientY-partDrag.startY)<7)return;
    partDrag.active=true;partDrag.btn.classList.add("dragging");document.body.classList.add("wsDraggingPart");
    partGhost=document.createElement("div");partGhost.className="wsPartGhost";partGhost.innerHTML=`<span class="wsPartIcon">${esc(partDrag.info.icon)}</span><span>${esc(partDrag.info.label)}</span>`;document.body.appendChild(partGhost);
  }
  e.preventDefault();
  if(partGhost){partGhost.style.left=e.clientX+"px";partGhost.style.top=e.clientY+"px"}
  showSnap(partDrag.info,e.clientX,e.clientY);
}
function finishPartDrag(e){
  if(!partDrag)return;
  const d=partDrag,active=d.active,point=active?dropPoint(e.clientX,e.clientY,d.info):null;
  clearPartVisuals();partDrag=null;
  if(!active)return;
  suppressPartClick=true;setTimeout(()=>{suppressPartClick=false},0);
  if(!point){setStatus("DROP ON THE BOARD TO PLACE THE PART","error");return}
  if(d.info.kind==="control")addControl(d.info.id,point);else addNode(d.info.id,point);
}
function cancelPartDrag(){if(!partDrag)return;clearPartVisuals();partDrag=null;setStatus("PLACEMENT CANCELLED")}
window.addEventListener("pointermove",movePartDrag,{passive:false});
window.addEventListener("pointerup",finishPartDrag);
window.addEventListener("pointercancel",cancelPartDrag);
document.querySelectorAll("[data-add-control]").forEach(b=>{
  b.addEventListener("pointerdown",beginPartDrag);
  b.addEventListener("click",()=>{if(suppressPartClick){suppressPartClick=false;return}addControl(b.dataset.addControl)});
});
document.querySelectorAll("[data-add-node]").forEach(b=>{
  b.addEventListener("pointerdown",beginPartDrag);
  b.addEventListener("click",()=>{if(suppressPartClick){suppressPartClick=false;return}addNode(b.dataset.addNode)});
});
deleteBtn.addEventListener("click",()=>{if(selectedId)deleteId(selectedId)});
saveBtn.addEventListener("click",saveModule);
auditionBtn.addEventListener("click",audition);
document.getElementById("wsNew").addEventListener("click",()=>{loadModel(blank());nameEl.value=model.name;colorEl.value=model.color;scriptEl.value="";renderList();setStatus("NEW MODULE")});
loadEl.addEventListener("change",()=>{if(!loadEl.value)return;const def=U.get(loadEl.value);if(def)loadModel(def)});
document.getElementById("wsEmbed").textContent=embedded?"SAVE RETURNS TO THE PATCH":"SAVE, THEN OPEN THE NODE GRAPH";
window.addEventListener("resize",drawWires);
nameEl.value=model.name;colorEl.value=model.color;scriptEl.value=model.script||"";renderList();renderNodes();
const editId=new URLSearchParams(location.search).get("edit");
if(editId){const def=U.get(editId);if(def)loadModel(def);else setStatus("ONLY USER MODULES CAN BE EDITED HERE","error")}
if(!embedded)document.documentElement.dataset.standalone="1";
})();
