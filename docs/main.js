import * as T from './vendor/three.module.min.js'
import {Console} from './console.js'
import {Controls} from './input.js'
import {Field,look} from './world.js'
import {AdaptiveResolution,renderSize} from './resolution.js'
import {EdgeFilter} from './edges.js'
import {Flight,modes} from './flight.js'
import {loadFleet} from './fleet.js'
import {createSky} from './sky.js'
import {makePearl} from './pearl.js'
import {createIsland} from './island.js'
import {Mixer} from './sound.js'
const $=id=>document.getElementById(id)
// Touch-capable laptops can still be driven entirely by mouse and keyboard.
// Start with the primary pointer and let the first real contact override it.
const touch=matchMedia('(pointer:coarse)').matches||(!matchMedia('(pointer:fine)').matches&&navigator.maxTouchPoints>0)
const key='eh.web.v27'
const data={audio:true,auto:true,comfort:touch,invert:false,sensitivity:1,steering:1,quality:0,
  rescue:0,combat:0,rings:0,dust:0,mask:0,gate:0,sling:0}
try{
  const copy=JSON.parse(localStorage.getItem(key)||'{}')
  for(const k in data){
    const n=copy[k]
    if(typeof data[k]==='boolean'&&typeof n==='boolean')data[k]=n
    if(typeof data[k]!=='number')continue
    if(k==='sensitivity'||k==='steering'){if([.68,1,1.4].includes(n))data[k]=n}
    else if(Number.isSafeInteger(n)&&n>=0)data[k]=Math.min(n,k==='mask'?7:k==='quality'?2:999999)
  }
}catch{}
let memoryOnly=false,toastTimer,island,renderer,camera,coastCam,sky,space,coast,edges
const api={
  data,touch,home:true,landMode:false,ground:null,
  tell(msg){
    const box=$('toast')
    clearTimeout(toastTimer)
    box.textContent=msg
    box.classList.toggle('show',!!msg)
    toastTimer=setTimeout(()=>box.classList.remove('show'),3750)
  },
  save(){
    try{localStorage.setItem(key,JSON.stringify(data))}
    catch{if(!memoryOnly)api.tell('浏览器未允许本地存储，记录仅保留至本次关闭。');memoryOnly=true}
  },
  record(id){if([...modes,'gate','sling'].includes(id)){data[id]++;api.save()}},
  wake(){mixer.wake()},
  sound(name){mixer.play(name)},
  muteGame(){mixer.level()},
  reset(){api.controls.reset()},
  tiltZero(){api.controls.tilt.reset(true)},
  open(){return !api.home&&!api.ui.panel&&!!api.pilot},
  walk(){return api.landMode&&api.ground.phase==='walk'},
  power(val,delta){if(!api.landMode&&api.open())api.pilot.powerSet(val,delta)},
  suspend(){
    if(api.open())api.ui.open('pause')
    mixer.level()
  },
  start(){
    if(!api.home||!api.pilot)return
    api.tell('');api.pilot.start();api.home=false;$('home').hidden=true
  },
  title(){
    api.tell('');api.home=true;api.landMode=false;api.ground=null
    api.pilot.start();$('home').hidden=false
  },
  recall(){api.tell('');api.pilot.start(api.pilot.zone)},
  prepareSurface(){
    if(island||api.loadingCoast)return
    api.loadingCoast=true
    const scene=new T.Scene()
    createIsland(scene,coastCam,api.pilot.fleet.make('tern')).then(surface=>{
      island=surface;coast=scene
    }).catch(()=>api.tell('白屿地表未能加载，仍可飞行。选择着陆可重试。'))
      .finally(()=>{api.loadingCoast=false})
  },
  approachReady(){
    if(island)return true
    if(!api.loadingCoast){
      api.pilot.cancel(false)
      api.tell('白屿地表未就绪，已保留在近轨。点着陆重试。')
    }
    return false
  },
  land(){
    api.tell('');api.reset()
    island.start(data.mask)
    api.ground=island.update(0);api.landMode=true
  },
  action(){
    if(!api.open())return
    const p=api.pilot
    if(api.landMode){
      if(api.walk()&&island.act()){
        api.sound('scan');data.mask=api.ground.mask;api.save()
      }
    }else if(!p.op){
      if(p.warn>0){
        p.aim.copy(look(p.pos));p.powerSet(1,0);api.sound('boost')
        api.tell('已朝向引力井外侧 · 保持油门')
      }else if(p.zone&&(!p.activeSignal||p.distance<=9200))p.go('land')
      else api.ui.open('signal')
    }else if(p.op==='rings')p.cancel()
  },
  aux(){
    if(!api.open())return
    const p=api.pilot
    if(api.walk()){api.reset();island.leave();api.sound('trip')}
    else if(modes.includes(p.op))p.assist()
    else if(p.auto)p.cancel()
  },
  key(k,e){
    const ui=api.ui
    if(!api.pilot)return false
    if((k==='Enter'||k==='Space')&&e.target.closest?.('button'))return false
    if(k==='Tab')return false
    api.wake()
    if(ui.panel){
      if(k==='Escape'||(k==='KeyM'&&ui.panel==='chart')||(k==='KeyI'&&ui.panel==='signal'))ui.back()
      else if(k==='KeyL'&&ui.panel==='chart'&&api.pilot.zone){ui.choice='land';ui.chart()}
      else if(['signal','chart'].includes(ui.panel)){
        if(k==='Enter')ui.press('engage')
        else if(k.startsWith('Arrow')){
          const n=ui.entries.length
          const shift={ArrowLeft:-1,ArrowRight:1,ArrowUp:-2,ArrowDown:2}[k]
          ui.choice=ui.entries[(ui.entries.indexOf(ui.choice)+shift+n)%n];ui.chart()
        }else return false
      }else return false
      return true
    }
    if(api.home){if(k==='Enter'){api.start();return true}return false}
    if(k==='Escape')ui.open('pause')
    else if(k==='KeyM')ui.open('chart')
    else if(k==='KeyL'&&!api.landMode&&!api.pilot.easing){
      if(api.pilot.zone)ui.open('chart')
      else api.tell('幽渊没有可着陆的行星。穿越虫洞后可在白屿着陆。')
    }
    else if(k==='KeyI')ui.open('signal')
    else if(k==='KeyJ')api.aux()
    else if(k==='KeyT'&&!['rescue','dust','combat'].includes(api.pilot.op))api.action()
    else return false
    return true
  },
  resize(){resolution.reset();sizePending=true}
}
const mixer=new Mixer(api)
api.controls=new Controls(api)
api.ui=new Console(api);api.ui.audio()
let resolution=new AdaptiveResolution(touch)
let previous=0,elapsed=0,dirty=true,sizePending=false,width=0,height=0
addEventListener('pointerdown',event=>{
  const finger=event.pointerType==='touch'||event.pointerType==='pen'
  if(finger===api.touch||api.controls.fingers.size)return
  api.touch=finger
  api.ui.layout(finger)
  resolution=new AdaptiveResolution(finger)
  sizePending=true
},true)
function sizeScene(){
  const crisp=api.touch&&data.quality===2
  const dpr=crisp?Math.min(devicePixelRatio||1,3):api.ratio
  const [w,h]=renderSize(width,height,dpr,api.touch,data.quality,resolution.scale)
  if(renderer.domElement.width!==w||renderer.domElement.height!==h)renderer.setSize(w,h,false)
  if(crisp&&!edges)edges=new EdgeFilter()
  if(!crisp&&edges){edges.dispose();edges=null}
}
function resize(){
  sizePending=false
  const w=Math.max(1,innerWidth),h=Math.max(1,innerHeight)
  const dpr=Math.min(devicePixelRatio||1,2)
  if(w!==width||h!==height||api.ratio!==dpr){
    width=w;height=h;api.ratio=dpr
    const scope=$('scope')
    scope.width=Math.ceil(w*dpr);scope.height=Math.ceil(h*dpr)
    api.ui.ctx.setTransform(dpr,0,0,dpr,0,0)
    for(const lens of [camera,coastCam]){lens.aspect=w/h;lens.updateProjectionMatrix()}
    resolution.pause()
  }
  sizeScene()
  dirty=true
}
function step(dt){
  const cmd=api.controls.read(dt,data)
  const p=api.pilot
  if(api.landMode){
    const before=api.ground.phase
    api.ground=island.update(dt,cmd)
    const phase=api.ground.phase
    if(phase!==before){
      api.reset()
      if(phase==='walk')api.sound('land')
      if(phase==='done'){
        api.ground=null;api.landMode=false;p.start(1,true)
        api.tell('已返回白屿上空 · 航图可前往虫洞')
      }
    }
  }else p.step(dt,cmd)
}
function draw(dt){
  const p=api.pilot
  const land=api.landMode,lens=land?coastCam:camera
  if(!land){
    p.render(camera,elapsed,dt,data,api.home)
    sky.update(camera,elapsed,p.zone,p.warp)
  }
  renderer.render(land?coast:space,lens)
  edges?.render(renderer)
  api.ui.update(lens)
  $('fade').style.opacity=land?api.ground.fade:p.dim
  dirty=false
}
function frame(ms){
  try{
    const delta=Math.max(.0001,(ms-previous)/1000)
    previous=ms
    const dt=Math.min(.066,delta)
    if(sizePending&&!document.hidden)resize()
    if(document.hidden||api.ui.panel||data.quality)resolution.pause()
    // setSize clears WebGL. Do it before painting this frame, never after.
    else if(resolution.sample(delta))sizeScene()
    if(!document.hidden&&(!api.ui.panel||dirty)){
      if(!api.ui.panel){
        elapsed+=dt
        if(!api.home)step(dt)
      }
      draw(dt)
      mixer.update()
    }
    requestAnimationFrame(frame)
  }catch(e){console.error(e);fault(e)}
}
async function boot(){
  const canvas=$('space')
  canvas.addEventListener('webglcontextlost',()=>fault('图形设备已断开。请关闭其他占用显存的应用后重新载入。'))
  if(!canvas.getContext('webgl2',{alpha:false,antialias:!touch,powerPreference:'high-performance'}))
    throw new Error('此设备未能启用 WebGL 2。请启用浏览器硬件加速或更换设备。')
  renderer=new T.WebGLRenderer({canvas,antialias:!touch,powerPreference:'high-performance'})
  renderer.outputColorSpace=T.SRGBColorSpace
  space=new T.Scene();coast=new T.Scene()
  camera=new T.PerspectiveCamera(56,1,.3,200000)
  coastCam=new T.PerspectiveCamera(61,1,.095,9600)
  addEventListener('resize',()=>{sizePending=true})
  document.addEventListener('visibilitychange',()=>resolution.pause())
  resize()
  const layers=new Set(['星空','战机','行星'])
  function ready(name){
    layers.delete(name)
    $('loading').value=4-layers.size
    $('homeNote').textContent=layers.size?'正在载入'+[...layers].join('、'):'正在预热光影'
  }
  const [fleet,backdrop,planet]=await Promise.all([
    loadFleet().then(f=>{ready('战机');return f}),
    createSky(space,renderer).then(s=>{
      ready('星空')
      camera.position.set(0,1850,camera.aspect<1?34200:24000)
      camera.fov=camera.aspect<1?67:55
      if(camera.aspect<1)camera.lookAt(-500,-10700,0)
      else camera.lookAt(-6990,850,0)
      camera.updateProjectionMatrix();s.update(camera,0,0);renderer.render(space,camera)
      return s
    }),
    makePearl().then(p=>{ready('行星');return p})
  ])
  sky=backdrop
  const field=new Field(space,fleet,planet)
  api.pilot=new Flight(space,field,fleet,api)
  draw(.016)
  $('loading').hidden=true
  $('launch').textContent='开始飞行'
  $('homeNote').textContent=api.touch?'横屏体验更佳　·　可在设置中开启体感':'自由探索　·　飞行记录保存在此浏览器'
  document.querySelectorAll('#home button:disabled').forEach(b=>b.disabled=false)
  requestAnimationFrame(frame)
  // Only reachable after a jump. Stream the coast behind the title screen.
  setTimeout(api.prepareSurface,0)
}
boot().catch(e=>{console.error(e);fault(e)})
