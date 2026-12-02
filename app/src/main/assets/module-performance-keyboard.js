"use strict";
// Shared performance-keyboard bootstrap for module faceplates.
// One owner: mounts the canonical PerformanceKeyboard into a module page's
// #performanceKeyboard host and routes notes to that module instance only.
// Notes stay scoped to the owning module; patch-wide MIDI requires the module
// to expose MIDI OUT and an explicit patch route.
(function(global){
const host=global.document?.getElementById("performanceKeyboard"),K=global.MultiSynth?.PerformanceKeyboard,A=global.parent?.MultiSynth?.NodeAudioGraph,instance=new URLSearchParams(global.location?.search||"").get("instance");
if(!host||!K?.mount||!A||!instance)return;
const audio={
  resume:()=>A.resume?.(),
  noteOn:(n,v)=>A.noteOnTo?.(instance,n,v),
  noteOff:n=>A.noteOffTo?.(instance,n),
  retuneNote:(a,t)=>A.retuneModuleNote?.(instance,a,t),
  panic:()=>A.panicModule?.(instance)
};
const body=global.document.body;
body?.classList.add("hasPinnedKeyboard");
const keyboard=K.mount(host,{audio});
const cleanup=()=>{body?.classList.remove("hasPinnedKeyboard");try{keyboard?.destroy?.()}catch(_){}};
global.addEventListener("pagehide",cleanup,{once:true});
global.addEventListener("beforeunload",cleanup,{once:true});
})(window);
