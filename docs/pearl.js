// Baiyu / 12.3. Static geography follows the Windows relief grid. Illumination,
// cloud motion, ocean glint, the terminator and atmosphere are evaluated in orbit.
import * as T from './vendor/three.module.min.js';

const common = /* glsl */`
varying vec3 vNormal;
varying vec3 vView;
varying vec3 vEast;
varying vec2 vUv;
`;

const vertex = common + /* glsl */`
void main() {
  vUv=vec2(uv.x+.25,1.-uv.y);
  vNormal=mat3(modelMatrix)*normal;
  vView=cameraPosition-(modelMatrix*vec4(position,1.)).xyz;
  vEast=mat3(modelMatrix)*vec3(normal.z,0.,-normal.x);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}
`;

const air = /* glsl */`
const vec3 SUN=normalize(vec3(-.62,.255,-1.));

// Light scattered at the tangent point, shared by the globe and outer shell.
vec3 airLight(float inc,float glare) {
  float blue=smoothstep(-.26,.38,inc);
  float dusk=smoothstep(-.28,-.05,inc)*(1.-smoothstep(-.05,.21,inc));
  return vec3(.0014,.007,.023)
       + vec3(.047,.59,1.47)*blue*(.79+.57*glare)
       + vec3(.57,.143,.036)*dusk*(.28+1.23*glare)
       + vec3(.41,.48,.74)*blue*glare;
}
`;

const surface = common + air + /* glsl */`
uniform sampler2D albedo;
uniform sampler2D storms;
uniform sampler2D grain;
uniform float drift;

void main() {
  vec3 N=normalize(vNormal), V=normalize(vView);
  float facing=max(0.,dot(N,V)), mu=dot(N,SUN);
  float horizon=1.-facing;
  float glare=pow(max(0.,-dot(V,SUN)),5.);
  float lit=smoothstep(-.088,.12,mu);
  float irradiance=lit*sqrt(.035+max(0.,mu)*1.18);
  vec3 sunset=mix(vec3(1.39,.37,.115),vec3(1.,.981,.965),smoothstep(-.04,.32,mu));

  // Offset the storm shadow along the light direction. This is largest
  // near sunset. Correct for east-west compression near the poles.
  float scale=max(.025,length(vEast));
  vec3 E=vEast/scale;
  vec3 north=cross(N,E);
  vec2 shadow=vec2(dot(E,SUN)/max(.22,scale),-2.*dot(north,SUN))*(.0019/(.22+max(0.,mu)));
  vec2 wind=vUv+vec2(drift,0.);
  float cover=texture2D(storms,wind,-.20).r;
  float shade=texture2D(storms,wind+shadow).r;

  vec4 base=texture2D(albedo,vUv,-.26);
  float sea=1.-smoothstep(.018,.27,base.r);
  float spec=max(0.,dot(reflect(-SUN,N),V));
  float glint=pow(spec,29.)*.18+pow(spec,320.)*.96;
  // The small repeating octave is mip-filtered away at long range.
  vec2 detailUV=vUv*vec2(21.,11.);
  float rough=texture2D(grain,detailUV).r-.5;
  float wisps=texture2D(grain,vUv*vec2(28.,14.)+vec2(drift*28.,0.)).r-.5;
  vec3 ground=base.rgb*max(.24,1.+rough*mix(1.08,.31,sea))+vec3(.94,.87,.67)*glint*sea*(.62+2.5*horizon*horizon);
  ground*=mix(vec3(1.),vec3(.27,.34,.51),shade);

  // Starlight on the clouds, cooler reflected light from the two satellites.
  // Reuse the sunward lookup to light up raised cloud banks and leave the
  // reverse-facing slopes blue. High clouds catch the sun after sea level.
  float relief=clamp(cover-shade,-.52,.52);
  cover=clamp(cover+wisps*cover*(1.-cover)*3.3,0.,1.);
  vec3 clouds=vec3(.82,.90,1.)*(.61+.35*cover+.44*wisps)
             + vec3(.54,.45,.34)*relief;
  float highSun=smoothstep(-.163,.033,mu)-lit;
  vec3 upper=clouds*(sunset*irradiance+highSun*vec3(.36,.109,.035));
  vec3 color=mix(ground*sunset*irradiance,upper,cover*.84);
  vec3 fill=vec3(.007,.018,.042)*(.63+.37*max(0.,N.y));
  color+=mix(ground,clouds,cover*.53)*fill+vec3(.0007,.0014,.0047);
  color+=vec3(2.31,.94,.243)*(1.-base.a)*(1.-cover*.75)*(1.-lit);

  // Loss of contrast through the lower atmosphere and bright blue limb.
  float haze=horizon*horizon;
  float rim=haze*haze;
  float sky=smoothstep(-.24,.26,mu);
  color=mix(color,vec3(.037,.213,.68),(.022+.26*haze)*sky);
  color+=vec3(.221,.13,.065)*glare*lit*rim;
  color=mix(color,airLight(mu,glare),rim*(.37+.63*rim));
  // Softly roll off sunlit ice and sea glints without lifting the night.
  vec3 peak=max(color-.63,vec3(0.));
  color+=peak/(1.+peak*2.55)-peak;
  gl_FragColor=vec4(color,1.);
  #include <colorspace_fragment>
}
`;

