import * as T from './vendor/three.module.min.js';
import {binary} from './binary.js';

// White Isle, Pelagos. All coordinates, meshes, flight paths and player heights
// share a single metre grid. The web build keeps a small, walkable coast.
const v3=(x,y,z)=>new T.Vector3(x,y,z), up=v3(0,1,0);
const {sin,cos,abs,sqrt,hypot,PI}=Math;
const clamp=(a,lo=0,hi=1)=>Math.max(lo,Math.min(hi,a));
const ease=(a,b,v)=>{let f=clamp((v-a)/(b-a));return f*f*(3-2*f)};
const sun=v3(-.55,.419,-.78).normalize();
const padX=-13,padZ=20,padY=7.16;
const sites=[
  {name:'断开的渡桥',x:2,z:-24,r:14,y:6.3,top:14.7,
   text:'渡桥的校时灯还在闪。两端的时钟，恰好相差一趟星际航行。'},
  {name:'潮汐塔',x:41,z:-50,r:13,y:4.8,top:20.7,
   text:'塔台在退潮时收到一段孩子们的笑声。老航图上，浅海对岸曾有一座学校。'},
  {name:'合声晶簇',x:-47,z:-47,r:12,y:6.3,top:11.1,
   text:'风吹过晶簇，水面上方传来同一声长鸣。霞鳍正沿着昔日的航线归来。'}
];
function loadHull(buffer){
  const store={},d=new DataView(buffer);let off=0;
  while(off<buffer.byteLength){
    const name=String.fromCharCode(...new Uint8Array(buffer,off,16)).split('\0')[0];
    const nv=d.getUint32(off+16,true),ni=d.getUint32(off+20,true);
    const scale=new Float32Array(buffer,off+24,3);
    off+=36;
    let raw=new Int16Array(buffer,off,3*nv),pos=new Float32Array(raw.length);
    for(let j=0;j<pos.length;j++)pos[j]=raw[j]*scale[j%3]/32767;
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.BufferAttribute(pos,3));off+=6*nv;
    geo.setAttribute('normal',new T.BufferAttribute(new Int8Array(buffer,off,3*nv),3,true));off+=3*nv;
    geo.setAttribute('dye',new T.BufferAttribute(new Uint8Array(buffer,off,4*nv),4,true));off+=4*nv;
    off=(off+1)&~1;
    geo.setIndex(new T.BufferAttribute(new Uint16Array(buffer,off,ni),1));off=(off+2*ni+3)&~3;
    geo.computeBoundingSphere();
    store[name]=geo;
  }
  return store;
}
function relief(buffer){
  const n=new DataView(buffer).getUint32(0,true),start=4+4*n;
  const line=new Float32Array(buffer,4,n),h=new Int16Array(buffer,start,n*n);
  const attrs=new Uint8Array(buffer,start+2*n*n,n*n*2);
  const grain=new T.DataTexture(new Uint8Array(buffer,start+4*n*n),512,512,T.RGBAFormat);
  grain.generateMipmaps=true;grain.minFilter=T.LinearMipMapLinearFilter;
  grain.magFilter=T.LinearFilter;grain.wrapS=grain.wrapT=T.RepeatWrapping;grain.needsUpdate=true;
  const low=new Uint8Array(n*n),c=n>>1;
  for(let j=0;j<low.length;j++)low[j]=clamp(128+h[j]*.25,0,255);
  const shoal=new T.DataTexture(low,n,n,T.RedFormat);
  shoal.minFilter=shoal.magFilter=T.LinearFilter;shoal.needsUpdate=true;

  function height(x,z){
    // Interpolate the two triangles exactly the same way as the renderer.
    x=clamp(x,-94.99,94.99)+c;z=clamp(z,-94.99,94.99)+c;
    let i=z|0,j=x|0,k=i*n+j,u=x-j,w=z-i;
    return u+w<1?((1-u-w)*h[k]+u*h[k+1]+w*h[k+n])/64:
      ((u+w-1)*h[k+n+1]+(1-w)*h[k+1]+(1-u)*h[k+n])/64;
  }
  function shade(x,z,r){
    // Bake soft contact shadows into the grid before its first GPU upload.
    for(let j=Math.floor(z-r);j<=z+r;j++)for(let i=Math.floor(x-r);i<=x+r;i++){
      const a=clamp(1-((i-x)**2+(j-z)**2)/(r*r));
      attrs[((c+j)*n+c+i)*2]*=1.-a*.52;
    }
  }
  const pos=new Float32Array(n*n*3),norm=new Float32Array(n*n*3);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const k=i*n+j;
    const a=i>0?1:0,b=i<n-1?1:0,r=j<n-1?1:0,l=j>0?1:0;
    const dx=(h[k-l]-h[k+r])/(64*(line[j+r]-line[j-l]));
    const dz=(h[k-a*n]-h[k+b*n])/(64*(line[i+b]-line[i-a]));
    const s=1/sqrt(dx*dx+1+dz*dz);
    pos[k*3]=line[j];pos[k*3+1]=h[k]/64;pos[k*3+2]=line[i];
    norm[k*3]=dx*s;norm[k*3+1]=s;norm[k*3+2]=dz*s;
  }
  const attribs={position:new T.BufferAttribute(pos,3),normal:new T.BufferAttribute(norm,3),base:new T.BufferAttribute(attrs,2,true)};
  // Frustum-cull in tiles, retaining shared vertex buffers and seamless normals.
  const tiles=[];
  for(let row=0;row<n-1;row+=80)for(let col=0;col<n-1;col+=80){
    const geo=new T.BufferGeometry(),idx=new Uint32Array(80*80*6);
    for(const key in attribs)geo.setAttribute(key,attribs[key]);
    let lo=1e6,hi=-1e6,t=0;
    // Strides depend only on the respective axis to keep tile seams closed.
    const stride=i=>abs(i-c)>=98?2:1;
    for(let i=row;i<=row+80;i+=stride(i))for(let j=col;j<=col+80;j+=stride(j)){
      const k=i*n+j,y=h[k]/64;
      lo=Math.min(lo,y);hi=Math.max(hi,y);
      if(i===row+80||j===col+80)continue;
      const right=stride(j),down=stride(i)*n;
      idx[t++]=k;idx[t++]=k+down;idx[t++]=k+right;
      idx[t++]=k+right;idx[t++]=k+down;idx[t++]=k+down+right;
    }
    geo.setIndex(new T.BufferAttribute(idx.subarray(0,t),1));
    geo.boundingBox=new T.Box3(v3(line[col],lo,line[row]),v3(line[col+80],hi,line[row+80]));
    geo.boundingSphere=geo.boundingBox.getBoundingSphere(new T.Sphere());
    tiles.push(geo);
  }
  return {tiles,grain,shoal,height,shade};
}

