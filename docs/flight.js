import * as T from './vendor/three.module.min.js'
import {systems,v,UP,TAU,front,look,clamp,smooth,Effects} from './world.js'
const fmt=x=>x>=1000?(x*.001).toFixed(1)+' km':Math.round(x)+' m'
const damp=(x,y,k,dt)=>T.MathUtils.lerp(x,y,1-Math.exp(-dt*k))
const gold=0xffcc88
const names={rescue:'漂流回波',rings:'碎光航迹',combat:'商路护航',dust:'余烬雨',sling:'黑洞掠行',belt:'碎岩带',gate:'虫洞航线',land:'白屿着陆',home:'母舰编队'}
const stories={rescue:'「呼吸灯亮了。我们可以自己回家了。」',rings:'找到勘探队的航行记录。',combat:'商船已脱险，护航编队正在返航。',dust:'采到了形成于恒星诞生前的微粒。',sling:'跃出引力井。你看到的是吸积盘另一侧的光。'}
const modes=['rescue','rings','dust','combat']
export {names,fmt,modes}

export class Flight{
  constructor(scene,field,fleet,api){
    this.api=api;this.field=field;this.fleet=fleet
    this.fx=new Effects(scene)
    this.ship=fleet.make('tern',true)
    this.events=new T.Group()
    scene.add(this.ship,this.events)
    this.crew=[fleet.make('tern'),fleet.make('tern')]
    scene.add(...this.crew)
    this.hulls={rescue:fleet.make('lark'),combat:fleet.make('convoy')}
    this.foes=['sickle','facet','sickle','facet'].map((id,i)=>fleet.make(id))
    this.rings=[0,1,2].map(()=>{
      const mesh=new T.Mesh(new T.TorusGeometry(127,1.25,6,80),new T.MeshBasicMaterial({color:0x8cf1ff,transparent:true}))
      const rod=new T.BoxGeometry(2,15,2)
      for(let k=0;k<12;k++){
        const m=new T.Mesh(rod,mesh.material)
        m.rotation.z=k*TAU/12;m.position.set(-Math.sin(m.rotation.z)*138,Math.cos(m.rotation.z)*138,0)
        mesh.add(m)
      }
      return mesh
    })
    this.dust=new T.Group()
    this.nucleus=fleet.make('rock1')
    this.nucleus.scale.setScalar(.33);this.dust.add(this.nucleus)
    const motes=[]
    for(let i=0;i<460;i++){
      const n=Math.random(),a=i*2.4
      motes.push(Math.cos(a)*(14+70*n)*Math.random(),Math.sin(a)*(14+70*n)*Math.random(),218*n)
    }
    this.dust.add(new T.Points(new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(motes,3)),new T.PointsMaterial({color:0xffbb66,size:2.2,blending:T.AdditiveBlending,opacity:.83,transparent:true,depthWrite:false})))
    this.pos=v();this.vel=v();this.aim=new T.Quaternion();this.dest=v()
    this.seq=0;this.health=100;this.warn=0;this.warp=0;this.dim=0
    this.auto=false;this.initial=true
    this.start(0)
  }
  get sys(){return systems[this.zone]}
  get range(){return this.pos.distanceTo(this.dest)}
  get easing(){return this.op==='gate'&&this.stage==='jump'||this.stage==='touchdown'}
  get distance(){return this.pos.length()}
  start(zone=0,landing=false){
    this.end();this.api.reset()
    this.zone=zone;this.field.set(zone)
    this.pos.copy(this.sys.home)
    if(landing)this.pos.set(-6110,1300,1470)
    this.vel.set(0,0,0)
    this.aim.copy(look(this.pos.clone().negate()))
    this.cameraAim=this.aim.clone()
    this.power=this.jets=this.lean=this.bank=this.turnX=this.turnY=this.warn=this.hit=this.dim=this.warp=this.cool=this.age=0
    // The departing island camera finishes behind a full fade.
    this.returning=landing
    if(landing)this.dim=1
    this.energy=1;this.health=100;this.tutorial=zone===0&&!landing?10:0
    this.delay=16;this.lockout=3;this.activeSignal=''
    this.fx.tick(10)
    this.ship.position.copy(this.pos)
  }
  // Keep the initiating drag or held key alive only on manual takeover.
  // All actual scene changes and explicit exits still drop every input.
  end(takeover=false){
    this.events.clear()
    this.op='';this.auto=false;this.stage='';this.path=null
    this.elapsed=0;this.lock=0;this.count=0;this.target=null
    this.delay=25;this.activeSignal='';this.aux='';this.focus=null
    if(!takeover)this.api.reset()
  }
  cancel(notify=true,takeover=false){
    if(this.easing)return
    this.end(takeover);this.power=0;this.vel.multiplyScalar(.56);this.lockout=4
    if(notify)this.api.tell('已退出当前航线，自由驾驶')
  }
  finish(id=this.op){
    this.api.record(id)
    this.api.sound('gate')
    this.end()
    this.power=0
    this.api.tell(stories[id]||'已抵达，驾驶权已交还。')
  }
  freeDir(){
    const dir=front(this.aim)
    if(this.distance<(this.zone?9000:17500)&&dir.dot(this.pos)<0){
      dir.reflect(this.pos.clone().normalize())
    }
    if(this.zone)for(const moon of this.field.moons){
      const normal=this.pos.clone().sub(moon.position)
      if(normal.length()<moon.geometry.parameters.radius+2600&&dir.dot(normal)<0)dir.reflect(normal.normalize())
    }
    return dir
  }
  go(id){
    if(this.easing)return
    this.api.tell('');this.end();this.op=id;this.tutorial=0;this.time=0
    this.api.sound('lock');this.auto=true;this.power=0;this.stage='approach'
    if(id==='sling'){
      const a=this.pos.clone().normalize(),b=UP.clone().cross(a)
      if(b.length()<.01)b.set(1,0,0)
      b.normalize()
      const r=Math.max(9300,this.distance)
      const samples=[this.pos.clone()]
      for(let j=1;j<=46;j++){
        const t=j/46,theta=t*3.35
        const radius=9300+(r-9300)*(1-smooth(t,0,.47))+smooth(t,.58,1)*10500
        samples.push(a.clone().multiplyScalar(Math.cos(theta)).addScaledVector(b,Math.sin(theta)).multiplyScalar(radius).add(v(0,Math.sin(t*TAU)*1390,0)))
      }
      // A prior encounter may leave us next to the wormhole. Take the
      // opposite arc when the first approach would skim its aperture.
      const gate=this.sys.gate
      const arc=new T.CatmullRomCurve3(samples)
      if(arc.getPoints(128).some(x=>x.distanceTo(gate)<1150)&&b.dot(gate)>0){
        for(const point of samples)point.reflect(b)
      }
      this.path=new T.CatmullRomCurve3(samples);this.span=this.path.getLength()/2200;this.origin=this.aim.clone()
    }else if(id==='belt')this.dest.copy(this.sys.belt)
    else if(id==='home')this.dest.copy(this.sys.home)
    else if(id==='gate')this.dest.copy(this.sys.gate)
    else if(id==='land'){
      this.api.prepareSurface?.()
      this.dest.copy(this.pos).normalize().multiplyScalar(6100)
    }
    else{
      const dir=this.freeDir(),frame=look(dir)
      this.center=this.pos.clone().addScaledVector(dir,1690)
      this.frame=frame;this.dest.copy(this.center)
      if(id==='rings'){
        this.rings.forEach((m,i)=>{
          m.visible=true
          m.position.copy(v([0,98,-65][i],[0,-39,72][i],-940-i*426).applyQuaternion(frame).add(this.pos))
          m.quaternion.copy(frame);this.events.add(m)
          m.material.color.setHex(0x8cefff)
        })
        this.dest.copy(this.rings[0].position)
      }else if(id==='dust')this.events.add(this.dust)
      else{
        const hull=this.hulls[id]
        hull.quaternion.copy(frame);hull.position.copy(this.center)
        this.events.add(hull)
        if(id==='combat'){
          this.cargo=100
          this.foes.forEach((u,i)=>{
            u.hp=100;u.visible=true;u.fire=.67+i*1.1;u.ph=i*TAU/4
            this.events.add(u)
          })
          this.target=this.foes[0];this.shot=0;this.fire=0
        }
      }
    }
  }
  powerSet(val,offset){
    if(this.easing)return
    if(this.auto)this.release()
    this.power=val===null?clamp(this.power+offset,0,1):val
    if(this.power===0)this.vel.multiplyScalar(.75)
  }
  release(){
    if(!this.op)return
    if(modes.includes(this.op))this.auto=false
    else this.cancel(false,true)
    this.api.tiltZero()
  }
  assist(){
    if(!this.op||!modes.includes(this.op))return
    this.auto=!this.auto;this.power=0;this.api.tiltZero()
    // Pressing lock while firing should keep the trigger, not the old aim.
    if(this.auto)this.api.controls?.center()
  }
  damage(n){
    if(this.cool>0)return
    this.health=Math.max(0,this.health-n);this.hit=.45;this.cool=.37;this.api.sound('hit')
  }
  // Three.js equivalent of the desktop flight model. Distances, acceleration
  // curve, drift response, impulse and cruise/boost envelopes use m and s.
  manual(dt,cmd){
    const e=new T.Euler().setFromQuaternion(this.aim,'YXZ')
    if(this.api.touch&&dt>0){
      // Integrate the filtered thumb velocity over the actual frame time.
      // Skip the deceleration tail on release or a change of direction.
      const x=this.turnX*cmd.yaw>0?this.turnX:0,y=this.turnY*cmd.pitch>0?this.turnY:0
      const response=42,blend=1-Math.exp(-dt*response)
      this.turnX=T.MathUtils.lerp(x,cmd.yaw/(dt*23),blend)
      this.turnY=T.MathUtils.lerp(y,cmd.pitch/(dt*23),blend)
      e.y-=cmd.yaw+(x-this.turnX)*23/response
      e.x+=cmd.pitch+(y-this.turnY)*23/response
    }else{
      this.turnX=damp(this.turnX+cmd.yaw,0,23,dt)
      this.turnY=damp(this.turnY+cmd.pitch,0,23,dt)
      const k=Math.exp(dt*23)-1
      e.y-=this.turnX*k;e.x+=this.turnY*k
    }
    e.x=clamp(e.x,-1.558,1.558);e.z=0
    this.aim.setFromEuler(e)
    this.bank=damp(this.bank,cmd.roll*.98,3.6,dt)
    this.lean=damp(this.lean,clamp(-this.turnX*5.6,-.45,.45),5.3,dt)
    this.power=cmd.brake?0:clamp(this.power+dt*cmd.z*1.28,0,1)
    const burn=cmd.boost&&!cmd.brake&&this.energy>.015
    if(burn&&this.jets<.08)this.api.sound('boost')
    this.energy=clamp(this.energy+dt*(burn?-.087:.084),0,1)
    this.jets=damp(this.jets,burn?1:0,6,dt)
    const cruise=this.op==='combat'?285:634
    const target=front(this.aim).multiplyScalar(T.MathUtils.lerp(cruise*this.power,this.op==='combat'?739:1950,this.jets))
    target.addScaledVector(v(1,0,0).applyQuaternion(this.aim),cmd.x*cruise*.54)
    if(cmd.brake)target.set(0,0,0)
    if(this.distance>53500)target.addScaledVector(this.pos.clone().normalize(),-2500*smooth(this.distance,53500,61000))
    this.move(target,dt,cmd.brake?6.4:this.op==='combat'?2.9:1.62)
  }
  move(want,dt,k){
    const prior=this.vel.clone()
    this.vel.lerp(want,1-Math.exp(-k*dt))
    if(!this.zone){
      const pull=clamp((17400-this.distance)*.0001,0,1)
      this.vel.addScaledVector(this.pos.clone().normalize(),-362*pull*pull*dt)
    }
    this.pos.addScaledVector(this.vel.clone().add(prior),.5*dt)
  }
  guide(dt,stop,drift=v(),max=1800){
    const dir=this.dest.clone().sub(this.pos).normalize()
    let motion=dir.clone()
    const radial=this.pos.clone().normalize(),dot=motion.dot(radial)
    const limit=this.zone?6810:13500
    if(this.distance<limit+3400&&dot<-.14&&this.range>1300&&this.op!=='land'){
      let tangent=motion.clone().addScaledVector(radial,-dot)
      if(tangent.lengthSq()<.01)tangent.set(1,0,0).cross(radial)
      tangent.normalize()
      motion.copy(tangent).addScaledVector(radial,clamp((limit+780-this.distance)/2150,-.65,.96)).normalize()
    }
    // Steer around the limb, including an approach from directly behind
    // a moon. Keep a buffer for the ship's finite turning and braking time.
    if(this.zone)for(const moon of this.field.moons){
      const toward=moon.position.clone().sub(this.pos)
      const along=toward.dot(motion)
      if(along<=0||along>this.range)continue
      const clear=moon.geometry.parameters.radius+520
      const side=motion.clone().multiplyScalar(along).sub(toward)
      if(side.lengthSq()>=clear*clear)continue
      if(side.lengthSq()<.1)side.copy(Math.abs(motion.y)>.98?v(1,0,0):UP).cross(motion)
      side.normalize()
      const s=clamp(clear/toward.length(),0,1)
      const tangent=side.clone().addScaledVector(toward,-side.dot(toward)/toward.lengthSq()).normalize()
      motion.copy(toward.normalize()).multiplyScalar(Math.sqrt(1-s*s)-.13).addScaledVector(tangent,s).normalize()
    }
    const facing=this.range>2300?motion:dir
    this.aim.slerp(look(facing),1-Math.exp(-4.8*dt))
    const err=this.range-stop
    const speed=clamp(err*1.37,-330,max)
    const command=motion.multiplyScalar(speed).sub(this.vel.clone().sub(drift).multiplyScalar(.84)).clampLength(0,max).add(drift)
    if(!this.zone){
      const pull=clamp((17400-this.distance)*.0001,0,1)
      command.addScaledVector(radial,362*pull*pull*dt/(1-Math.exp(-2.25*dt)))
    }
    this.move(command,dt,2.25)
  }
  transit(dt){
    if(this.stage==='jump'){
      this.time+=dt
      this.warp=smooth(this.time,0,1.62)*(1-smooth(this.time,2.18,3.9))
      this.dim=smooth(this.time,1.64,1.91)*(1-smooth(this.time,2,2.36))
      if(this.time>=1.93&&!this.shifted){
        this.zone=1-this.zone;this.shifted=true;this.field.set(this.zone)
        this.pos.copy(this.sys.home);this.vel.set(0,0,0);this.aim.copy(look(this.pos.clone().negate()));this.cameraAim.copy(this.aim)
        this.api.sound('gate')
      }
      if(this.time>3.92){
        this.finish();this.lockout=6;this.warp=this.dim=0
        this.api.tell(this.zone?'已抵达澄海 · 金色菱形标记白屿，可穿云着陆。':'已抵达幽渊，注意引力潮汐。')
      }
      return
    }
    if(this.stage==='touchdown'){
      this.dim=smooth(this.time+=dt,0,1.45)
      if(this.dim===1){this.api.land();this.end();this.dim=0}
      return
    }
    if(this.op==='sling'){
      const u=Math.min(1,this.elapsed/this.span)
      const before=this.pos.clone()
      this.pos.copy(this.path.getPointAt(u))
      this.vel.copy(this.pos).sub(before).multiplyScalar(1/dt)
      this.aim.slerp(look(this.pos.clone().negate().addScaledVector(this.vel,1.27)),1-Math.exp(-3.3*dt))
      if(u>=1){this.finish();this.vel.multiplyScalar(.13)}
      return
    }
    if(this.op==='belt'){
      this.guide(dt,1240,v(),1570)
      if(this.range<1370){this.vel.multiplyScalar(.12);this.finish()}
      return
    }
    this.guide(dt,this.op==='gate'?0:60,v(),2460)
    if(this.op==='land'&&this.range<232){
      if(this.api.approachReady?.()===false){if(this.op==='land')this.stage='waiting';return}
      this.stage='touchdown';this.time=0;this.api.sound('trip')
    }else if(this.op!=='gate'&&this.range<164){
      this.finish()
    }
  }
  event(dt,cmd){
    const id=this.op,t=this.elapsed
    const delta=v(),old=this.pos.clone()
    if(id==='rings'){
      this.dest.copy(this.rings[this.count].position)
      this.rings.forEach((m,i)=>{m.material.opacity=i===this.count?1:.28;m.rotateZ(dt*.09)})
    }
    if(id==='rescue'||id==='dust'){
      const m=id==='rescue'?this.hulls.rescue:this.dust
      const r=id==='dust'?360:131
      const rate=id==='dust'?.29:.18
      const a=t*rate
      this.dest.set(Math.sin(a)*r,54*Math.sin(a*1.73),r*.74*Math.cos(a)).applyQuaternion(this.frame).add(this.center)
      delta.set(r*Math.cos(a),93.42*Math.cos(a*1.73),-r*.74*Math.sin(a)).applyQuaternion(this.frame).multiplyScalar(rate)
      m.position.copy(this.dest)
      if(id==='rescue')m.quaternion.copy(this.frame).multiply(new T.Quaternion().setFromEuler(new T.Euler(.43,t*.31,t*.22)))
      else{m.quaternion.copy(look(delta));this.nucleus.rotation.x=t*.29}
    }
    if(id==='combat'){
      const cargo=this.hulls.combat
      cargo.position.copy(this.center).add(v(90*Math.sin(t*.23),-45,0).applyQuaternion(this.frame))
      this.fleet.thrust(cargo,.26,t)
      let next=null,best=-100
      for(const [i,f] of this.foes.entries()){
        if(!f.visible)continue
        let a=t*(i%2?.36:-.33)+f.ph
        const before=f.position.clone()
        f.position.copy(v(484*Math.cos(a),183*Math.sin(1.6*a+i),420*Math.sin(a)).applyQuaternion(this.frame).add(cargo.position))
        f.quaternion.copy(look(f.position.clone().sub(before)))
        this.fleet.thrust(f,.51,t)
        const dir=f.position.clone().sub(this.pos).normalize()
        const dot=dir.dot(front(this.aim))
        const score=dot+(f===this.target?(this.auto?3:.033):0)
        if(score>best){best=score;next=f}
        f.fire-=dt
        if(f.fire<0){
          f.fire=2.4+.1*i
          const player=(Math.floor(t*2)+i)%3===1&&this.pos.distanceTo(f.position)<1200
          const goal=player?this.pos:cargo.position
          this.fx.beam(f.position,goal,0xff613c,.88)
          if(player)this.damage(5)
          else if(t>3)this.cargo=Math.max(0,this.cargo-2)
        }
      }
      if(!next){this.finish();return}
      if(!this.cargo){
        this.cancel(false);this.api.tell('商船已紧急撤离，可从航图重新出击。');return
      }
      this.target=next;this.dest.copy(next.position)
    }
    if(this.auto){
      this.guide(dt,({rescue:102,rings:287,dust:146,combat:414})[id],delta,id==='combat'?530:710)
      if(id==='rings'&&this.range<409){this.release();this.api.tell('已对准光环 · 向上推油门穿过亮环')}
    }else this.manual(dt,cmd)
    const range=this.range
    if(this.pos.distanceTo(this.center)>8400){
      this.cancel(false);this.api.tell('已离开回波范围，恢复巡航。');return
    }
    if(id==='rings'){
      const normal=front(this.frame),a=old.clone().sub(this.dest).dot(normal),b=this.pos.clone().sub(this.dest).dot(normal)
      if(a*b<=0&&Math.abs(b-a)>.0001&&old.lerp(this.pos,a/(a-b)).distanceTo(this.dest)<127){
        this.rings[this.count++].visible=false;this.api.sound('pass')
        if(this.count===3)this.finish()
        else this.dest.copy(this.rings[this.count].position)
      }
    }else if(id==='combat'){
      // Carry fractional cooldown through sustained fire, never through idle.
      this.shot=cmd.hold&&this.shot>0?this.shot-dt:Math.max(0,this.shot-dt)
      if(cmd.hold&&this.shot<=0){
        this.shot+=.135
        const aim=front(this.aim)
        const on=range<1590&&aim.dot(this.dest.clone().sub(this.pos).normalize())>Math.cos(.314)
        const goal=on?this.dest:this.pos.clone().addScaledVector(aim,1670)
        for(const side of [-1,1])this.fx.beam(v(side*5,.05,-6).applyQuaternion(this.aim).add(this.pos),goal,0x64eaff,.42)
        this.api.sound('bolt')
        if(on){
          this.target.hp-=16
          if(this.target.hp<=0){
            this.fx.blast(this.dest,163);this.target.visible=false;this.count++
            this.api.sound('explosion')
          }
        }
      }
    }else{
      const can=id==='dust'?range<245:range<160&&this.vel.distanceTo(delta)<56
      if(cmd.hold&&can){
        if(this.lock===0)this.api.sound('arc')
        this.lock+=dt/(id==='dust'?3.25:2.25)
        this.fx.beam(v(5,0,-4).applyQuaternion(this.aim).add(this.pos),this.dest,0x67efff,.19)
        if(this.lock>=1)this.finish()
      }else this.lock=Math.max(0,this.lock-dt*.063)
    }
  }
  jump(){
    this.end()
    this.op='gate';this.stage='jump';this.time=0;this.auto=true;this.shifted=false
    this.api.sound('trip')
  }
  step(dt,cmd){
    this.elapsed+=dt;this.age+=dt;this.lockout-=dt;this.tutorial-=dt
    if(this.returning){
      this.dim=1-smooth(this.age,0,.78)
      if(this.dim===0)this.returning=false
    }
    this.hit=Math.max(0,this.hit-dt);this.cool-=dt
    if(this.cool< -2)this.health=Math.min(100,this.health+4*dt)
    this.fx.tick(dt)
    if(this.easing){this.transit(dt);return}
    const input=cmd.brake||cmd.boost||cmd.z||cmd.x||cmd.roll||cmd.touchTurn
    if(input&&this.auto)this.release()
    if(this.auto){
      this.jets=damp(this.jets,0,6,dt);this.bank*=Math.exp(-dt*5)
      this.turnX=this.turnY=this.lean=0
    }
    if(modes.includes(this.op))this.event(dt,cmd)
    else if(this.auto)this.transit(dt)
    else this.manual(dt,cmd)
    if(this.easing)return
    if((!this.auto||this.op==='gate')&&this.pos.distanceTo(this.sys.gate)<646&&this.lockout<=0){this.jump();return}
    let force=this.field.impact(this.pos,this.vel,dt)
    if(force>62){
      this.damage(clamp(force*.072,3,34));this.power*=.34
      if(this.op==='belt')this.cancel(false)
    }
    this.warn=this.zone?0:clamp((12800-this.distance+Math.max(0,-this.vel.dot(this.pos.clone().normalize()))*1.5)/4300,0,1)
    if(this.health<=0||(!this.zone&&this.distance<6720)){
      const down=this.health<=0
      this.start(this.zone)
      this.hit=.44;this.api.sound('alarm')
      this.api.tell(down?'救生舱已被母舰接回 · 战机整备完成':'越过安全界线 · 应急航标已将你送回母舰')
    }
    if(!this.op&&this.api.data.auto&&this.warn<.06){
      this.delay-=dt
      if(this.delay<=0){
        this.activeSignal=modes[[0,1,3,2][this.seq++%4]]
        this.api.sound('radio');this.delay=36
      }
    }
  }
  info(){
    const op=this.op,active=modes.includes(op)
    let title=names[op]||'',hint='',act='',aux='',target=null,progress=0,tag=''
    const zone=this.zone,dist=this.distance
    if(this.easing)return {title:op==='gate'?'穿越虫洞':'进入白屿大气层',hint:op==='gate'?'正在重建星体坐标':'自动进场，请稍候'}
    if(this.auto)aux='接管'
    if(active){
      target=this.dest
      tag=fmt(this.range)
      aux=this.auto?'接管':op==='combat'?'锁定':op==='rings'?'对准':'配速'
      if(op==='rings'){hint='手动穿过发光的环心　'+this.count+' / 3';act='退出';progress=this.count/3}
      if(op==='combat'){
        title+='　'+this.count+' / 4'
        hint='商船 '+this.cargo+'%　'+(this.api.touch?(this.auto?'按住开火 · 滑动瞄准':'拖动开火键瞄准 · 点锁定追击'):'锁定目标后按住开火')
        act='按住开火';progress=this.cargo/100
      }
      if(op==='rescue'||op==='dust'){
        act=op==='rescue'?'长按供电':'长按采样'
        hint=op==='rescue'?'配速靠近至 160 m 内，持续供电':'在彗核 245 m 内采集微粒'
        progress=this.lock
      }
    }else if(op){
      if(op==='sling'){hint='环绕引力井 · 随时可以接管';progress=this.elapsed/this.span}
      else{
        target=this.dest;tag=fmt(this.range)
        hint=op==='gate'?'前往'+systems[1-this.zone].name:op==='land'?(this.stage==='waiting'?'正在载入海岸 · 就绪后自动进场':'穿云降落至海岸'):'自动引航中'
      }
    }else if(this.warn>0){
      title='潮汐引力　'+fmt(dist);hint='低于 6.72 km 会触发紧急回收';act='脱离引力'
    }else if(this.zone){
      title='白屿　'+fmt(Math.max(0,dist-5400));hint='可自动降落，步行调查三处遗址';act=names.land
    }else if(this.tutorial>0){
      title='幽渊自由巡航';hint=this.api.touch?'左侧推油门 · 右侧拖动转向 · 航图选目的地':'W / S 调油门 · 拖动转向 · M 打开航图'
      act='回波'
    }else{act='回波';title='事件视界　'+fmt(dist);hint='航图可选黑洞掠行、虫洞或护航'}
    if(!op&&this.activeSignal&&this.warn===0&&(!zone||dist>9200)){
      title='收到微弱信号';hint=names[this.activeSignal]+' · 可忽略，或打开回波频道';act='回波'
    }
    return {title,hint,act,aux,progress,target,tag}
  }
  render(camera,t,dt,settings,home=false){
    const portrait=camera.aspect<1
    this.field.tick(t,this.vel.length(),home)
    this.ship.visible=this.warp<.65
    this.ship.position.copy(this.pos)
    const q=this.aim
    this.ship.quaternion.copy(q)
    this.ship.rotateZ((this.bank+this.lean)*(settings.comfort?.4:1))
    const power=clamp(this.vel.length()/1800,0,1)
    this.fleet.thrust(this.ship,home?.22:.084+.9*power,t)
    if(home){
      this.crew.forEach(m=>m.visible=false)
      camera.position.set(0,1850,portrait?34200:24000)
      camera.fov=portrait?67:55
      camera.lookAt(portrait?v(-500,-10700,0):v(-6990,850,0))
      const s=Math.tan(camera.fov*Math.PI/360),z=portrait?36/(camera.aspect+.08):47
      const local=v((portrait?.08:.36)*z*s*camera.aspect,(portrait?.012:-.419)*z*s+Math.sin(t*.49)*.41,-z)
      this.ship.position.copy(local.applyQuaternion(camera.quaternion).add(camera.position))
      this.ship.quaternion.copy(camera.quaternion)
      this.ship.rotateY(2.34+Math.sin(t*.157)*.122)
      this.ship.rotateX(.2);this.ship.rotateZ(.24+Math.sin(t*.23)*.074)
      camera.updateProjectionMatrix()
      return
    }
    for(let i=0;i<2;i++){
      const side=i===0?1:-1,m=this.crew[i]
      m.visible=this.op!=='combat'&&this.warp<.1&&this.age<14
      if(!m.visible)continue
      const s=this.age
      m.position.copy(v(side*(64+Math.sin(t*.4)*6+Math.max(0,s-7)**2*26),-14+Math.sin(t*.5)*3,-96-i*72-s*7).applyQuaternion(q).add(this.pos))
      m.quaternion.copy(q);m.rotateZ(side*.13);this.fleet.thrust(m,.38,t)
    }
    const follow=this.api.touch&&!this.auto?26:settings.comfort?18:10
    this.cameraAim.slerp(q,1-Math.exp(-dt*follow))
    const fov=(portrait?62:57)+(settings.comfort?0:power*4.5)
    camera.fov=fov
    const z=portrait?Math.min(88,35/camera.aspect):34
    camera.position.copy(v(0,z*(portrait?.087:.20),z).applyQuaternion(this.cameraAim).add(this.pos))
    camera.quaternion.copy(this.cameraAim)
    camera.rotateX(.077)
    camera.updateProjectionMatrix()
  }
}
