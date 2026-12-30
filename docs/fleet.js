import * as T from './vendor/three.module.min.js';
import {binary} from './binary.js';

// All dimensions are metres. Keep positions as floats for collision bounds and
// picking, and let the GPU unpack normal, occlusion, edge and pigment bytes.
function unpack(bytes) {
  const dv = new DataView(bytes);
  if (dv.getUint32(0, true) !== 0x31454c46) throw new Error('舰艇数据格式不匹配');
  const length = dv.getUint32(4, true);
  const manifest = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 8, length)));
  for (const m of Object.values(manifest)) {
    const base = 8 + length;
    const n = m.count;
    const q = new Uint16Array(bytes, base + m.position, n * 3);
    const xyz = new Float32Array(n * 3);
    for (let i = 0; i < q.length; i++) xyz[i] = m.origin[i % 3] + m.span[i % 3] * (q[i] / 65535);
    const mesh = new T.BufferGeometry();
    mesh.setAttribute('position', new T.BufferAttribute(xyz, 3));
    mesh.setAttribute('normal', new T.BufferAttribute(new Int16Array(bytes, base + m.normal, n * 3), 3, true));
    mesh.setAttribute('pigment', new T.BufferAttribute(new Uint8Array(bytes, base + m.coat, n * 4), 4, true));
    mesh.setAttribute('finish', new T.BufferAttribute(new Uint8Array(bytes, base + m.seam, n * 2), 2, true));
    const Index = n > 65535 ? Uint32Array : Uint16Array;
    mesh.setIndex(new T.BufferAttribute(new Index(bytes, base + m.indices, m.elements), 1));
    mesh.computeBoundingSphere();
    m.geometry = mesh;
  }
  return manifest;
}

// One normalized light frame for the hangar, deep space and the ground. Hull
// wear and plating are sampled in object space so they follow a banked ship.
const vertex = /* glsl */ `
  #include <logdepthbuf_pars_vertex>
  attribute vec4 pigment;
  attribute vec2 finish;
  uniform float clock;
  uniform float period;
  varying vec3 pointOS, surfaceOS, surfaceVS, pointVS;
  varying vec4 paint;
  varying vec2 wear;
  void main() {
    pointOS = position / period;
    surfaceOS = normal;
    paint = pigment;
    wear = finish;
    vec3 p = position;
    vec3 n = normal;
    #ifdef CHITIN
      float wing = smoothstep(1.8, 14.0, abs(p.x));
      p.y += (1.43*sin(0.158*p.x-0.202*p.z+clock*2.21)*wing
            + 0.8*sin(clock*4.81-p.z*.113))*wing;
      p.z += 0.44 * wing * cos(0.396*p.x + clock*1.17);
    #endif
    #ifdef CRYSTAL
      float r = length(p.xy);
      p.z += 0.55 * sin(clock*1.9+atan(p.x+0.001,p.y)*6.) * smoothstep(4.,10.,r);
    #endif
    #ifdef USE_INSTANCING
      mat3 rotation = mat3(instanceMatrix);
      n = rotation * (n / max(vec3(.000001),vec3(dot(rotation[0],rotation[0]),
            dot(rotation[1],rotation[1]),dot(rotation[2],rotation[2]))));
      p = (instanceMatrix * vec4(p,1.)).xyz;
    #endif
    #ifdef USE_INSTANCING_COLOR
      paint.rgb *= instanceColor;
    #endif
    pointVS = (modelViewMatrix * vec4(p,1.)).xyz;
    surfaceVS = normalize(normalMatrix * n);
    gl_Position = projectionMatrix * vec4(pointVS,1.);
    #include <logdepthbuf_vertex>
  }
`;

const fragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  #if NUM_DIR_LIGHTS > 0
    struct DirectionalLight { vec3 direction; vec3 color; };
    uniform DirectionalLight directionalLights[NUM_DIR_LIGHTS];
  #endif
  #if NUM_HEMI_LIGHTS > 0
    struct HemisphereLight { vec3 direction; vec3 skyColor; vec3 groundColor; };
    uniform HemisphereLight hemisphereLights[NUM_HEMI_LIGHTS];
  #endif
  uniform sampler2D plateMap;
  uniform sampler2D wearMap;
  uniform sampler2D crackMap;
  uniform float period;
  uniform float clock;
  varying vec3 pointOS, surfaceOS, surfaceVS, pointVS;
  varying vec4 paint;
  varying vec2 wear;
  vec3 sheet(sampler2D tex, vec3 p, vec3 w){
    return texture2D(tex,p.yz).rgb*w.x + texture2D(tex,p.zx).rgb*w.y + texture2D(tex,p.xy).rgb*w.z;
  }
  float pow5(float x) { float x2=x*x; return x2*x2*x; }
  void main() {
    #include <logdepthbuf_fragment>
    vec3 N = normalize(surfaceVS);
    vec3 V = normalize(-pointVS);
    vec3 local = normalize(surfaceOS);
    vec3 w = abs(local);
    w *= w; w *= w; w *= w;
    w /= max(dot(w,vec3(1.)),.00001);
    vec3 pigment = paint.rgb * paint.rgb;
    float lamp = step(0.7,paint.a);
    float glass = step(0.34,paint.a)*(1.-lamp);
    float ao = 1.-wear.x*.6;
    float rough, bump, metal;
    vec3 albedo;
    vec3 lightColor = vec3(.0);
    #ifdef BASALT
      // Meteor colour bytes in the source contain geometric morph data.
      vec3 shards = sheet(crackMap,pointOS*.367,w);
      vec3 pockets = sheet(crackMap,pointOS*1.827,w);
      float height = shards.r*.82+pockets.g*.18;
      float fault = smoothstep(.28,.65,height);
      float strata = sin(61.*dot(pointOS,vec3(.07,.46,.17))+height*6.);
      ao = mix(.5,1.,shards.g);
      albedo = mix(vec3(.071,.077,.088),vec3(.334,.304,.254),shards.b)
               * (.22 + fault*1.095) * (.74 + pockets.r*.48) * (1.+strata*.153);
      lamp=0.; glass=0.; metal=.04; rough=.86;
      bump = (shards.r + pockets.g*.052) * period * .011;
    #elif defined(CHITIN)
      vec3 flakes = sheet(crackMap,pointOS*3.4,w);
      albedo = pigment * (.7+flakes.r*.79);
      metal=.42; rough=.34+.21*flakes.g;
      bump=flakes.g*period*.0038;
      lightColor = lamp*vec3(2.65,.32,.035)*(.88+.21*sin(clock*6.+pointOS.z*29.));
    #elif defined(CRYSTAL)
      float flutes = .5+.5*sin(length(pointOS.xy)*358.+pointOS.z*26.);
      albedo = mix(pigment,vec3(.42,.245,.091),.161*flutes);
      metal=.65; rough=.20+.09*flutes;
      bump = .0015*flutes;
      lightColor = lamp * vec3(.68,.18,1.41) * (1.2 + .48*sin(clock*2.7 + pointOS.z*41.));
    #elif defined(CANOPY)
      albedo=vec3(.014,.038,.082);
      metal=.45; rough=.105; bump=.0; glass=1.; ao=1.;
    #else
      vec3 panels = sheet(plateMap,pointOS,w);
      vec3 scratches = sheet(wearMap,pointOS*2.71,w);
      float sand = min(1.,scratches.g*1.64+scratches.r*wear.y);
      float grime = (1.-smoothstep(.18,.56,panels.r))*.25 + scratches.r*.29;
      albedo = pigment*(.54+.94*panels.r)*(1.-grime);
      albedo = mix(albedo,vec3(.315,.341,.36),sand*.87);
      albedo = mix(albedo,vec3(.55,.5,.436),wear.y*.38);
      albedo = mix(albedo,pigment,glass);
      rough = mix(clamp(.37+(panels.b-.48)*.49+(scratches.b-.5)*.46+wear.x*.073-sand*.12,.21,.69),.125,glass);
      metal = mix(.34+.26*panels.b,.79,sand);
      bump = (panels.g + .08*scratches.b - .15*scratches.g) * period *.0039 * (1.-glass);
      lightColor = lamp*pigment*mix(1.89,4.25,step(.94,paint.a));
    #endif
    #ifndef CANOPY
      vec3 dx = dFdx(pointVS);
      vec3 dy = dFdy(pointVS);
      vec3 rx = cross(dy,N);
      vec3 ry = cross(N,dx);
      float area = dot(dx,rx);
      vec3 slope = (rx*dFdx(bump)+ry*dFdy(bump)) * sign(area)/max(1e-9,abs(area));
      #ifdef BASALT
        // Hide the 2x2 derivative footprint at steep crater rims.
        N = normalize(N - slope * inversesqrt(1. + 12.4 * dot(slope,slope)));
      #else
        N = normalize(N - slope * inversesqrt(1. + 2.69 * dot(slope,slope)));
      #endif
    #endif
    vec3 L = normalize(vec3(-.75,.67,-.29));
    vec3 sunColor = vec3(2.9,2.75,2.51);
    #if NUM_DIR_LIGHTS > 0
      L = normalize(directionalLights[0].direction);
      sunColor = directionalLights[0].color;
    #endif
    vec3 fill = vec3(.58,.66,.82);
    #if NUM_HEMI_LIGHTS > 0
      float hemi = clamp(dot(N,hemisphereLights[0].direction)*.5+.5,0.,1.);
      fill = mix(hemisphereLights[0].groundColor,hemisphereLights[0].skyColor,hemi);
    #endif
    vec3 H = normalize(L+V);
    float nl = max(0.,dot(N,L)), nv=clamp(dot(N,V),.001,1.);
    float nh = clamp(dot(N,H),0.,1.);
    float rim = (1.-nv)*(1.-nv);
    float a2 = rough*rough*rough*rough;
    #if defined(TERN) || defined(HULL) || defined(CANOPY)
      // Broaden sub-pixel bevel glints over their projected footprint.
      // Keep the material's specular energy as a fighter recedes.
      vec3 bend = fwidth(surfaceVS);
      float pixel = length(fwidth(pointOS));
      a2 += min(.042,.14*dot(bend,bend)+.056*pixel);
    #endif
    float q = nh*nh*(a2-1.)+1.;
    float d = a2/(3.14159*q*q+.00007);
    float k = (rough+1.)*(rough+1.)*.125;
    float attenuation = 1./(4.*mix(nv,1.,k)*mix(nl,1.,k));
    vec3 f0 = mix(vec3(.042),albedo,metal);
    vec3 F = f0+(1.-f0)*pow5(1.-max(0.,dot(V,H)));
    vec3 direct = sunColor*nl*((1.-metal*.68)*albedo*.31831 + F*d*attenuation);
    vec3 reflection = reflect(-V,N);
    vec3 ray = reflection * mat3(viewMatrix);
    vec3 plate = mix(vec3(.098,.124,.176),vec3(.35,.533,.86),.5+.5*ray.y);
    // A warm lensed band in the enamel and titanium. Broader on matte plating.
    float horizon = abs(dot(ray,vec3(.184,.982,.035)));
    float band = exp2(-horizon/(.044+.22*rough));
    vec3 coat = plate + vec3(1.78,1.137,.61)*band*band;
    vec3 reflected = coat*(.059+rim*.51+glass*.39)*(.53+.47*metal);
    vec3 result = (albedo * (fill*.385 + vec3(.10,.113,.149)) + reflected)*ao;
    result += direct*mix(.70,1.,ao);
    result += lightColor;
    float alpha=1.;
    #ifdef BASALT
      result = (direct*.95+albedo*(fill*.20+.082))*ao;
    #endif
    #ifdef CHITIN
      result += vec3(.89,.223,.055)*rim*.32;
    #endif
    #ifdef CRYSTAL
      result += vec3(.74,.278,1.0)*rim*.49;
    #endif
    #ifdef TERN
      vec3 delta = vec3(abs(pointOS.x*period), pointOS.yz*period) - vec3(2.51,-1.10,9.50);
      float response = max(0.,-dot(delta*vec3(sign(pointOS.x),1.,1.),local)/max(.014,length(delta)));
      result += vec3(.12,.59,1.34)*(.11+response*.65)/(1.+dot(delta,delta)*.41);
    #endif
    #ifdef CANOPY
      float film=.5+.5*cos(11.14*nv);
      result = direct + coat*(.082+rim*.54)+mix(vec3(.059,.128,.233),vec3(.29,.148,.056),film)*(.46+rim);
      alpha=.39+.49*rim;
    #endif
    // Retain coloured glints as the reflected sun crosses a bevel.
    result = max(vec3(0.),result);
    vec3 mapped=result/(1.+.34*result);
    #if defined(TERN) || defined(HULL) || defined(CANOPY)
      // Hold texture in bright wings where the reflected sun grazes panels.
      vec3 highlight=max(result-.39,vec3(0.));
      mapped=result/(1.+.34*result+.68*highlight*highlight/(.41+highlight));
    #endif
    gl_FragColor = vec4(mapped,alpha);
    #include <colorspace_fragment>
  }
