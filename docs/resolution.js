// The HUD stays at display resolution. Only the WebGL drawing buffer adapts.
export function renderSize(width,height,dpr,touch,quality,scale){
  const pixels=(touch?[810000,380000,1650000]:[2100000,930000,4200000])[quality]
  const ratio=Math.min(dpr,Math.sqrt(pixels/(width*height)))*(quality?1:scale)
  return [Math.ceil(width*ratio),Math.ceil(height*ratio)]
}

const levels=[1,.91,.82,.72,.63,.55]
export class AdaptiveResolution{
  constructor(touch){
    this.interval=touch?1.2:2
    this.reset()
  }
  get scale(){return levels[this.level]}
  reset(){
    this.level=0;this.recovery=4;this.probing=false
    this.pause()
  }
  pause(){
    // Ignore the gap on startup, after backgrounding or changing viewport.
    this.skip=true
    this.frames=this.slow=this.seconds=this.stable=0
  }
  sample(dt){
    if(this.skip){this.skip=false;return false}
    // Cap individual stalls, but still count sustained very low frame rates.
    this.seconds+=Math.min(.2,dt)
    this.frames++
    if(dt>1/28)this.slow++
    if(this.seconds<this.interval)return false
    const fps=this.frames/this.seconds,late=this.slow/this.frames
    this.frames=this.slow=this.seconds=0
    const previous=this.level
    if(fps<29&&late>=.2){
      this.level=Math.min(levels.length-1,this.level+(fps<20?2:1))
      // A failed quality increase means this scene needs more headroom.
      if(this.probing)this.recovery=Math.min(16,this.recovery*2)
      this.probing=false;this.stable=0
    }else{
      this.probing=false
      this.stable=previous&&fps>53&&late<.05?this.stable+1:0
      if(this.stable>=this.recovery){
        this.level--;this.probing=true;this.stable=0
      }
    }
    return previous!==this.level
  }
}
