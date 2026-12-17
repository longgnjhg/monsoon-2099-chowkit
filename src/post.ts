import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import type { PostFxState } from './vfx-math'

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv=uv;
  gl_Position=vec4(position.xy,0.,1.);
}`

const defaultFx: PostFxState = {
  chromatic: 0,
  bloomBoost: 1,
  lensRain: 0.55,
  speedLines: 0,
  vignette: 0.64,
}

// Keep the mirror, hands and additive emitters in linear light. Extract
// highlights before reducing their resolution, synthesize subtle anamorphic
// neon streaks, peripheral lens rain refraction, and tone map just once.
export class Post {
  readonly scene: T.WebGLRenderTarget
  private levels: T.WebGLRenderTarget[]
  private quad = new FullScreenQuad()
  private reduce = new T.ShaderMaterial({
    vertexShader,
    depthTest: false,
    depthWrite: false,
    uniforms: { source: { value: null as T.Texture | null }, threshold: { value: 0 } },
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D source;
      uniform float threshold;
      vec3 sampleLight(vec2 p){
        vec3 c=texture2D(source,p).rgb;
        float hot=max(c.r,max(c.g,c.b));
        return c*smoothstep(threshold*.38,threshold+.0001,hot);
      }
      void main(){
        vec2 h=.85/vec2(textureSize(source,0));
        vec3 sum=sampleLight(vUv)*.24
                +(sampleLight(vUv+h)+sampleLight(vUv-h)
                +sampleLight(vUv+vec2(h.x,-h.y))+sampleLight(vUv+vec2(-h.x,h.y)))*.19;
        gl_FragColor=vec4(sum,1.);
      }`,
  })
  private combine: T.ShaderMaterial
  constructor(private renderer: T.WebGLRenderer) {
    const hdr = renderer.extensions.has('EXT_color_buffer_float')
    const type = hdr ? T.HalfFloatType : T.UnsignedByteType
    this.scene = new T.WebGLRenderTarget(1, 1, { type })
    this.levels = Array.from({ length: 4 }, () => new T.WebGLRenderTarget(1, 1, { type, depthBuffer: false }))
    this.combine = new T.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      vertexShader,
      uniforms: {
        beauty: { value: this.scene.texture },
        reticle: { value: new T.Vector3() },
        glow: { value: this.levels.map((rt) => rt.texture) },
        fx: { value: new T.Vector4(0, 1, 0, 0.64) },
        lens: { value: new T.Vector2(0, 0.55) },
      },
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D beauty, glow[4];
        uniform vec3 reticle;
        uniform vec4 fx;   // x: chromatic, y: bloomBoost, z: speedLines, w: vignette
        uniform vec2 lens; // x: clock, y: lensRain

        float hash21(vec2 p){
          p=fract(p*vec2(234.34,435.345));
          p+=dot(p,p+34.23);
          return fract(p.x*p.y);
        }

        // Subtle falling raindrop beads on the outer edges of the camera lens.
        vec3 lensDrop(vec2 uv, float t, float scale){
          vec2 st=uv*vec2(scale,scale*.52);
          st.y+=t*(.38+.14*scale*.04);
          vec2 id=floor(st);
          float n=hash21(id);
          vec2 gv=fract(st)-.5;
          float dropY=sin(t*.85+n*6.2831)*.28;
          vec2 dropPos=vec2((n-.5)*.45,dropY);
          float d=length((gv-dropPos)*vec2(1.,1.45));
          float drop=smoothstep(.16,.04,d)*step(.56,n);
          // Thin wet trail above the bead
          float trail=smoothstep(.045,.008,abs(gv.x-dropPos.x))*smoothstep(dropPos.y,dropPos.y+.42,gv.y)*smoothstep(.5,.05,gv.y)*step(.56,n);
          vec2 normal=(gv-dropPos)*drop;
          return vec3(normal,clamp(drop+trail*.45,0.,1.));
        }

        void main(){
          vec2 p=vUv-.5;
          float edgeDist=length(p);
          float edgeMask=smoothstep(.26,.68,edgeDist);

          // Peripheral lens raindrop refraction (keeps central reticle crisp)
          vec2 uv=vUv;
          float dropHighlight=0.;
          if(lens.y>.05 && edgeMask>.01){
            vec3 d1=lensDrop(vUv,lens.x,14.);
            vec3 d2=lensDrop(vUv+vec2(.37,.19),lens.x*1.25,24.);
            vec2 refractOff=(d1.xy*.024+d2.xy*.014)*edgeMask*lens.y;
            uv=clamp(vUv-refractOff,vec2(.001),vec2(.999));
            dropHighlight=(d1.z*.55+d2.z*.38)*edgeMask*lens.y;
          }

          // Dynamic radial chromatic aberration on damage, dodge, recoil, thunder
          float chroma=fx.x*.0095*smoothstep(.12,.72,edgeDist);
          vec3 col;
          if(chroma>.0002){
            vec2 off=p*chroma;
            col.r=texture2D(beauty,clamp(uv+off,vec2(.001),vec2(.999))).r;
            col.g=texture2D(beauty,uv).g;
            col.b=texture2D(beauty,clamp(uv-off,vec2(.001),vec2(.999))).b;
          } else {
            col=texture2D(beauty,uv).rgb;
          }

          // Multi-tier HDR bloom + restrained horizontal anamorphic neon streaks
          vec3 g0=texture2D(glow[0],uv).rgb;
          vec3 g1=texture2D(glow[1],uv).rgb;
          vec3 g2=texture2D(glow[2],uv).rgb;
          vec3 g3=texture2D(glow[3],uv).rgb;
          vec3 streak=(texture2D(glow[1],clamp(uv+vec2(.022,0.),vec2(0.),vec2(1.))).rgb
                      +texture2D(glow[1],clamp(uv-vec2(.022,0.),vec2(0.),vec2(1.))).rgb
                      +texture2D(glow[2],clamp(uv+vec2(.052,0.),vec2(0.),vec2(1.))).rgb*.7
                      +texture2D(glow[2],clamp(uv-vec2(.052,0.),vec2(0.),vec2(1.))).rgb*.7)*.024;
          // Cool-cyan anamorphic cinema glass tint
          streak*=vec3(.86,1.04,1.16);
          vec3 bloom=(g0*.05+g1*.072+g2*.105+g3*.16+streak)*fx.y;
          // Soft-knee compress extreme bloom energy so close flares never white-out the screen
          bloom=bloom/(1.+bloom*.42);

          // Subtle catchlight on wet lens droplets from bright bloom energy
          if(dropHighlight>.01){
            col+=bloom*dropHighlight*.85+vec3(.16,.38,.52)*dropHighlight*.04;
          }

          // Radial wind/speed streaks during dodge-dash or sprint
          if(fx.z>.02 && edgeMask>.01){
            float ang=atan(p.y,p.x);
            float rayHash=sin(ang*38.+floor(lens.x*24.)*1.7)*sin(ang*17.-lens.x*18.);
            float line=smoothstep(.45,.96,rayHash)*edgeMask*fx.z;
            bloom+=vec3(.22,.78,1.05)*line*.26;
          }

          // Reticle luminance shield during lightning storms so aiming stays readable
          if(reticle.z>0.){
            vec2 size=vec2(textureSize(beauty,0));
            float radius=length((vUv-reticle.xy)*size)/min(size.x,size.y);
            float shield=(1.-smoothstep(.035,.23,radius))*reticle.z;
            float peak=max(col.r,max(col.g,col.b));
            col/=1.+shield*max(0.,peak-.45);
            bloom*=1.-.84*shield;
          }

          float vig=1.06-fx.w*dot(p,p);
          gl_FragColor=vec4((col+bloom)*vig,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>

          vec3 c=gl_FragColor.rgb;
          float luma=dot(c,vec3(.2126,.7152,.0722));
          // Subtle cinema split-grade: deep teal-indigo shadows, crisp luminous highlights
          vec3 shadowTint=vec3(.93,.98,1.05);
          vec3 highTint=vec3(1.03,1.0,1.01);
          c*=mix(shadowTint,highTint,smoothstep(.15,.78,luma));
          float grain=fract(52.982*fract(dot(gl_FragCoord.xy+fract(lens.x*13.7)*173.,vec2(.06711,.00583))));
          gl_FragColor.rgb=mix(vec3(luma),c,1.18)+(grain-.5)*.014;
        }`,
    })
  }
  resize(w: number, h: number, high: boolean, aa: boolean) {
    const samples = aa ? Math.min(4, this.renderer.capabilities.maxSamples) : 0
    if (this.scene.samples !== samples) {
      this.scene.dispose()
      this.scene.samples = samples
    }
    this.scene.setSize(w, h)
    let scale = high ? 2 : 4
    for (const rt of this.levels) {
      rt.setSize(Math.ceil(w / scale), Math.ceil(h / scale))
      scale *= 2
    }
  }
  finish(aim: T.Vector2 | undefined, storm: number, state: PostFxState = defaultFx, clock = 0, high = true) {
    const reticle = this.combine.uniforms.reticle.value
    if (aim) reticle.set(.5 + aim.x * .5, .5 + aim.y * .5, Math.min(1, storm * 3))
    else reticle.z = 0
    this.combine.uniforms.fx.value.set(
      state.chromatic,
      state.bloomBoost,
      state.speedLines,
      state.vignette,
    )
    this.combine.uniforms.lens.value.set(clock, high ? state.lensRain : 0)
    this.quad.material = this.reduce
    let prev = this.scene
    for (const level of this.levels) {
      this.reduce.uniforms.threshold.value = prev === this.scene ? 0.98 : 0
      this.reduce.uniforms.source.value = prev.texture
      this.renderer.setRenderTarget(level)
      this.quad.render(this.renderer)
      prev = level
    }
    this.renderer.setRenderTarget(null)
    this.quad.material = this.combine
    this.quad.render(this.renderer)
  }
}