const atmosphere=`
uniform sampler2D grain;
uniform float t;
uniform vec3 sun;
float sq(float f){return f*f;}
float sat(float n){return clamp(n,0.,1.);}
vec3 air(vec3 d){
  float l=max(dot(sun,d),0.);
  return mix(vec3(.53,.70,.77),vec3(1.,.83,.58),pow(l,5.3));
}
vec3 mist(vec3 c,vec3 p){
  vec3 q=p-cameraPosition;
  float l=length(q);
  float dep=1.-exp(-.0021*l);
  vec3 h=mix(vec3(.36,.585,.664),air(q/max(.1,l)),smoothstep(66.,850.,l));
  return mix(c,h,dep);
}
`;
const skyVert=`
varying vec3 direction;
void main(){
 vec4 d=inverse(projectionMatrix)*vec4(position.xy,1.,1.);
 direction=transpose(mat3(viewMatrix))*d.xyz;
 gl_Position=vec4(position.xy,1.,1.);
}
`;
const skyFrag=atmosphere+`
varying vec3 direction;
// The rings occupy an oblique plane. Depth relative to the first sphere
// intersection decides which parts of that plane cross the visible limb.
vec3 companion(vec3 c,vec3 d,vec3 o,float radius,float rings){
 vec3 ax=normalize(vec3(-.27,.95,-.137));
 float z=dot(d,o);
 if(z<.884)return c;
 vec3 v=d*z-o;
 float edge=length(v)/radius;
 float front=sqrt(max(0.,1.-edge*edge));
 vec3 n=normalize(v/radius-d*front);
 float light=dot(sun,n);
 float u=dot(n,ax);
 vec2 st=v.xy/radius;
 vec4 flecks=texture2D(grain,st*.37);
 float strip=u*.64+.14*flecks.r+.03*flecks.g;
 float winds=texture2D(grain,vec2(strip+.51,.4*st.x)).a;
 vec3 bands=mix(vec3(.34,.47,.59),vec3(.98,.857,.682),winds*.86+.19*sin(71.*strip));
 bands=mix(bands,vec3(.65,.71,.78)*(.7+.44*flecks.r+.26*flecks.a),1.-rings);
 vec3 moon=bands*(.21+.81*sqrt(max(0.,light)))+vec3(.054,.102,.15)
          +vec3(.27,.42,.54)*pow(1.-front,4.);
 vec3 haze=air(d);
 float cover=1.-smoothstep(.991,1.008,edge);
 c=mix(c,mix(moon,haze,.15),cover);
 float a=dot(d,ax);
 float range=dot(o,ax)/(abs(a)>.001?a:.001);
 float r=length(range*d-o)/radius;
 if(rings>.5&&range>0.&&r>1.15&&r<1.88&&(edge>1.||range<z-radius*front)){
   float dust=.54+.17*sin(58.*r)+.14*cos(176.*r);
   dust*=smoothstep(1.15,1.37,r)*(1.-smoothstep(1.67,1.88,r))*smoothstep(.003,.023,abs(r-1.627));
   vec3 ro=d*range-o;
   float shadow=step(0.,-dot(ro,sun))*(1.-smoothstep(.96,1.04,length(cross(ro,sun))/radius));
   c=mix(c,mix(vec3(.89,.784,.607),vec3(.19,.30,.37),shadow),dust);
 }
 return c;
}
void main(){
 vec3 d=normalize(direction);
 float u=sat(d.y);
 float sy=dot(d,sun),l=max(0.,sy);
 vec3 fog=air(d);
 vec3 sky=mix(fog,vec3(.062,.283,.424),sqrt(smoothstep(-.1,.81,u)));
 vec2 stellar=d.xz/(abs(d.y)+1.25);
 float dust=texture2D(grain,stellar*1.3).r;
 sky+=max(.0,dust-.45)*vec3(.04,.08,.12);
 sky=companion(sky,d,normalize(vec3(.60,.342,-1.)),.147,1.);
 sky=companion(sky,d,normalize(vec3(-.108,.257,-1.)),.038,0.);
 vec2 st=d.xz/(u+.054)*.055+vec2(.00043*t,0.);
 vec4 g=texture2D(grain,st);
 vec4 f=texture2D(grain,st*vec2(2.37,3.85)+g.rr*.018);
 float dens=.68*g.r+.17*f.g+.10*g.a+.05*f.r;
 float sheet=smoothstep(.47,.676,dens)*(.4+.56*smoothstep(.057,.21,u));
 vec3 cl=mix(vec3(1.,.947,.842),vec3(.439,.642,.692),smoothstep(.52,.88,dens))*(.75+.31*l);
 cl+=vec3(.4,.31,.156)*pow(l,14.);
 sky=mix(sky,cl,sheet);
 sky=mix(sky,fog,1.-smoothstep(-.012,.178,u));
 float r=length(sun-d);
 sky+=vec3(1.,.74,.38)*(.025/(.048+sq(r)*2.2)+.36*exp(-r*16.)+.67*(1.-smoothstep(.020,.024,r)));
 sky+=vec3(.43,.34,.23)*exp(-abs(d.y-sun.y)*209.)*exp(-r*6.);
 gl_FragColor=vec4(sky,1.);
}`;
const terrainVert=`
attribute vec2 base;
varying vec2 land;
varying vec3 wp,n;
void main(){
 land=base;wp=position;n=normal;
 gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
}`;
const terrainFrag=atmosphere+`
varying vec3 wp,n;
varying vec2 land;
uniform vec4 shadow;
void main(){
 vec3 eye=cameraPosition-wp;
 float dist=length(eye);
 vec3 v=eye/max(.1,dist),N=normalize(n);
 vec2 uv=wp.xz+wp.y*vec2(.32,.87);
 vec4 big=texture2D(grain,uv*.0101);
 vec4 small=texture2D(grain,uv*.24);
 vec4 mid=texture2D(grain,uv*.0497+big.aa*.021);
 float slope=N.y;
 vec3 rock=mix(vec3(.14,.17,.21),vec3(.38,.359,.326),big.a+mid.g*.3);
 rock*=.68+.44*mid.a+.09*sin(wp.y*5.4+mid.a*7.8)*(1.-smoothstep(30.,88.,dist));
 float meadow=smoothstep(1.37,3.1,wp.y+big.r*1.2-.5)*smoothstep(.637,.93,slope);
 meadow*=smoothstep(.18,.495,.7*big.g+.23*mid.a+.10*small.b-.38*land.y);
 vec3 grass=mix(vec3(.096,.252,.232),vec3(.683,.561,.262),smoothstep(.19,.79,big.r+.21*mid.a-.08));
 vec3 sand=mix(vec3(.574,.492,.322),vec3(.91,.786,.566),mid.a);
 vec3 col=mix(sand,grass,meadow);
 vec3 crags=vec3(.182,.198,.215)+vec3(.29,.26,.224)*(.59*big.a+.41*mid.r);
 rock=mix(rock,crags*(.76+.46*mid.g),smoothstep(86.,245.,dist));
 float flats=smoothstep(.60,.858,slope+.16*(mid.a-.5));
 col=mix(rock,col,flats*(1.-smoothstep(19.,43.,wp.y)));
 float snow=smoothstep(74.,134.,wp.y+35.*big.r+14.*mid.g)*smoothstep(.42,.94,slope+.26*mid.a);
 col=mix(col,vec3(.749,.855,.932),snow);
 float wet=1.-smoothstep(.1,.76,wp.y+mid.a*.23);
 col*=1.-.33*wet;
 vec3 detail=(vec3(small.r,0.,small.a)-vec3(.5,0.,.5))*.71;
 N=normalize(N+detail+.25*(vec3(mid.g,0.,mid.a)-vec3(.5,0.,.5)));
 float diff=max(0.,dot(N,sun));
 float spec=pow(max(0.,dot(normalize(v+sun),N)),23.)*(.06+.32*wet);
 vec3 light=vec3(.39,.561,.648)+vec3(1.07,.78,.45)*diff;
 vec2 q=(wp.xz-shadow.xy)/vec2(10.5,9.6);
 float under=1.-shadow.w*.48*(1.-smoothstep(.17,1.,dot(q,q)));
 col=under*land.x*col*light*(.67+mid.g*.4+small.b*.38+small.r*.12)+spec;
 gl_FragColor=vec4(mist(col,wp),1.);
}`;
const seaVert=`
varying vec3 wp;
void main(){wp=position;gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}`;
const seaFrag=atmosphere+`
uniform sampler2D shoal;
varying vec3 wp;
void main(){
 vec3 v=normalize(cameraPosition-wp);
 float dist=length(cameraPosition-wp);
 vec2 uv=wp.xz;
 vec4 f=texture2D(grain,uv*.023+vec2(.015,.003)*t);
 vec4 g=texture2D(grain,uv*vec2(.066,.131)+vec2(-.006,.016)*t);
 vec3 n=normalize(vec3(.145*(f.a-.5)+.23*(g.g-.5),1.,.20*(f.r-.5)+.27*(g.a-.5)));
 vec3 r=reflect(-v,n);
 float spec=pow(max(0.,dot(normalize(v+sun),n)),150.);
 // Invert the coast grid's geometric spacing outside the inner 190 metres.
 vec2 d=abs(uv);
 vec2 grid=min(d,vec2(95.))+log(1.+.094*max(d-95.,0.))/log(1.094);
 float dry=texture2D(shoal,sign(uv)*grid/321.+.5).r;
 float depth=(.502-dry)*16.;
 vec3 mine=mix(vec3(.12,.664,.63),vec3(.028,.206,.316),smoothstep(.25,5.,depth+f.a));
 float fres=.14+.86*pow(1.-max(0.,dot(n,v)),4.);
 vec3 col=mix(mine,mix(.91*air(r),vec3(.08,.32,.51),sat(r.y)),fres);
 float foam=(1.-smoothstep(.06,1.6,depth))*smoothstep(.21,.684,f.g*.53+g.b*.41+.18*cos(8.*depth-t*1.8));
 col=mix(col,vec3(.87,.961,.944),foam);
 col+=spec*vec3(1.73,1.25,.63)+sq(g.b)*.047;
 gl_FragColor=vec4(mist(col,wp),1.);
}`;

