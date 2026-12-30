// A finger keeps its original role until release. Both pointer and keyboard
// routes are invalidated on scene changes, page hide and opening the chart.
const $=id=>document.getElementById(id), clamp=(v,a,b)=>Math.max(a,Math.min(b,v))
const rad=Math.PI/180
// A short range for aiming, then continuous turns at the edge. When a
// thumb travels too far, the base follows so reversing still takes one radius.
export function steer(f,x,y,radius){
  const dx=x-f.x,dy=y-f.y,d=Math.hypot(dx,dy)
  const dead=f.id==='interact'?12:5
  if(d<=dead)return [0,0]
  // Finer aim under the firing thumb, same full turn rate at the rim.
  const scale=clamp((d-dead)/(radius-dead),0,1)**(f.id==='interact'?1.55:1.32)/d
  if(d>radius){
    f.x=x-dx*radius/d;f.y=y-dy*radius/d
  }
  return [dx*scale,-dy*scale]
}
export function vertical(beta,gamma,angle){
  const b=beta*rad,g=gamma*rad,a=angle*rad
  // Rz(alpha) Rx(beta) Ry(gamma), projected onto the world's up vector.
  // Alpha and the compass are irrelevant. Equivalent Euler decompositions
  // either side of gamma = +/-90 have exactly the same projection.
  const x=-Math.sin(g)*Math.cos(b),y=Math.sin(b),z=Math.cos(g)*Math.cos(b)
  return [x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a),z]
}
export function tilt(v,base){
  const gain=a=>Math.sign(a)*Math.pow(clamp((Math.abs(a)/rad-4)/21,0,1),1.4)
  const roll=Math.asin(clamp(base[0],-1,1))-Math.asin(clamp(v[0],-1,1))
  const pitch=Math.atan2(base[2]*v[1]-base[1]*v[2],base[1]*v[1]+base[2]*v[2])
  return [gain(roll),gain(pitch)]
}
export class Gravity{
  constructor(notice){
    this.tell=notice
    this.active=false; this.base=null; this.v=null; this.pending=false;this.at=0;this.seq=0
    this.listener=e=>this.sample(e)
    this.angle=()=>screen.orientation?.angle ?? window.orientation ?? 0
    this.changed=()=>{this.angleChange=performance.now()+420;this.v=null;this.reset()}
    screen.orientation?.addEventListener?.('change',this.changed)
    addEventListener('orientationchange',this.changed)
    matchMedia('(orientation: landscape)').addEventListener?.('change',this.changed)
  }
  stop(){
    this.seq++;this.active=false;this.pending=false;this.v=null;this.base=null;this.at=0
    removeEventListener('deviceorientation',this.listener)
  }
  async enable(){
    this.stop()
    const API=window.DeviceOrientationEvent
    if(!isSecureContext||!API){this.tell('体感不可用。请使用 HTTPS 和支持方向传感器的浏览器，或继续触控。');return}
    if(innerHeight>=innerWidth){this.tell('请横放手机后再开启体感。竖屏可用触控。');return}
    const id=this.seq
    this.pending=true
    try{
      if(API.requestPermission && await API.requestPermission()!=='granted')throw Error()
      if(this.seq!==id)return
      addEventListener('deviceorientation',this.listener)
      this.tell('横握手机，保持舒适姿势约一秒')
      const until=performance.now()+3600
      while(this.seq===id&&!this.base&&performance.now()<until)await new Promise(r=>setTimeout(r,80))
      if(this.seq!==id)return
      if(!this.base){this.stop();this.tell('没有稳定的方向数据，已保留触控。横握静止后可重试。');return}
      this.active=true;this.pending=false;this.tell('体感已开启 · 轻轻侧倾转向，前后倾控制俯仰')
    }catch{if(this.seq===id){this.stop();this.tell('未取得传感器权限，触控仍然可用。')}}
  }
  reset(instant=false){
    // The low-pass filter can be several degrees behind a hand in motion.
    // Snap both the filter and its reference to the grip at touch release.
    if(instant&&this.v&&performance.now()-this.at<180){
      this.v=this.latest
      this.base=this.v.slice()
    }else this.base=null
    this.rest=0
  }
  sample(e){
    if(document.hidden||innerHeight>=innerWidth||!Number.isFinite(e.beta)||!Number.isFinite(e.gamma))return
    const t=performance.now()
    if(t<this.angleChange)return
    const v=this.latest=vertical(e.beta,e.gamma,this.angle())
    if(!this.v||t-this.at>325){this.reset();this.v=v;this.at=t;return}
    const dt=clamp((t-this.at)/1000,0,.08)
    this.at=t
    const dist=Math.hypot(...v.map((n,i)=>n-this.v[i]))
    if(dist>1.12){this.v=v;this.reset();return}
    const a=1-Math.exp(-dt*12)
    const next=v.map((n,i)=>n*a+this.v[i]*(1-a))
    const norm=Math.hypot(...next)
    this.v=next.map(x=>x/norm)
    if(!this.base){
      this.rest=dist<.047?this.rest+dt:0
      if(this.rest>=.74)this.base=this.v.slice()
    }
  }
  read(){
    if(!this.active||innerHeight>=innerWidth||!this.base||performance.now()-this.at>325)return [0,0]
    return tilt(this.v,this.base)
  }
}
export class Controls {
  constructor(api){
    this.api=api
    this.tilt=new Gravity(api.tell)
    this.keys=new Set();this.fingers=new Map()
    this.lastTurn=0
    this.guide=$('helm')
    this.reset()
    addEventListener('keydown',e=>{
      if(e.metaKey||e.ctrlKey||e.altKey)return
      const k=e.code
      if(e.repeat||this.keys.has(k))return
      if(api.key(k,e)){e.preventDefault();return}
      if(!api.open())return
      if(['ArrowUp','ArrowLeft','ArrowRight','ArrowDown','Space','KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','KeyT','ShiftLeft','ShiftRight'].includes(k)){
        this.keys.add(k);e.preventDefault()
      }
    })
    addEventListener('keyup',e=>this.keys.delete(e.code))
    for(const id of ['space','stick','throttle','brake','burn','interact']){
      const el=$(id)
      el.addEventListener('pointerdown',e=>{
        if(!api.open()||api.pilot?.easing||(api.landMode&&!api.walk())||
           e.button!==0||[...this.fingers.values()].some(f=>f.id===id))return
        e.preventDefault()
        const f={id,el,x:e.clientX,y:e.clientY,touch:e.pointerType!=='mouse'}
        f.quick=f.touch&&(id==='brake'||(id==='interact'&&api.pilot?.op==='combat'))
        if(f.touch&&!api.walk()&&(id==='space'||(id==='interact'&&api.pilot?.op==='combat'))){
          f.radius=clamp(Math.min(innerWidth,innerHeight)*.14,40,76)
        }
        if(id==='stick'||id==='throttle'){
          f.rect=(id==='stick'?el:el.firstElementChild).getBoundingClientRect()
        }
        this.fingers.set(e.pointerId,f)
        el.setPointerCapture(e.pointerId)
        if(id==='interact'){el.classList.add('held');this.actionLabel=el.textContent}
        if(id==='brake'||id==='burn')el.classList.add('held')
        if(id==='throttle'||id==='stick')this.move(f,e)
        if(id==='space'&&f.radius&&!this.owner)this.turn(f,e)
      })
      el.addEventListener('pointermove',e=>{
        const f=this.fingers.get(e.pointerId)
        if(f)this.move(f,e)
      })
      for(const ev of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(ev,e=>{
        const f=this.fingers.get(e.pointerId)
        if(!f)return
        // A quick press may start and finish between two rendered frames.
        // Never turn a cancelled gesture into a command.
        if(ev==='pointerup'&&f.quick){
          if(f.id==='brake')this.tapBrake=true
          else this.tapFire=true
        }
        if(this.owner===f||(!this.owner&&f.id==='space')){
          this.center();this.tilt.reset(true);this.lastTurn=performance.now()
        }
        if(f.id==='stick'){this.joy=[0,0];$('stick').firstChild.style.transform=''}
        el.classList.remove('held')
        this.fingers.delete(e.pointerId)
      })
    }
    $('space').addEventListener('wheel',e=>{
      e.preventDefault()
      if(api.open())api.power(null,-Math.sign(e.deltaY)*.09)
    },{passive:false})
    addEventListener('contextmenu',e=>e.preventDefault())
    addEventListener('blur',()=>{this.reset();api.suspend()})
    document.addEventListener('visibilitychange',()=>{this.reset();if(document.hidden)api.suspend()})
    matchMedia('(orientation: landscape)').addEventListener?.('change',()=>{this.reset();api.suspend()})
  }
  reset(){
    this.fingers.clear()
    this.tapFire=this.tapBrake=false
    this.keys.clear();this.center();this.joy=[0,0];this.drag=[0,0]
    this.actionLabel=null
    this.tilt.reset()
    for(const b of document.querySelectorAll('.held'))b.classList.remove('held')
    $('stick').firstChild.style.transform=''
  }
  center(){
    if(this.owner){
      this.owner.x=this.owner.lastX;this.owner.y=this.owner.lastY
    }
    this.owner=null;this.pad=[0,0]
    this.guide.hidden=true
  }
  turn(f,e){
    const x=e.clientX,y=e.clientY,r=f.radius
    // When another finger steers, discard the blocked finger's travel.
    // A later change of hands must not pivot around a stale touch position.
    if(this.owner&&this.owner!==f){f.x=x;f.y=y;return}
    f.lastX=x;f.lastY=y
    const pad=steer(f,x,y,r)
    // Firing in place keeps assistance and tilt active. Only a deliberate
    // drag takes the helm, and it never competes with a second steering finger.
    if(!this.owner&&f.id==='interact'&&!pad[0]&&!pad[1])return
    this.owner=f;this.pad=pad;this.lastTurn=performance.now()
    const el=this.guide
    el.hidden=false
    el.style.setProperty('--radius',r+'px')
    el.style.transform='translate3d('+(f.x-r)+'px,'+(f.y-r)+'px,0)'
    el.firstElementChild.style.transform='translate3d('+(x-f.x)+'px,'+(y-f.y)+'px,0)'
  }
  move(f,e){
    if(f.id==='throttle'){
      const r=f.rect
      let n=clamp((r.bottom-e.clientY)/r.height,0,1)
      this.api.power(n<.09?0:n,0)
    }else if(f.id==='stick'){
      const r=f.rect
      const x=e.clientX-r.left-r.width/2,y=e.clientY-r.top-r.height/2
      const d=Math.hypot(x,y),range=r.width*.32
      const gain=clamp((d-5)/(range-5),0,1)/Math.max(1,d)
      this.joy=[x*gain,-y*gain]
      f.el.firstChild.style.transform='translate('+x*gain*range+'px,'+y*gain*range+'px)'
    }else if(f.radius){
      this.turn(f,e)
    }else if(f.id==='space'){
      const x=e.clientX-f.x,y=e.clientY-f.y
      const speed=f.touch?3.1*(this.api.data?.steering??1)/clamp(Math.min(innerWidth,innerHeight),340,720):2.45/clamp(innerHeight,340,820)
      this.drag[0]+=x*speed;this.drag[1]-=y*speed
      f.x=e.clientX;f.y=e.clientY
      this.lastTurn=performance.now()
    }
  }
  on(id){for(const f of this.fingers.values())if(f.id===id)return true;return false}
  read(dt,settings){
    const walk=this.api.walk()
    const k=key=>Number(this.keys.has(key))
    const dir=k('ArrowRight')-k('ArrowLeft'),up=k('ArrowUp')-k('ArrowDown')
    const active=this.owner||this.on('space')
    const gyro=this.tilt.read()
    const gain=walk||active||this.api.pilot?.auto?0:clamp((performance.now()-this.lastTurn-120)/340,0,1)
    const damp=settings.comfort?.83:1
    const speed=settings.steering??1
    const yaw=this.drag[0]+(this.pad[0]*2.02*speed+dir*1.48+gyro[0]*gain*settings.sensitivity*1.05)*dt*damp
    const pitch=this.drag[1]+(this.pad[1]*1.68*speed+up*1.36+gyro[1]*gain*settings.sensitivity*.88*(settings.invert?-1:1))*dt*damp
    const touchTurn=!!(dir||up||this.drag[0]||this.drag[1]||this.pad[0]||this.pad[1])
    const brake=this.tapBrake||this.on('brake')||k('Space')
    const hold=(this.tapFire&&this.api.pilot?.op==='combat')||this.on('interact')||k('KeyT')
    for(const f of this.fingers.values())f.quick=false
    this.tapFire=this.tapBrake=false
    this.drag=[0,0]
    return {x:this.joy[0]+k('KeyD')-k('KeyA'),z:this.joy[1]+k('KeyW')-k('KeyS'),yaw,pitch,
      roll:k('KeyQ')-k('KeyE'),brake,boost:this.on('burn')||k('ShiftLeft')||k('ShiftRight'),
      hold,touchTurn}
  }
}
