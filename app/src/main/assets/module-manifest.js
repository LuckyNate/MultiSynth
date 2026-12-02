"use strict";
(function(global){
  const MS=global.MultiSynth=global.MultiSynth||{},I=MS.ModuleIds,B=MS.ModuleBoilerplate;if(!I)return;
  const has=(caps,flag)=>caps.includes(flag);
  function routingFor(capabilities,overrides={}){
    const audioIn=has(capabilities,"audioInput"),audioOut=has(capabilities,"audioOutput"),generator=has(capabilities,"generator"),terminal=has(capabilities,"terminalOutput"),clockSource=has(capabilities,"clockSource"),clockFollower=has(capabilities,"clockFollower"),notes=has(capabilities,"noteInput");
    const base={audioRole:terminal?"terminal":generator?"generator":audioIn&&audioOut?"processor":audioOut?"generator":"none",carrierBehavior:!audioIn?"none":generator?"add":terminal?"passthrough":"transform",stereoBehavior:audioIn||audioOut?"stereoPreserve":"none",timingRole:clockSource&&clockFollower?"sourceFollower":clockSource?"source":clockFollower?"follower":"none",voiceMode:Object.freeze({mode:notes?"moduleSpecific":"none",maxVoices:null,steal:"none"}),bypassBehavior:audioIn&&audioOut?"dedicatedCarrierOutput":"none",latencySamples:0};
    return Object.freeze({...base,...overrides,voiceMode:Object.freeze({...base.voiceMode,...(overrides.voiceMode||{})})});
  }
  const row=(id,category,color,capabilities=[],resources=[],routing={})=>{const ident=I.identityFor(id);if(!ident)throw new Error("Missing module identity: "+id);const caps=Object.freeze(capabilities.slice()),route=routingFor(caps,routing),role=B?.infer(caps,route)||"root",ports=B?.require(role)?.ports?.slice?.()||[],theme=B?.theme?.(ident,color)||Object.freeze({key:ident.themeKey||ident.id,color,decal:null});return Object.freeze({id:ident.id,displayName:ident.displayName,editorUrl:ident.editorUrl,moduleScript:ident.moduleScript,themeKey:theme.key||ident.themeKey||ident.id,theme,decal:theme.decal||null,category,color,capabilities:caps,resources:Object.freeze(resources.slice()),boilerplateRole:role,boilerplatePorts:Object.freeze(ports),routing:route});};
  const M=Object.freeze({
    [I.LIVE_WIRE]:row(I.LIVE_WIRE,"input","#72d7ff",["audioOutput","generator","midiInput"],["nativeAudio","midi"]),
    [I.FATHER_TIME]:row(I.FATHER_TIME,"clock","#8d6b45",["clockSource","clockFollower","midi"],["midi","storage"]),
    [I.WHITMAN_SAMPLER]:row(I.WHITMAN_SAMPLER,"sampler","#6b3f24",["audioInput","audioOutput","noteInput","midiInput","midiOutput","clockFollower","pcm"],["pcm","storage"],{carrierBehavior:"add"}),
    [I.TIME_BANDITS]:row(I.TIME_BANDITS,"rhythm","#c89b52",["audioInput","audioOutput","noteInput","midiInput","midiOutput","clockFollower"],["midi"],{carrierBehavior:"add"}),
    [I.GENE_SEQUENCER]:row(I.GENE_SEQUENCER,"sequencer","#7c5cff",["noteInput","midiInput","midiOutput"],[]),
    [I.REARRANGER]:row(I.REARRANGER,"sequencer","#b75cff",["midiInput","midiOutput"]),
    [I.THE_CHOPPER]:row(I.THE_CHOPPER,"sampler","#b88952",["audioInput","audioOutput","pcm","mic"],["pcm","mic","storage"]),
    [I.SAMPLE_SURGERY]:row(I.SAMPLE_SURGERY,"utility","#7fc9b2",["pcm"],["pcm","storage"]),
    [I.SAMPLE_LIBRARY]:row(I.SAMPLE_LIBRARY,"utility","#c8b57a",["pcm"],["pcm","storage"]),
    [I.BIG_DEAL]:row(I.BIG_DEAL,"granular","#b4232f",["audioInput","audioOutput","noteInput","midiInput","pcm"],["pcm","storage"]),
    [I.BIG_MOUTH]:row(I.BIG_MOUTH,"effect","#ff4f87",["audioInput","audioOutput","midiInput","pcm","mic"],["pcm","mic","storage"]),
    [I.GRAIN_LIQOUR]:row(I.GRAIN_LIQOUR,"granular","#8d5fa8",["audioOutput","generator","noteInput","midiInput","pcm"],["pcm","storage"]),
    [I.BEEN_SERVED]:row(I.BEEN_SERVED,"effect","#d6a04b",["audioInput","audioOutput","noteInput","midiInput"],[]),
    [I.GARAGE_BAND]:row(I.GARAGE_BAND,"effect","#8b8b8b",["audioInput","audioOutput","midiInput"],["midi"]),
    [I.MASTER_OF_LEVELS]:row(I.MASTER_OF_LEVELS,"effect","#d0d0d0",["audioInput","audioOutput","midiInput"],["midi"]),
    [I.ALCHEMY_MIXER]:row(I.ALCHEMY_MIXER,"mixer","#9a6734",["audioInput","audioOutput","terminalOutput","midiInput"],["midi"],{audioRole:"terminal",carrierBehavior:"passthrough",destination:"local-speaker",chainableOutput:true}),
    [I.PLUS_ONE_SPLITTER]:row(I.PLUS_ONE_SPLITTER,"routing","#6ec7ff",["audioInput","audioOutput"],[],{carrierBehavior:"passthrough"}),
    [I.PLUS_ONE_MERGER]:row(I.PLUS_ONE_MERGER,"routing","#ffb86e",["audioInput","audioOutput"],[],{carrierBehavior:"passthrough"}),
    [I.DENZELS_EQUALIZER]:row(I.DENZELS_EQUALIZER,"effect","#72b9a7",["audioInput","audioOutput","midiInput"],["midi"]),
    [I.ECHO_CANYON]:row(I.ECHO_CANYON,"effect","#c47b48",["audioInput","audioOutput","midiInput"],["midi"]),
    [I.CONTROL_FREAK]:row(I.CONTROL_FREAK,"controller","#75b7ff",["midiOutput"],[]),
    [I.LOWRIDER_LFO]:row(I.LOWRIDER_LFO,"modulator","#d6aa3c",["audioOutput","generator","midiInput","midiOutput"],["midi"],{audioRole:"generator"}),
    [I.UNSTABLE_DIFFUSION]:row(I.UNSTABLE_DIFFUSION,"instrument","#e8e8e8",["audioInput","audioOutput","generator","noteInput","midiInput","pcm"],["pcm","storage"],{audioRole:"processor",carrierBehavior:"transform"}),
    [I.KEYLESS88]:row(I.KEYLESS88,"instrument","#7ee7ff",["audioInput","audioOutput","generator","noteInput","midiInput","midiOutput"],["midi"],{audioRole:"processor",carrierBehavior:"transform"}),
    [I.TEST_MODULE]:row(I.TEST_MODULE,"utility","#d8d8d8",[]),
    [I.PURE_SYNTH]:row(I.PURE_SYNTH,"instrument","#f4f4f0",["audioInput","audioOutput","generator","noteInput","midiInput"],[]),
    [I.QUAD_SYNTH]:row(I.QUAD_SYNTH,"instrument","#ffb000",["audioInput","audioOutput","generator","noteInput","midiInput"],[]),
    [I.HOOK_AND_LADDER]:row(I.HOOK_AND_LADDER,"instrument","#d7261e",["audioInput","audioOutput","generator","noteInput","midiInput"],["midi"],{carrierBehavior:"transform"}),
    [I.NO_QUARTER]:row(I.NO_QUARTER,"instrument","#77a4ff",["audioInput","audioOutput","generator","noteInput","midiInput"],[]),
    [I.RANDRONE]:row(I.RANDRONE,"generator","#9efcff",["audioInput","audioOutput","generator","noteInput","midiInput","clockFollower"],["midi"]),
    [I.HOOKWORM]:row(I.HOOKWORM,"looper","#e98232",["audioInput","audioOutput","mic","midiInput"],["mic","storage","midi"]),
    [I.TAPEWORM]:row(I.TAPEWORM,"looper","#f58ab3",["audioInput","audioOutput","mic","midiInput"],["mic","storage","midi"]),
    [I.TAIL_GATOR]:row(I.TAIL_GATOR,"routing","#5aa66f",["audioInput","audioOutput","terminalOutput","midiInput"],["midi"],{audioRole:"terminal",carrierBehavior:"passthrough"}),
    [I.MIDICHLORIAN]:row(I.MIDICHLORIAN,"routing","#8bcf7a",["midi","midiInput"],["midi"]),
    [I.BLUETOOTH_OUTPUT]:row(I.BLUETOOTH_OUTPUT,"routing","#6fb7ff",["audioInput","audioOutput","terminalOutput","midiInput"],["nativeAudio","midi"],{audioRole:"terminal",carrierBehavior:"passthrough"})
  });
  const customRows=()=>{try{return MS.UserModules?.manifestRows?.()||[]}catch(_){return[]}};
  const customRow=id=>customRows().find(x=>x.id===I.canonicalId(id))||null;
  MS.ModuleManifest=Object.freeze({
    get all(){return Object.freeze([...Object.values(M),...customRows()])},
    get:id=>M[I.canonicalId(id)]||customRow(id),
    require:id=>{const m=M[I.canonicalId(id)]||customRow(id);if(!m)throw new Error("Missing module manifest metadata: "+id);return m},
    has:id=>!!(M[I.canonicalId(id)]||customRow(id))
  });
})(window);