const thingVert=`
attribute vec4 dye;
uniform float t;
uniform float wing;
varying vec4 paint;
varying vec3 wp,n;
void main(){
 vec3 p=position,N=normal;
 paint=dye;
 #ifdef USE_INSTANCING
   mat3 im=mat3(instanceMatrix);
   #ifdef VERDURE
     p.x+=.071*max(0.,p.y)*sin(t*2.6+instanceMatrix[3].x*.35+instanceMatrix[3].z*.43);
     paint.w=0.;
   #endif
   p=(instanceMatrix*vec4(p,1.)).xyz;
   N=normalize(im*(N/vec3(dot(im[0],im[0]),dot(im[1],im[1]),dot(im[2],im[2]))));
 #endif
 #ifdef SAIL
    float outer=max(0.,abs(p.x)-.47)/5.86;
    float wave=t*1.96+wing;
    float theta=(.34*sin(wave-outer*1.27-p.z*.429)+.07*outer)*sign(p.x);
    theta*=smoothstep(.54,1.1,abs(p.x))*(1.-smoothstep(1.49,2.58,p.z));
    mat2 rot=mat2(cos(theta),sin(theta),-sin(theta),cos(theta));
    vec2 h=vec2(.45*sign(p.x),0.);
    p.xy=h+rot*(p.xy-h);N.xy=rot*N.xy;
    float tail=smoothstep(.77,5.23,p.z);
    p.x+=tail*sin(.73*wave-p.z*.84)*.72;p.y+=tail*cos(wave-p.z*1.511)*.32;
 #endif
 wp=(modelMatrix*vec4(p,1.)).xyz;
 n=mat3(modelMatrix)*N;
 gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
}`;
const thingFrag=atmosphere+`
varying vec4 paint;
varying vec3 wp,n;
void main(){
 vec3 v=normalize(cameraPosition-wp);
 vec3 N=normalize(n);
 float diff=max(0.,dot(N,sun));
 float edge=pow(1.-sat(dot(v,N)),3.);
 vec4 detail=texture2D(grain,wp.xz*.22+wp.y*.18);
 float shine=pow(max(0.,dot(normalize(v+sun),N)),24.);
 vec3 tone=paint.rgb;
 vec3 color;
 #ifdef STONE
   tone=mix(vec3(.16,.196,.207),vec3(.431,.4,.38),tone.r*.61+detail.g*.42);
   color=tone*(.49+.63*diff)*(.66+.71*detail.a);
 #elif defined(VERDURE)
   float translucence=max(-dot(N,sun),0.);
   tone=mix(vec3(.26,.19,.35)+vec3(.33,.37,.18)*tone.g,tone,.53);
   color=tone*vec3(.818,.904,.795)*(.49+.68*diff+.35*translucence)+.08*edge;
 #elif defined(BLADES)
   color=tone*vec3(1.08,1.016,.849)*(.63+.46*abs(dot(N,sun))+.12*edge);
 #elif defined(SAIL)
   tone*=vec3(.768,1.,.966);
   color=tone*(.49+.58*diff)+edge*vec3(.32,.75,.906)+tone*pow(paint.a,5.)*1.2+.24*shine;
 #elif defined(CRYSTAL)
   // Refracted cloud detail breaks up the broad crystal facets.
   vec3 ray=refract(-v,N,.674);
   vec2 uv=(wp.xz+wp.y*vec2(.26,.41)+ray.xz*.55)*.13;
   vec4 frost=texture2D(grain,uv+.021*detail.rr);
   float band=1.-smoothstep(.015,.046,abs(frost.a-.58));
   float light=.58+.19*cos(wp.y*1.358-t*1.8+frost.r*.81);
   vec3 tint=mix(vec3(.026,.22,.29),tone,light);
   color=tint*(.53+.43*diff+.65*frost.r)+vec3(.04,.5,.64)*edge+.41*shine;
   color+=vec3(.162,.754,.91)*(.12*band+.21*frost.a*light+1.4*max(0.,tone.g-.57));
 #else
   vec3 light=vec3(.392,.543,.635)+vec3(1.15,.89,.67)*diff;
   float on=smoothstep(.63,.88,paint.a);
   color=tone*light*(.71+detail.b*.27+detail.g*.30)+vec3(.24,.42,.52)*edge+shine*vec3(.46,.40,.27);
   color+=tone*on*(1.3+.18*cos(t*3.));
 #endif
 gl_FragColor=vec4(mist(color,wp),1.);
}`;

