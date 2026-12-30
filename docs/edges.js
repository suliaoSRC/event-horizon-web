import * as T from './vendor/three.module.min.js'

// High quality only. Sample the completed display image, never the HUD.
// Blend along the tangent of bright edges and preserve isolated star pixels.
export class EdgeFilter{
  constructor(){
    const material=new T.ShaderMaterial({
      uniforms:{frame:{value:null},pixel:{value:new T.Vector2()}},
      depthTest:false,depthWrite:false,toneMapped:false,
      vertexShader:`varying vec2 p;
        void main(){p=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader:`uniform sampler2D frame;
        uniform vec2 pixel;
        varying vec2 p;
        float light(vec2 dir){return dot(texture2D(frame,p+pixel*dir).rgb,vec3(.25,.625,.125));}
        void main(){
          vec3 col=texture2D(frame,p).rgb;
          float c=dot(col,vec3(.25,.625,.125));
          float a=light(vec2(-1.,1.)),b=light(vec2(1.,1.));
          float d=light(vec2(-1.,-1.)),e=light(vec2(1.,-1.));
          float lo=min(min(a,b),min(d,e)),hi=max(max(a,b),max(d,e));
          vec2 edge=vec2(d+e-a-b,a+d-b-e);
          if(hi-lo>max(.042,hi*.105)&&dot(edge,edge)>.008){
            float lengthScale=max(.09,min(abs(edge.x),abs(edge.y))+.052);
            vec2 span=clamp(edge/lengthScale,vec2(-5.),vec2(5.))*pixel;
            vec3 mid=.5*(texture2D(frame,p+span*.18).rgb+texture2D(frame,p-span*.18).rgb);
            vec3 wide=mid*.5+.25*(texture2D(frame,p+span*.5).rgb+texture2D(frame,p-span*.5).rgb);
            float w=dot(wide,vec3(.25,.625,.125));
            col=mix(col,w<min(c,lo)||w>max(c,hi)?mid:wide,.79);
          }
          gl_FragColor=vec4(col,1.);
        }`
    })
    this.quad=new T.Mesh(new T.PlaneGeometry(2,2),material)
    this.quad.frustumCulled=false
    this.camera=new T.Camera()
  }
  render(renderer){
    if(this.disabled)return
    const {width,height}=renderer.domElement
    const resize=this.image?.image.width!==width||this.image?.image.height!==height
    if(resize){
      this.image?.dispose()
      this.image=new T.FramebufferTexture(width,height)
      // The game's back buffer is opaque. WebGL cannot copy RGB into RGBA.
      this.image.format=T.RGBFormat
      this.image.internalFormat='RGB8'
      this.image.magFilter=this.image.minFilter=T.LinearFilter
      const u=this.quad.material.uniforms
      u.frame.value=this.image
      u.pixel.value.set(1/width,1/height)
    }
    renderer.copyFramebufferToTexture(this.image)
    // A driver without RGB8 framebuffer copy support can still show the
    // high-resolution scene. Check only on allocation, never per frame.
    if(resize&&renderer.getContext().getError()!==0){
      this.disabled=true;this.image.dispose()
      return
    }
    renderer.render(this.quad,this.camera)
  }
  dispose(){
    this.image?.dispose()
    this.quad.geometry.dispose()
    this.quad.material.dispose()
  }
}
