import {v,front,systems,clamp,TAU} from './world.js'
import {names,fmt,modes} from './flight.js'
const $=id=>document.getElementById(id)
// Avoid replacing the same labels and invalidating the HUD every frame.
function write(el,value){if(el.textContent!==value)el.textContent=value}
function hide(el,state){if(el.hidden!==state)el.hidden=state}
export const icon=id=>'<svg><use href="#'+id+'"/></svg>'
const button=(k,label,cls='')=>'<button data-do="'+k+'" class="'+cls+'">'+label+'</button>'
const captions={
  rescue:'民船在漂流。辅助接近后，按住供电。你可以随时中断，不触发战斗。',
  rings:'三道光环正依次亮起。领航会在第一道环前交还驾驶权，手动穿过环心。',
  dust:'跟上移动的彗核，在 245 米内按住采样。离开后进度会缓慢回落。',
  combat:'自愿交战。拦截四架敌机，保护商船。可用辅助锁定和连续开火，随时撤出。',
  sling:'沿吸积盘外缘贴近黑洞。从另一侧看见被引力弯曲的星空，随时可以接管。',
  belt:'在小行星群中自由穿行。注意高速碰撞，保持足够的制动距离。',
  home:'返回舰队集结点，恢复自由飞行。',
  land:'金色菱形标记蓝白色的白屿。确认后自动降落，可徒步寻找三处记录。',
  gate:'进入虫洞后将穿越到另一片星域。进洞前可以中止引航。'
}
const mapPanel=()=>'<canvas id="atlas" aria-label="星域投影"></canvas><div><div class="routes"></div><div id="preview"></div><div class="row">'+button('engage','启动引航 '+icon('arrow'),'primary')+button('back','返回')+'</div></div>'
const helpPanel=`<p><b>01　自由巡航</b></p>
<p>左手推油门，松手保持速度。按住加力提速，按住制动刹停。右手在空白处拖出方向环，轻推微调，推远急转，松手回中。拖动可直接接管引航。设置里能调触控灵敏度。</p>
<p><b>02　航图与回波</b></p>
<p>点航图选择目的地并确认。穿过虫洞前往澄海，在航图中选择白屿着陆。回波可忽略，护航才会交战。按住开火可自动追击，拖动开火键可同时手动瞄准，点锁定恢复追击。暂停菜单可撤离。</p>
<p><b>03　手机与地面</b></p>
<p>在设置中开启横屏体感。横握一秒校准，侧倾转向，轻抬或压低屏幕改变俯仰，准星按钮回正。竖屏、步行和自动引航期间暂停体感。到地面后用左摇杆移动，右手划动观察，接近遗迹按扫描。</p>
<p><b>04　电脑键鼠</b></p>
<p>鼠标拖动或方向键转向，W / S 调油门，A / D 侧移，Shift 加力，空格制动。M 航图，I 回波，T 操作或按住开火，J 配速或接管，Esc 暂停。在澄海按 L 定位白屿，Enter 确认着陆。地面用 WASD 移动，J 召回战机。</p>
<p>本试玩版包含两片星域和白屿海岸。记录仅保存在此浏览器，和 Windows 生涯分开。</p>`