function luminous(scene){
  const size=64,pixels=new Uint8Array(size*size*4);
  for(let i=0;i<size;i++)for(let j=0;j<size;j++){
    const r=hypot(i-31.5,j-31.5)/31.5;
    let o=(i*size+j)*4;
    pixels[o]=pixels[o+1]=pixels[o+2]=255;
    pixels[o+3]=255*clamp((1-r)*.22+Math.exp(-r*r*18)*.56+Math.exp(-r*r*420));
  }
  const map=new T.DataTexture(pixels,size,size);
  map.minFilter=map.magFilter=T.LinearFilter;map.needsUpdate=true;
  return function(x,y,z,col,d){
    let s=new T.Sprite(new T.SpriteMaterial({color:col,map,blending:T.AdditiveBlending,depthWrite:false,transparent:true}));
    s.scale.set(d,d,1);s.position.set(x,y,z);scene.add(s);return s;
  };
}

function details(scene,geo,terrain,mat){
  const light=luminous(scene), objects=[];
  function add(g,material,x,y,z,s=1){
    let m=new T.Mesh(geo[g],material);m.position.set(x,y,z);m.scale.setScalar(s);scene.add(m);return m;
  }
  const metal=mat(),green=mat('VERDURE',true),crystal=mat('CRYSTAL',true),rock=mat('STONE');
  const rotor=add('survey02_top',metal,41,24.96,-50,.9);
  add('survey00',metal,2,6.3,-24);
  add('survey02',metal,41,4.8,-50,.9);
  add('survey03',crystal,-47,6.3,-47);
  // The two clock lamps pulse out of phase. Synchronizing them reveals
  // the next piece of the log, while the other sites remain independently usable.
  const glows=[light(-.12,25.42,-23.1,0xa3fff8,6),light(9.93,22.91,-23.1,0x82fbd7,6),
      light(41,28.32,-50,0xff7740,6),light(-47,14.41,-45.5,0x4df5fa,8)];
  // Collisions use the physical footprint, not a single disc around a portal.
  for(let sg of [-1,1]){
    for(let i=0;i<4;i++)objects.push([2+sg*(6.36+i*1.84),-24,1.67]);
  }
  objects.push([41,-50,2.92],[-47,-47,4.93]);
  const matrix=new T.Object3D();
  let seed=490566;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  function instances(key,material,poses,split=false){
    if(!poses.length)return;
    if(split){
      const zones=[[],[],[],[]];
      for(const p of poses)zones[(p[0]>0?1:0)+(p[2]>0?2:0)].push(p);
      for(const zone of zones)instances(key,material,zone);
      return;
    }
    const m=new T.InstancedMesh(geo[key],material,poses.length);
    poses.forEach(([x,y,z,c,sy,tilt],i)=>{
      matrix.position.set(x,y,z);matrix.scale.set(c,sy,c);
      matrix.rotation.set((rand()-.5)*tilt,rand()*6.28,(rand()-.5)*tilt);
      matrix.updateMatrix();m.setMatrixAt(i,matrix.matrix);
    });
    m.computeBoundingSphere();scene.add(m);
  }
  function valid(x,z,s=0){
    return hypot(x-padX,z-padZ)>13.+s && (abs(z+24)>5+s||abs(x-2)>15+s) &&
      hypot(x-41,z+50)>7+s && hypot(x+47,z+47)>7+s;
  }
  const stones=[[],[],[]],plants=[[],[]],tufts=[],pebbles=[];
  geo.pebble=new T.IcosahedronGeometry(1,0);
  geo.pebble.setAttribute('dye',new T.BufferAttribute(
    new Uint8Array(geo.pebble.attributes.position.count*4).fill(154),4,true));
  function clearing(x,z){
    return Math.min(abs(x-.8+z*.065)-2.34,
        abs(z+24+abs(x-2)*.61)-3.38,abs(z+49)-3.14,
        abs(z+14+abs(x-1)*.83)-2.);
  }
  for(let i=0;i<301;i++){
    const x=rand()*178.-89.,z=rand()*177.-88.;
    const y=terrain.height(x,z);
    let r=.32+Math.pow(rand(),3)*2.6;
    if(y< -1.1||!valid(x,z,r)||clearing(x,z)<r)continue;
    let index=Math.floor(rand()*3);
    const hy=index===2?r*.42:r;
    stones[index].push([x,y-hy*.39,z,r,r,.7]);
    if(hy>.72)objects.push([x,z,r*.9]);
    terrain.shade(x+.23*r,z+.32*r,r*1.55);
    for(let j=0;j<3;j++){
      const a=x+(rand()-.5)*r*4,b=z+(rand()-.5)*r*4;
      const scale=r*(.064+.137*rand());
      pebbles.push([a,terrain.height(a,b)-.028,b,scale,scale*.73,1.3]);
    }
  }
  stones.forEach((q,i)=>instances('basalt'+i,rock,q,true));
  for(let i=0;i<54;i++){
    let x=rand()*139-69,z=rand()*138-69,h=terrain.height(x,z);
    if(h<2.2||!valid(x,z,2.3)||clearing(x,z)<5.||abs(x)<17)continue;
    let index=rand()>.5?0:1;
    for(let j=0;j<2;j++){
      const a=x+j*(rand()+.2)*2.,b=z+j*(rand()+.2)*1.94;
      let scale=.56+.56*rand()-j*.31;
      plants[index].push([a,terrain.height(a,b),b,scale,scale,.22]);
      objects.push([a,b,scale*2.22+.27]);
      terrain.shade(a+scale,b+scale,scale*3.76);
    }
  }
  plants.forEach((q,i)=>instances('flora'+i,green,q,true));
  for(let j=0;j<246;j++){
    const x=rand()*140.-70.,z=rand()*134.-67.,h=terrain.height(x,z);
    if(h<2.35||!valid(x,z,.1)||clearing(x,z)<.42)continue;
    const c=.38+.48*rand();
    tufts.push([x,h-.034,z,c,c,.23]);
  }
  instances('tuft0',green,tufts);
  for(let j=0;j<690;j++){
    const x=rand()*93.-46.,z=rand()*74.-53.,h=terrain.height(x,z);
    if(h<.3)continue;
    const s=.02+rand()*.116;
    pebbles.push([x,h-.009,z,s,s*.58,.54]);
  }
  instances('pebble',rock,pebbles);
  // Clumps of blades in the foreground use a single batched mesh.
  let blade=[],norm=[],paint=[];
  for(let j=0;j<2400;j++){
    const a=(rand()-.5)*115,b=(rand()-.57)*94;
    if(terrain.height(a,b)<1.8||!valid(a,b)||clearing(a,b)<rand()*1.75)continue;
    let c=rand();
    for(let k=0;k<9;k++){
      const x=a+(rand()-.5)*1.31,z=b+(rand()-.5)*1.38;
      let y=terrain.height(x,z)-.028;
      const d=.022+.068*rand(),theta=6.28*rand(),h=.13+rand()*.42,xx=cos(theta),zz=sin(theta);
      blade.push(x+xx*d,y,z+zz*d,x-xx*d,y,z-zz*d,x-zz*h*.52,y+h,z+xx*h*.52);
      norm.push(-zz,.35,xx,-zz,.35,xx,-zz,.71,xx);
      let base=.13+.19*c;
      paint.push(base,.21,.16,0,base,.22,.15,0,.45+.39*c,.64,.32,1);
    }
  }
  let blades=new T.BufferGeometry();
  blades.setAttribute('position',new T.Float32BufferAttribute(blade,3));
  blades.setAttribute('normal',new T.Float32BufferAttribute(norm,3));
  blades.setAttribute('dye',new T.Float32BufferAttribute(paint,4));
  scene.add(new T.Mesh(blades,mat('BLADES',true)));
  const flock=[];
  for(let j=0;j<3;j++){
    let m=add('fauna_sail',mat('SAIL',true,j*2.4),0,35,0,1.08-j*.18);
    flock.push(m);
  }
  const motes=new T.BufferGeometry(),stars=[];
  for(let j=0;j<350;j++){
    let r=12+rand()*80,a=rand()*PI*2;
    stars.push(cos(a)*r,3+rand()*14,sin(a)*r);
  }
  motes.setAttribute('position',new T.Float32BufferAttribute(stars,3));
  const shimmer=new T.Points(motes,new T.PointsMaterial({color:0xffdf90,size:.083,opacity:.46,transparent:true,depthWrite:false,blending:T.AdditiveBlending}));
  scene.add(shimmer);
  const pulse=new T.Mesh(new T.RingGeometry(.94,1,96),new T.MeshBasicMaterial({
    color:0x56ffd9,side:T.DoubleSide,transparent:true,depthWrite:false,blending:T.AdditiveBlending}));
  pulse.rotation.x=-Math.PI*.5;scene.add(pulse);
  let scanned=null,scanTime=0;
  return {objects,reset(){scanned=null;pulse.visible=false},trigger(site,t){
    scanned=site;scanTime=t;pulse.position.set(site.x,site.y+1.,site.z);
  },tick(t,mask){
    rotor.rotation.y=t*.77;
    for(let i=0;i<glows.length;i++){
      const glow=glows[i];
      glow.material.opacity=.33+.64*ease(-.2,.91,cos(t*2.94+((mask&1)===0?i*2.:0)));
    }
    const elapsed=t-scanTime;
    pulse.visible=scanned!=null&&elapsed>=0&&elapsed<1.55;
    if(pulse.visible){
      pulse.scale.setScalar(1.+elapsed*14.);
      pulse.position.y=scanned.y+elapsed*8.+.23;
      pulse.material.opacity=.82*(1.-elapsed/1.55);
    }
    shimmer.rotation.y=t*.018;
    shimmer.position.y=sin(t*.65)*.45;
    for(let i=0;i<flock.length;i++){
      let m=flock[i],a=t*.119-i*.31-.81,rx=76.-4*i,rz=35+6*i;
      const reply=scanned&&elapsed<13?sin(elapsed*.242)*7.:0.;
      m.position.set(rx*sin(a),18.6+i*2.7+sin(4*a)*4.1+reply,-28-rz*cos(a));
      const dx=rx*cos(a),dz=rz*sin(a);
      m.rotation.set(.18*cos(4*a),Math.atan2(-dx,-dz),-.26+.12*sin(a),'YXZ');
    }
  }};
}

