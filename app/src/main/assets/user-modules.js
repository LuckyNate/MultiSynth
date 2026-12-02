"use strict";
(function(global){
const MS=global.MultiSynth=global.MultiSynth||{};
const STORE="multisynth.user-modules.v1";
const clone=v=>v==null?v:JSON.parse(JSON.stringify(v));
const TYPES=Object.freeze({OSC:"osc",NOISE:"noise",FILTER:"filter",GAIN:"gain",DELAY:"delay",OUTPUT:"output"});
const CONTROLS=Object.freeze(["knob","fader","button","switch"]);
const PARAMS=Object.freeze({
  osc:{frequency:[20,20000],detune:[-1200,1200]},
  noise:{level:[0,1]},
  filter:{cutoff:[40,18000],q:[.1,24]},
  gain:{gain:[0,1]},
  delay:{time:[.01,1],feedback:[0,.95],wet:[0,1]},
  output:{level:[0,1]}
});
const JOB=Object.freeze({
  osc:"OSCILLATOR",noise:"NOISE",filter:"FILTER",gain:"GAIN",delay:"DELAY",output:"OUTPUT"
});
const PARAM_DEFAULTS=Object.freeze({frequency:110,detune:0,cutoff:1200,q:1,gain:.5,level:.5,time:.25,feedback:.3,wet:.3,wave:"sawtooth",type:"lowpass"});
const ENUMS=Object.freeze({osc:{wave:["sine","square","sawtooth","triangle"]},filter:{type:["lowpass","highpass","bandpass","notch"]}});
const uid=()=>"user-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,7);
const USER_ID=/^user-[a-z0-9-]+$/i;
const isCustom=id=>USER_ID.test(text(id));
const num=(v,d=0)=>{const n=Number(v);return Number.isFinite(n)?n:d};
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const text=v=>String(v==null?"":v).trim();
function paramRange(type,param){return PARAMS[type]?.[param]||null}
function controlRange(c){return{min:num(c?.min,0),max:num(c?.max,1)}}
function defaultsFor(def){
  const out={};
  for(const c of def.controls||[])out[c.id]=num(c.default,c.control==="knob"||c.control==="fader"?0:0);
  return out;
}
function normalize(raw={}){
  const id=text(raw.id)||uid();
  if(!isCustom(id))throw new Error("User module id must start with user-");
  const name=(text(raw.name||raw.displayName)||"UNTITLED MODULE").slice(0,40);
  const nodes=[],seen=new Set();
  for(const src of Array.isArray(raw.graph?.nodes)?raw.graph.nodes:[]){
    const type=text(src.type);
    if(!Object.values(TYPES).includes(type))throw new Error("Unknown primitive: "+type);
    let nid=text(src.id)||uid();
    if(seen.has(nid))throw new Error("Duplicate node id: "+nid);
    seen.add(nid);
    const node={id:nid,type,x:num(src.x,40),y:num(src.y,40),params:{}};
    const allowed=PARAMS[type]||{};
    for(const key of Object.keys(allowed)){
      node.params[key]=num(src.params?.[key],PARAM_DEFAULTS[key]??0);
    }
    for(const[key,choices]of Object.entries(ENUMS[type]||{})){
      const v=text(src.params?.[key]);
      node.params[key]=choices.includes(v)?v:choices[0];
    }
    nodes.push(node);
  }
  const controls=[],controlIds=new Set();
  for(const src of Array.isArray(raw.controls)?raw.controls:[]){
    const type=text(src.control||src.type||"knob");
    if(!CONTROLS.includes(type))throw new Error("Unknown control primitive: "+type);
    const cid=text(src.id)||uid();
    if(controlIds.has(cid))throw new Error("Duplicate control id: "+cid);
    controlIds.add(cid);
    const min=num(src.min,0),max=num(src.max,1);
    controls.push({
      id:cid,control:type,label:text(src.label)||cid.toUpperCase(),
      min,max,default:clamp(num(src.default,type==="knob"||type==="fader"?0:0),min,max),
      unit:text(src.unit),step:num(src.step,type==="knob"||type==="fader"?.01:1),
      x:num(src.x,40),y:num(src.y,40)
    });
  }
  const wires=[];
  for(const src of Array.isArray(raw.graph?.wires)?raw.graph.wires:[]){
    const from=text(src.from),to=text(src.to),kind=text(src.kind)||"audio";
    if(!from||!to)continue;
    if(kind==="control"){
      const param=text(src.param);
      const fn=nodes.find(n=>n.id===to);
      if(!controlIds.has(from)||!fn||!paramRange(fn.type,param))continue;
      wires.push({kind:"control",from,to,param});
    }else{
      if(!nodes.some(n=>n.id===from)||!nodes.some(n=>n.id===to))continue;
      if(from===to)continue;
      wires.push({kind:"audio",from,to});
    }
  }
  return {
    version:1,id,name,color:/^#[0-9a-f]{6}$/i.test(text(raw.color))?text(raw.color):"#8fd6c8",
    controls,graph:{nodes,wires},script:text(raw.script),
    createdAt:text(raw.createdAt)||new Date().toISOString(),
    updatedAt:new Date().toISOString()
  };
}
function validate(def){
  if(!def.controls.length)throw new Error("Add at least one control primitive");
  const outputs=def.graph.nodes.filter(n=>n.type===TYPES.OUTPUT);
  if(!outputs.length)throw new Error("Add an OUTPUT primitive");
  if(outputs.length>1)throw new Error("Use exactly one OUTPUT primitive");
  const audioWires=def.graph.wires.filter(w=>w.kind==="audio");
  const sources=def.graph.nodes.filter(n=>n.type===TYPES.OSC||n.type===TYPES.NOISE);
  if(!audioWires.length)throw new Error("Connect the audio primitives");
  if(!sources.some(s=>audioWires.some(w=>w.from===s.id)))throw new Error("Connect a source into the audio chain");
  const output=outputs[0];
  if(!audioWires.some(w=>w.to===output.id))throw new Error("Connect the chain into OUTPUT");
  const adj=new Map(def.graph.nodes.map(n=>[n.id,[]]));
  for(const w of audioWires)adj.get(w.from)?.push(w.to);
  const seeing=new Set(),done=new Set();
  function visit(id){
    if(seeing.has(id))throw new Error("Audio graph contains a feedback loop");
    if(done.has(id))return;
    seeing.add(id);
    for(const next of adj.get(id)||[])visit(next);
    seeing.delete(id);done.add(id);
  }
  for(const n of def.graph.nodes)visit(n.id);
  if(def.script){
    try{new Function(def.script)}catch(e){throw new Error("Script syntax: "+(e.message||e))}
  }
  return true;
}
function row(def){
  const defaults=defaultsFor(def);
  return Object.freeze({
    id:def.id,displayName:def.name,editorUrl:"user-module.html",
    moduleScript:null,themeKey:def.id,
    theme:Object.freeze({key:def.id,color:def.color,decal:Object.freeze({type:"text",text:def.name,asset:null,alt:def.name,placement:"top",repeat:Object.freeze(["module-face","node-face","selector"])})}),
    decal:null,category:"custom",color:def.color,
    capabilities:Object.freeze(["audioOutput","generator"]),
    resources:Object.freeze([]),
    boilerplateRole:"generator",boilerplatePorts:Object.freeze(["carrierOut"]),
    routing:Object.freeze({audioRole:"generator",carrierBehavior:"none",stereoBehavior:"stereoPreserve",timingRole:"none",voiceMode:Object.freeze({mode:"none",maxVoices:null,steal:"none"}),bypassBehavior:"none",latencySamples:0}),
    defaults:Object.freeze(defaults),userModule:true
  });
}
function surface(def){
  const controls=(def.controls||[]).map(c=>({
    id:c.id,control:c.control,state:c.id,label:c.label.toUpperCase(),
    value:{default:c.default,min:c.min,max:c.max,step:c.step},
    meta:{unit:c.unit||"",scale:c.unit==="Hz"?"logarithmic":undefined},
    node:"controller."+c.id
  }));
  return {version:1,package:{id:def.id,version:1,behavior:{role:"user-built-generator",audioMode:"generator",stateOwnership:"module"}},faceplate:{livery:"user",primary:"#111",secondary:def.color,tertiary:"#fff"},defaults:defaultsFor(def),controls,
    sources:[{id:"source.primitives",type:"dspSource",primitive:"UserModules.graph"}],actions:[{id:"action.output",type:"graphOutput"}],nodes:{connections:[]}};
}
function workerSource(){
  return `"use strict";
for(const k of ["fetch","XMLHttpRequest","WebSocket","importScripts","indexedDB","caches"]){try{self[k]=undefined}catch(_){}}
let __tick=null,last=null,timer=0;
function safe(v){if(!v||typeof v!=="object"||Array.isArray(v))return null;const out={};for(const k of Object.keys(v)){const n=Number(v[k]);if(Number.isFinite(n))out[k]=n}return out}
function run(){if(!__tick||!last)return;try{const out=safe(__tick(last.state||{},last.params||{}));if(out)self.postMessage({type:"params",params:out})}catch(e){self.postMessage({type:"error",message:String(e.message||e)})}}
self.onmessage=e=>{const d=e.data||{};if(d.type==="init"){try{__tick=new Function(d.code+";return typeof tick==='function' ? tick : null;")();if(typeof __tick!=="function")throw new Error("Define a tick(state, params) function");self.postMessage({type:"ready"});timer=setInterval(run,33)}catch(err){self.postMessage({type:"error",message:String(err.message||err)})}}else if(d.type==="state"){last=d}};
self.onerror=e=>self.postMessage({type:"error",message:String(e.message||e)});`;
}
function paramKey(nodeId,param){return nodeId+"."+param}
function build(def,{context,connectOutput}={}){
  if(!context||typeof context.createGain!=="function")throw new Error("AudioContext is required");
  const nodes=new Map();let states={...defaultsFor(def)};
  const setters=new Map(),mappings=[],scriptParams={};
  const addSetter=(id,param,fn)=>{if(!setters.has(id))setters.set(id,new Map());setters.get(id).set(param,fn);scriptParams[paramKey(id,param)]=num(def.graph.nodes.find(n=>n.id===id)?.params?.[param],0)};
  const make=(spec)=>{
    if(spec.type===TYPES.OSC){
      const osc=context.createOscillator();osc.type=["sine","square","sawtooth","triangle"].includes(spec.params.wave)?spec.params.wave:"sawtooth";
      osc.frequency.value=clamp(num(spec.params.frequency,110),20,20000);osc.detune.value=clamp(num(spec.params.detune,0),-1200,1200);osc.start();
      addSetter(spec.id,"frequency",v=>osc.frequency.setTargetAtTime(clamp(v,20,20000),context.currentTime,.01));
      addSetter(spec.id,"detune",v=>osc.detune.setTargetAtTime(clamp(v,-1200,1200),context.currentTime,.01));
      return{input:null,output:osc,stop:()=>{try{osc.stop()}catch(_){}}};
    }
    if(spec.type===TYPES.NOISE){
      const len=Math.max(1,Math.floor(context.sampleRate*2)),buffer=context.createBuffer(1,len,context.sampleRate),data=buffer.getChannelData(0);
      for(let i=0;i<len;i++)data[i]=Math.random()*2-1;
      const src=context.createBufferSource(),gain=context.createGain();src.buffer=buffer;src.loop=true;gain.gain.value=clamp(num(spec.params.level,.4),0,1);src.connect(gain);src.start();
      addSetter(spec.id,"level",v=>gain.gain.setTargetAtTime(clamp(v,0,1),context.currentTime,.01));
      return{input:null,output:gain,stop:()=>{try{src.stop()}catch(_){}}};
    }
    if(spec.type===TYPES.FILTER){
      const filter=context.createBiquadFilter();filter.type=["lowpass","highpass","bandpass","notch"].includes(spec.params.type)?spec.params.type:"lowpass";filter.frequency.value=clamp(num(spec.params.cutoff,1200),40,18000);filter.Q.value=clamp(num(spec.params.q,1),.1,24);
      addSetter(spec.id,"cutoff",v=>filter.frequency.setTargetAtTime(clamp(v,40,18000),context.currentTime,.01));
      addSetter(spec.id,"q",v=>filter.Q.setTargetAtTime(clamp(v,.1,24),context.currentTime,.01));
      return{input:filter,output:filter};
    }
    if(spec.type===TYPES.GAIN){
      const gain=context.createGain();gain.gain.value=clamp(num(spec.params.gain,.5),0,1);
      addSetter(spec.id,"gain",v=>gain.gain.setTargetAtTime(clamp(v,0,1),context.currentTime,.01));
      return{input:gain,output:gain};
    }
    if(spec.type===TYPES.DELAY){
      const input=context.createGain(),output=context.createGain(),dry=context.createGain(),wet=context.createGain(),delay=context.createDelay(2),feedback=context.createGain();
      dry.gain.value=1-clamp(num(spec.params.wet,.3),0,1);wet.gain.value=clamp(num(spec.params.wet,.3),0,1);delay.delayTime.value=clamp(num(spec.params.time,.25),.01,1);feedback.gain.value=clamp(num(spec.params.feedback,.3),0,.95);
      input.connect(dry).connect(output);input.connect(delay);delay.connect(wet).connect(output);delay.connect(feedback).connect(delay);
      addSetter(spec.id,"time",v=>delay.delayTime.setTargetAtTime(clamp(v,.01,1),context.currentTime,.01));
      addSetter(spec.id,"feedback",v=>feedback.gain.setTargetAtTime(clamp(v,0,.95),context.currentTime,.01));
      addSetter(spec.id,"wet",v=>{const x=clamp(v,0,1);wet.gain.setTargetAtTime(x,context.currentTime,.01);dry.gain.setTargetAtTime(1-x,context.currentTime,.01)});
      return{input,output};
    }
    if(spec.type===TYPES.OUTPUT){
      const gain=context.createGain();gain.gain.value=clamp(num(spec.params.level,.8),0,1);
      addSetter(spec.id,"level",v=>gain.gain.setTargetAtTime(clamp(v,0,1),context.currentTime,.01));
      return{input:gain,output:gain};
    }
    throw new Error("Unknown primitive: "+spec.type);
  };
  for(const spec of def.graph.nodes)nodes.set(spec.id,make(spec));
  for(const wire of def.graph.wires){
    if(wire.kind==="audio"){const a=nodes.get(wire.from),b=nodes.get(wire.to);if(a?.output&&b?.input)try{a.output.connect(b.input)}catch(err){throw new Error("Could not connect "+wire.from+" to "+wire.to+": "+err.message)}}
    else if(wire.kind==="control"){const c=def.controls.find(x=>x.id===wire.from);if(c)mappings.push({...wire,control:c})}
  }
  const outSpec=def.graph.nodes.find(n=>n.type===TYPES.OUTPUT),out=nodes.get(outSpec?.id)?.output;
  if(!out)throw new Error("Audio graph needs an OUTPUT");
  if(connectOutput)connectOutput(out);
  let worker=null,workerReady=false,lastScript=null,scriptError=null;
  if(def.script){
    try{
      const blob=new Blob([workerSource()],{type:"text/javascript"}),url=URL.createObjectURL(blob);worker=new Worker(url);setTimeout(()=>URL.revokeObjectURL(url),10000);
      worker.onmessage=e=>{const d=e.data||{};if(d.type==="ready"){workerReady=true;postState();return}if(d.type==="params"){lastScript=d.params;for(const[k,v]of Object.entries(d.params||{})){const[ id,param]=k.split("."),set=setters.get(id)?.get(param);if(set)set(v)}}if(d.type==="error"){scriptError=d.message;console.warn("User module script:",d.message)}};
      worker.onerror=e=>{scriptError=e.message||"Worker failed";console.warn("User module worker:",scriptError)};
      worker.postMessage({type:"init",code:def.script});
    }catch(e){scriptError=e.message;console.warn("User module script disabled:",e)}
  }
  function values(){
    const out={};
    for(const spec of def.graph.nodes){
      if(spec.type===TYPES.OUTPUT)continue;
      for(const param of Object.keys(PARAMS[spec.type]||{}))out[paramKey(spec.id,param)]=num(spec.params[param],0);
    }
    return out;
  }
  function compute(){
    const out={...values()};
    for(const m of mappings){
      const c=m.control,state=states[c.id],fn=def.graph.nodes.find(n=>n.id===m.to),range=paramRange(fn?.type,m.param);
      if(!range||!fn)continue;
      const span=Math.max(1e-9,c.max-c.min),n=clamp((num(state,c.default)-c.min)/span,0,1);
      out[paramKey(m.to,m.param)]=range[0]+n*(range[1]-range[0]);
    }
    return out;
  }
  function apply(){
    const next=compute();
    for(const[k,v]of Object.entries(next)){const[id,param]=k.split("."),set=setters.get(id)?.get(param);if(set)set(v)}
    if(worker&&workerReady)postState(next);
  }
  function postState(params=compute()){try{worker?.postMessage({type:"state",state:{...states},params})}catch(_){}}
  function setState(patch={}){states=Object.assign(states,patch||{});apply()}
  apply();
  return{output:out,setState,get state(){return{...states}},get params(){return compute()},get lastScript(){return lastScript},get scriptError(){return scriptError},destroy(){try{worker?.terminate()}catch(_){}for(const n of nodes.values())try{n.stop?.()}catch(_){}for(const n of nodes.values())for(const key of ["input","output"])try{n[key]?.disconnect?.()}catch(_){}}};
}
function list(){try{const raw=JSON.parse(global.localStorage.getItem(STORE)||"[]");return Array.isArray(raw)?raw.filter(x=>x&&x.id).map(x=>{try{return normalize(x)}catch(_){return null}}).filter(Boolean):[]}catch(_){return[]}}
function persist(items){try{global.localStorage.setItem(STORE,JSON.stringify(items));return true}catch(_){return false}}
function get(id){return list().find(x=>x.id===id)||null}
function save(raw){
  if(raw?.id&&!isCustom(raw.id))throw new Error("Built-in modules cannot be edited or overwritten");
  const def=normalize(raw);validate(def);
  const items=list(),at=items.findIndex(x=>x.id===def.id);
  if(at>=0)items[at]={...def,createdAt:items[at].createdAt||def.createdAt};else items.push(def);
  if(!persist(items))throw new Error("Could not save user modules");
  return def;
}
function remove(id){const items=list().filter(x=>x.id!==id);return persist(items)}
function register(def){
  const C=MS.ModuleContract;if(!C||!isCustom(def?.id))return false;
  try{C.getDefinition(def.id);return false}catch(_){}
  const defaults=defaultsFor(def);
  C.define({
    type:def.id,displayName:def.name,category:"custom",color:def.color,version:"1",selectorClass:def.id,editorUrl:"user-module.html",defaults,
    create(api){
      let rt,wrapped=null;
      try{rt=build(def,{context:api.context,connectOutput:node=>{wrapped=api.setOutput(node)}})}catch(e){console.error("User module audio graph",e);return null}
      if(wrapped)rt.output=wrapped;
      api.setUser(rt);return rt;
    },
    setState({runtime,state}){runtime.user?.setState?.(state||{})},
    destroy({runtime}){runtime.user?.destroy?.()},
    serialize({state}){return clone(state||{})}
  });
  C.defineSurface(def.id,surface(def));
  return true;
}
function registerAll(){const defs=list(),ok=[];for(const def of defs)try{if(register(def))ok.push(def.id)}catch(e){console.warn("User module",def.id,e)}return ok}
function manifestRows(){const defs=list();return defs.map(row)}
const api={STORE,TYPES,CONTROLS,PARAMS,ENUMS,JOB,workerSource,normalize,validate,list,get,save,remove,register,registerAll,manifestRows,row,surface,build,defaultsFor,paramRange,uid,isCustom};
MS.UserModules=Object.freeze(api);
if(MS.ModuleContract)registerAll();
})(window);
