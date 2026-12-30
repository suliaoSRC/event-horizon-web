// The sky is evaluated along each projected camera ray. Orbital lookup data
// comes from the same preintegrated Schwarzschild trajectories as the desktop
// edition. Distances below are expressed in Schwarzschild radii (1,930 m).
import * as T from './vendor/three.module.min.js';

async function readOrbits(renderer) {
  const response = await fetch(new URL('./assets/sky-orbits.bin', import.meta.url).href);
  if (!response.ok) throw new Error('无法读取引力光线表');
  const bytes = await response.arrayBuffer();
  const W = 1152, H = 576, N = 2048;
  const bends = new Float32Array(bytes, 0, N);
  const tail = new Uint16Array(bytes, 4*N, W);
  const data = new Uint16Array(bytes, 4*N + 2*W);
  const linear = renderer.extensions.has('OES_texture_float_linear');
  const radii = linear ? new Float32Array(W*H) : new Uint16Array(W*H);
  // RGBA8 interpolation can quantize highlights into bright concentric bands.
  // Use the native 16F filter on devices without 32F filtering support.
  let index = 0;
  for (let x=0; x<W; ++x) {
    const height = tail[x] & 32767;
    const captured = tail[x] >>> 15;
    if (height>H || index+height>data.length) throw new Error('引力光线表损坏');
    for (let y=0; y<height; ++y) {
      const u = data[index++]/65535;
      radii[x + y*W] = linear ? u : T.DataUtils.toHalfFloat(u);
    }
    if (captured) for (let y=height; y<H; ++y) {
      radii[x + y*W] = linear ? 1 : 0x3c00;
    }
  }
  if (index !== data.length) throw new Error('光线表版本与游戏不符');
  const paths = new T.DataTexture(radii, W, H, T.RedFormat, linear ? T.FloatType : T.HalfFloatType);
  paths.minFilter = paths.magFilter = T.LinearFilter;
  paths.needsUpdate = true;
  const escape = new T.DataTexture(bends, N, 1, T.RedFormat, T.FloatType);
  escape.needsUpdate = true;
  return [paths, escape];
}

const vertex = /* glsl */`
varying vec3 bearing;
varying vec2 screenSlope;
void main() {
  screenSlope=position.xy/vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
  bearing=transpose(mat3(viewMatrix))*vec3(screenSlope,-1.0);
  gl_Position=vec4(position.xy,1.0,1.0);
}
`;