export async function createIsland(scene,camera,ship){
  const raw=await Promise.all([
    new URL('./assets/land-yard.bin',import.meta.url),
    new URL('./assets/land-coast.bin',import.meta.url)
  ].map(path=>binary(path,'白屿地表')));
  const geo=loadHull(raw[0]),terrain=relief(raw[1]),h=terrain.height;
  const uniforms={
    t:{value:0},sun:{value:sun},grain:{value:terrain.grain},shoal:{value:terrain.shoal},
    shadow:{value:new T.Vector4(padX,padZ,0,1)}
  };
  const env=new T.HemisphereLight(0xd4f1ff,0xb5a58e,1.66);
  const key=new T.DirectionalLight(0xffdeb2,2.34);
  key.position.copy(sun).multiplyScalar(500);
  scene.add(env,key);
  let sky=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
    uniforms,vertexShader:skyVert,fragmentShader:skyFrag,depthWrite:false
  }));
  sky.frustumCulled=false;sky.renderOrder=4;scene.add(sky);
  const groundMat=new T.ShaderMaterial({uniforms,vertexShader:terrainVert,fragmentShader:terrainFrag});
  for(const tile of terrain.tiles)scene.add(new T.Mesh(tile,groundMat));
  const waterGeo=new T.PlaneGeometry(12000,12000).rotateX(-PI*.5).translate(0,.045,0);
  const water=new T.Mesh(waterGeo,new T.ShaderMaterial({
    uniforms,vertexShader:seaVert,fragmentShader:seaFrag
  }));
  water.renderOrder=2;scene.add(water);
  function mat(mode='',two=false,wing=0){
    return new T.ShaderMaterial({
      uniforms:{...uniforms,wing:{value:wing}},
      vertexShader:thingVert,fragmentShader:thingFrag,side:two?T.DoubleSide:T.FrontSide,
      defines:mode?{[mode]:1}:{}
    });
  }
  const siteScene=details(scene,geo,terrain,mat);
  const landing=v3(padX,padY+2.62,padZ),startPoint=v3(-1,0,9);
  startPoint.y=h(startPoint.x,startPoint.z)+1.79;
  const position=startPoint.clone();
  // Reuse the caller's cloned fighter, with a separate transform for its
  // moving platform so the local ship materials, rotation and scale survive.
  const craft=new T.Group();craft.add(ship);scene.add(craft);
  const engine=luminous(craft),jets=[];
  for(let side of [-1,1]){
    jets.push(engine(side*3.,.24,8.42,0x92dfff,8.));
    jets.push(engine(side*4.6,-1.62,2.34,0xffc488,5.2));
  }
  const lastView=new T.Quaternion(),targetView=new T.Quaternion();
  const view=v3(),look=v3(),delta=v3(),velocity=v3(),tail=v3();
  const state={phase:'done',prompt:'',hint:'',log:'',mask:0,count:0,bearing:null,fade:1};
  let elapsed=0,clock=0,yaw=0,pitch=0,walk=0,within=-1,log=0;
  function resetPhase(phase){
    state.phase=phase;elapsed=0;within=-1;log=0;
    state.prompt='';state.hint='';state.bearing=null;state.log='';
  }
  function count(){
    const k=state.mask;state.count=(k&1)+((k>>1)&1)+((k>>2)&1);
  }
  function zoom(fov){
    fov+=ease(.96,.44,camera.aspect)*17;
    if(abs(camera.fov-fov)>.002){camera.fov=fov;camera.updateProjectionMatrix()}
  }
  function arriving(){
    const u=clamp(elapsed/6.85),a=1-u,exit=ease(6.87,9.02,elapsed);
    const s=1-Math.pow(1-u,2.19),w=.5-.5*cos(PI*s);
    craft.position.set(padX+89*a*a-7*sin(u*PI),landing.y+164*a*a*a+4*a*a,padZ+356*(1-s));
    craft.rotation.set(.23-.66*a+.069*sin(u*6.),.216*a-.05*sin(s*PI),.27*sin(PI*w),'YXZ');
    craft.rotation.x*=1.-ease(.54,1.,u);
    let bank=ease(4.2,7.1,elapsed);
    camera.position.copy(craft.position).add(delta.set(9.-17.*sin(u*PI)+14.*bank,7.5+6.*a,22.+12.*a));
    camera.position.lerp(position,exit);
    look.copy(craft.position);
    look.z-=28.*a+5.;look.y+=1.2+10.7*w*a;
    look.lerp(view.set(2,13.,-24),exit);
    camera.lookAt(look);
    zoom(59.+8.*exit+6.*a);
    state.fade=1.-ease(0.,.83,elapsed);
    state.hint=elapsed<4.?'进入白屿低空':'白屿  ·  日照侧';
    if(exit>=1.){
      yaw=Math.atan2(2-position.x,position.z+24);
      pitch=Math.atan2(13.-position.y,hypot(2-position.x,position.z+24));
      resetPhase('walk');guide();
    }
    return .92*(1.-ease(3.2,6.81,elapsed));
  }
  function guide(){
    state.prompt='';state.bearing=null;within=-1;
    let closest=Infinity,next=0;
    for(let j=0;j<sites.length;j++){
      if(state.mask&(1<<j))continue;
      let spot=sites[j],d=hypot(spot.x-position.x,spot.z-position.z);
      if(d<closest){closest=d;next=j}
    }
    if(!isFinite(closest)){state.hint='三处记录已收齐  ·  可随时返航';return}
    const q=sites[next],a=Math.atan2(q.x-position.x,position.z-q.z)-yaw;
    state.bearing=Math.atan2(sin(a),cos(a));
    const near=closest<=q.r,right=state.bearing>0;
    let dir=abs(state.bearing)<.37?'前方':abs(state.bearing)>2.62?'身后':right?'右侧':'左侧';
    state.hint=(near?'已抵达':dir)+'  '+q.name+'  '+Math.round(closest)+' m';
    if(near){within=next;state.prompt='扫描'+['渡桥','塔台','晶簇'][next]}
  }
  function step(dt,input){
    zoom(67.);
    yaw+=input.yaw||0;
    pitch=clamp(pitch+(input.pitch||0),-1.34,1.32);
    const x=input.x||0,z=input.z||0,l=Math.max(1,hypot(x,z));
    const speed=6.35*clamp((position.y-1.5)/2.2,.44,1.);
    velocity.lerp(delta.set((z*sin(yaw)+x*cos(yaw))*speed/l,0,(x*sin(yaw)-z*cos(yaw))*speed/l),1.-Math.exp(-14.*dt));
    view.copy(position).addScaledVector(velocity,dt);
    function keepOut(x,z,r){
      const a=view.x-x,b=view.z-z,d=hypot(a,b);
      if(d<r&&d>.0001){view.x=x+r*a/d;view.z=z+r*b/d}
    }
    keepOut(padX,padZ,9.58);
    for(const o of siteScene.objects)keepOut(o[0],o[1],o[2]);
    const edge=94.2;
    let tx=clamp(view.x,-edge,edge),tz=clamp(view.z,-edge,edge);
    const waterLine=-.64;
    if(h(tx,tz)<waterLine){
      // Slide along the beach and always allow turning back towards dry land.
      const dx=h(tx+.35,tz)-h(tx-.35,tz),dz=h(tx,tz+.35)-h(tx,tz-.35);
      let k=clamp(-((tx-position.x)*dx+(tz-position.z)*dz)/(dx*dx+dz*dz+.000001),0.,4.);
      tx+=k*dx;tz+=k*dz;
      if(h(tx,tz)<waterLine){tx=position.x;tz=position.z}
    }
    const dist=hypot(tx-position.x,tz-position.z);
    walk+=dist*2.66;
    position.x=tx;position.z=tz;
    const arch=ease(2.46,.52,abs(tz+24))*ease(5.5,3.,abs(tx-2));
    const y=h(tx,tz)+1.79+arch*(.86+.05*(tx-2)**2);
    position.y=Math.max(y-.27,position.y+(y-position.y)*(1.-Math.exp(-22.*dt)));
    const pace=clamp(dist/Math.max(.01,dt*5.9));
    camera.position.copy(position);
    camera.position.y+=pace*.044*sin(walk);
    camera.rotation.set(pitch,-yaw,.008*cos(walk*.5)*pace,'YXZ');
    guide();
    if((log-=dt)<=0)state.log='';
    return 0;
  }
  function leaving(){
    const u=clamp(elapsed/6.3),k=ease(0.,.48,u),r=ease(.29,1.,u);
    const overhead=ease(.02,.34,u)*35.4;
    craft.position.set(padX+13.*k-67.*r,landing.y+overhead+144.*r,padZ-31.*k-304.*r);
    craft.rotation.set(.16+.32*r,.39*r,-.32*sin(PI*r),'YXZ');
    craft.rotation.x*=ease(.0,.21,u);
    // The take-off camera rises clear of the player before it tracks the ship.
    // A brief eyelid fade masks the cut if departing far from the landing pad.
    let handoff=ease(.08,.28,u);
    tail.set(-12.,9.+r*6.,25.+7.*r).applyQuaternion(craft.quaternion);
    view.copy(craft.position).add(tail);
    camera.position.lerpVectors(position,view,handoff);
    camera.position.y+=sin(handoff*PI)*9.7;
    look.copy(craft.position).add(delta.set(0,0,-6));
    camera.lookAt(look);
    targetView.copy(camera.quaternion);
    camera.quaternion.slerpQuaternions(lastView,targetView,ease(.0,.29,u));
    zoom(67.-6.*r);
    state.hint='上升至近地轨道';
    state.fade=Math.max(ease(.82,1.,u),.96*ease(0.,.084,u)*(1.-ease(.26,.41,u)));
    if(u===1.)resetPhase('done');
    return ease(0.,.21,u);
  }
  function update(dt,input={}){
    if(state.phase==='done')return state;
    dt=clamp(dt,0,.10);elapsed+=dt;clock+=dt;
    uniforms.t.value=clock;siteScene.tick(clock,state.mask);
    const power=state.phase==='landing'?arriving():state.phase==='walk'?step(dt,input):leaving();
    const strength=1.-ease(landing.y,landing.y+18.,craft.position.y);
    uniforms.shadow.value.set(craft.position.x,craft.position.z,0.,strength);
    for(const jet of jets)jet.material.opacity=power*(.8+.19*sin(clock*47.));
    return state;
  }
  return {
    update,
    start(savedMask=0){
      state.mask=savedMask&7;count();
      camera.near=.095;camera.far=9600.;camera.up.copy(up);camera.updateProjectionMatrix();
      siteScene.reset();resetPhase('landing');position.copy(startPoint);
      velocity.set(0,0,0);walk=0;clock=0;
      update(0);
    },
    act(){
      if(state.phase!=='walk'||within<0)return '';
      let q=sites[within];
      state.mask|=1<<within;count();
      siteScene.trigger(q,clock);
      log=6.5;state.log=q.text;
      guide();return state.log;
    },
    leave(){
      if(state.phase!=='walk')return;
      lastView.copy(camera.quaternion);position.copy(camera.position);
      resetPhase('leaving');
    }
  };
}
