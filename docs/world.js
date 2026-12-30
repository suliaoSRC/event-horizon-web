import * as T from './vendor/three.module.min.js'
export const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z)
export const clamp=T.MathUtils.clamp, smooth=T.MathUtils.smoothstep, UP=v(0,1,0), TAU=Math.PI*2
export const front=q=>v(0,0,-1).applyQuaternion(q)
export function look(unit){
  const direction=unit.clone().normalize()
  return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(v(),direction,Math.abs(direction.y)>.999?v(0,0,1):UP))
}
export const systems=[
  {name:'幽渊',id:'ABYSS  /  01',home:v(0,1850,24000),gate:v(5140,2420,20820),belt:v(-5460,750,19500),sun:v(.44,.82,-1)},
  {name:'澄海',id:'PELAGOS  /  02',home:v(-17250,3180,3470),gate:v(-14320,4210,9080),belt:v(-15300,1230,-2900),sun:v(-.62,.255,-1)}
]
export function lights(scene){
  const hemi=new T.HemisphereLight(0xdcecff,0x525f82,1.21)
  const sun=new T.DirectionalLight(0xffe0b6,3.16)
  const rim=new T.DirectionalLight(0x85c9ff,1.29)
  scene.add(hemi,sun,rim)
  return {sun,rim}
}
function passage(){
  const shell=new T.SphereGeometry(632,64,44)
  const mat=new T.ShaderMaterial({uniforms:{time:{value:0},region:{value:0}},vertexShader:`
    varying vec3 dir,n;
    void main(){
      n=normal;
      vec4 p=modelMatrix*vec4(position,1.);
      dir=cameraPosition-p.xyz;
      gl_Position=projectionMatrix*viewMatrix*p;
    }`,fragmentShader:`
    varying vec3 dir,n;
    uniform float time,region;
    float hash(vec2 p){return fract(sin(dot(mod(p,256.),vec2(73.17,41.36)))*2716.32);}
    float noise(vec2 p){
      vec2 a=floor(p),b=fract(p);b=b*b*(3.-2.*b);
      return mix(mix(hash(a),hash(a+vec2(1,0)),b.x),mix(hash(a+vec2(0,1)),hash(a+1.),b.x),b.y);
    }
    void main(){
      vec3 d=normalize(dir);vec3 s=normalize(n);
      float c=max(0.,dot(d,s));float r=sqrt(1.-c*c);
      vec3 q=reflect(-d,s);float z=length(q.xz);
      vec2 t=vec2(atan(q.x,q.z),asin(q.y))+.18*sin(q.xy*5.+time*.28);
      float ring=exp(-abs(c-.33)*44.)+.57*exp(-c*14.);
      float a=atan(q.y,q.x)+time*.048;
      vec2 p=vec2(18.*r+sin(4.*a)*.13,6.*sin(a)+2.*cos(a));
      float f=noise(t*7.)*.6+noise(t*13.)*.27+noise(t*32.)*.13;
      float arc=pow(abs(sin(23.*r+2.7*f+time*.34)),6.)*f;
      vec3 col=mix(vec3(.26,.74,1.),vec3(1.,.64,.31),region);
      vec3 rgb=col*(.03+.42*f*f+.4*arc+1.53*ring+.35*exp(-abs(c-.39)*125.));
      rgb+=vec3(1.,.85,.64)*smoothstep(.67,.93,noise(p*4.))*(.7+sin(a*3.)*.3);
      rgb+=vec3(.8,.92,1.)*pow(noise(t*219.),39.)*3.;
      gl_FragColor=vec4(rgb,1.);
    }`})
  return new T.Mesh(shell,mat)
}
function satellite(size,seed){
  const g=new T.SphereGeometry(size,64,40)
  const p=g.attributes.position,colors=[]
  const a=v()
  for(let i=0;i<p.count;i++){
    a.fromBufferAttribute(p,i).normalize()
    const n=(Math.sin(a.x*11+seed)*Math.sin(a.y*7+a.z*21)+.5*Math.sin(a.x*25+a.y*3)*Math.cos(a.z*33))*.18
    const l=.55+n
    colors.push(l*.72,l*.83,l)
  }
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  return new T.Mesh(g,new T.MeshStandardMaterial({vertexColors:true,roughness:1}))
}
export class Field{
  constructor(scene,fleet,planet){
    this.scene=scene;this.fleet=fleet;this.planet=planet
    const {sun,rim}=lights(scene);this.sun=sun;this.rim=rim
    this.gate=passage()
    this.moons=[satellite(1330,7),satellite(860,3)]
    this.moons[0].position.set(5700,5300,-10750)
    this.moons[1].position.set(-1200,-3210,12200)
    scene.add(planet,this.gate,...this.moons)
    this.rocks=[]
    this.cluster=new T.Group()
    scene.add(this.cluster)
    let seed=7149
    const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
    const obj=new T.Object3D()
    for(let kind of ['rock0','rock1']){
      const ref=fleet.make(kind).children[0]
      const inst=new T.InstancedMesh(ref.geometry,ref.material,154)
      inst.frustumCulled=false
      this.cluster.add(inst)
      for(let j=0;j<inst.count;j++){
        const a=rand()*TAU
        const r=200+rand()*2560
        const scale=(.14+rand()**3*1.95)
        obj.position.set(r*Math.sin(a)*1.17,(rand()-.5)*r*.65,r*Math.cos(a)*.7)
        obj.scale.setScalar(scale)
        obj.rotation.set(rand()*TAU,rand()*TAU,rand()*TAU)
        obj.updateMatrix()
        inst.setMatrixAt(j,obj.matrix)
        this.rocks.push([obj.position.clone(),43*scale+8])
      }
    }
    this.carrier=fleet.make('argo')
    this.station=fleet.make('relay')
    scene.add(this.carrier,this.station)
    const dust=new T.BufferGeometry(),p=[]
    for(let i=0;i<640;i++)p.push(rand()*800,rand()*800,rand()*800)
    dust.setAttribute('position',new T.Float32BufferAttribute(p,3))
    this.particles=new T.Points(dust,new T.ShaderMaterial({
      uniforms:{power:{value:0}},transparent:true,depthWrite:false,blending:T.AdditiveBlending,
      vertexShader:`varying float light;uniform float power;
        void main(){vec3 local=mod(position-cameraPosition+400.,800.)-400.;
         light=(1.-smoothstep(100.,395.,length(local)))*.68*power;
         gl_Position=projectionMatrix*viewMatrix*vec4(cameraPosition+local,1.);
         gl_PointSize=clamp(253./max(gl_Position.w,1.),1.,3.);}`,
      fragmentShader:`varying float light;void main(){gl_FragColor=vec4(.58,.79,1.,light);}`
    }))
    this.particles.frustumCulled=false;scene.add(this.particles)
    this.set(0)
  }
  set(id){
    this.sector=id
    this.sys=systems[id]
    this.gate.position.copy(this.sys.gate)
    this.gate.material.uniforms.region.value=id
    this.cluster.position.copy(this.sys.belt)
    this.planet.visible=id===1
    for(const m of this.moons)m.visible=id===1
    this.carrier.position.copy(this.sys.home).add(id?v(950,50,1350):v(-1310,-318,-2360))
    this.carrier.rotation.set(.11,id?-2:.85,.47)
    this.station.position.copy(this.sys.gate).add(v(144,805,70))
    this.rim.position.set(-1,.13,.95)
  }
  tick(t,velocity,home){
    this.sun.position.copy(home?v(-.44,.87,.62):this.sys.sun)
    this.rim.position.copy(home?v(1,.12,-.7):v(-1,.13,.95))
    this.particles.material.uniforms.power.value=home?0:Math.min(1,velocity*.002)
    this.planet.userData.tick?.(t)
    this.gate.material.uniforms.time.value=t
    this.station.rotation.y=t*.14
    this.station.rotation.x=.21*Math.cos(t*.1)
    this.carrier.rotation.z=t*.009
    this.carrier.visible=this.station.visible=this.gate.visible=this.cluster.visible=!home
  }
  impact(pos,speed,dt){
    let hit=0
    const contact=(at,r)=>{
      const n=pos.clone().sub(at),len=n.length()
      if(len>=r||len<.01)return
      n.multiplyScalar(1/len)
      const inward=-speed.dot(n)
      pos.addScaledVector(n,r-len+.01)
      if(inward>0){speed.addScaledVector(n,inward*1.23);hit=Math.max(hit,inward)}
    }
    if(pos.distanceTo(this.sys.belt)<3660){
      for(const [a,r] of this.rocks)contact(v().copy(a).add(this.sys.belt),r)
    }
    contact(this.station.position,83)
    const axis=v(0,0,1).applyQuaternion(this.carrier.quaternion)
    const delta=v().subVectors(pos,this.carrier.position)
    contact(this.carrier.position.clone().addScaledVector(axis,clamp(delta.dot(axis),-201,201)),117)
    if(this.sector){
      contact(v(),5740)
      for(const m of this.moons)contact(m.position,m.geometry.parameters.radius+45)
    }
    return hit
  }
}
export class Effects{
  constructor(scene){
    this.bolts=[];this.flash=[]
    const beam=new T.CylinderGeometry(1,1,1,5,1,true),mat=new T.MeshBasicMaterial({blending:T.AdditiveBlending,depthWrite:false,transparent:true})
    for(let i=0;i<54;i++){
      const b=new T.Mesh(beam,mat.clone())
      scene.add(b);b.visible=false;this.bolts.push(b)
    }
    const tex=document.createElement('canvas');tex.width=tex.height=128
    const ctx=tex.getContext('2d'),grad=ctx.createRadialGradient(64,64,2,64,64,64)
    grad.addColorStop(0,'#fff');grad.addColorStop(.08,'#fff9df');grad.addColorStop(.33,'#ffb257ad');grad.addColorStop(1,'#ff713000')
    ctx.fillStyle=grad;ctx.fillRect(0,0,128,128)
    const sprite=new T.CanvasTexture(tex)
    for(let i=0;i<16;i++){
      const s=new T.Sprite(new T.SpriteMaterial({map:sprite,depthWrite:false,blending:T.AdditiveBlending}))
      s.visible=false;this.flash.push(s);scene.add(s)
    }
  }
  beam(a,b,col,size=.52){
    const m=this.bolts.find(u=>!u.visible)
    if(!m)return
    m.visible=true;m.life=.11;m.position.copy(a).lerp(b,.5)
    m.material.color.setHex(col);m.material.opacity=1
    m.scale.set(size,a.distanceTo(b),size)
    m.quaternion.setFromUnitVectors(UP,v().subVectors(b,a).normalize())
  }
  blast(p,size=95){
    const s=this.flash.find(u=>!u.visible)
    if(!s)return
    s.position.copy(p);s.visible=true;s.life=.64;s.radius=size
    for(let i=0;i<9;i++){
      const end=p.clone().addScaledVector(v().randomDirection(),size*(.27+Math.random())*.5)
      this.beam(p,end,0xffab65,.78)
    }
  }
  tick(dt){
    for(const b of this.bolts)if(b.visible){b.life-=dt;b.material.opacity=b.life*9;b.visible=b.life>0}
    for(const s of this.flash)if(s.visible){s.life-=dt;s.material.opacity=s.life*1.91;s.scale.setScalar((.98-s.life)*s.radius*2);s.visible=s.life>0}
  }
}