const fragment = /* glsl */`
uniform float age;
uniform int zone;
uniform float opening;
uniform mat4 projectionMatrix;
uniform highp sampler2D curves;
uniform highp sampler2D infinityTurn;
uniform sampler2D sheet;
uniform sampler2D gas;
uniform sampler2D nebula;
varying vec3 bearing;
varying vec2 screenSlope;

const float PI=3.1415926536;
const float TAU=6.2831853072;
const float CRITICAL=2.59807621;
const vec3 disk=normalize(vec3(.184,.982,.035));
const vec3 sun=normalize(vec3(-.62,.255,-1.));
float square(float x){return x*x;}
float positive(float v){return clamp(v,0.,1.);}

float invRadius(float tableX,float phi) {
  return textureLod(curves,vec2(tableX,phi*1151./28.+.5)/vec2(1152.,576.),0.).r;
}

float azimuth(float x) {
  x=clamp(x,0.,2047.);
  int i=min(int(x),2046);
  return mix(texelFetch(infinityTurn,ivec2(i,0),0).r,
             texelFetch(infinityTurn,ivec2(i+1,0),0).r,x-float(i));
}

// Evaluate derivatives on the sphere, before longitude wraps at the seam.
vec2 tangent(vec3 n,vec3 dn) {
  float h=max(.00004,dot(n.xz,n.xz));
  return vec2((n.x*dn.z-n.z*dn.x)/(TAU*h),-dn.y*inversesqrt(h)/PI);
}

vec2 longitude(vec3 n) {
  return vec2(atan(n.x,-n.z)/TAU+.5,acos(clamp(n.y,-1.,1.))/PI);
}

vec3 stars(vec3 n, float offset) {
  n=normalize(n);
  vec2 dx=tangent(n,dFdx(n)),dy=tangent(n,dFdy(n));
  // Filter at the true pixel footprint, including where lensing compresses
  // the sky. Log-encoded mips lose peak radiance, especially on small screens.
  float area=abs(dx.x*dy.y-dx.y*dy.x)*(3072.*1536.);
  vec3 logRadiance=textureGrad(sheet,longitude(n)+vec2(offset,0.),dx,dy).rgb;
  vec3 raw=(exp2(logRadiance*11.087)-1.)/175.;
  float starsOnly=smoothstep(.003,.042,raw.g);
  vec3 a=raw*(1.24+.54*smoothstep(.007,.144,raw.g)+.72*starsOnly*smoothstep(.66,4.,area));
  a=max(vec3(0.),a+(a-a.g)*.22);
  return a*vec3(.79,.94,1.16)*(1.+.56*exp(-a.g*21.))/(1.+a*.57);
}

// Two advected phases alternate at zero opacity. This permits differential
// rotation of the plasma without an ever-growing angular distortion.
vec3 flow(vec2 coord,float drift,float phase,float lod) {
  float f=fract(phase), g=fract(phase+.5);
  float w=1.-abs(f*2.-1.);
  w=w*w*(3.-2.*w);
  vec3 a=textureLod(gas,coord+vec2(drift*(f-.5),-.036*(f-.5)),lod).rgb;
  vec3 b=textureLod(gas,coord+vec2(drift*(g-.5)+.536,.411-.028*(g-.5)),lod).rgb;
  return .5+(mix(b,a,w)-.5)*inversesqrt(1.-1.87*w*(1.-w));
}

// The front and back images are two intersections of the bent ray with
// the orbital plane. Material is translucent at both the ISCO and outskirts.
vec4 crossing(vec3 eye,vec3 tangentRay,float tx,float phi,float base,float travel,
              float impact,float pitch,float shift) {
  float theta=base+travel*phi;
  float u=invRadius(tx,theta);
  float w=-log(max(.055,u));
  float footprint=fwidth(w);
  if(theta<=0. || theta>14. || u<.0769 || u>.476) return vec4(0.);
  float radius=1./u;
  vec3 direction=eye*cos(phi)+tangentRay*sin(phi);
  float doppler=shift*min(1.,impact*u);
  float a=atan(direction.x,direction.z)/TAU;
  float rate=pow(3.*u,1.5);
  float lod=clamp(.85*log2(max(1.,footprint*565.))+max(0.,phi-PI)*.57,.0,4.8);
  vec3 veil=flow(vec2(a-.09*w,.347*w),.582*rate,age*.033,lod);
  vec3 whirl=flow(vec2(a-.356*w+.014*veil.g,.615*w+.016*veil.g),.319*rate,age*.064,lod+.09);
  float lane=w+.009*(whirl.g-.5)+.012*(veil.r-.5);
  vec3 braid=textureLod(gas,vec2(a-.43*w+.009*age,lane*1.48+.007*whirl.b),lod+.37).rgb;
  float filament=textureLod(gas,vec2(.216+.015*whirl.g+.011*veil.g,lane*3.38),lod+.77).r;
  float clump=.34*whirl.r+.19*whirl.b+.15*veil.g+.21*braid.r+.11*filament;
  float streak=exp2(clamp((clump-.495)*9.72,-3.83,2.96));
  float haze=1.-smoothstep(4.76,12.39,radius+veil.b*.74);
  float start=smoothstep(2.19,3.04,radius+.106*(whirl.g-.5));
  float heat=pow(3.24*u,2.6)*mix(.79,1.29,positive(veil.g));
  float angle=clamp(.46/(pitch+.123),.59,1.43);
  float flux=exp2(doppler*1.27)*heat*streak*start*(.92+.16*braid.g)*angle;
  flux=flux/(1.+.072*flux);
  float chroma=positive(.114+.814*heat+.227*doppler+.10*clump);
  vec3 color=mix(vec3(.96,.168,.046),vec3(1.06,.543,.226),smoothstep(0.,.55,chroma));
  color=mix(color,vec3(1.,.814,.592),smoothstep(.49,1.,chroma));
  color=mix(color,vec3(.947,.984,1.),smoothstep(1.17,4.78,flux)*.46);
  float density=exp2((.5*whirl.r+.27*braid.g+.23*veil.b-.5)*4.21);
  float alpha=(1.-exp(-3.73*haze*start*(.34+.64*density)*angle))*smoothstep(0.,.127,phi);
  float weight=1.-.43*smoothstep(2.92,4.12,phi);
  alpha*=1.-smoothstep(5.19,TAU,phi);
  return vec4(color*(flux*.89+.011*streak*haze+.010*filament)*weight,alpha);
}

// Diffuse ionized gas over the disk's two faces. Evaluate the same geodesic
// at the two heights, so the haze is not a screen-aligned glow.
vec3 mist(vec3 eye,vec3 t,float tx,float phi,float base,float travel,float pitch,float level) {
  float theta=base+travel*phi;
  float u=invRadius(tx,theta);
  if (phi<.001 || theta<=.0 || theta>14. || u<.084 || u>.506) return vec3(0.);
  vec3 dir=eye*cos(phi)+t*sin(phi);
  float a=atan(dir.x,dir.z)/TAU;
  float w=-log(u);
  vec3 veil=textureLod(gas,vec2(a-.214*w+age*.008,w*.33+level),1.66).rgb;
  float density=exp2(clamp(dot(veil-.5,vec3(2.1,1.64,2.9)),-2.,1.77));
  float q=smoothstep(1.99,2.83,1./u)*(1.-smoothstep(3.12,10.1,1./u))*min(1.6,2.86*u);
  float visible=smoothstep(.0,.157,phi)*(1.-smoothstep(4.7,5.74,phi));
  vec3 tone=mix(vec3(.146,.022,.006),vec3(.236,.105,.034),smoothstep(.21,.38,u));
  return tone*density*q*clamp(.32/(.124+pitch),.31,1.57)*visible;
}

// The disk is a layer with a finite optical depth. In a narrow band around
// the equator the planar solution degenerates, so integrate along that ray.
vec3 equator(vec3 sky,vec3 eye,vec3 t,float tx,float base,float travel,
             float impact,float turn,float pixel,float shift) {
  float last=travel<0.?base:min(turn,min(3.74,impact*.843));
  float first=travel<0.?0.:max(0.,.078*impact-base);
  float step0=max(0.,last-first)/16.;
  if (step0<.00001) return sky;
  vec3 total=vec3(0.);
  float remain=1.;
  for(int i=0;i<16;i++) {
    float phi=first+(float(i)+.5)*step0;
    float u=invRadius(tx,base+travel*phi);
    if(u<.078 || u>.477)continue;
    vec3 r=eye*cos(phi)+t*sin(phi);
    float thickness=.0034+.00067/u;
    float envelope=sqrt(square(thickness)+.186*square(pixel));
    float h=dot(r,disk)/envelope;
    if(abs(h)>3.1)continue;
    float a=atan(r.x,r.z)/TAU, w=-log(u);
    vec3 noise=textureLod(gas,vec2(a-.267*w+age*.009,w*.534),2.76).rgb;
    float rho=exp(-h*h*1.21)*thickness/envelope;
    float cut=smoothstep(.081,.174,u)*(1.-smoothstep(.326,.458,u));
    float weight=exp2(clamp((dot(noise,vec3(.483,.256,.261))-.5)*5.5,-2.49,2.51));
    float ds=step0/max(.00003,impact*u);
    float alpha=1.-exp(-.876*ds*rho*weight*cut);
    float shear=shift*min(1.,impact*u);
    float heat=pow(3.29*u,2.43)*(.775+.501*noise.b);
    vec3 amber=mix(vec3(1.,.203,.047),vec3(1.01,.839,.553),smoothstep(.081,.894,heat+.264*shear));
    float energy=heat*exp2(1.381*shear)*weight;
    vec3 white=mix(amber,vec3(1.13,1.,.895),.546*smoothstep(.87,2.48,energy));
    total+=alpha*remain*white*(energy*1.541+.01);
    remain*=1.-alpha;
    if(remain<.003)break;
  }
  return total+sky*remain;
}

vec3 horizon(vec3 ray,out float occlusion) {
  float dist=max(.001,length(cameraPosition));
  vec3 eye=dist<1.?vec3(0.,0.,1.):cameraPosition/dist;
  float R=max(dist/1930.,1.505);
  float mu=clamp(dot(eye,ray),-.99999988,.99999988);
  vec3 t=normalize(ray-eye*mu+vec3(1.e-8));
  float impact=R*sqrt(max(0.,1.-mu*mu)/(1.-1./R));
  float delta=impact-CRITICAL;
  float x=(sign(delta)*sqrt(abs(delta))+1.611855)*216.664;
  float tx=x+.5;
  float theta=acos(clamp((abs(mu)-1./R)/(1.-1./R),-1.,1.));
  float travel=mu<0.?1.:-1.;
  float turn=mu<0.?azimuth(x)-theta:theta;
  vec3 bent=eye*cos(turn)+t*sin(turn);
  vec3 sky=stars(mix(bent,ray,smoothstep(57.,64.,impact)),0.);
  float pitch=dot(eye,disk);
  float slope=dot(t,disk);
  float node=mod(atan(-pitch,slope+1.e-7),PI);
  float line=dot(ray,disk);
  float pixel=clamp(fwidth(line),.00003,.008);
  float edge=smoothstep(.0054,.026,length(vec2(line,pitch)));
  float angle=length(vec2(pitch,slope));
  float px=clamp(fwidth(delta),.002,.33);
  float shift=-dot(cross(disk,eye),t);
  bool captured=mu<0. && impact<=CRITICAL;
  occlusion=captured?dist*max(-mu,.05):1.e9;
  if(captured)sky=vec3(.000015,.000016,.000029);
  if(impact>15.)return sky;
  if(mu<0.) {
    float db=abs(delta);
    // A pixel-filtered line with constant integrated energy. Fade the warm
    // veil preferentially outwards and let the approaching side shine through.
    float sigma=sqrt(.000047+.218*px*px);
    float halo=.011/(.038+db)*exp(-db*2.68);
    float rim=.0128*exp(-.5*square(db/sigma))/sigma;
    float plume=(.069+.04*shift)*exp(-2.9*db)*smoothstep(-.19,.11,delta);
    sky*=mix(.17,1.,smoothstep(CRITICAL,CRITICAL*2.73,impact));
    sky+=vec3(1.,.808,.536)*rim+vec3(1.,.578,.286)*(halo+plume);
    sky+=vec3(.0023,.0042,.0074)*exp(-abs(delta-1.61)*.89)*smoothstep(.0,.53,delta);
  }
  vec3 bare=sky;
  float layer=asin(clamp(.036/(angle+.001),0.,.68));
  float fade=smoothstep(.002,.123,angle);
  if(mu<0.) {
    vec4 back=crossing(eye,t,tx,node+PI,theta,travel,impact,angle,shift);
    sky=mix(sky,back.rgb,back.a);
    sky+=mist(eye,t,tx,node+PI-layer,theta,travel,angle,.583)*fade*.47;
    sky+=mist(eye,t,tx,node+PI+layer,theta,travel,angle,.171)*(1.-back.a)*fade*.81;
  }
  vec4 front=crossing(eye,t,tx,node,theta,travel,impact,angle,shift);
  vec3 upper=mist(eye,t,tx,node+layer,theta,travel,angle,.171);
  vec3 lower=mist(eye,t,tx,node-layer,theta,travel,angle,.583);
  sky=mix(sky+upper*fade*.81,front.rgb,front.a)+lower*fade*.47;
  if (node+layer>PI) sky+=mist(eye,t,tx,node-PI+layer,theta,travel,angle,.171)*fade*.81;
  if(edge<1.)sky=mix(equator(bare,eye,t,tx,theta,travel,impact,turn,pixel,shift),sky,edge);
  return sky;
}

vec3 pellucid(vec3 ray) {
  vec3 color=stars(ray,.282);
  vec3 zoneRay=normalize(ray+vec3(.1,-.09,0.)*ray.y);
  vec2 uv=longitude(zoneRay)+vec2(.122,.0);
  vec3 cloud=textureGrad(nebula,uv,tangent(zoneRay,dFdx(zoneRay)),tangent(zoneRay,dFdy(zoneRay))).rgb;
  float luma=dot(cloud,vec3(.36,.42,.22));
  // Deep dust lanes, cyan gas near the stellar nursery and warmer lit edges.
  vec3 cold=vec3(.021,.219,.328)*cloud.b*cloud.b+vec3(.026,.032,.097)*luma;
  vec3 fire=vec3(.555,.173,.052)*cloud.r*cloud.r;
  color+=mix(cold,fire,smoothstep(.012,.396,cloud.r-cloud.b))*(.50+.86*cloud.g);
  color+=vec3(.0007,.0019,.0038);

  vec3 east=normalize(cross(sun,vec3(0.,1.,0.)));
  vec3 north=cross(east,sun);
  float r=length(ray-sun);
  float theta=atan(dot(north,ray),dot(east,ray))/TAU;
  float halo=.008/(r+.012)+.039*exp(-3.78*r);
  color+=vec3(1.,.615,.278)*halo;
  if(r<.47) {
    vec2 q=vec2(dot(east,ray),dot(north,ray));
    const float size=.048;
    float gap=max(0.,r-size);
    vec3 wisps=textureLod(gas,vec2(theta*2.,gap*.61-age*.004),1.18).rgb;
    vec3 corona=textureLod(gas,vec2(theta*6.+.017*wisps.b,gap*1.3-age*.009),1.34).rgb;
    float plumes=exp2(clamp(dot(wisps*corona-.22,vec3(4.,2.,2.)),-2.5,4.7));
    float diffraction=.18*exp(-abs(q.y)*171.-abs(q.x)*5.8);
    float light=plumes*(1.47*exp(-gap*143.)+.214*exp(-gap*43.));
    color+=vec3(1.,.526,.176)*(light+1.52*exp(-gap*37.))+vec3(.62,.91,1.)*diffraction;
    color+=vec3(.735,.457,.31)*exp(-gap*77.);
    if(r<size+.003) {
      vec3 cell=textureLod(gas,q*3.2+age*.001,1.39).rgb;
      float power=2.55+dot(cell,vec3(1.2,3.,1.3));
      float falloff=sqrt(max(0.,1.-square(r/size)));
      vec3 disk0=mix(vec3(1.42,.758,.258),vec3(1.,.961,.823),falloff);
      color=mix(disk0*power,color,smoothstep(size-.0005,size+.002,r));
    }
  }
  return color;
}

// Twisting gas on a curved tube. Portal radius follows the transition, while
// texture advection always runs forward including the destination half.
vec3 tunnel(vec3 view,float strength) {
  float iris=mix(1.49,.027,smoothstep(.015,.83,strength));
  vec2 drift=vec2(sin(age*1.49),cos(age*2.21))*.061;
  vec2 slope=screenSlope-drift*strength;
  float r=max(length(slope),.00017);
  float a=atan(slope.y,slope.x)/TAU+.5;
  float depth=1./(.132+r);
  float z=depth*.282+age*1.33;
  vec3 k=textureLod(gas,vec2(a+depth*.109+age*.035,z*.24),.61).rgb;
  float lanes=a+.17*depth+.018*k.r+.01*k.g+age*.093;
  vec3 cloud=textureLod(nebula,vec2(lanes,.478+.176*sin(z*1.14)+.053*k.g),.67).rgb;
  vec3 waves=textureLod(gas,vec2(lanes*3.,z*.2),.63).rgb;
  float light=exp2(clamp((.42*k.b+.58*waves.g-.49)*8.1,-4.,3.2));
  vec3 stain=mix(vec3(.064,.27,.661),vec3(.572,.172,.062),smoothstep(.31,.76,k.r));
  vec3 lanes0=(stain*(cloud.bgr*.96+.16)+vec3(.002,.014,.091))*light;
  lanes0+=cloud.rbg*vec3(.09,.22,.36)*exp2((cloud.g-.40)*6.);
  float streaks=0.;
  for(int i=0;i<3;i++){
    float idx=float(i)+1.;
    float lane=(271.+idx*177.)*(a+idx*.022+.005*depth);
    float hash=fract(sin(floor(lane)*13.931+.67)*4771.37);
    float phase=fract(13.*hash+z*(.487+.193*hash));
    float width=max(.105,.40*fwidth(lane));
    float needle=exp(-square((fract(lane)-.5)/width)-square((phase-.45)*7.))*(.103/width);
    streaks+=needle*smoothstep(.54,.96,hash);
  }
  lanes0+=vec3(.36,.67,1.26)*streaks*2.18*smoothstep(.1,.51,r);
  float rim=exp(-abs(r-iris)*21.);
  float fil=exp(-abs(r-iris)*113.);
  float opacity=smoothstep(.79,1.07,r/iris);
  vec3 color=mix(view,lanes0,opacity);
  color+=vec3(.29,.683,1.16)*(rim+.84*fil)*(.42+.87*k.g);
  return mix(view,color,smoothstep(0.,.19,strength));
}

vec3 expose(vec3 hdr) {
  vec3 x=max(vec3(.0),hdr*1.06);
  // A shoulder for the accretion peaks; the linear toe retains dim stars.
  vec3 curve=x*(2.48*x+.075)/(x*(2.47*x+.65)+.14);
  return clamp(curve,0.,1.);
}

void main() {
  vec3 ray=normalize(bearing);
  float depth=1.e9;
  vec3 color;
  if(zone==0)color=horizon(ray,depth);
  else color=pellucid(ray);
  if(opening>.001)color=tunnel(color,opening);
  gl_FragColor=vec4(expose(color),1.);
  #include <colorspace_fragment>
  if(depth<1.e8 && opening<.15) {
    vec4 occ=projectionMatrix*vec4(0.,0.,-depth/max(.0001,length(bearing)),1.);
    gl_FragDepth=clamp(occ.z/occ.w*.5+.5,0.,1.);
  }else gl_FragDepth=1.;
}
`;

