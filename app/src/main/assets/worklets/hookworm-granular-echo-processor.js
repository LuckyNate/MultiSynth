class HookwormGranularEchoProcessor extends AudioWorkletProcessor {
  constructor(){
    super();
    this.maxSeconds=24;
    this.buffer=new Float32Array(Math.ceil(sampleRate*this.maxSeconds));
    this.write=0;
    this.sampleCounter=0;
    this.gridLength=null;
    this.state={segmentLength:80,repeats:4,stretchBlend:.5,segmentSpeed:1,grainDensity:50,feedback:.5,mix:.5,reverse:false,loopGate:true,sync:false,division:"1/4"};
    this.port.onmessage=e=>{
      if(e.data&&e.data.type==='state')Object.assign(this.state,e.data.state||{});
      if(e.data&&e.data.type==='grid')this.gridLength=Number(e.data.segmentLength)||this.gridLength;
      if(e.data&&e.data.type==='clear'){this.buffer.fill(0);this.write=0;this.sampleCounter=0;}
    };
  }
  clamp(v,a,b){v=Number(v);return Math.max(a,Math.min(b,Number.isFinite(v)?v:0));}
  wrap(i,n){i%=n;if(i<0)i+=n;return i;}
  read(pos,n){const a=Math.floor(pos),f=pos-a,i0=this.wrap(a,n),i1=this.wrap(a+1,n);return this.buffer[i0]*(1-f)+this.buffer[i1]*f;}
  process(inputs,outputs){
    const input=inputs[0]?.[0],out=outputs[0]?.[0];
    if(!out)return true;
    if(!input){out.fill(0);return true;}
    const s=this.state;
    const loopGate=s.loopGate!==false;
    const mix=this.clamp(s.mix??.5,0,1);
    if(!loopGate&&mix>=1){out.fill(0);this.write=this.wrap(this.write+out.length,this.buffer.length);this.sampleCounter+=out.length;return true;}
    // Transport-locked grids win over the free millisecond length while SYNC is engaged.
    const segmentMs=s.segmentLength??80;
    const grainMs=this.clamp(s.sync?(this.gridLength||segmentMs):segmentMs,5,2000);
    const grainFrames=Math.max(2,Math.floor(grainMs*sampleRate/1000));
    const repeats=Math.max(1,Math.min(64,Math.round(Number(s.repeats)||1)));
    const speed=this.clamp(s.segmentSpeed??1,.25,4);
    const blend=this.clamp(s.stretchBlend??.5,0,1);
    const feedback=this.clamp(s.feedback??.5,0,.98);
    const reverse=s.reverse===true;
    const density=this.clamp(s.grainDensity??50,0,100);
    // GRAIN DENSITY is the grain rate: more grains per segment, same CPU cost per sample.
    const taps=1+Math.round(density/100*3);
    const advance=Math.max(2,Math.floor(grainFrames/taps));
    const dryGain=loopGate?1-mix:1;
    const wetGain=loopGate?mix:0;
    const N=this.buffer.length;
    for(let i=0;i<out.length;i++){
      const x=input[i]||0;
      this.buffer[this.write]=x;
      let wet=0;
      if(wetGain>0){
        const phase=(this.sampleCounter%advance)/(advance-1);
        const window=.5-.5*Math.cos(2*Math.PI*phase);
        const stretchPhase=phase*speed;
        const tilePhase=(phase*speed)%1;
        const scanned=stretchPhase*(1-blend)+tilePhase*blend;
        const sourcePhase=reverse?1-scanned:scanned;
        for(let r=1;r<=repeats;r++){
          const delay=r*grainFrames;
          if(delay>=N)break;
          const grainStart=this.write-delay-phase*advance;
          const pos=grainStart+sourcePhase*grainFrames;
          const falloff=Math.pow(feedback,r-1)*((repeats-r+1)/repeats);
          wet+=this.read(pos,N)*falloff*window;
        }
      }
      const y=x*dryGain+wet*wetGain;
      out[i]=Math.max(-.95,Math.min(.95,y));
      this.write++;if(this.write>=N)this.write=0;
      this.sampleCounter++;
    }
    return true;
  }
}
registerProcessor('hookworm-granular-echo-processor',HookwormGranularEchoProcessor);