// Use the same plotted marker in the orbital view and on the chart.
const landingColor='#ffdb9c'
function landingTag(c,x,y,text,side=1,size=14){
  c.save()
  c.translate(x,y)
  c.font='600 '+size+'px system-ui'
  c.textBaseline='middle'
  c.textAlign=side===1?'left':'right'
  const width=Math.ceil(c.measureText(text).width)+16
  c.fillStyle='#04101fde'
  c.fillRect(side===1?24:-24-width,-25,width,24)
  c.lineWidth=1.5;c.strokeStyle=landingColor
  c.beginPath();c.moveTo(0,-6);c.lineTo(6,0);c.lineTo(0,6);c.lineTo(-6,0);c.closePath()
  c.fill();c.moveTo(side*6,0);c.lineTo(side*19,-13);c.lineTo(side*24,-13);c.stroke()
  c.fillStyle=landingColor;c.fillText(text,side*32,-13)
  c.restore()
}
function chartPlanet(c,planet,x,y){
  // Miniature made from the flight renderer's own island and storm textures.
  const {surface,clouds}=planet.userData.atlas
  c.save();c.translate(x,y)
  c.beginPath();c.arc(0,0,16,0,TAU);c.clip()
  c.drawImage(surface,-40,-20,80,40)
  c.globalCompositeOperation='screen';c.globalAlpha=.8
  c.drawImage(clouds,-40,-20,80,40)
  c.globalAlpha=1;c.globalCompositeOperation='source-over'
  const shade=c.createRadialGradient(-7,-7,1,-7,-7,23)
  shade.addColorStop(0,'#ffffff55');shade.addColorStop(.52,'#295b9d33');shade.addColorStop(1,'#020814ee')
  c.fillStyle=shade;c.fillRect(-16,-16,32,32);c.restore()
}
export class Console{
  constructor(api){
    this.api=api
    this.panel='';this.backTo='';this.choice=''
    this.info={}
    this.ctx=$('scope').getContext('2d')
    this.layout(api.touch)
    $('space').addEventListener('pointerdown',()=>{
      if(this.scenic){this.scenic=false;api.tell('')}
    })
    // A touch may finish after scanning hides the action and the recall
    // button slides into its place. Never dispatch a tap to the next action.
    const starts=new Map()
    let primaryTap=false
    const activate=b=>{
      this.api.wake()
      this.api.sound('select')
      this.press(b.dataset.do)
      b.blur()
    }
    document.addEventListener('pointerdown',e=>{
      const b=e.target.closest('button[data-do]')
      if(starts.size>16)starts.clear()
      if(e.isPrimary)primaryTap=false
      starts.set(e.pointerId,{button:b,label:b?.textContent})
    },true)
    document.addEventListener('pointercancel',e=>starts.delete(e.pointerId),true)
    // A second thumb or a tap just after a flick may never synthesize click.
    // Resolve only fixed HUD taps here; scrollable panels keep native clicks.
    document.addEventListener('pointerup',e=>{
      const press=starts.get(e.pointerId),b=press?.button
      if(!b){starts.delete(e.pointerId);return}
      if(e.pointerType!=='touch'||!$('hud').contains(b))return
      press.used=true
      if(e.isPrimary)primaryTap=true
      if(!this.api.open()||b.hidden||b.disabled||b.textContent!==press.label)return
      const action=b.dataset.do
      if(action==='boost'||action==='brake')return
      if(action==='act'&&(['combat','rescue','dust'].includes(api.pilot.op)||press.label!==api.controls.actionLabel))return
      const r=b.getBoundingClientRect()
      if(e.clientX<r.left-6||e.clientX>r.right+6||e.clientY<r.top-6||e.clientY>r.bottom+6)return
      activate(b)
    })
    document.addEventListener('click',e=>{
      const press=starts.get(e.pointerId)
      starts.delete(e.pointerId)
      if(e.detail>0&&(press?.used||(!press&&primaryTap)))return
      const b=e.target.closest('button[data-do]')
      if(!b||b.disabled||['brake','boost'].includes(b.dataset.do))return
      if(e.detail>0&&press&&(b!==press.button||press.label!==b.textContent))return
      if(b.dataset.do==='act'&&e.detail>0&&b.textContent!==this.api.controls.actionLabel)return
      activate(b)
    })
    document.querySelectorAll('[title]').forEach(el=>el.setAttribute('aria-label',el.title))
  }
  layout(touch){
    document.documentElement.classList.toggle('touch',touch)
    const group=touch?$('hud'):$('actions')
    if($('brake').parentElement!==group)group.appendChild($('brake'))
  }
  press(k){
    const a=this.api,p=a.pilot
    if(k.startsWith('to-')){this.choice=k.slice(3);this.chart();return}
    if(!p&&k!=='audio'&&k!=='fullscreen')return
    switch(k){
      case 'settings':case 'help':case 'pause':case 'chart':case 'signal':this.open(k);break
      case 'audio':a.data.audio=!a.data.audio;a.save();a.wake();this.audio();if(this.panel==='settings')this.settings();break
      case 'start':a.start();break
      case 'tour':
        a.start();p.go('sling');this.scenic=true
        a.tell('黑洞掠行　·　轻触显示仪表，拖动接管')
        break
      case 'back':this.back();break
      case 'act':a.action();break
      case 'aux':a.aux();break
      case 'quit':this.close();a.title();break
      case 'withdraw':p.cancel();this.close();break
      case 'reset':this.close();a.recall();break
      case 'engage':{
        const id=this.choice
        if(!id||p.easing||a.landMode)return
        this.close();p.go(id);break
      }
      case 'fullscreen':{
        try{
          if(document.fullscreenElement)document.exitFullscreen().catch(()=>{})
          else if(document.documentElement.requestFullscreen)document.documentElement.requestFullscreen().catch(()=>a.tell('浏览器没有提供全屏权限'))
          else a.tell('可通过浏览器菜单将本页添加到主屏幕')
        }catch{a.tell('当前页面无法全屏')}
        break
      }
      case 'tilt':{
        const gyro=a.controls.tilt
        if(gyro.pending)return
        if(gyro.active){gyro.stop();this.settings()}
        else{
          const result=gyro.enable();this.settings()
          result.then(()=>{if(this.panel==='settings')this.settings()})
        }break
      }
      case 'calibrate':a.controls.tilt.reset();a.tell('正在回正 · 横握手机，保持静止约一秒');break
      case 'gain':case 'steering':{
        const key=k==='gain'?'sensitivity':'steering'
        a.data[key]=({1:1.4,1.4:.68,.68:1})[a.data[key]]||1
        a.save();this.settings();break
      }
      case 'invert':case 'comfort':case 'auto':a.data[k]=!a.data[k];if(k==='auto')p.activeSignal='';a.save();this.settings();break
      case 'quality':a.data.quality=(a.data.quality+1)%3;a.save();a.resize();this.settings();break
    }
  }
  audio(){
    const on=this.api.data.audio
    const b=document.querySelector('#home [data-do="audio"]')
    b.innerHTML=icon(on?'volume':'mute')
    b.setAttribute('aria-label',on?'关闭声音':'开启声音')
  }
  open(name){
    const a=this.api,p=a.pilot
    this.scenic=false
    if(!p)return
    if(['chart','signal'].includes(name)&&(p.easing||a.landMode))return
    if(['help','settings'].includes(name))this.backTo=this.panel
    else this.backTo=''
    this.panel=name
    a.tell('')
    a.controls.reset();a.muteGame()
    $('home').inert=$('hud').inert=true
    const el=$('dialog');el.hidden=false;el.dataset.panel=name
    const words={
      pause:['FLIGHT  /  STANDBY','暂停航行'],help:['FIELD GUIDE','飞行指南'],settings:['SYSTEMS','飞行设置'],
      chart:['NAVIGATION   /   '+p.sys.id,'星际航图'],signal:['DEEP SPACE   /   RX–07','回波接收机']
    }
    $('kicker').textContent=words[name][0];$('paneltitle').textContent=words[name][1]
    if(name==='settings')this.settings()
    else if(name==='help')$('content').innerHTML=helpPanel+'<div class="row end">'+button('back','返回','primary')+'</div>'
    else if(name==='pause'){
      let options='<div class="row">'+button('back','继续'+icon('arrow'),'primary')+button('settings','飞行设置')+button('help','飞行指南')+'</div>'
      if(!a.landMode&&!p.easing)options+='<div class="row">'+(p.op?button('withdraw',p.op==='combat'?'撤离战斗':'退出当前航线'):'')+button('reset','返回集结点')+button('chart','星际航图')+'</div>'
      const d=a.data
      $('content').innerHTML='<p>本机记录　救援 '+d.rescue+'　穿环 '+d.rings+'　采样 '+d.dust+'　护航 '+d.combat+'　白屿 '+(d.mask.toString(2).split('1').length-1)+'/3</p>'+options+'<div class="row">'+button('quit','结束航行，返回标题')+'</div>'
    }else{
      this.entries=name==='chart'?[p.zone?'land':'sling','gate','belt','home',...modes]:modes
      this.choice=name==='signal'?p.activeSignal||'rescue':this.entries[0]
      $('content').innerHTML=mapPanel()
      this.chart()
    }
    $('content').scrollTop=0
  }
  settings(){
    const a=this.api,d=a.data,tilt=a.controls.tilt
    const line=(title,help,key,text)=>'<div class="line"><div><b>'+title+'</b><small>'+help+'</small></div>'+button(key,text)+'</div>'
    const at=$('content'),scroll=at.scrollTop
    const feel=n=>n===1?'标准':n<1?'柔和':'灵敏'
    at.innerHTML=(a.touch?line('触控灵敏度','调整转向、拖动瞄准和步行视角。','steering',feel(d.steering)):'')+
      line('横屏体感','只控制手动飞行。姿态在本机处理。','tilt',tilt.pending?'等待校准':tilt.active?'已开启':'开启体感')+
      line('体感灵敏度','小幅侧倾有 4° 缓冲区。','gain',feel(d.sensitivity))+
      line('体感俯仰','切换前后倾斜方向。','invert',d.invert?'反向':'正常')+
      line('舒适飞行','减弱侧倾与加速时的镜头变化。','comfort',d.comfort?'开':'关')+
      line('画质',a.touch?'自动平衡帧率，高清增强细节与抗锯齿。':'自动模式会在繁忙场景降低渲染负担。','quality',['自动','省电','高清'][d.quality])+
      line('自动监听','关闭后仍能主动接收回波。','auto',d.auto?'开':'关')+
      line('原声与音效','飞行、战斗和海岸使用不同主题。','audio',d.audio?'开':'关')+
      '<div class="row end">'+button('back','完成','primary')+'</div>'
    at.scrollTop=scroll
  }
  close(){
    this.panel='';this.backTo='';$('dialog').hidden=true
    $('home').inert=$('hud').inert=false
    this.api.controls.reset();this.api.wake()
  }
  back(){
    if(this.backTo)this.open(this.backTo)
    else this.close()
  }
  chart(){
    const a=this.api,p=a.pilot,el=$('atlas')
    const describe=id=>id==='gate'?'虫洞 · '+systems[1-p.zone].name:names[id]
    document.querySelector('.routes').innerHTML=this.entries.map(id=>button('to-'+id,icon(id==='home'?'homebase':id)+describe(id),id===this.choice?'chosen':'')).join('')
    $('preview').innerHTML='<b>'+describe(this.choice)+'</b>'+captions[this.choice]+(p.op?'　确认将替换当前航线。':'')
    const verb=this.choice==='combat'?'确认出击':this.choice==='land'?'降落白屿':modes.includes(this.choice)?'接入回波':'启动引航'
    document.querySelector('[data-do=engage]').innerHTML=verb+icon('arrow')
    el.width=840;el.height=600
    const c=el.getContext('2d')
    c.scale(2,2)
    c.fillStyle='#050f1b';c.fillRect(0,0,420,300)
    let seed=17;const rand=()=>((seed=seed*16807%2147483647)/2147483647)
    for(let i=0;i<430;i++){c.fillStyle='rgba(156,202,245,'+rand()*.63+')';c.fillRect(rand()*420,rand()*300,rand()*1.75,.99)}
    const ring=(x,y,r,color,width=1)=>{c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.arc(x,y,r,0,TAU);c.stroke()}
    const label=(name,x,y,color='#c4def9')=>{c.fillStyle=color;c.font='14px system-ui';c.fillText(name,x,y)}
    const signal=this.panel==='signal',active=modes.indexOf(this.choice)
    const center=signal?[210,141]:[186,143]
    const [ox,oy]=center
    for(let j=1;j<=6;j++)ring(ox,oy,j*31,'#6fabd12e')
    if(signal){
      for(let i=0;i<84;i++){
        let angle=i/84*TAU
        c.save();c.translate(ox,oy);c.rotate(angle);c.fillStyle='#6ba4b7aa';c.fillRect(0,-114,1,i%7?4:11);c.restore()
      }
      ring(ox,oy,80,'#70eada80')
      for(let i=-90;i<=90;i++){
        const dy=(9+Math.sin(i*.47)*8+Math.sin(i*.19+active)*6)*(1+active*.51)*Math.exp(-i*i/2900)
        c.fillStyle=active===3?'#ffd492':'#81ecda';c.fillRect(ox+i,oy-dy,.86,dy*2)
      }
      label('附近信号    /    '+names[this.choice],126,283)
      return
    }
    const scale=119/Math.max(26000,p.distance)
    const point=w=>[ox+w.x*scale,oy+w.z*scale]
    const here=point(p.pos)
    const planet=p.field.planet
    const dest={gate:p.sys.gate,home:p.sys.home,belt:p.sys.belt,sling:v(),land:planet.position}
    const [px,py]=point(planet.position)
    el.onclick=e=>{
      const r=el.getBoundingClientRect()
      const x=(e.clientX-r.left)*420/r.width,y=(e.clientY-r.top)*300/r.height
      let best=26,selected=''
      for(const id of this.entries){
        if(!dest[id])continue
        const [u,vv]=point(dest[id]),d=Math.hypot(u-x,vv-y)
        if(d<best){best=d;selected=id}
      }
      if(p.zone&&x>px+17&&x<px+153&&y>py-29&&y<py+5)selected='land'
      if(selected){this.choice=selected;a.sound('select');this.chart()}
    }
    if(dest[this.choice]){
      const destPoint=point(dest[this.choice]);c.setLineDash([5,5]);c.strokeStyle='#ffdd9c';c.beginPath();c.moveTo(...here);c.lineTo(...destPoint);c.stroke();c.setLineDash([])
      ring(...destPoint,19,'#ffe2aa',1.2)
    }
    const b=point(p.sys.belt)
    for(let j=0;j<52;j++)ring(b[0]+(rand()-.5)*23,b[1]+(rand()-.5)*16,rand()*1.7,'#9ab4c4ad')
    label('碎岩带',b[0]-54,b[1]-7,'#abc4d8')
    if(p.zone)for(const m of p.field.moons)ring(...point(m.position),3,'#abc4d8',1.5)
    if(p.zone){
      chartPlanet(c,planet,px,py)
      ring(px,py,16,'#92e4ff',1.5)
      if(this.choice==='land')landingTag(c,px+16,py,planet.name+' · 可着陆',1,16)
      else label(planet.name,px+29,py-10)
    }else{
      ring(ox,oy,14,'#ffc578',4);ring(ox,oy,22,'#eeae6855',6)
      label('幽渊',ox+29,oy-10)
    }
    const gate=point(p.sys.gate);ring(...gate,6,'#8ffff1',2)
    label('虫洞',gate[0]+11,gate[1]+3)
    ring(...here,5,'#fff',3)
    const dir=front(p.aim)
    c.beginPath();c.moveTo(...here);c.lineTo(here[0]+dir.x*14,here[1]+dir.z*14);c.stroke()
    const nearGate=Math.abs(here[1]+24-gate[1])<18&&Math.abs(here[0]-gate[0])<63
    if(nearGate&&here[0]>78)label('你的位置',here[0]-70,here[1]+5)
    else label('你的位置',here[0]-24,Math.min(281,here[1]+24))
    label('轨道投影   /   '+p.sys.name,14,287,'#a7bcca')
  }
  update(camera){
    const a=this.api,p=a.pilot,land=a.landMode,state=a.ground
    if(this.scenic&&(p.op!=='sling'||!p.auto||a.home||p.warn>.98))this.scenic=false
    const open=!a.home&&!this.scenic
    hide($('hud'),!open)
    const ctx=this.ctx
    if(open||this.wasOpen)ctx.clearRect(0,0,innerWidth,innerHeight)
    this.wasOpen=open
    if(!open)return
    const walk=land&&state.phase==='walk',show=!land&&!p.easing
    const info=this.info=land?{title:state.hint,hint:state.log||(walk?(a.touch?'左侧移动 · 拖动环视':'WASD 移动 · 拖动环视'):'自动飞行中'),act:state.prompt,aux:walk?'召回战机':''}:p.info()
    write($('sector').firstElementChild,land?'白屿':p.sys.name)
    write($('sector').lastElementChild,land?'遗址记录　'+state.count+' / 3':p.sys.id)
    const msg=$('instruction')
    write(msg.firstElementChild,info.title||'')
    write(msg.children[1],info.hint||'')
    hide($('progress'),!info.progress)
    if(info.progress)$('progress').firstElementChild.style.width=(100*clamp(info.progress,0,1))+'%'
    hide($('navChart'),!show)
    hide($('cal'),!show||!a.controls.tilt.active||innerHeight>=innerWidth)
    const action=$('interact')
    hide(action,!info.act)
    if(info.act!==this.action){
      this.action=info.act
      write(action.lastElementChild,info.act||'')
      const mark=land?'radar':p.op==='combat'?'aim':p.op==='rescue'?'rescue':p.op==='dust'?'dust':p.op==='rings'?'close':info.act==='白屿着陆'?'land':p.warn>0?'boost':'radar'
      action.querySelector('use').setAttribute('href','#'+mark)
    }
    hide($('aux'),!info.aux);write($('aux'),info.aux||'')
    for(const id of ['brake','throttle','burn','telemetry'])hide($(id),!show)
    hide($('stick'),!walk||!a.touch)
    hide($('keys'),a.touch||!(walk||show))
    if(!a.touch)write($('keys'),land?'WASD 移动　拖动环视　T 扫描　J 召回战机':p.op?(modes.includes(p.op)?'J 配速 / 接管　T '+info.act+'　Esc 暂停':'空格 中止　 M 航图'):p.zone?'L 选择着陆　T '+info.act+'　I 回波　M 航图':'Shift 加力　空格 制动　I 回波　M 航图')
    if(show){
      const percent=Math.round(p.power*100)
      const energy=Math.round(p.energy*100)
      if(this.energy!==energy){
        this.energy=energy
        $('burn').style.setProperty('--energy',energy+'%')
      }
      write($('velocity'),Math.round(p.vel.length()).toString().padStart(3,'0'))
      if(this.percent!==percent){
        this.percent=percent
        document.querySelector('.shaft i').style.bottom=percent+'%'
        document.querySelector('.shaft div').style.height=percent+'%'
      }
      if(this.health!==p.health){
        this.health=p.health;document.querySelector('.gauge i').style.width=p.health+'%'
      }
      write(document.querySelector('.status'),'护盾 '+Math.ceil(p.health)+'　'+(p.auto?'自动':'油门 '+percent+'%'))
      this.scope(camera,info)
    }else if(walk&&Number.isFinite(state.bearing)){
      const x=innerWidth*.5,y=innerHeight*.35
      ctx.translate(x,y);ctx.rotate(state.bearing);ctx.beginPath();ctx.moveTo(0,-14);ctx.lineTo(-6,3);ctx.lineTo(0,0);ctx.lineTo(6,3);ctx.closePath();ctx.fillStyle='#ffdc96';ctx.fill();ctx.resetTransform();ctx.scale(a.ratio,a.ratio)
    }
  }
  scope(camera,info){
    const c=this.ctx,p=this.api.pilot,w=innerWidth,h=innerHeight,x=w*.5,y=h*.57
    c.save()
    if(p.hit>0||p.warn>0){
      const g=c.createRadialGradient(x,y,h*.32,x,y,Math.max(w,h)*.62)
      g.addColorStop(0,'#ed601200');g.addColorStop(1,'rgba(220,52,14,'+Math.max(p.hit,p.warn*.52)+')')
      c.fillStyle=g;c.fillRect(0,0,w,h)
    }
    c.shadowColor='#06090b';c.shadowBlur=3;c.lineWidth=1.5
    const ring=(xx,yy,r,color)=>{c.strokeStyle=color;c.beginPath();c.arc(xx,yy,r,0,TAU);c.stroke()}
    ring(x,y,3,'#ffffffce');c.fillStyle='#ffffffb8'
    for(const side of [-1,1])c.fillRect(x+side*10,y,side*7,1)
    if(p.zone&&!p.op){
      const planet=p.field.planet,at=planet.position.clone().project(camera)
      if(at.z>=-1&&at.z<=1&&Math.abs(at.x)<.94&&Math.abs(at.y)<.51){
        const offset=clamp(h*1450/p.distance,10,Math.min(w*.08,h*.13))
        const side=x+at.x*x+offset+80>w?-1:1
        landingTag(c,x+at.x*x+side*offset,h*(1-at.y)*.5-offset*.5,planet.name,side,h<500?12:14)
      }
    }
    if(info.target){
      const goal=info.target.clone().project(camera),behind=goal.z>1
      let xx=goal.x*(behind?-1:1)*x,yy=-goal.y*(behind?-1:1)*h*.5
      const lim=Math.max(1,Math.abs(xx)/(w*.39),Math.abs(yy)/(h*.29))
      xx=x+xx/lim;yy=h*.5+yy/lim
      const col=p.op==='combat'?'#ff9c74':p.op==='land'?landingColor:'#9cedff'
      if(lim===1&&!behind)ring(xx,yy,p.op==='combat'?20:11,col)
      else{
        let ang=Math.atan2(yy-h*.5,xx-x)
        c.save();c.translate(xx,yy);c.rotate(ang);c.beginPath();c.moveTo(11,0);c.lineTo(-4,-6);c.lineTo(-4,6);c.closePath();c.fillStyle=col;c.fill();c.restore()
      }
      c.textAlign='center';c.font='600 12px Consolas,monospace';c.lineWidth=3;c.strokeStyle='#001020bb'
      const tag=p.op==='land'?p.field.planet.name+' · '+info.tag:info.tag
      const tx=clamp(xx,56,w-56)
      c.strokeText(tag,tx,yy-27);c.fillStyle=col;c.fillText(tag,tx,yy-27)
    }
    c.restore()
  }
}