export async function createSky(scene, renderer) {
  const loader = new T.TextureLoader();
  const [starField, plasma, clouds, [rays, turn]] = await Promise.all([
    loader.loadAsync(new URL('./assets/sky-firmament.webp', import.meta.url).href),
    loader.loadAsync(new URL('./assets/sky-whorls.webp', import.meta.url).href),
    loader.loadAsync(new URL('./assets/sky-nebula.webp', import.meta.url).href),
    readOrbits(renderer)
  ]);
  for (const texture of [starField, plasma, clouds]) {
    texture.flipY = false;
    texture.colorSpace = T.NoColorSpace;
    texture.wrapS = T.RepeatWrapping;
    texture.wrapT = texture === plasma ? T.RepeatWrapping : T.ClampToEdgeWrapping;
    texture.needsUpdate = true;
  }
  const uniforms = {
    age: {value:0}, zone: {value:0}, opening: {value:0},
    curves: {value:rays}, infinityTurn:{value:turn}, sheet: {value:starField},
    gas: {value:plasma}, nebula: {value:clouds}
  };
  const geo = new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0],3));
  const material = new T.ShaderMaterial({
    name:'OrbitalSky', uniforms, vertexShader:vertex, fragmentShader:fragment,
    depthWrite:true, depthTest:true, toneMapped:false, fog:false
  });
  const mesh = new T.Mesh(geo,material);
  mesh.frustumCulled=false;
  mesh.renderOrder=-1000000;
  scene.add(mesh);
  return {
    get visible(){return mesh.visible;},
    set visible(value){mesh.visible=!!value;},
    update(camera,time,sector,warp=0) {
      // camera is read from Three's frame uniforms after matrix update.
      uniforms.age.value=time;
      uniforms.zone.value=sector===1 ? 1 : 0;
      uniforms.opening.value=warp;
    },
    dispose(){
      mesh.removeFromParent();
      geo.dispose();
      material.dispose();
      for(const tex of [starField,plasma,clouds,rays,turn]) tex.dispose();
    }
  };
}