`;

// Two quads per engine, submitted as a single draw call per powered vessel.
// One stays anchored to the bell, the other spans the projected exhaust axis.
const jetVertex = /* glsl */ `
  #include <logdepthbuf_pars_vertex>
  uniform float power;
  uniform float clock;
  attribute vec2 nozzle;
  varying vec2 jetUV;
  varying float halo;
  varying float alignment;
  void main() {
    jetUV = uv;
    halo = nozzle.y;
    vec3 base = (modelViewMatrix * vec4(position,1.)).xyz;
    vec3 axis = modelViewMatrix[2].xyz;
    float r = length(axis) * nozzle.x;
    axis = normalize(axis);
    alignment = dot(normalize(-base),axis);
    if (halo > .5) {
      base.xy += uv*r*vec2(4.8,3.65)*(1.+power*.61);
    } else {
      float x = .5+.5*uv.x;
      vec3 across = normalize(cross(normalize(-base),axis)+vec3(.000001));
      float length0 = r*(1.3+power*(6.5+.14*sin(clock*41.)));
      base += axis*x*length0 + across*uv.y*1.61*r;
    }
    gl_Position = projectionMatrix * vec4(base,1.);
    #include <logdepthbuf_vertex>
  }
`;

const jetFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform float power;
  uniform float clock;
  uniform vec3 tint;
  varying vec2 jetUV;
  varying float halo;
  varying float alignment;
  void main() {
    #include <logdepthbuf_fragment>
    vec3 energy;
    if (halo > .5) {
      vec2 q = jetUV*vec2(1.315,1.);
      float r2 = dot(q,q);
      float bell = exp2(-r2*42.);
      float core = exp2(-r2*113.);
      float flare = exp2(-abs(q.y)*108. - abs(q.x)*2.7);
      float bloom = exp2(-r2*5.)*(1.-smoothstep(.52,1.,r2));
      energy = (tint*(bloom*.268+flare*.217+bell*.6)+core*vec3(.61,.698,.77)) *
               smoothstep(-.36,.51,alignment);
    } else {
      float t = .5+.5*jetUV.x;
      float width = max(.09,.494-.385*t+.029*sin(21.*t-clock*16.));
      float dist = abs(jetUV.y)/width;
      float core = exp2(-4.*dist*dist);
      float gas = exp2(-dist*dist*1.37);
      float stream = .72+.28*pow(sin(15.*t-clock*3.)*.5+.5,2.);
      energy = (tint*gas*.655+vec3(.312,.343,.379)*core) *
               stream*(1.-smoothstep(.12,1.,t))*(1.-.51*smoothstep(.86,1.,alignment));
    }
    gl_FragColor = vec4(energy*(.34+sqrt(power)*.75),1.);
  }
`;

