import * as T from 'three'
import { texture, vec, type Assets, seeded } from './assets'
import { Post } from './post'
import * as shader from './shaders'
import type { PostFxState } from './vfx-math'

type Ripple = { x: number; z: number; age: number; life: number; radius: number }

export class Graphics {
  renderer: T.WebGLRenderer
  camera = new T.PerspectiveCamera(67, 1, 0.035, 260)
  scene = new T.Scene()
  hands = new T.Scene()
  mirrorCam = this.camera.clone()
  reflection = new T.WebGLRenderTarget(512, 256)
  private post: Post
  private key = new T.DirectionalLight(0xbbeeff, 1)
  private rippleList: Ripple[] = []
  private rippleUniforms = Array.from({ length: 4 }, () => new T.Vector4(0, 0, 2, 1))
  private torchBeam: T.Mesh
  effects = {
    roadTex: texture('/road.webp'),
    clouds: texture('/cloud.png'),
    clock: { value: 0 },
    storm: { value: 0 },
    flash: { value: 0 },
    flashColor: { value: vec(1.6, 0.67, 0.21) },
    muzzle: { value: vec() },
    injury: { value: 0 },
    lamp: { value: 0 },
    aimDir: { value: vec() },
    flare: { value: vec(0, -100, 0) },
    prop: { value: 0 },
    skyline: { value: 0 },
  }
  cityMat = this.material({})
  propMat = this.material({ prop: { value: 1 } })
  towerMat = this.material({ skyline: { value: 1 } })
  floor: T.Mesh
  sky: T.Mesh
  rain: T.LineSegments
  high = true
  software = false
  readonly resolution = new T.Vector2()
  private frame = 0
  material(extra: Record<string, T.IUniform>) {
    return new T.ShaderMaterial({
      vertexShader: shader.cityVert,
      fragmentShader: shader.cityFrag,
      lights: true,
      uniforms: { ...T.UniformsUtils.clone(T.UniformsLib.lights), ...this.effects, ...extra },
      side: T.FrontSide,
    })
  }
  constructor(
    canvas: HTMLCanvasElement,
    public assets: Assets,
  ) {
    const probe = document.createElement('canvas').getContext('webgl2')
    if (!probe) throw new Error('This game requires WebGL 2.')
    const debug = probe.getExtension('WEBGL_debug_renderer_info')
    this.software =
      !!debug && /swiftshader|llvmpipe|software/i.test(probe.getParameter(debug.UNMASKED_RENDERER_WEBGL))
    probe.getExtension('WEBGL_lose_context')?.loseContext()
    this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
    })
    this.renderer.autoClear = false
    this.renderer.toneMapping = T.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.02
    this.post = new Post(this.renderer)
    this.reflection.texture.type = this.post.scene.texture.type
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFSoftShadowMap
    // The mirror and main views share a single light-space depth pass.
    this.renderer.shadowMap.autoUpdate = false
    this.key.castShadow = true
    const shadow = this.key.shadow
    shadow.mapSize.set(2048, 2048)
    shadow.bias = -0.00035
    shadow.normalBias = 0.025
    Object.assign(shadow.camera, { left: -17, right: 17, bottom: -17, top: 17, near: 1, far: 88 })
    shadow.camera.updateProjectionMatrix()
    this.scene.add(this.key, this.key.target)
    this.camera.rotation.order = 'YXZ'
    this.scene.add(this.camera)
    this.sky = new T.Mesh(
      new T.SphereGeometry(218, 32, 20),
      new T.ShaderMaterial({
        vertexShader: shader.worldVert,
        fragmentShader: shader.skyFrag,
        side: T.BackSide,
        depthWrite: false,
        uniforms: this.effects,
      }),
    )
    this.sky.renderOrder = 10
    this.floor = new T.Mesh(
      new T.PlaneGeometry(220, 220),
      new T.ShaderMaterial({
        vertexShader: shader.worldVert,
        fragmentShader: shader.waterFrag,
        lights: true,
        uniforms: {
          ...T.UniformsUtils.clone(T.UniformsLib.lights),
          ...this.effects,
          res: { value: this.resolution },
          mirror: { value: this.reflection.texture },
          ripples: { value: this.rippleUniforms },
        },
      }),
    )
    this.floor.receiveShadow = true
    this.floor.rotation.x = -Math.PI / 2
    this.floor.renderOrder = -2

    // Volumetric flashlight haze cone cutting through the monsoon rain
    const beamGeo = new T.CylinderGeometry(0.08, 2.35, 16, 20, 1, true)
    beamGeo.translate(0, -8, 0)
    beamGeo.rotateX(Math.PI / 2)
    this.torchBeam = new T.Mesh(
      beamGeo,
      new T.ShaderMaterial({
        uniforms: this.effects,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying vec3 vNormal;
          varying vec3 vViewDir;
          varying vec3 wp;
          void main(){
            vUv=uv;
            vec4 worldPos=modelMatrix*vec4(position,1.);
            wp=worldPos.xyz;
            vNormal=normalize(mat3(modelMatrix)*normal);
            vViewDir=normalize(cameraPosition-wp);
            gl_Position=projectionMatrix*viewMatrix*worldPos;
          }`,
        fragmentShader: /* glsl */ `
          varying vec2 vUv;
          varying vec3 vNormal;
          varying vec3 vViewDir;
          varying vec3 wp;
          uniform sampler2D clouds;
          uniform float clock, lamp;
          void main(){
            float along=1.-vUv.y;
            float fade=smoothstep(0.,.18,along)*pow(1.-along,1.85);
            float edge=pow(abs(dot(normalize(vNormal),normalize(vViewDir))),2.2);
            float mistTex=texture2D(clouds,vec2(vUv.x*2.2+clock*.05,along*1.6-clock*.18)).r;
            float rainDrift=texture2D(clouds,vec2(wp.x*.22,wp.y*.16+clock*.65)).r;
            float alpha=fade*edge*(.028+.048*mistTex+.026*rainDrift)*lamp;
            gl_FragColor=vec4(vec3(.68,.92,1.12),alpha);
          }`,
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
        side: T.DoubleSide,
      }),
    )
    this.torchBeam.position.set(0.22, -0.16, -1.15)
    this.torchBeam.visible = false
    this.torchBeam.renderOrder = 14
    this.camera.add(this.torchBeam)

    const drops = new T.BufferGeometry()
    const random = seeded(8732)
    const pts = [],
      seeds = [],
      uv = []
    for (let j = 0; j < 7600; j++) {
      const s = random()
      const span = s < 0.25 ? 15 : s < 0.76 ? 36 : 64
      const p = [random() * span, random() * 18, random() * span]
      pts.push(...p, ...p)
      seeds.push(s, s)
      uv.push(0, 0, 0, 1)
    }
    drops.setAttribute('position', new T.Float32BufferAttribute(pts, 3))
    drops.setAttribute('seed', new T.Float32BufferAttribute(seeds, 1))
    drops.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    this.rain = new T.LineSegments(
      drops,
      new T.ShaderMaterial({
        vertexShader: shader.rainVert,
        fragmentShader: shader.rainFrag,
        uniforms: this.effects,
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
      }),
    )
    this.rain.frustumCulled = false
    this.rain.renderOrder = 10
    this.scene.add(this.sky, this.floor, this.rain)
    this.resize()
  }
  addRipple(x: number, z: number, radius = 1.6, life = 0.72) {
    if (this.rippleList.length >= 4) this.rippleList.shift()
    this.rippleList.push({ x, z, age: 0, life, radius })
  }
  stepRipples(dt: number) {
    for (let i = this.rippleList.length - 1; i >= 0; i--) {
      this.rippleList[i].age += dt
      if (this.rippleList[i].age >= this.rippleList[i].life) this.rippleList.splice(i, 1)
    }
    for (let i = 0; i < 4; i++) {
      const r = this.rippleList[i]
      if (r) this.rippleUniforms[i].set(r.x, r.z, r.age / r.life, r.radius)
      else this.rippleUniforms[i].set(0, 0, 2, 1)
    }
  }
  clearRipples() {
    this.rippleList.length = 0
    for (let i = 0; i < 4; i++) this.rippleUniforms[i].set(0, 0, 2, 1)
  }
  resize(captureWidth?: number, captureHeight?: number) {
    const width = captureWidth ?? innerWidth,
      height = captureHeight ?? innerHeight
    // Switching quality recompiles only the two surfaces with expensive shading.
    for (const m of [this.cityMat, this.floor.material as T.ShaderMaterial]) {
      if (Boolean(m.defines.ECONOMY) === this.high) {
        m.defines.ECONOMY = this.high ? 0 : 1
        m.needsUpdate = true
      }
    }
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    const budget = this.high ? 2304000 : this.software ? 320000 : 950000
    const ratio = captureWidth
      ? 1
      : Math.min(devicePixelRatio, this.high ? 1.4 : 1, Math.sqrt(budget / (width * height)))
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(width, height, false)
    this.renderer.getDrawingBufferSize(this.resolution)
    this.post.resize(this.resolution.x, this.resolution.y, this.high, this.high && !this.software)
    const fraction = this.high ? 0.65 : 0.42
    this.reflection.setSize(Math.ceil(this.resolution.x * fraction), Math.ceil(this.resolution.y * fraction))
    this.rain.geometry.setDrawRange(0, this.high ? 15200 : 5300)
    this.frame = 0
  }
  afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    gl.flush()
    const poll = () => {
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED
      if (state === gl.UNSIGNALED) {
        window.setTimeout(poll, 5)
      } else {
        if (sync) gl.deleteSync(sync)
        window.setTimeout(cb, 80)
      }
    }
    window.setTimeout(poll, 5)
  }
  render(armed = true, aim?: T.Vector2, postFx?: PostFxState) {
    const { renderer: r, camera: c, mirrorCam: m, scene: s } = this
    c.getWorldDirection(this.effects.aimDir.value)
    this.sky.position.copy(c.position)
    this.torchBeam.visible = this.effects.lamp.value > 0.5
    const storm = this.effects.storm.value > 0
    const target = this.key.target.position
    target.set(0, 0, Math.round(c.position.z + this.effects.aimDir.value.z * 9))
    this.key.position.copy(target).add(vec(-12, 34, -23))
    r.shadowMap.needsUpdate = this.high || storm || !this.key.shadow.map
    this.key.shadow.intensity = this.high || storm ? 1 : 0
    if (
      this.high || storm ||
      this.frame++ % (this.software ? 4 : 2) === 0 ||
      Math.abs(m.rotation.y - c.rotation.y) > 0.029 ||
      Math.abs(m.rotation.x + c.rotation.x) > 0.029
    ) {
      m.copy(c)
      m.position.y = -c.position.y
      m.rotation.x = -c.rotation.x
      m.rotation.z = -c.rotation.z
      const hadBeam = this.torchBeam.visible
      this.floor.visible = this.rain.visible = this.torchBeam.visible = false
      r.setRenderTarget(this.reflection)
      r.clear()
      r.render(s, m)
      this.floor.visible = this.rain.visible = true
      this.torchBeam.visible = hadBeam
    }
    r.setRenderTarget(this.post.scene)
    r.clear()
    r.render(s, c)
    if (armed) {
      r.clearDepth()
      r.render(this.hands, c)
    }
    this.post.finish(aim, this.effects.storm.value, postFx, this.effects.clock.value, this.high)
  }
}
