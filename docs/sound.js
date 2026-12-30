// Keep long music beds streamed. Reserve Web Audio buffers for short cues.
const path=name=>new URL('./assets/'+name+'.mp3',import.meta.url).href
export class Mixer {
  constructor(api){
    this.api=api
    this.beds=new Map()
    this.cues=new Map()
    this.stamps={}
    this.focus=''
  }
  wake(){
    if(!this.api.data.audio){this.level();return}
    const AC=window.AudioContext||window.webkitAudioContext
    if(!AC)return
    try{
      if(!this.ctx){
        const c=this.ctx=new AC()
        this.master=c.createGain()
        this.master.connect(c.destination)
        this.loop('exhaust')
      }
      if(this.ctx.state!=='running')this.ctx.resume().catch(()=>{})
      this.level()
      this.update()
    }catch{}
  }
  level(){
    if(!this.ctx)return
    const a=this.api
    const m=!a.data.audio||document.hidden?0:a.ui.panel?.22:1
    this.master.gain.setTargetAtTime(m,this.ctx.currentTime,.06)
    if(document.hidden)this.ctx.suspend().catch(()=>{})
  }
  loop(name){
    const c=this.ctx,el=new Audio()
    el.loop=true
    const src=c.createMediaElementSource(el)
    const level=c.createGain();level.gain.value=0
    src.connect(level).connect(this.master)
    el.src=path(name)
    el.play().catch(()=>{})
    this.beds.set(name,{el,level})
  }
  update(){
    if(!this.ctx)return
    const a=this.api,p=a.pilot,ctx=this.ctx
    const id=a.landMode?'shores':p?.op==='combat'?'armada':'drift'
    if(a.data.audio&&id!==this.focus){
      this.focus=id
      if(!this.beds.has(id))this.loop(id)
      for(const [n,ch] of this.beds){
        if(n==='exhaust')continue
        const active=n===id
        if(active&&ch.el.paused)ch.el.play().catch(()=>{})
        ch.level.gain.setTargetAtTime(active?.42:0,ctx.currentTime,.48)
        if(!active)setTimeout(()=>{if(this.focus!==n)ch.el.pause()},2900)
      }
    }
    const thrust=!p||a.home||a.landMode?0:Math.min(1,p.vel.length()/1750)
    const engine=this.beds.get('exhaust')
    engine?.level.gain.setTargetAtTime(thrust*.22,ctx.currentTime,.18)
  }
  async play(id){
    const c=this.ctx
    if(!c||!this.api.data.audio||document.hidden)return
    const stamp=performance.now()
    if(stamp-this.stamps[id]<64)return
    this.stamps[id]=stamp
    try{
      if(!this.cues.has(id))this.cues.set(id,fetch(path(id)).then(r=>r.arrayBuffer()).then(b=>c.decodeAudioData(b)))
      const buffer=await this.cues.get(id)
      if(performance.now()-stamp>750)return
      const node=c.createBufferSource(),gain=c.createGain()
      node.buffer=buffer
      gain.gain.value=({select:.25,bolt:.24,hit:.32,alarm:.37})[id]||.52
      node.connect(gain).connect(this.master);node.start()
    }catch{this.cues.delete(id)}
  }
}
