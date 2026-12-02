class TapewormTapeProcessor extends AudioWorkletProcessor {
  constructor(){
    super();
    this.maxLoopTime=10;
    // Fixed physical tape. Spatial resolution is chosen so the slowest
    // 10-second revolution still has one tape cell per audio sample.
    this.tapeFrames=Math.max(2,Math.ceil(sampleRate*this.maxLoopTime));
    this.tape=new Float32Array(this.tapeFrames);
    this.playPos=0;
    // Record head is a fixed physical distance after the playback head:
    // 4 ms of tape travel at the 1-second (maximum-speed) revolution.
    this.headGap=Math.max(2,Math.round(this.tapeFrames*.004));
    this.prevRecordPos=this.wrap(this.playPos+this.headGap,this.tapeFrames);
    this.prevInput=0;
    this.state={loopTime:4,erase:1,inputLevel:1,outputLevel:1,feedback:0,mix:1,playing:true,recording:false,reverse:false};
    this.port.onmessage=e=>{
      if(e.data&&e.data.type==='state')Object.assign(this.state,e.data.state||{});
      if(e.data&&e.data.type==='clear')this.clearTape();
    };
  }
  clearTape(){
    this.tape.fill(0);
    this.playPos=0;
    this.prevRecordPos=this.wrap(this.headGap,this.tapeFrames);
    this.prevInput=0;
  }
  clamp(v,a,b){v=Number(v);return Math.max(a,Math.min(b,Number.isFinite(v)?v:0));}
  wrap(p,n){while(p>=n)p-=n;while(p<0)p+=n;return p;}
  readAt(pos){
    const n=this.tapeFrames,p=this.wrap(pos,n),i0=Math.floor(p)%n,i1=(i0+1)%n,f=p-Math.floor(p);
    return this.tape[i0]*(1-f)+this.tape[i1]*f;
  }
  writeCell(index,value,erase){
    const n=this.tapeFrames,i=((index%n)+n)%n,old=this.tape[i];
    this.tape[i]=Math.max(-.95,Math.min(.95,old*(1-erase)+value));
  }
  // Records along the travelled tape distance, in either travel direction.
  recordTravel(from,to,previous,current,erase){
    const n=this.tapeFrames;
    let distance=to-from;
    if(distance>n/2)distance-=n;
    if(distance<-n/2)distance+=n;
    const span=Math.abs(distance);
    if(span<1e-9)return;
    const steps=Math.max(1,Math.ceil(span));
    for(let j=1;j<=steps;j++){
      const t=j/steps,pos=this.wrap(from+distance*t,n),sample=previous+(current-previous)*t;
      this.writeCell(Math.floor(pos),sample,erase);
    }
  }
  process(inputs,outputs){
    const input=inputs[0]?.[0],out=outputs[0]?.[0];
    if(!out)return true;
    const s=this.state,
      n=this.tapeFrames,
      loopTime=this.clamp(s.loopTime??4,1,this.maxLoopTime),
      erase=this.clamp(s.erase??1,0,1),
      inputLevel=this.clamp(s.inputLevel??1,0,1),
      outputLevel=this.clamp(s.outputLevel??1,0,1),
      feedback=this.clamp(s.feedback??0,0,1),
      mix=this.clamp(s.mix??1,0,1),
      playing=s.playing!==false,
      recording=s.recording===true,
      reverse=s.reverse===true,
      // Same fixed tape every time. Only its traversal rate/direction changes.
      travel=(reverse?-1:1)*this.tapeFrames/(sampleRate*loopTime);
    let p=this.wrap(this.playPos,n),prevRec=this.wrap(this.prevRecordPos,n),prevIn=this.prevInput;
    for(let i=0;i<out.length;i++){
      const tapeSample=this.readAt(p),
        dry=(input?.[i]||0)*inputLevel,
        blended=playing?tapeSample*outputLevel*mix+dry*(1-mix):dry;
      out[i]=Math.max(-.95,Math.min(.95,blended));
      if(playing){
        const rec=this.wrap(p+this.headGap,n);
        if(recording){
          const recordSample=Math.max(-.95,Math.min(.95,dry+tapeSample*feedback));
          this.recordTravel(prevRec,rec,prevIn,recordSample,erase);
        }
        prevRec=rec;
        prevIn=dry;
        p=this.wrap(p+travel,n);
      }
    }
    this.playPos=p;
    this.prevRecordPos=prevRec;
    this.prevInput=prevIn;
    return true;
  }
}
registerProcessor('tapeworm-tape-processor',TapewormTapeProcessor);
