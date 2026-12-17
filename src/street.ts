import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { canvasMap, rgb, seeded, tint, transform, vec } from './assets'
import { Graphics } from './graphics'
import { worldVert } from './shaders'
import { monorailPosition } from './anim-math'

export type Block = { x: number; z: number; w: number; d: number }
type Batch = { geo: T.BufferGeometry; mat: T.Material; locations: T.Matrix4[]; colors: T.Color[] }
const pink = '#ff1258',
  aqua = '#18efff',
  gold = '#ff942a'
const pi = Math.PI
const rand = seeded(2099)
const plane = new T.PlaneGeometry()
const basicVert = /* glsl */ `
varying vec2 vUv;
varying vec3 wp;
void main(){
  vUv=uv;
  vec4 pos=vec4(position,1.);
  #ifdef USE_INSTANCING
   pos=instanceMatrix*pos;
  #endif
  wp=(modelMatrix*pos).xyz;
  gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
}`
export class Street {
  blocks: Block[] = []
  private cullers: Array<(p: T.Vector3, d: T.Vector3, limit: number, high: boolean) => void> = []
  private batches = new Map<string, Batch>()
  private glowData: number[][] = []
  private signs = new Map<string, T.ShaderMaterial>()
  private fire: T.Mesh[] = []
  private strike: T.Mesh
  private wasStorm = false
  private embers: T.Points
  private steam: T.InstancedMesh
  private cityGlow: T.InstancedMesh
  private monorail: T.Group
  constructor(private gfx: Graphics) {
    this.buildCity()
    this.buildSkyline()
    this.buildTraffic()
    this.monorail = this.buildMonorail()
    for (const [key, b] of this.batches) {
      const mesh = new T.InstancedMesh(b.geo, b.mat, b.locations.length)
      b.locations.forEach((m, i) => {
        mesh.setMatrixAt(i, m)
        if (b.colors[i]) mesh.setColorAt(i, b.colors[i])
      })
      if (b.mat === gfx.cityMat) {
        mesh.receiveShadow = true
        mesh.castShadow = key !== 'blocks1' && !key.startsWith('cylinder')
      }
      if (gfx.assets[key]) {
        const house = key.startsWith('shophouse')
        const margin = house ? 9 : key === 'rapidkl' ? 6 : 3
        mesh.frustumCulled = false
        const pos = vec()
        this.cullers.push((cam, dir, limit, high) => {
          const far = high ? 70 : house ? 29 : 36
          let count = 0
          for (const m of b.locations) {
            pos.setFromMatrixPosition(m).sub(cam)
            const depth = pos.x * dir.x + pos.z * dir.z
            if (
              depth < -margin ||
              depth > far ||
              Math.abs(pos.z * dir.x - pos.x * dir.z) > Math.max(depth, 0) * limit + margin
            )
              continue
            mesh.setMatrixAt(count++, m)
          }
          mesh.count = count
          mesh.visible = count > 0
          mesh.instanceMatrix.needsUpdate = true
        })
      }
      if (b.mat === gfx.towerMat) mesh.renderOrder = 5
      gfx.scene.add(mesh)
    }
    this.cityGlow = this.glows()
    this.strike = this.lightning()
    this.steam = this.steamVents()
    const sparks = new T.BufferGeometry()
    const pts = []
    const sparkSeeds = []
    for (const f of this.fire) {
      for (let i = 0; i < 110; i++) {
        pts.push(f.position.x + rand() * 2.2 - 1.1, rand() * 3.4, f.position.z + rand() * 2.2 - 1.1)
        sparkSeeds.push(rand())
      }
    }
    sparks.setAttribute('position', new T.Float32BufferAttribute(pts, 3))
    sparks.setAttribute('seed', new T.Float32BufferAttribute(sparkSeeds, 1))
    this.embers = new T.Points(
      sparks,
      new T.ShaderMaterial({
        vertexShader: `uniform float clock;
      attribute float seed;
      varying float vAge;
      varying float vSeed;
      void main(){
         vec3 p=position;
         float age=fract(clock*(.48+.36*seed)+p.y*.5);
         vAge=age; vSeed=seed;
         p.y=.85+age*(3.8+seed*2.2);
         p.x-=age*(1.5+sin(clock*5.5+p.z+seed*12.)*.45);
         p.z+=cos(clock*4.2+seed*20.)*age*.38;
         vec4 mv=modelViewMatrix*vec4(p,1.);
         gl_Position=projectionMatrix*mv;
         gl_PointSize=clamp((64.+seed*32.)/-mv.z,1.5,9.)*(1.-age*.82);
      }`,
        fragmentShader: `varying float vAge;
      varying float vSeed;
      void main(){
         vec2 c=gl_PointCoord-.5;
         float d=dot(c,c);
         if(d>.25) discard;
         float core=exp(-d*14.);
         float glow=smoothstep(.25,0.,d);
         vec3 hot=mix(vec3(1.9,1.25,.35),vec3(1.25,.28,.04),smoothstep(0.,.75,vAge));
         float pulse=.75+.25*sin(vSeed*40.+vAge*18.);
         gl_FragColor=vec4(hot*(core*1.6+glow*.65)*pulse,(1.-vAge)*glow);
      }`,
        uniforms: gfx.effects,
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
      }),
    )
    gfx.scene.add(this.embers)
  }
  private instance(
    key: string,
    m: T.Matrix4,
    geometry?: T.BufferGeometry,
    material?: T.Material,
    color?: T.Color,
  ) {
    let b = this.batches.get(key)
    if (!b) {
      b = {
        geo: geometry ?? this.gfx.assets[key],
        mat: material ?? this.gfx.cityMat,
        locations: [],
        colors: [],
      }
      this.batches.set(key, b)
    }
    b.locations.push(m)
    if (color) b.colors.push(color)
  }
  private box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string,
    lit = 0,
    yaw = 0,
    tilt = 0,
  ) {
    const key = 'blocks' + lit
    const g = this.batches.has(key) ? undefined : tint(new T.BoxGeometry(), rgb('#ffffff'), lit)
    this.instance(key, transform(x, y, z, yaw, w, h, d, 0, tilt), g, undefined, rgb(color))
  }
  private glow(x: number, y: number, z: number, w: number, h: number, col: string, alpha: number, mode = 0) {
    const c = rgb(col)
    this.glowData.push([x, y, z, w, h, c.r * alpha, c.g * alpha, c.b * alpha, mode])
  }
  private glows() {
    const geo = new T.PlaneGeometry()
    const n = this.glowData.length
    geo.setAttribute(
      'mode',
      new T.InstancedBufferAttribute(new Float32Array(this.glowData.map((d) => d[8])), 1),
    )
    const g = new T.InstancedMesh(
      geo,
      new T.ShaderMaterial({
        vertexShader: `
        varying vec2 vUv;
        varying vec3 colorOut;
        uniform float clock;
        attribute float mode;
        varying float kind;
        void main(){
          vUv=uv;kind=mode;
          vec4 mv=viewMatrix*instanceMatrix[3];
          mv.xy+=position.xy*vec2(instanceMatrix[0][0],instanceMatrix[1][1]);
          colorOut=instanceColor;
          if(mode==1.)colorOut*=.9+.11*sin(23.*clock)+.078*cos(17.*clock);
          if(mode==3.){
            float phase=fract(clock*1.45+instanceMatrix[3].z*.07);
            float blink=smoothstep(0.,.06,phase)*(1.-smoothstep(.38,.46,phase));
            colorOut*=blink*1.45;
          }
          if(mode==4.){
            float pulse=.22+.78*pow(.5+.5*sin(clock*2.2+instanceMatrix[3].x*.15),3.);
            colorOut*=pulse*1.35;
          }
          gl_Position=projectionMatrix*mv;
        }`,
        fragmentShader: `
        varying vec2 vUv;
        varying vec3 colorOut;
        varying float kind;
        uniform float clock;
        uniform sampler2D clouds;
        void main(){
          vec2 p=(vUv-.5)*2.;
          float d=dot(p,p);
          float a=max(0.,1.-d);
          if(kind==2.){
            float f=texture2D(clouds,p*.4+clock*vec2(.025,.003)).r;
            a*=a*f;
          }else a=a*a*a/(1.+7.*d);
          gl_FragColor=vec4(colorOut*colorOut*1.16,a);
        }`,
        uniforms: this.gfx.effects,
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
      }),
      n,
    )
    this.glowData.forEach(([x, y, z, w, h, r, gc, b], i) => {
      g.setMatrixAt(i, transform(x, y, z, 0, w, h, 1))
      g.setColorAt(i, new T.Color().setRGB(r, gc, b))
    })
    g.frustumCulled = false
    g.renderOrder = 4
    this.gfx.scene.add(g)
    return g
  }
  private sign(
    text: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    yaw: number,
    color: string,
    vertical = false,
    bright = true,
  ) {
    const id = text + color + vertical
    let mat = this.signs.get(id)
    if (!mat) {
      const width = vertical ? 160 : 1024,
        height = vertical ? 850 : Math.round((width * h) / w)
      const map = canvasMap(width, height, (c) => {
        c.fillStyle = '#090d18'
        c.fillRect(0, 0, width, height)
        c.shadowBlur = 22
        c.shadowColor = color
        c.lineWidth = 4
        c.strokeStyle = color
        c.strokeRect(7, 7, width - 14, height - 14)
        c.font =
          '400 ' +
          (vertical ? Math.min(width * 0.77, (height / text.length) * 0.86) : height * 0.78) +
          'px Anton'
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        for (let j = 0; j < 3; j++) {
          c.fillStyle = j < 2 ? color : '#fff4db'
          if (vertical)
            Array.from(text).forEach((letter, i) =>
              c.fillText(letter, width / 2, 17 + ((i + 0.5) * (height - 30)) / text.length, width * 0.86),
            )
          else c.fillText(text, width / 2, height * 0.538, width * 0.935)
        }
        c.shadowBlur = 0
        for (let i = 0; i < height; i += 5) {
          c.fillStyle = 'rgba(0,5,15,.17)'
          c.fillRect(0, i, width, 1)
        }
      })
      mat = new T.ShaderMaterial({
        vertexShader: basicVert,
        fragmentShader: `
        uniform sampler2D signage;
        varying vec2 vUv;
        varying vec3 wp;
        uniform float clock;
        void main(){
          float flicker=sin(clock*18.+wp.z*.64);
          float blink=sin(clock*3.+floor(wp.z*.21));
          float scan=.94+.06*sin(vUv.y*120.-clock*6.);
          float hum=.96+.04*sin(clock*11.+wp.z*1.7);
          float d=length(cameraPosition-wp);
          vec3 col=texture2D(signage,vUv).rgb;
          col*=(blink>.958&&flicker>.2?.19:1.08)*scan*hum;
          col=mix(col,vec3(.064,.21,.26),smoothstep(8.,70.,d));
          gl_FragColor=vec4(col*col*2.52,1.);
        }`,
        uniforms: { ...this.gfx.effects, signage: { value: map } },
        side: T.DoubleSide,
      })
      this.signs.set(id, mat)
    }
    this.instance(id, transform(x, y, z, yaw, w, h, 1), plane, mat)
    if (bright)
      this.glow(
        x + Math.sin(yaw) * 0.35,
        y,
        z + Math.cos(yaw) * 0.35,
        w * 1.24 + 2,
        h * 1.62 + 2,
        color,
        0.39,
      )
  }
  private buildCity() {
    const labels = [
      'KEDAI UBAT',
      'RESTORAN 24 JAM',
      'PASAR MALAM',
      'KOPI AIS',
      'PASAR CHOW KIT',
      'KEDAI RUNCIT',
    ]
    // Integrate the light scattered in the mist inside a tapered volume.
    // The closed mesh limits fragment work to pixels under each fixture.
    const cone = new T.CylinderGeometry(.25, 2.58, 7.36, 20).translate(0, -3.68, 0)
    const shaft = new T.ShaderMaterial({
      uniforms: this.gfx.effects,
      vertexShader: `
        varying vec3 wp, source;
        void main(){
          source=instanceMatrix[3].xyz;
          wp=position+source;
          gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
        }`,
      fragmentShader: `
        varying vec3 wp, source;
        uniform sampler2D clouds;
        uniform float clock, storm;
        void main(){
          vec3 ray=normalize(wp-cameraPosition);
          vec3 p=wp-source;
          float density=0.;
          float stride=.45;
          for(int j=0;j<12;j++){
            p+=ray*stride;
            float h=-p.y;
            float rad=.25+.317*h;
            float profile=1.-smoothstep(.0,rad,length(p.xz));
            density+=profile*step(.0,h)*(1.-smoothstep(5.,7.37,h))/(.42+.16*h*h);
          }
          float noise=texture2D(clouds,(wp.xy+wp.zy)*.079+clock*vec2(.018,.055)).r;
          float rainSpark=texture2D(clouds,vec2(wp.x*.35+wp.z*.25,wp.y*.18+clock*.95)).r;
          vec3 shaftCol=vec3(.24,.68,1.08)+storm*vec3(.18,.28,.36);
          gl_FragColor=vec4(shaftCol,density*(.068+.082*noise+.04*rainSpark));
        }`,
      transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    })
    for (const s of [-1, 1]) {
      const yaw = (-s * pi) / 2
      this.box(s * 10.48, 0.054, 0, 3.5, 0.23, 124, '#585c62')
      for (let i = -8; i <= 8; i++) {
        const z = i * 7.5
        this.instance('shophouse' + Math.floor(rand() * 3), transform(11.69 * s, 0.14, z, yaw))
        const c = (i + (s > 0 ? 1 : 0)) % 2 === 0 ? aqua : pink
        this.sign(labels[(i + 24 + (s > 0 ? 4 : 1)) % 6], s * 9.514, 4, z, 7.15, 0.91, yaw, c)
        this.glow(8.65 * s, 2.93, z, 4.2, 5.3, c, 0.32)
        this.box(s * 9.7, 3.39, z, 0.08, 0.067, 7.06, c, 1)
        if (i % 2 === 0) {
          this.instance('lamp', transform(s * 8.6, 0, z - 3.3, yaw))
          this.glow(6.27 * s, 7.18, z - 3.32, 4, 4, '#72eeff', 0.42)
          this.glow(6.27 * s, 7.3, z - 3.32, 4, 0.36, '#83faff', 0.72)
          this.instance('light cones', transform(s * 6.31, 7.36, z - 3.3), cone, shaft)
        }
        if ((s > 0 && i % 2 === 0) || (s < 0 && i % 2)) {
          const hotel = i % 4 === 0
          const txt = hotel ? 'HOTEL' : i % 3 === 0 ? 'MAMAK' : 'PASAR'
          const tint = hotel ? pink : i % 3 === 0 ? gold : aqua
          this.box(s * 8.24, 7.29, z, 1.31, 5.23, 0.32, '#251b2d')
          this.box(s * 9.48, 9.39, z, 3, 0.13, 0.14, '#27303c')
          this.sign(txt, s * 8.24, 7.29, z + 0.169, 1.24, 5.14, 0, tint, true)
          this.sign(txt, s * 8.24, 7.29, z - 0.169, 1.24, 5.14, pi, tint, true)
          this.glow(s * 8.22, 7.3, z + 0.33, 3.1, 8.3, tint, 0.46)
        }
        if (i % 3 === -1 || i % 3 === 1) {
          this.instance('mamak', transform(s * 7.67, 0, z + 0.33, yaw))
          this.glow(s * 7.4, 1.54, z, 3.4, 2.86, gold, 0.42)
          this.blocks.push({ x: s * 7.7, z: z + 0.33, w: 0.8, d: 1.5 })
        }
      }
      for (let i = 0; i < 28; i++) {
        const x = s * (16.2 + rand() * 12),
          z = rand() * 148 - 74,
          h = 12 + rand() * 35
        this.instance(
          'towers',
          transform(x, h / 2, z, 0, 5 + rand() * 6, h, 5 + rand() * 6),
          new T.BoxGeometry(),
          this.gfx.towerMat,
        )
        if (i % 3 === 0) this.box(x, h + 0.05, z, 6, 0.19, 6.93, rand() < 0.5 ? pink : aqua, 1)
      }
    }
    // Monorail guideway and piers
    for (let i = -4; i <= 4; i++) {
      const z = 15 * i - 1.6
      this.box(-5.87, 3.8, z, 1.07, 7.6, 1.26, '#827a78')
      this.blocks.push({ x: -5.87, z, w: 0.54, d: 0.63 })
      for (const s of [-1, 1]) {
        this.box(-5.87 + s * 0.94, 6.74, z, 0.54, 3.15, 1.23, '#857977', 0, 0, -s * 0.82)
        this.box(-5.87 + s * 1.53, 8.76, z, 0.22, 1.02, 15, '#5a6373')
        this.box(-5.87 + s * 1.6, 8.44, z, 0.135, 0.054, 15, aqua, 1)
      }
      this.box(-5.87, 7.95, z, 3.21, 0.85, 15, '#68606a')
      this.box(-5.87, 9.3, z, 1.08, 1.85, 15, '#5e5551')
      this.box(-5.87, 2.27, z, 1.12, 0.084, 1.31, '#ff3060', 1)
      if (i % 2 === 0) {
        this.box(-3.04, 6.42, z, 4.84, 1.36, 0.17, '#1e373a')
        this.sign('CHOW KIT', -3.04, 6.42, z + 0.091, 4.77, 1.26, 0, aqua)
        this.sign('CHOW KIT', -3.04, 6.42, z - 0.091, 4.77, 1.26, pi, aqua)
        this.box(-3.04, 5.33, z, 4.84, .76, .17, '#1e263a')
        for (const face of [-1, 1])
          this.sign('MONORAIL', -3.04, 5.33, z + face * .091, 4.77, .72, face < 0 ? pi : 0, pink)
        for (const x of [-4.92, -1.37]) this.box(x, 7.35, z, .079, 1.18, .09, '#485463')
      }
    }
    for (const z of [-25, 2.86, 33]) {
      this.box(7.02, 5.13, z, 3.86, 1.13, .24, '#222136')
      for (const face of [-1, 1])
        this.sign('BAZAAR', 7.02, 5.13, z + face * .129, 3.8, 1.06, face < 0 ? pi : 0, gold)
      for (const y of [4.71, 5.53]) this.box(9.79, y, z, 2, .1, .12, '#535668')
      this.box(8.63, 6, z, 3.31, .073, .11, '#535668', 0, 0, .25)
    }
    // Sagging lines over the avenue swaying gently in monsoon wind gusts
    const wire = new T.ShaderMaterial({
      uniforms: this.gfx.effects,
      vertexShader: /* glsl */ `
        uniform float clock;
        void main(){
          vec3 p=position;
          float span=1.-smoothstep(0.,10.,abs(p.x));
          float gust=sin(clock*2.4+p.z*.38)*0.19+sin(clock*5.1+p.z*.7)*0.05;
          p.z+=gust*span;
          p.y+=abs(gust)*0.12*span;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        }`,
      fragmentShader: `void main(){gl_FragColor=vec4(.043,.063,.106,1.);}`,
    })
    for (let i = 0; i < 9; i++) {
      const z = i * 14 - 51
      if (z > -54 && z < 22) continue
      for (let j = 0; j < 4; j++) {
        const y = 10 + rand() * 4
        const line = new T.CatmullRomCurve3([
          vec(-10, y + 1, z + j * 0.3),
          vec(-2, y - 1, z + 1),
          vec(10, y + rand() * 3, z + 2 + j * 0.51),
        ])
        this.gfx.scene.add(new T.Mesh(new T.TubeGeometry(line, 14, 0.018 + rand() * 0.02, 4), wire))
      }
    }
    for (let i = 0; i < 185; i++) {
      const x = rand() * 17 - 8.5,
        z = rand() * 80 - 40
      this.box(
        x,
        0.018,
        z,
        0.055 + rand() * 0.2,
        0.032 + rand() * 0.1,
        0.077 + rand() * 0.24,
        rand() > 0.48 ? '#777975' : '#313138',
        0,
        rand() * 6,
      )
    }
    for (let i = -5; i <= 5; i++) {
      this.glow(rand() * 7 - 3.5, 0.74, i * 8 - 4, 26, 5.64, i % 2 === 0 ? '#2cacbf' : '#7595c3', 0.26, 2)
    }
  }
  private buildSkyline() {
    const tube = (x: number, y: number, z: number, r: number, h: number, c: string, lit = 0) => {
      const key = 'cylinder' + lit
      this.instance(
        key,
        transform(x, y, z, 0, r, h, r),
        this.batches.has(key) ? undefined : tint(new T.CylinderGeometry(1, 1, 1, 12), rgb('#ffffff'), lit),
        undefined,
        rgb(c),
      )
    }
    for (let j = 0; j < 48; j++) {
      const x = rand() * 160 - 80,
        z = -(75 + rand() * 70),
        h = rand() * 12 + 4
      this.instance('towers', transform(x, h * 0.5, z, 0, 5 + rand() * 10, h, 6 + rand() * 5))
      this.instance('towers', transform(x, h * 0.8, -z, 0, 7, h * 1.6, 9))
    }
    for (const x of [-4.84, 4.84]) {
      for (let i = 0; i < 39; i++) {
        const y = 1.125 * i + 1,
          r = 3.39 - Math.max(0, i - 21) * 0.1 - Math.floor(i / 7) * 0.162
        tube(x, y, -99, r, 1.14, '#091526')
        tube(x, y + 0.47, -99, r + 0.22, 0.149, '#9feafc', 1)
        if (i < 31) tube(x - 1.1, y, -98, r * 0.95, 0.79, '#0b2337')
      }
      tube(x, 45.6, -99, 0.76, 3.47, '#acffff', 1)
      tube(x, 48.1, -99, 0.32, 2.12, '#79e5f8', 1)
      tube(x, 50.6, -99, 0.09, 4.88, '#afffff', 1)
      tube(x, 53.1, -99, 0.16, 0.37, pink, 1)
      this.glow(x, 45, -97, 7, 29, '#2efaff', 0.71)
      this.glow(x, 53.4, -98.5, 4.4, 4.4, '#ff2658', 0.92, 4)
    }
    this.box(0, 23, -99, 11, 1.1, 1.2, '#173746')
    this.box(0, 23.47, -99, 11, 0.51, 1.3, '#82edff', 1)
    for (const s of [-1, 1]) this.box(2.14 * s, 20.4, -99, 0.31, 6, 1, '#6bcbef', 1, 0, s * 0.77)
    tube(-22, 16, -88, 0.75, 32, '#314056')
    tube(-22, 33, -88, 2.67, 2.74, '#272338')
    for (let i = 0; i < 4; i++) tube(-22, 32 + i * 0.84, -88, 2.86, 0.26, '#ff618b', 1)
    tube(-22, 37, -88, 0.57, 6, '#bdadcf', 1)
    tube(-22, 41, -88, 0.141, 6, '#ff88b2', 1)
    this.glow(-22, 33, -85, 13, 8, pink, 0.52)
    this.glow(-22, 44.3, -87.5, 4.2, 4.2, '#ff2658', 0.92, 4)
  }
  private buildTraffic() {
    for (const [x, z, yaw] of [
      [4.96, 4, 0.38],
      [-4.08, 28, -0.5],
      [4.42, -20, -0.57],
      [-4.3, -32, 0.19],
      [5, 26, 1.6],
      [-5.2, 8, -0.51],
    ]) {
      this.instance('myvi', transform(x, -0.08, z, yaw, 1, 1, 1, -0.04, 0.047))
      this.blocks.push({
        x,
        z,
        w: 0.86 + Math.abs(Math.sin(yaw)) * 1.14,
        d: 0.92 + Math.abs(Math.cos(yaw)) * 0.99,
      })
      for (const s of [-1, 1]) {
        this.glow(
          x + Math.sin(yaw) * 2 + Math.cos(yaw) * s * 0.53,
          0.83,
          z + Math.cos(yaw) * 2 - Math.sin(yaw) * s * 0.53,
          2,
          1.24,
          '#97eaff',
          0.6,
        )
        // Blinking amber double-signal hazard flashers on stalled Myvis
        this.glow(
          x + Math.sin(yaw) * 1.9 + Math.cos(yaw) * s * 0.72,
          0.86,
          z + Math.cos(yaw) * 1.9 - Math.sin(yaw) * s * 0.72,
          1.15,
          1.15,
          '#ff9b1a',
          0.68,
          3,
        )
      }
    }
    this.instance('rapidkl', transform(-5.57, -0.12, -11.36, 0.124, 1, 1, 1, 0, -0.112))
    this.sign('KL  100   RapidKL', -4.62, 2.73, -6.068, 2.36, 0.303, 0.124, gold, false)
    this.blocks.push({ x: -5.58, z: -11.36, w: 1.65, d: 5.28 })
    for (const [x, z, yaw] of [
      [2, -10, 0.46],
      [-0.24, -11, 0.44],
      [-6, 20, 0],
      [4, 14, -0.6],
      [0.6, 33, 0.36],
      [-7, -29, 0],
    ]) {
      this.instance('barricade', transform(x, 0, z, yaw))
      this.blocks.push({ x, z, w: 1.16, d: 0.26 + Math.abs(Math.sin(yaw)) })
      for (const s of [-1, 1]) {
        this.glow(x + Math.cos(yaw) * s * 0.88, 1.32, z - Math.sin(yaw) * s * 0.88, 1.3, 1.3, '#ffaa24', 0.62, 3)
      }
    }
    for (const z of [-41, 40])
      for (let j = -3; j <= 3; j++) this.instance('barricade', transform(j * 2.55, 0, z))
    this.burn(5.03, 1.95, 5.52, 1.64)
    this.burn(-5.31, 2.6, -7.68, 2.5)
    this.burn(-4.44, 1.9, 29.32, 1.69)
  }
  private buildMonorail() {
    const group = new T.Group()
    const parts: T.BufferGeometry[] = []
    const addPart = (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      hex: string,
      lit = 0,
    ) => {
      const g = new T.BoxGeometry(w, h, d)
      g.translate(x, y, z)
      parts.push(tint(g, rgb(hex), lit))
    }
    // Articulated 2-car elevated Chow Kit Monorail with illuminated windows & neon trim
    for (const carZ of [-6.15, 6.15]) {
      addPart(0, 1.15, carZ, 2.56, 2.15, 11.4, '#1b2638')
      addPart(0, 2.32, carZ, 2.24, 0.28, 10.6, '#27364c')
      addPart(0, 2.54, carZ, 1.35, 0.22, 4.2, '#3a4961')
      addPart(0, -0.05, carZ, 2.62, 0.42, 11.1, '#101824')
      // Bright cyan and magenta RapidKL accent stripes along both flanks
      addPart(0, 0.52, carZ, 2.64, 0.14, 11.2, aqua, 1)
      addPart(0, 0.34, carZ, 2.63, 0.08, 11.2, pink, 1)
      // Glowing warm passenger windows along each car flank
      for (let w = -4; w <= 4; w++) {
        if (w === 0) continue
        addPart(0, 1.38, carZ + w * 1.18, 2.62, 0.78, 0.86, '#ffeac0', 1)
      }
      // Door glass panels
      addPart(0, 1.18, carZ, 2.61, 1.32, 1.05, '#7deeff', 1)
    }
    // Flexible dark coupler gangway between cars
    addPart(0, 1.1, 0, 2.08, 1.92, 1.1, '#0d131d')
    // Front (+Z) headlights & windshield; Rear (-Z) taillights & windshield
    addPart(0, 1.48, 11.88, 2.1, 0.88, 0.12, '#7ce8ff', 1)
    addPart(0, 1.48, -11.88, 2.1, 0.88, 0.12, '#5a3048', 0)
    for (const sx of [-0.78, 0.78]) {
      addPart(sx, 0.62, 11.9, 0.46, 0.24, 0.14, '#e6fdff', 1)
      addPart(sx, 0.62, -11.9, 0.46, 0.24, 0.14, '#ff1c54', 1)
    }
    const trainMesh = new T.Mesh(mergeGeometries(parts), this.gfx.cityMat)
    trainMesh.castShadow = false
    group.add(trainMesh)

    // Additive volumetric headlight and taillight flares
    const glowTex = canvasMap(128, 128, (c) => {
      const grad = c.createRadialGradient(64, 64, 0, 64, 64, 64)
      grad.addColorStop(0, '#ffffff')
      grad.addColorStop(0.28, '#ffffffbb')
      grad.addColorStop(1, '#ffffff00')
      c.fillStyle = grad
      c.fillRect(0, 0, 128, 128)
    })
    const makeFlare = (color: number, x: number, y: number, z: number, sx: number, sy: number) => {
      const sp = new T.Sprite(
        new T.SpriteMaterial({
          map: glowTex,
          color,
          transparent: true,
          opacity: 0.82,
          blending: T.AdditiveBlending,
          depthWrite: false,
        }),
      )
      sp.position.set(x, y, z)
      sp.scale.set(sx, sy, 1)
      sp.renderOrder = 7
      group.add(sp)
    }
    makeFlare(0x7ff6ff, -0.78, 0.62, 12.1, 4.2, 2.4)
    makeFlare(0x7ff6ff, 0.78, 0.62, 12.1, 4.2, 2.4)
    makeFlare(0xff2055, -0.78, 0.62, -12.1, 3.6, 2.2)
    makeFlare(0xff2055, 0.78, 0.62, -12.1, 3.6, 2.2)

    group.position.set(-5.87, 9.65, -120)
    group.visible = false
    this.gfx.scene.add(group)
    return group
  }
  private burn(x: number, y: number, z: number, r: number) {
    const f = new T.Mesh(
      plane,
      new T.ShaderMaterial({
        uniforms: this.gfx.effects,
        vertexShader: worldVert,
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        fragmentShader: `
        uniform float clock;
        uniform sampler2D clouds;
        varying vec2 vUv;
        void main(){
          vec2 p=vUv;
          vec2 t=vec2(p.x*.64,p.y*.42-clock*.34);
          float n=texture2D(clouds,t).r*.62+texture2D(clouds,2.35*t+vec2(.14,-clock*.28)).r*.38;
          float sway=sin(clock*5.5+p.y*7.)*.045*p.y;
          float b=n+.41-p.y*.74-abs(p.x-.58+p.y*.22+sway)*1.58;
          vec3 col=mix(vec3(.98,.11,.008),vec3(1.12,.68,.11),smoothstep(.14,.42,b));
          col=mix(col,vec3(1.5,1.28,.75),smoothstep(.48,.76,b));
          col+=vec3(.18,.26,.48)*smoothstep(.58,.86,b);
          float alpha=smoothstep(.05,.22,b)*(1.-smoothstep(.72,1.,p.y))*smoothstep(0.,.22,p.y);
          gl_FragColor=vec4(col*col*3.25,alpha);
        }`,
      }),
    )
    f.scale.set(r * 1.98, r * 2.42, 1)
    f.position.set(x, y, z)
    this.fire.push(f)
    this.gfx.scene.add(f)
    this.glow(x, y - 0.5, z + 0.33, r * 4.6, r * 4.8, '#ff4a0b', 0.9, 1)
    this.glow(x, y - 0.61, z + 0.14, r * 2.95, r * 2.3, '#ff7a14', 0.92, 1)
    this.glow(x - 0.91, y + 2.35, z, r * 4.5, r * 6.5, '#d8590f', 0.72, 2)
  }
  private steamVents() {
    const vents: [number, number, number, number, number, string][] = [
      [-6.8, 1.35, 11.2, 3.2, 4.4, '#38c8df'],
      [6.8, 1.35, 15.3, 3.4, 4.2, '#ff8d3a'],
      [-6.8, 1.35, -14.8, 3.5, 4.6, '#ff3568'],
      [6.8, 1.35, -3.5, 3.1, 4.1, '#43d8f0'],
      [-6.6, 1.35, 22.8, 3.2, 4.3, '#ff9438'],
      [6.7, 1.35, -22.2, 3.5, 4.6, '#38c8df'],
      [-2.1, 0.95, 2.5, 4.2, 2.8, '#46b8d4'],
      [2.4, 0.95, -17.5, 4.4, 2.9, '#3ca8cc'],
    ]
    const geo = new T.PlaneGeometry()
    const seeds = new Float32Array(vents.length)
    for (let i = 0; i < vents.length; i++) seeds[i] = i * 1.73 + 0.31
    geo.setAttribute('seed', new T.InstancedBufferAttribute(seeds, 1))
    const mesh = new T.InstancedMesh(
      geo,
      new T.ShaderMaterial({
        uniforms: this.gfx.effects,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying vec3 vColor;
          varying float vSeed;
          attribute float seed;
          void main(){
            vUv=uv;
            vSeed=seed;
            vColor=instanceColor;
            vec4 mv=viewMatrix*instanceMatrix[3];
            mv.xy+=position.xy*vec2(instanceMatrix[0][0],instanceMatrix[1][1]);
            gl_Position=projectionMatrix*mv;
          }`,
        fragmentShader: /* glsl */ `
          varying vec2 vUv;
          varying vec3 vColor;
          varying float vSeed;
          uniform sampler2D clouds;
          uniform float clock, storm;
          void main(){
            vec2 p=vUv;
            float drift=clock*.14+vSeed;
            float n1=texture2D(clouds,vec2(p.x*.65+sin(clock*.4+vSeed)*.08,p.y*.55-drift)).r;
            float n2=texture2D(clouds,vec2(p.x*1.3-clock*.04,p.y*1.1-drift*1.45)).r;
            float plume=(n1*.62+n2*.38);
            float radial=1.-smoothstep(.08,.5,abs(p.x-.5)+p.y*.16);
            float vertical=smoothstep(0.,.28,p.y)*(1.-smoothstep(.45,1.,p.y));
            float a=plume*radial*vertical*(.19+storm*.12);
            gl_FragColor=vec4((vColor+storm*vec3(.32,.48,.62))*plume,a);
          }`,
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
      }),
      vents.length,
    )
    vents.forEach(([x, y, z, w, h, col], i) => {
      mesh.setMatrixAt(i, transform(x, y, z, 0, w, h, 1))
      mesh.setColorAt(i, rgb(col))
    })
    mesh.frustumCulled = false
    mesh.renderOrder = 6
    this.gfx.scene.add(mesh)
    return mesh
  }
  private lightning() {
    const bolt = canvasMap(1024, 1536, (c) => {
      function branch(x: number, y: number, w: number, len: number, dx: number) {
        c.beginPath()
        c.moveTo(x, y)
        const fork = []
        for (let i = 0; i < len; i++) {
          x += rand() * 38 - 19 + dx
          y += rand() * 22
          c.lineTo(x, y)
          if (rand() < 0.088 && w > 1.5) fork.push([x, y])
        }
        c.strokeStyle = '#eeffff'
        c.shadowColor = '#6beaff'
        c.lineWidth = w
        for (const blur of [52, 22, 8]) {
          c.shadowBlur = blur
          c.stroke()
        }
        for (const [fx, fy] of fork) branch(fx, fy, w * 0.42, len * 0.28, rand() * 24 - 12)
      }
      branch(410, -8, 4.1, 138, 0.65)
      branch(640, -10, 2.4, 92, -0.55)
    })
    const m = new T.Mesh(
      plane,
      new T.MeshBasicMaterial({
        map: bolt,
        color: new T.Color(3.8, 4.5, 6.2),
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    )
    m.position.set(-10, 54, -112)
    m.scale.set(74, 108, 1)
    this.gfx.scene.add(m)
    return m
  }
  update() {
    const { effects, camera, high } = this.gfx
    const d = vec(-Math.sin(camera.rotation.y), 0, -Math.cos(camera.rotation.y))
    const limit = Math.tan((camera.fov * Math.PI) / 360) * camera.aspect + 0.25 + Math.abs(camera.rotation.x)
    for (const cull of this.cullers) cull(camera.position, d, limit, high)
    const stormActive = effects.storm.value > 0.03
    if (stormActive && !this.wasStorm) {
      // Shift and flip distant lightning strike across the KL skyline per thunderclap
      this.strike.position.x = -34 + Math.random() * 68
      this.strike.scale.x = (Math.random() < 0.5 ? -1 : 1) * (66 + Math.random() * 24)
    }
    this.wasStorm = stormActive
    this.strike.visible = effects.storm.value > 0
    ;(this.strike.material as T.MeshBasicMaterial).opacity = Math.min(1, effects.storm.value * 8.2)
    for (const f of this.fire)
      f.rotation.y = Math.atan2(camera.position.x - f.position.x, camera.position.z - f.position.z)
    // Glide elevated Chow Kit Monorail smoothly along the overhead guideway
    const rail = monorailPosition(effects.clock.value + 4.1, 16)
    this.monorail.visible = rail.visible
    if (rail.visible) {
      this.monorail.position.set(-5.87, 9.65 + Math.sin(effects.clock.value * 11) * 0.018, rail.z)
      this.monorail.rotation.y = rail.direction > 0 ? 0 : pi
    }
    this.embers.visible = high
    this.steam.visible = high
    this.cityGlow.visible = true
  }
}
