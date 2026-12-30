'use strict'
const $=id=>document.getElementById(id)
const canvas=$('canvas'), go=$('go'), note=$('status'), bar=$('bar')
let manifest, engine, busy=false, mounted=-1, running=false, total
const mobile=matchMedia('(pointer: coarse)').matches
const MB=n=>(n/1e6).toFixed(1)
function size(){
  const limit=mobile?1376:1920
  const factor=Math.min(devicePixelRatio,limit/Math.max(innerWidth,innerHeight))
  const w=Math.round(innerWidth*factor),h=Math.round(innerHeight*factor)
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
}
size()
addEventListener('resize',size)
function fail(e){
  console.error(e)
  $('boot').hidden=false
  $('actions').hidden=false
  go.disabled=false
  go.textContent='重新连接'
  go.onclick=()=>location.reload()
  note.textContent='未能进入游戏 · '+String(e.message||e).slice(0,130)
}
async function read([path,bytes],view,onSize){
  for(let round=0;round<4;round++){
    let offset=0
    try{
      const res=await fetch(path,{cache:round?'reload':'default'})
      if(!res.ok)throw Error(path+' HTTP '+res.status)
      const reader=res.body.getReader()
      for(;;){
        const {value,done}=await reader.read()
        if(done)break
        view.set(value,offset);offset+=value.length;onSize(offset)
      }
      if(offset!==bytes)throw Error('资源不完整 '+path)
      if(crypto.subtle){
        const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',view))
        const key=Array.from(hash.slice(0,6),x=>x.toString(16).padStart(2,'0')).join('')
        if(!path.endsWith('-'+key+'.bin'))throw Error('资源校验失败 '+path)
      }
      return
    }catch(e){
      if(round===3)throw e
      await new Promise(resolve=>setTimeout(resolve,600*(1<<round)))
    }
  }
}
window.mountOrbit=zone=>{
  if(!manifest.orbits[zone]||mounted===zone)return true
  if(busy)return false
  busy=true
  const job=manifest.orbits[zone]
  const data=new Uint8Array(job[1])
  $('orbit').hidden=false;$('tile').value=0
  $('info').textContent='正在接收地形数据'
  read(job,data,n=>{
    $('tile').value=n/data.length
    $('info').textContent='正在接收地形数据　'+MB(n)+' / '+MB(data.length)+' MB'
  }).then(()=>{
    engine.copyToFS('/orbit.bin',data.buffer)
    mounted=zone;busy=false;$('orbit').hidden=true
    canvas.focus()
  }).catch(e=>{
    console.error(e)
    $('info').textContent='地形数据传输中断，当前进度已暂停'
    $('retry').hidden=false
    $('retry').onclick=()=>{busy=false;$('retry').hidden=true}
  })
  return false
}
async function prepare(){
  if(!window.Engine||!Engine.isWebGLAvailable(2))throw Error('请在支持 WebGL 2 的浏览器中打开')
  const res=await fetch('manifest.json',{cache:'no-cache'})
  if(!res.ok)throw Error('暂时无法取得资源清单')
  manifest=await res.json()
  total=manifest.parts.reduce((n,p)=>n+p[1],0)
  note.textContent='首次加载约 '+Math.ceil((total+manifest.engine)/1e6)+' MB　·　'+(mobile?'建议连接 Wi-Fi，横屏游玩':'星球地形按需下载')
  go.disabled=false
  go.onclick=()=>start().catch(fail)
}
async function start(){
  if(running)return
  running=true
  $('actions').hidden=true;bar.hidden=false
  if(mobile&&document.documentElement.requestFullscreen){
    document.documentElement.requestFullscreen().then(()=>screen.orientation?.lock?.('landscape')).catch(()=>{})
  }
  const received=manifest.parts.map(()=>0)
  let engineBytes=0
  const progress=()=>{
    const bytes=received.reduce((a,b)=>a+b,0)+engineBytes
    bar.value=bytes/(total+manifest.engine)
    note.textContent='正在载入　'+MB(bytes)+' / '+MB(total+manifest.engine)+' MB'
  }
  progress()
  engine=new Engine({executable:'godot',canvas,canvasResizePolicy:0,locale:'zh_CN',fileSizes:{'godot.wasm':manifest.engine},onProgress:n=>{engineBytes=Math.min(n,manifest.engine);progress()},onExit:()=>location.reload()})
  const buffer=new ArrayBuffer(total)
  let pos=0,next=0
  const jobs=manifest.parts.map(p=>{const view=new Uint8Array(buffer,pos,p[1]);pos+=p[1];return view})
  async function worker(){
    while(next<jobs.length){
      const i=next++
      await read(manifest.parts[i],jobs[i],n=>{received[i]=n;progress()})
    }
  }
  await Promise.all([engine.init('godot').then(()=>{engineBytes=manifest.engine;progress()}),worker(),worker(),worker(),worker()])
  note.textContent='正在编译图形效果 · 首次启动可能需要一分钟';bar.removeAttribute('value')
  const scene=window.setFlightScene
  window.setFlightScene=(screen,layer)=>{
    scene(screen,layer)
    if(!$('boot').hidden)requestAnimationFrame(()=>{$('boot').hidden=true;canvas.focus()})
  }
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  engine.copyToFS('/game.pck',buffer)
  await engine.start({args:['--main-pack','/game.pck']})
  window.bindFlightTouch(canvas)
  canvas.focus()
}
canvas.addEventListener('webglcontextlost',()=>fail(new Error('图形设备已断开，请关闭其他高负载标签页后重试')))
prepare().catch(fail)
