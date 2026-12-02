"use strict";
(function(){
  const q=new URLSearchParams(location.search),instance=q.get("instance"),P=parent.MultiSynth||{},I=P.ModuleIds,E=P.NodeGraphEngine,A=P.NodeAudioGraph,C=P.ModuleContract,R=window.MultiSynth?.ControlSurfaceRenderer;
  if(!I||!E||!C||!R)return;
  let state={};if(instance)try{state=E.getModule?.(instance)?.state||{}}catch(_){}
  let surface=null;try{surface=C.getSurface(I.NO_QUARTER)}catch(_){}
  if(!surface)return;const root=document.getElementById("controls");if(!root)return;root.innerHTML="";root.classList.add("ms-module-surface");
  const mainBank=document.createElement("section");mainBank.className="ms-module-bank nq-panel";const mainGrid=document.createElement("div");mainGrid.className="ms-control-grid ms-layout-knobs nq-controls";mainBank.appendChild(mainGrid);root.appendChild(mainBank);
  const crackleBank=document.createElement("section");crackleBank.className="ms-module-bank nq-crackle-bank";crackleBank.innerHTML='<div class="nq-crackle-head"><div class="nq-crackle-title">CRACKLE EVENTS</div><div class="nq-crackle-sub">MASTER VOLUME · EVENT DENSITY</div></div>';const crackleGrid=document.createElement("div");crackleGrid.className="ms-control-grid ms-layout-knobs nq-crackle-grid";crackleBank.appendChild(crackleGrid);root.appendChild(crackleBank);
  // Live edits are state updates only. Never rebuild the audio graph here: pointer movement would crackle. Graph rebuilds are structural-only.
  const crackleIds=new Set(["crackle","crackleMicro","crackleTick","cracklePop","crackleDust","crackleArc"]),mounted=new Map();
  const patch=(key,value)=>{state={...state,[key]:value};if(instance)try{E.setModuleState(instance,{[key]:value})}catch(e){console.error(e)}},clamp=(v,min,max)=>Math.min(max,Math.max(min,v)),quant=(v,min,step)=>min+Math.round((v-min)/step)*step;
  const paint=(rec,value)=>{const d=rec.d,min=Number(d.value?.min??0),max=Number(d.value?.max??1),pct=(value-min)/(max-min||1),angle=-135+clamp(pct,0,1)*270,p=rec.node.querySelector(".ms-control-pointer");if(p)p.style.transform=`translateX(-50%) rotate(${angle}deg)`;const out=rec.node.querySelector(".ms-control-value");if(out){const unit=d.meta?.unit||"",step=Number(d.value?.step);out.textContent=(Number.isInteger(step)?Math.round(value):Number(value).toFixed(2))+unit}};
  const flat=d=>d?.kind==="prefab"?(d.controls||[]):[d];
  for(const spec of surface.controls||[]){
    for(const d0 of flat(spec)){
      if(!d0||(d0.control!=="knob"&&d0.control!=="dial"))continue;
      const key=d0.state||d0.id,min=Number(d0.value?.min??0),max=Number(d0.value?.max??1),step=Number(d0.value?.step??.01),d={...d0,meta:{...(d0.meta||{}),visual:{variant:d0.control==="dial"?"rotary":"cap",valueReadout:true}}},target=crackleIds.has(d0.id)?crackleGrid:mainGrid;
      let node;try{node=R.mount(target,d)}catch(e){console.error("NO QUARTER CONTROL RENDER",d0.id,e);continue}
      if(crackleIds.has(d0.id)){node.classList.add("nq-crackle-control");if(d0.id==="crackle")node.classList.add("nq-crackle-master")}
      let value=clamp(Number(state[key]??d0.value?.default??min),min,max),startY=0,startValue=value,active=false;const rec={node,d,key,min,max,step};
      mounted.set(key,rec);paint(rec,value);
      node.addEventListener("pointerdown",e=>{active=true;startY=e.clientY;startValue=value;node.setPointerCapture?.(e.pointerId);node.dataset.active="1";e.preventDefault()});
      node.addEventListener("pointermove",e=>{if(!active)return;value=clamp(quant(startValue+(startY-e.clientY)*(max-min)/180,min,step),min,max);paint(rec,value);patch(key,value);e.preventDefault()});
      const end=e=>{if(!active)return;active=false;node.dataset.active="0";try{node.releasePointerCapture?.(e.pointerId)}catch(_){}};
      node.addEventListener("pointerup",end);node.addEventListener("pointercancel",end);
    }
  }
  // External MIDI and restored state must move the same physical controls, because both write the same module state.
  window.addEventListener("multisynth-state-sync",e=>{const next=e?.detail||{};state={...state,...next};for(const rec of mounted.values()){if(!Object.prototype.hasOwnProperty.call(next,rec.key))continue;const v=clamp(Number(next[rec.key]),rec.min,rec.max);paint(rec,v)}});
  window.addEventListener("pagehide",()=>{if(A?.panicModule&&instance)try{A.panicModule(instance)}catch(_){}},{once:true});
})();
