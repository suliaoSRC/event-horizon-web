// Touch front end for Godot Web. All commands go through the game's normal
// keyboard, wheel and mouse handlers. No alternate game state is maintained.
(() => {
  'use strict'
  const clamp=(x,min,max)=>Math.min(max,Math.max(min,x))
  const coarse=matchMedia('(pointer:coarse)').matches
  let active=coarse||(!matchMedia('(pointer:fine)').matches&&navigator.maxTouchPoints>0)
  window.flightTouchEnabled=active
  let current=null,screen='title',mode=''
  window.setFlightScene=(next,sub='')=>{
    if(next===screen&&sub===mode)return
    screen=next;mode=sub
    current?.scene()
  }
  window.toggleFlightTouch=(on=!active)=>{
    active=!!on
    window.flightTouchEnabled=active
    current?.scene()
  }
  window.bindFlightTouch=canvas=>{
    if(current?.canvas===canvas)return
    current?.dispose()
    current=mount(canvas)
  }

  // Left stick caption, buttons beside it, right thumb actions, map keys.
  // A held trigger doubles as a look surface; locking never requires a third finger.
  const pilot={
    flight:['油门 · 侧移','Shift:加力 Space:制动','J:引航 I:回波 L:着陆 Right:对准 T:交互 Left:开火','M:星图 Tab:航图'],
    combat:['油门 · 侧移','Shift:加力 Space:制动','T:换敌 Ctrl:导弹 V:干扰 Right:锁定 G:交互 Left:开火','Tab:战术 J:引航'],
    glide:['前进 · 平移','Shift:加力 Space:悬停','R:升高 F:降低 J:引航 Right:环视 L:落点 Enter:着陆','N:行星图 M:星图'],
    foot:['移动','Shift:冲刺 Space:跳跃','F:扫描 R:换弹 Z:上车 Right:瞄准 G:交互 Left:射击','N:行星图 Tab:地图'],
    deck:['移动','Shift:冲刺 Space:跳跃','Ctrl:蹲下 R:换弹 V:干扰 Right:瞄准 G:交互 Left:射击','Tab:舱图'],
    rover:['驾驶','Shift:加速 Space:刹车','V:座舱 J:领航 C:返舰 G:调查 Z:下车 Right:环视','N:行星图 T:地形'],
    turret:['','','V:防御 Right:瞄准 Left:开火',''],
    lens:['','','ZoomOut:拉远 ZoomIn:拉近 R:重搜 Right:跟随 E:呼叫 Left:收录','O:收镜'],
    photo:['移动','Shift:加速 Right:环绕','R:升高 F:降低 T:焦点 ZoomOut:拉远 ZoomIn:拉近 F12:拍照','H:面板'],
  }
  const prompts={
    cut:'Space:跳过',tour:'F4:跟拍 H:界面 Space:接管',choice:'1:选项一 2:选项二 Enter:确认',
    lost:'R:重试 Enter:继续',confirm:'Esc:取消 Enter:确认',deckmap:'Tab:关闭舱图',
    landing:'Space:留轨 P:落点 N:行星图 Y:截击 Enter:着陆',
    calls:'1:行动一 2:行动二 3:行动三 Enter:确认',
  }
  const shortcuts={
    title:'Up:上选 Down:下选 Enter:进入 Tab:切栏 M:星图 F7:漫游 F5:战役 F4:机库 F3:巡游 F8:原声 F10:设置 F1:指南 H:界面 V:舰船',
    flight:'O:绕飞 K:掠行 B:脱离 Y:行动 U:短波 G:参战 N:航标 X:滑行 R:上升 F:下降 Q:左滚 E:右滚 Ctrl:导弹 V:干扰 C:座舱 Alt:环视 F2:摄影 F5:战役 F3:巡游 F7:飞掠 F9:伴飞 H:仪表 Space:跳过 Enter:确认',
    combat:'1:掩护 2:突击 3:抢修 Z:僚机 Y:撤出 B:脱离 R:上升 F:下降 Q:左滚 E:右滚 X:滑行 C:座舱 Alt:导航 Space:跳过 Enter:确认',
    glide:'K:飞越 Home:回港 B:撤回 C:座舱 X:定速 V:灯光 Q:左转 E:右转 F2:摄影 F9:伴飞 H:界面',
    foot:'1:步枪 2:散射 3:线圈 4:电弧 X:收枪 V:脉冲 Ctrl:下降 O:观测 U:训练 Y:行动 T:委托 I:回收 J:转场 C:召回 B:撤回 P:地表图 M:星图 F2:摄影 H:仪表',
    deck:'V:干扰 G:操作 R:换弹 Ctrl:蹲下 H:仪表',
    rover:'X:定速 Q:电台 R:切歌 E:前灯 F:扫描 M:星图 H:仪表 F2:摄影 B:撤回',
    lens:'E:呼叫 R:重搜 H:仪表 F2:摄影 O:收镜',
    turret:'V:防御 B:撤回',
    photo:'Q:左倾 E:右倾 Backspace:复位 H:面板 L:景深 Z:画幅 G:网格 C:战机',
    landing:'P:选点 N:行星图 T:作战 Y:截击 Tab:航图 M:星图 Space:留轨 Enter:着陆',
    landingmap:'E:换点 0:主港 R:上次 F:信标 N:行星图 Y:截击 T:作战 Enter:确认',
    routes:'Q:近海 E:远岸 R:恒星系 Tab:航图 V:档案 F:途经点 X:清除 Home:复位 L:降落 Enter:启程',
    system:'W:上个 S:下个 A:主星 D:卫星 Q:前星系 E:后星系 R:行动 O:绕飞 L:着陆 Enter:前往',
    atlas:'1:地点一 2:地点二 3:地点三 4:地点四 5:地点五 Space:标记 Enter:前往',
    ports:'1:天体一 2:天体二 3:天体三 4:天体四 F:特写 J:近轨 M:星图 Enter:进场',
    planet:'I:目录 H:快捷 G:切换 Tab:轮看 T:地形 F:收藏 V:定位 O:物种 C:战机 R:上次 Home:主港 End:选点 Space:标记 J:领航 Enter:确认',
    plot:'E:信号 J:战机 P:全区 X:清除 Space:记录 Tab:返回',
    echo:'1:接应 2:护航 3:追坠 Q:监听 R:引航 Tab:回信 X:放弃 Enter:确认',
    shortwave:'1:伴飞 2:救援 3:截击 4:护航 Enter:接通',
    orders:'1:近心点 2:蝉蜕 3:回声 4:归航 R:重玩 F4:机库 Tab:记录 H:界面 Enter:出发',
    workshop:'1:海燕 2:玄隼 3:磐鲸 W:上选 S:下选 Enter:保存',
    tactical:'1:掩护 2:突击 3:抢修 Z:僚机 Shift:集火 Tab:返回',
    music:'Q:上首 E:下首 Space:暂停 0:切卷 Z:听点一 X:听点二 V:剧场 T:分层 R:循环 H:字幕',
    calls:'Q:降低 E:提高 1:行动一 2:行动二 3:行动三 Enter:确认',
  }
  const rotating=new Set(['planet','plot','landingmap','system','routes','tactical','contact_map'])
  const heldActions=new Set(['Left','Right','Ctrl','Space','Shift','G','T','B'])
  const rawKeys='1 2 3 4 5 6 7 8 9 0 Q W E R T Y U I O P A S D F G H J K L Z X C V B N M Shift Ctrl Alt Space Tab Enter Esc Up Down ArrowLeft ArrowRight Left:左键 Right:右键 ZoomOut:滚下 ZoomIn:滚上 Home End PageUp PageDown Backspace Minus:- Equal:+ BracketLeft:[ BracketRight:] F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12'
  const keys={
    Esc:['Escape','Escape'],Shift:['ShiftLeft','Shift'],Ctrl:['ControlLeft','Control'],Alt:['AltLeft','Alt'],
    Space:['Space',' '],Up:['ArrowUp','ArrowUp'],Down:['ArrowDown','ArrowDown'],Minus:['Minus','-'],
    Equal:['Equal','='],BracketLeft:['BracketLeft','['],BracketRight:['BracketRight',']']
  }
  const labels={Up:'↑',Down:'↓',ArrowLeft:'←',ArrowRight:'→',Space:'空格',Backspace:'退格',PageUp:'上页',PageDown:'下页'}
  function buttons(list=''){
    if(!list)return ''
    return list.split(' ').map(item=>{
      const [name,text]=item.split(':')
      return '<button type="button" data-key="'+name+'">'+(text||labels[name]||name)+'</button>'
    }).join('')
  }
  function mount(canvas){
    const root=document.createElement('div')
    root.id='eh-touch'
    root.innerHTML='<div class="et-field"></div><div class="et-aim" hidden><i></i></div>'+
      '<div class="et-nav"></div><div class="et-left"></div><div class="et-right"></div>'+
      '<div class="et-prompt"></div><div class="et-drawer" hidden></div><div class="et-message" role="status" hidden></div>'
    document.body.appendChild(root)
    const get=name=>root.querySelector('.et-'+name)
    const field=get('field'),guide=get('aim'),drawer=get('drawer')
    const fingers=new Map(),held=new Map(),timers=new Set()
    const controller=new AbortController()
    const listen=(el,event,fn)=>el.addEventListener(event,fn,{signal:controller.signal})
    let context='',profile,fold=false,owner=null,frame=0,previous=0,pinch=0
    const level=()=>innerWidth>innerHeight
    const canTilt=()=>context==='flight'||context==='combat'
    let gyro=false,authorizing=false,reading=null,base=null,lastSample=0,steady=0,tiltTimer,noticeTimer
    const rect=()=>canvas.getBoundingClientRect()
    const midpoint=()=>{const r=rect();return {x:r.left+r.width/2,y:r.top+r.height/2}}
    const mods=()=>({shiftKey:held.has('Shift'),ctrlKey:held.has('Ctrl'),altKey:held.has('Alt')})
    function mouseInfo(p){
      return {bubbles:true,cancelable:true,view:window,clientX:p.x,clientY:p.y,
        buttons:(held.has('Left')?1:0)|(held.has('Right')?2:0),...mods()}
    }
    function focus(){
      if(document.activeElement!==canvas)canvas.focus({preventScroll:true})
      // The transparent touch surface, not the canvas, is under the thumb.
      canvas.dispatchEvent(new MouseEvent('mouseover',mouseInfo(midpoint())))
    }
    function send(name,down,p){
      if(name==='Left'||name==='Right'){
        canvas.dispatchEvent(new MouseEvent(down?'mousedown':'mouseup',{...mouseInfo(p||midpoint()),button:name==='Left'?0:2}))
      }else if(name==='ZoomIn'||name==='ZoomOut'){
        if(down)canvas.dispatchEvent(new WheelEvent('wheel',{...mouseInfo(p||midpoint()),deltaY:name==='ZoomIn'?-100:100}))
      }else{
        const [code,key]=keys[name]||(/^[A-Z]$/.test(name)?['Key'+name,name.toLowerCase()]:/^\d$/.test(name)?['Digit'+name,name]:[name,name])
        canvas.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code,key,bubbles:true,cancelable:true,...mods()}))
      }
    }
    function move(p,dx,dy){
      // Godot 4.7 Web listens to window.pointermove and multiplies movement
      // by the canvas backing-store ratio. Preserve subpixel aim at high DPR.
      const event=new PointerEvent('pointermove',{...mouseInfo(p),pointerType:'mouse',movementX:dx,movementY:dy})
      if(event.movementX!==dx||event.movementY!==dy){
        Object.defineProperties(event,{movementX:{value:dx},movementY:{value:dy}})
      }
      canvas.dispatchEvent(event)
    }
    function turnBy(dx,dy){
      const r=rect()
      move(midpoint(),dx*r.width/Math.max(1,canvas.width),dy*r.height/Math.max(1,canvas.height))
    }
    function notice(text){
      const box=get('message')
      box.hidden=false;box.textContent=text
      clearTimeout(noticeTimer)
      noticeTimer=setTimeout(()=>box.hidden=true,2600)
    }
    function neutral(){
      base=null;reading=null;lastSample=0;steady=0
    }
    function sample(e){
      if(!level()||document.hidden||!Number.isFinite(e.beta)||!Number.isFinite(e.gamma))return
      const t=performance.now(),dt=clamp((t-lastSample)/1000,0,.065)
      // Screen-space gravity works with either landscape grip, including
      // devices that switch Euler branches around a vertical display.
      const toRad=Math.PI/180
      const b=e.beta*toRad,g=e.gamma*toRad,a=(window.screen.orientation?.angle??window.orientation??0)*toRad
      const x=-Math.sin(g)*Math.cos(b),y=Math.sin(b)
      const raw=[x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a),Math.cos(g)*Math.cos(b)]
      const distance=reading?Math.hypot(...raw.map((v,i)=>v-reading[i])):Infinity
      if(t-lastSample>325||distance>1.12||owner){
        neutral();reading=raw;lastSample=t
        return
      }
      lastSample=t
      const k=1-Math.exp(-dt*14)
      reading=raw.map((v,i)=>reading[i]+(v-reading[i])*k)
      if(!base){
        steady=distance<.046?steady+dt:0
        if(steady>=.65){
          base=reading;clearTimeout(tiltTimer)
          if(authorizing){authorizing=false;notice('体感已开启 · 轻倾手机转向')}
        }
        return
      }
      if(!active||!canTilt()||!drawer.hidden||held.has('Right')||held.has('Alt'))return
      const gain=angle=>Math.sign(angle)*clamp((Math.abs(angle)/toRad-4)/21,0,1)**1.4
      const yaw=gain(Math.asin(clamp(base[0],-1,1))-Math.asin(clamp(reading[0],-1,1)))
      const pitch=gain(Math.atan2(base[2]*reading[1]-base[1]*reading[2],base[1]*reading[1]+base[2]*reading[2]))
      if(yaw||pitch)turnBy(yaw*535*dt,-pitch*440*dt)
    }
    function stopTilt(){
      gyro=false;authorizing=false;clearTimeout(tiltTimer)
      window.removeEventListener('deviceorientation',sample)
      neutral()
    }
    async function toggleTilt(){
      if(gyro){stopTilt();render();notice('体感已关闭');return}
      const api=window.DeviceOrientationEvent
      if(!level()){notice('横握手机后开启体感，竖屏可直接触控');return}
      if(!window.isSecureContext||!api){notice('需要 HTTPS 和手机方向传感器，仍可触控');return}
      if(authorizing)return
      authorizing=true
      try{
        if(api.requestPermission&&await api.requestPermission()!=='granted')throw Error()
        if(!active||!authorizing)return
        gyro=true;neutral();render()
        notice('保持舒适的横握姿势约一秒')
        window.addEventListener('deviceorientation',sample)
        tiltTimer=setTimeout(()=>{
          if(!base){stopTilt();render();notice('未检测到稳定姿态，已保留触控')}
        },4200)
      }catch{stopTilt();notice('未取得体感权限，仍可使用触控')}
    }
    // A button and the joystick can own the same physical key.
    function press(f,name,down=true,p){
      let group=held.get(name)
      if(down){
        if(!group){group=new Set();held.set(name,group)}
        if(group.has(f))return
        group.add(f)
        if(group.size===1)send(name,true,p)
      }else if(group?.delete(f)&&!group.size){
        held.delete(name)
        send(name,false,p)
      }
    }
    function release(f){
      clearTimeout(f.timer)
      for(const name of [...held.keys()])press(f,name,false,f.cursor)
      if(f===owner){
        owner=null;guide.hidden=true;cancelAnimationFrame(frame);neutral()
      }
      if(f.stick)f.stick.style.transform=''
      f.button?.classList.remove('et-down')
    }
    function reset(){
      for(const f of fingers.values())release(f)
      fingers.clear()
      for(const timer of timers)clearTimeout(timer)
      timers.clear()
      for(const name of [...held.keys()]){held.delete(name);send(name,false)}
      root.querySelectorAll('.et-down').forEach(b=>b.classList.remove('et-down'))
      pinch=0;neutral()
    }
    function render(){
      const show=active&&!fold
      root.dataset.active=String(active)
      root.dataset.piloting=String(show&&['flight','combat'].includes(context))
      field.hidden=!active
      const nav=show?(profile?.[3]||'')+(screen==='title'&&context==='title'?' F1:指南':' Esc:'+(profile&&context!=='photo'&&context!=='lens'?'暂停':'返回')):''
      const zero=gyro&&canTilt()&&level()?'@cal:回正 ':''
      get('nav').innerHTML=show?buttons(zero+nav.trim()+' @more:键位 @fold:收起'):buttons(active?'@fold:展开':'@enable:触控')
      get('left').innerHTML=show&&profile?.[0]?'<div class="et-stick" aria-label="'+profile[0]+'"><i></i><span>'+profile[0]+'</span></div><div class="et-pair">'+buttons(profile[1])+'</div>':''
      get('right').innerHTML=show&&profile?buttons(profile[2]):''
      get('prompt').innerHTML=show?buttons(prompts[context]):''
      drawer.hidden=true
    }
    function panel(full){
      let actions=shortcuts[context]||(context==='contact_map'?shortcuts.tactical:'Up:上选 Down:下选 ArrowLeft:向左 ArrowRight:向右 Tab:切换 Enter:确认')
      if(canTilt()||['title','pause','options'].includes(context))actions=(gyro?'@gyro:关体感 ':'@gyro:开体感 ')+actions
      if(rotating.has(context)||context==='yard')actions+=' ZoomIn:放大 ZoomOut:缩小'
      const hint=rotating.has(context)?'轻点选择 · 滑动旋转或平移 · 双指缩放':
        profile?'左侧移动 · 空白处滑动转向 · 按住动作键可持续操作':'轻点原画面选择 · 滑动面板查看更多按键'
      drawer.innerHTML='<div class="et-tabs">'+buttons('@short:常用 @all:全键 @off:关触控 @close:关闭')+
        '</div><div class="et-list" data-full="'+full+'">'+buttons(full?rawKeys:actions)+'</div><div class="et-hint">'+hint+'</div>'
      drawer.hidden=false
      drawer.querySelector(full?'[data-key="@all"]':'[data-key="@short"]').classList.add('et-current')
    }
    function scene(){
      reset()
      if(!active)stopTilt()
      context=mode==='confirm'?'confirm':screen==='play'?(mode||'flight'):screen
      profile=pilot[context]
      render()
    }
    function system(name){
      if(name==='@gyro')toggleTilt()
      if(name==='@cal'){neutral();notice('正在回正 · 保持横握约一秒')}
      if(name==='@fold'){fold=!fold;reset();render()}
      if(name==='@enable'){fold=false;window.toggleFlightTouch(true)}
      if(name==='@off'){fold=false;window.toggleFlightTouch(false)}
      if(name==='@more'||name==='@close'){
        if(name==='@more'&&drawer.hidden)panel(false)
        else drawer.hidden=true
      }
      if(name==='@all'||name==='@short')panel(name==='@all')
    }
    function stick(f,x,y){
      const r=f.box,u=x-r.left-r.width/2,v=y-r.top-r.height/2
      const scale=Math.max(r.width*.34,Math.hypot(u,v))
      const axis=(name,value)=>press(f,name,value>(held.get(name)?.has(f) ? .20 : .34))
      axis('A',-u/scale);axis('D',u/scale);axis('W',-v/scale);axis('S',v/scale)
      f.stick.style.transform='translate('+(u*r.width*.31/scale)+'px,'+(v*r.width*.31/scale)+'px)'
    }
    function steer(time){
      if(!owner)return
      const dt=clamp((time-previous)*.001,0,.065)
      previous=time
      if(owner.dx||owner.dy)turnBy(owner.dx*dt*930,owner.dy*dt*805)
      frame=requestAnimationFrame(steer)
    }
    function look(f,x,y){
      if(owner&&owner!==f){f.x=x;f.y=y;return}
      const dx=x-f.x,dy=y-f.y,d=Math.hypot(dx,dy)
      const flying=['flight','combat','glide'].includes(context)
      if(!flying){
        if(f.key&&d<3)return
        const speed=1450/clamp(Math.min(innerWidth,innerHeight),315,800)
        turnBy(dx*speed,dy*speed)
        f.x=x;f.y=y
        return
      }
      const dead=f.key?10:5
      if(!owner&&d<=dead)return
      if(!owner){
        owner=f;previous=performance.now()
        guide.hidden=false
        frame=requestAnimationFrame(steer)
      }
      const radius=clamp(Math.min(innerWidth,innerHeight)*.135,40,72)
      const gain=clamp((d-dead)/(radius-dead),0,1)**(f.key?1.55:1.3)/Math.max(1,d)
      f.dx=dx*gain;f.dy=dy*gain
      if(d>radius){f.x=x-dx*radius/d;f.y=y-dy*radius/d}
      guide.style.cssText='width:'+2*radius+'px;height:'+2*radius+'px;transform:translate3d('+(f.x-radius)+'px,'+(f.y-radius)+'px,0)'
      guide.firstChild.style.transform='translate('+(x-f.x)+'px,'+(y-f.y)+'px)'
    }
    function mapGesture(){
      const pair=[...fingers.values()].filter(f=>f.map)
      if(pair.length!==2)return false
      for(const f of pair){
        f.paired=true
        if(f.drag)press(f,'Right',false,f.cursor)
        f.drag=false
      }
      const [a,b]=pair.map(f=>f.cursor)
      const span=Math.hypot(a.x-b.x,a.y-b.y)
      if(pinch>0&&Math.abs(span-pinch)>Math.max(10,pinch*.115)){
        send(span>pinch?'ZoomIn':'ZoomOut',true,{x:(a.x+b.x)/2,y:(a.y+b.y)/2})
        pinch=span
      }else if(!pinch)pinch=span
      return true
    }
    function start(e){
      if(e.button!==0||fingers.has(e.pointerId))return
      const el=e.target.closest('button,.et-stick,.et-field')
      if(!el)return
      e.stopPropagation()
      e.preventDefault()
      if(active)focus()
      const x=e.clientX,y=e.clientY,f={x,y,cursor:{x,y}}
      fingers.set(e.pointerId,f)
      el.setPointerCapture(e.pointerId)
      if(el.matches('button')){
        const name=el.dataset.key
        f.key=name;f.button=el;f.time=performance.now()
        el.classList.add('et-down')
        f.drawer=drawer.contains(el)
        if(name[0]==='@')return
        f.look=!!profile&&(name==='Left'||name==='Right')
        // Scrollable key lists must not fire on the first frame of a swipe.
        if(f.drawer){
          f.timer=setTimeout(()=>{f.sent=true;press(f,name)},180)
        }else press(f,name)
      }else if(el.matches('.et-stick')){
        if([...fingers.values()].some(p=>p.stick)){f.ignored=true;return}
        f.stick=el.firstChild;f.box=el.getBoundingClientRect()
        stick(f,x,y)
      }else if(profile){
        f.look=true
      }else{
        f.map=rotating.has(context)
        if(f.map&&mapGesture())return
        if([...fingers.values()].some(p=>p.direct)){f.ignored=true;return}
        if(!f.map){
          f.direct=true
          move(f.cursor,0,0)
          press(f,'Left',true,f.cursor)
        }
      }
    }
    function drag(e){
      // Avoid duplicate Godot pointer motion from real touch and synthesized mouse.
      e.stopPropagation()
      const f=fingers.get(e.pointerId)
      if(!f||f.ignored)return
      const x=e.clientX,y=e.clientY,dx=x-f.cursor.x,dy=y-f.cursor.y
      f.cursor={x,y}
      if(f.drawer&&Math.hypot(x-f.x,y-f.y)>9){
        clearTimeout(f.timer)
        if(f.sent)press(f,f.key,false)
        f.ignored=true
        return
      }
      if(f.stick)stick(f,x,y)
      else if(f.look)look(f,x,y)
      else if(f.direct)move(f.cursor,dx,dy)
      else if(f.map&&!mapGesture()&&!f.paired){
        if(!f.drag&&Math.hypot(x-f.x,y-f.y)>6){
          f.drag=true
          press(f,'Right',true,f)
          move(f.cursor,x-f.x,y-f.y)
        }else if(f.drag)move(f.cursor,dx,dy)
      }
    }
    function finish(e){
      const f=fingers.get(e.pointerId)
      if(!f)return
      fingers.delete(e.pointerId)
      if(f.map)pinch=0
      if(e.type==='pointerup'&&!f.ignored){
        if(f.map&&!f.drag&&!f.paired){
          move(f.cursor,0,0)
          press(f,'Left',true,f.cursor)
        }else if(f.key?.startsWith('@')){
          release(f)
          if(Math.hypot(e.clientX-f.x,e.clientY-f.y)<14)system(f.key)
          return
        }else if((f.drawer&&!f.sent)||(profile&&heldActions.has(f.key)&&performance.now()-f.time<55)){
          // Poll-based actions (e.g. brake and fire) need a simulation frame
          // even when a tap began and ended between two low-FPS frames.
          clearTimeout(f.timer)
          if(f.drawer&&!f.sent)press(f,f.key)
          const timer=setTimeout(()=>{timers.delete(timer);release(f)},64)
          timers.add(timer)
          return
        }
      }
      release(f)
    }
    listen(root,'pointerdown',start)
    listen(root,'pointermove',drag)
    for(const event of ['pointerup','pointercancel','lostpointercapture'])listen(root,event,finish)
    listen(root,'contextmenu',e=>e.preventDefault())
    listen(window,'blur',reset)
    listen(window,'pagehide',reset)
    listen(document,'visibilitychange',reset)
    listen(window,'orientationchange',reset)
    listen(matchMedia('(orientation: landscape)'),'change',()=>{reset();render()})
    listen(window,'resize',reset)
    scene()
    return {canvas,scene,dispose(){reset();stopTilt();clearTimeout(noticeTimer);controller.abort();root.remove()}}
  }
})()
