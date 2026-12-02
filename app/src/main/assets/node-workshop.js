"use strict";
(function(global){
const MS=global.MultiSynth=global.MultiSynth||{};
const shell=document.getElementById("nodeModuleWorkshop"),frame=document.getElementById("nodeModuleWorkshopFrame");
if(!shell||!frame)return;
const openBtn=document.getElementById("openModuleWorkshop"),closeBtn=document.getElementById("closeNodeModuleWorkshop");
function open(editId){
  if(editId&&!MS.UserModules?.get?.(editId)){global.MultiSynthNodePlane?.flash?.("ONLY USER MODULES CAN BE EDITED");return false}
  try{MS.NodeModuleEditor?.close?.()}catch(_){}
  if(editId)frame.src="module-workshop.html?embedded=1&v=7&edit="+encodeURIComponent(editId);
  else if(!frame.src||frame.src==="about:blank")frame.src="module-workshop.html?embedded=1&v=7";
  shell.classList.remove("hidden");
  try{global.MultiSynthNodePlane?.render?.()}catch(_){}
  return true;
}
function close(reload=false){
  shell.classList.add("hidden");
  if(reload)global.location.reload();
  return true;
}
openBtn?.addEventListener("click",open);
closeBtn?.addEventListener("click",()=>close(false));
const previousBack=global.MultiSynthNodeHandleBack;
global.MultiSynthNodeHandleBack=()=>{
  if(!shell.classList.contains("hidden"))return close(false);
  return typeof previousBack==="function"?previousBack():false;
};
MS.NodeWorkshop=Object.freeze({open,close,get isOpen(){return !shell.classList.contains("hidden")}});
})(window);