function exhaust(bells,center) {
  const points=[], uv=[], nozzle=[], indices=[];
  for (const [x,y,z,r] of bells) for (const halo of [0,1]) {
    const k=points.length / 3;
    for (const [s,t] of [[-1,-1],[1,-1],[1,1],[-1,1]]) {
      points.push(x-center[0],y-center[1],z-center[2]);
      uv.push(s,t);
      nozzle.push(r,halo);
    }
    indices.push(k,k+1,k+2,k,k+2,k+3);
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geometry.setAttribute('nozzle',new T.Float32BufferAttribute(nozzle,2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius += Math.max(...bells.map(row=>row[3]))*10;
  return geometry;
}

const bells = {
  pilot:[[-2.51,.19,6.39,.867],[2.51,.19,6.39,.867]],
  tern:[[-2.51,.19,6.75,.87],[2.51,.19,6.75,.87]],
  convoy:[[-27,-12,130,9.4],[27,-12,130,9.4],[-27,12,130,9.4],[27,12,130,9.4]],
  lark:[[0,0,18.32,2.9]],
  facet:[[0,0,17.13,3.3]],
  argo:[[0,0,269,21],...Array.from({length:8},(_,i)=>[44*Math.sin(i*Math.PI/4),44*Math.cos(i*Math.PI/4),255,13])],
};

const kinds = {
  pilot:['TERN',10],tern:['TERN',10],canopy:['CANOPY',10],
  argo:['HULL',104],convoy:['HULL',73],relay:['HULL',32],lark:['HULL',16],
  facet:['CRYSTAL',36],sickle:['CHITIN',30],
  rock0:['BASALT',76],rock1:['BASALT',76],basalt0:['BASALT',76],basalt1:['BASALT',76]
};

export async function loadFleet() {
  const loader = new T.TextureLoader();
  const [models,plateMap,wearMap,crackMap]=await Promise.all([
    binary(new URL('./assets/fleet-models.bin',import.meta.url),'舰艇模型').then(unpack),
    loader.loadAsync(new URL('./assets/fleet-panels.jpg',import.meta.url).href),
    loader.loadAsync(new URL('./assets/fleet-patina.jpg',import.meta.url).href),
    loader.loadAsync(new URL('./assets/fleet-fracture.jpg',import.meta.url).href),
  ]);
  for (const map of [plateMap,wearMap,crackMap]) {
    map.wrapS=map.wrapT=T.RepeatWrapping;
    map.anisotropy=2;
    map.colorSpace=T.NoColorSpace;
  }
  const clock={value:0};
  for (const [name,asset] of Object.entries(models)) {
    const [variant,period]=kinds[name];
    asset.material=new T.ShaderMaterial({
      name:'Fleet:'+name, lights:true, transparent:variant==='CANOPY', depthWrite:variant!=='CANOPY',
      uniforms:{
        ...T.UniformsUtils.clone(T.UniformsLib.lights),clock,
        period:{value:period},plateMap:{value:plateMap},wearMap:{value:wearMap},crackMap:{value:crackMap}
      },
      defines:{[variant]:1}, vertexShader:vertex, fragmentShader:fragment,
    });
    if (bells[name]) asset.plume=exhaust(bells[name],asset.offset);
  }
  const jet=new T.ShaderMaterial({
    name:'Exhaust',vertexShader:jetVertex,fragmentShader:jetFragment,
    uniforms:{clock,power:{value:0},tint:{value:new T.Vector3(.235,.675,1.)}},
    side:T.DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true,
    blending:T.AdditiveBlending,toneMapped:false
  });
  // Keep one shared jet shader even across many waves of reinforcements.
  class Thrusters extends T.Mesh {
    copy(source, recursive) {
      super.copy(source, recursive);
      this.visible=false;
      return this;
    }
    raycast() {}
    onBeforeRender() {
      const u=this.material.uniforms;
      u.power.value=this.userData.power;
      const variant=this.parent.userData.variant;
      if (variant==='facet') u.tint.value.set(.71,.22,1.);
      else if (variant==='lark') u.tint.value.set(1.,.52,.135);
      else u.tint.value.set(.235,.675,1.);
      this.material.uniformsNeedUpdate=true;
    }
  }
  const effects=new WeakMap();
  function make(kind,high=false) {
    const name = high && kind==='tern' ? 'pilot' :
                 high && /^rock[01]$/.test(kind) ? 'basalt'+kind.slice(-1) : kind;
    const asset=models[name];
    if (!asset) throw new Error('没有此舰型 '+kind);
    const group=new T.Group();
    group.name=kind;
    group.userData.variant=name;
    group.userData.span=asset.span.slice();
    const hull=new T.Mesh(asset.geometry,asset.material);
    hull.name='shell';
    group.add(hull);
    if (name==='pilot') {
      const window=new T.Mesh(models.canopy.geometry,models.canopy.material);
      window.name='windscreen';
      group.add(window);
    }
    if (asset.plume) {
      const exhaustMesh=new Thrusters(asset.plume,jet);
      exhaustMesh.name='thrusters';
      exhaustMesh.visible=false;
      exhaustMesh.renderOrder=3;
      exhaustMesh.userData.power=0;
      group.add(exhaustMesh);
    }
    return group;
  }
  function thrust(group,power,time) {
    clock.value=time;
    let fx=effects.get(group);
    if (fx===undefined) {
      fx=group.getObjectByName('thrusters') || null;
      effects.set(group,fx);
    }
    if (!fx) return;
    fx.visible=power>.001;
    fx.userData.power=Math.max(0,Math.min(1,power));
  }
  return { make, thrust };
}