const atmosphere = common + air + /* glsl */`
void main() {
  // Only the annulus outside the opaque surface passes the depth test.
  vec3 V=normalize(vView);
  vec3 tangent=vNormal-V*dot(vNormal,V);
  float height=max(0.,length(tangent)-1.);
  float glare=pow(max(0.,-dot(V,SUN)),5.);
  vec3 rgb=airLight(dot(normalize(tangent),SUN),glare);
  float a=.54*exp(-height*176.)+.46*exp(-height*48.);
  a*=.46+.54*smoothstep(-.31,.14,dot(normalize(tangent),SUN));
  gl_FragColor=vec4(rgb,a*(1.-smoothstep(.047,.074,height)));
  #include <colorspace_fragment>
}
`;

export async function makePearl() {
  const loader=new T.TextureLoader();
  const [albedo, grain, storms]=await Promise.all([
    loader.loadAsync(new URL('./assets/pearl-isles.webp', import.meta.url).href),
    loader.loadAsync(new URL('./assets/pearl-grain.webp', import.meta.url).href),
    loader.loadAsync(new URL('./assets/pearl-cyclone.webp', import.meta.url).href)
  ]);
  for (const map of [albedo,storms,grain]) {
    map.flipY=false;
    map.wrapS=T.RepeatWrapping;
    if(map===grain) map.wrapT=T.RepeatWrapping;
    map.colorSpace=map===albedo ? T.SRGBColorSpace : T.NoColorSpace;
    map.needsUpdate=true;
  }

  const pearl=new T.Group();
  pearl.name='白屿';
  pearl.userData.atlas={surface:albedo.image,clouds:storms.image};
  const geometry=new T.SphereGeometry(5400,160,96);
  const drift={value:0};
  const crust=new T.ShaderMaterial({
    name:'BaiyuIslands', vertexShader:vertex, fragmentShader:surface,
    uniforms:{albedo:{value:albedo},storms:{value:storms},grain:{value:grain},drift},
    toneMapped:false
  });
  const sky=new T.ShaderMaterial({
    name:'BaiyuAir', vertexShader:vertex, fragmentShader:atmosphere,
    side:T.BackSide,transparent:true,depthWrite:false,toneMapped:false
  });
  const world=new T.Mesh(geometry,crust);
  world.rotation.order='ZXY';
  world.rotation.z=-.392132;
  const halo=new T.Mesh(geometry,sky);
  halo.scale.setScalar(1.075);
  world.add(halo);
  pearl.add(world);
  pearl.userData.tick=(t)=>{
    world.rotation.y=-.91+(t*.0014)%(Math.PI*2);
    drift.value=(t*.00019)%1;
  };
  pearl.userData.dispose=()=>{
    pearl.removeFromParent();
    for(const asset of [geometry,crust,sky,albedo,storms,grain]) asset.dispose();
  };
  return pearl;
}
