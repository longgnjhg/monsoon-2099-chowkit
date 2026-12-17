import * as T from 'three'
import type { Graphics } from './graphics'
import { canvasMap, vec } from './assets'
import { Survivor, type Pose } from './survivor'
import { softDisc } from './contact'
import { getImpactProfile, type ImpactKind } from './vfx-math'
import { Spring1D, reloadPhase, switchArc } from './anim-math'

const casingGeo = new T.CylinderGeometry(0.012, 0.012, 0.048, 7)
const casingMat = new T.MeshBasicMaterial({ color: 0xffc862 })
const box = new T.BoxGeometry()
const plastic = new T.MeshBasicMaterial({ color: 0x162032 })
const amber = new T.MeshBasicMaterial({ color: 0xffb22e })
const cyan = new T.MeshBasicMaterial({ color: 0x37ffff })
const white = new T.MeshBasicMaterial({ color: 0xfff4e2 })

const _dir = new T.Vector3()
const _vel = new T.Vector3()
const _col = new T.Color()
const _up = new T.Vector3(0, 1, 0)
const _camQuat = new T.Quaternion()
const _flatQuat = new T.Quaternion().setFromEuler(new T.Euler(-Math.PI / 2, 0, 0))

function piece(
  group: T.Group,
  mat: T.Material,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
) {
  const mesh = new T.Mesh(box, mat)
  mesh.position.set(x, y, z)
  mesh.scale.set(w, h, d)
  group.add(mesh)
}

type Shell = { mesh: T.Mesh; v: T.Vector3; spin: T.Vector3; lifetime: number; bounced: boolean }
type Pickup = { mesh: T.Group; med: boolean; time: number; age: number; ring: T.Mesh }
type ShockRing = { pos: T.Vector3; age: number; life: number; maxRadius: number; color: T.Color; flat: boolean }
type Puff = { pos: T.Vector3; v: T.Vector3; age: number; life: number; startSize: number; endSize: number; color: T.Color }

export class Effects {
  private item = new T.Group()
  private survivor: Survivor
  private guns: T.Mesh[]
  private sleeves: T.Mesh[]
  private rays: T.Sprite
  private bolts: T.InstancedMesh
  private traces: { start: T.Vector3; end: T.Vector3; age: number; wide: boolean }[] = []
  private randomAngle = 0
  private muzzle: T.Sprite
  private star: T.CanvasTexture
  private ringTex: T.CanvasTexture
  private flare: T.Sprite
  private shell: Shell[] = []
  private bursts: T.InstancedMesh
  private sparks: { p: T.Vector3; v: T.Vector3; age: number; life: number; color: T.Color }[] = []
  private ringMesh: T.InstancedMesh
  private rings: ShockRing[] = []
  private puffMesh: T.InstancedMesh
  private puffs: Puff[] = []
  private flareSmokeTick = 0
  private swayYaw = 0
  private swayPitch = 0
  private strafeTilt = 0
  private sprintBlend = 0
  private wasDodge = 0
  private recoilSpring = new Spring1D(340, 24)
  private landSpring = new Spring1D(210, 21)
  private temp = new T.Object3D()
  private count = 0
  drops: Pickup[] = []
  flareTimer = 0
  flareVelocity = vec()
  smoke = 0

  constructor(private gfx: Graphics) {
    this.survivor = new Survivor(gfx)
    this.star = canvasMap(192, 192, (c) => {
      const gradient = c.createRadialGradient(96, 96, 0, 96, 96, 96)
      gradient.addColorStop(0, '#ffffff')
      gradient.addColorStop(0.08, '#fff9af')
      gradient.addColorStop(0.28, '#ff9635a8')
      gradient.addColorStop(1, '#ff1b0400')
      c.fillStyle = gradient
      c.fillRect(0, 0, 192, 192)
    })
    this.ringTex = canvasMap(192, 192, (c) => {
      c.translate(96, 96)
      const g = c.createRadialGradient(0, 0, 56, 0, 0, 94)
      g.addColorStop(0, 'rgba(255,255,255,0)')
      g.addColorStop(0.45, 'rgba(255,255,255,0.22)')
      g.addColorStop(0.76, 'rgba(255,255,255,0.96)')
      g.addColorStop(0.88, 'rgba(255,255,255,0.5)')
      g.addColorStop(1, 'rgba(255,255,255,0)')
      c.fillStyle = g
      c.beginPath()
      c.arc(0, 0, 94, 0, Math.PI * 2)
      c.fill()
    })

    this.guns = ['pulse', 'scatter', 'flare'].map((name) => new T.Mesh(gfx.assets[name], gfx.propMat))
    this.sleeves = ['left', 'right'].map((name) => new T.Mesh(gfx.assets['sleeves.' + name], gfx.propMat))
    const spokes = canvasMap(256, 256, (c) => {
      c.translate(128, 128)
      for (let i = 0; i < 16; i++) {
        c.rotate((Math.PI * 2) / 16)
        const size = i % 4 === 0 ? 126 : i % 2 === 0 ? 84 : 48
        const grad = c.createLinearGradient(0, 0, size, 0)
        grad.addColorStop(0, 'white')
        grad.addColorStop(0.28, '#ffffffcc')
        grad.addColorStop(1, '#ffffff00')
        c.fillStyle = grad
        c.beginPath()
        c.moveTo(-2, -9)
        c.lineTo(size, 0)
        c.lineTo(-2, 9)
        c.fill()
      }
    })
    const flash = (map: T.Texture) =>
      new T.Sprite(
        new T.SpriteMaterial({
          map,
          blending: T.AdditiveBlending,
          depthWrite: false,
        }),
      )
    this.rays = flash(spokes)
    this.muzzle = flash(softDisc)
    for (const sprite of [this.rays, this.muzzle]) {
      sprite.material.onBeforeCompile = (shader) => {
        shader.uniforms.screenSize = { value: gfx.resolution }
        shader.fragmentShader =
          'uniform vec2 screenSize;\n' +
          shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `float radius = length(gl_FragCoord.xy - screenSize * .5) / screenSize.y;
             outgoingLight *= smoothstep(.085, .19, radius);
             #include <opaque_fragment>`,
          )
      }
    }
    this.muzzle.renderOrder = this.rays.renderOrder = 20
    this.item.add(...this.guns, ...this.sleeves, this.muzzle, this.rays)

    this.bolts = new T.InstancedMesh(
      new T.CylinderGeometry(1, 1, 1, 5),
      new T.MeshBasicMaterial({ transparent: true, blending: T.AdditiveBlending, depthWrite: false }),
      72,
    )
    this.bolts.frustumCulled = false
    this.bolts.renderOrder = 12
    gfx.scene.add(this.bolts)

    this.flare = new T.Sprite(
      new T.SpriteMaterial({ map: this.star, blending: T.AdditiveBlending, depthWrite: false }),
    )
    this.flare.renderOrder = 13
    gfx.scene.add(this.flare)

    this.bursts = new T.InstancedMesh(box, white, 260)
    this.bursts.frustumCulled = false
    gfx.scene.add(this.bursts)

    this.ringMesh = new T.InstancedMesh(
      new T.PlaneGeometry(2, 2),
      new T.MeshBasicMaterial({
        map: this.ringTex,
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
        side: T.DoubleSide,
      }),
      36,
    )
    this.ringMesh.frustumCulled = false
    this.ringMesh.renderOrder = 11
    gfx.scene.add(this.ringMesh)

    this.puffMesh = new T.InstancedMesh(
      new T.PlaneGeometry(1, 1),
      new T.MeshBasicMaterial({
        map: softDisc,
        transparent: true,
        opacity: 0.42,
        blending: T.AdditiveBlending,
        depthWrite: false,
        side: T.DoubleSide,
      }),
      56,
    )
    this.puffMesh.frustumCulled = false
    this.puffMesh.renderOrder = 9
    gfx.scene.add(this.puffMesh)
  }

  clear() {
    this.flareTimer = this.smoke = this.flareSmokeTick = this.swayYaw = this.swayPitch = this.strafeTilt = this.sprintBlend = this.wasDodge = 0
    this.recoilSpring.reset(0)
    this.landSpring.reset(0)
    this.gfx.effects.flare.value.set(0, -100, 0)
    for (const obj of [...this.drops, ...this.shell]) this.gfx.scene.remove(obj.mesh)
    for (const d of this.drops) {
      ;(d.mesh.children.at(-1) as T.Sprite).material.dispose()
      ;(d.ring.material as T.Material).dispose()
    }
    this.drops = []
    this.shell = []
    this.sparks = []
    this.traces = []
    this.rings = []
    this.puffs = []
  }

  drop(at: T.Vector3, med: boolean) {
    const group = new T.Group()
    if (med) {
      piece(group, amber, 0, 0, 0, 0.27, 0.39, 0.27)
      piece(group, white, 0, 0.2, 0, 0.33, 0.046, 0.33)
      piece(group, cyan, -0.06, 0.28, 0, 0.027, 0.18, 0.027)
      for (const s of [-1, 1]) {
        piece(group, white, 0, 0, s * 0.14, 0.19, 0.062, 0.022)
        piece(group, white, 0, 0, s * 0.14, 0.063, 0.21, 0.022)
      }
    } else {
      piece(group, plastic, 0, 0, 0, 0.422, 0.28, 0.237)
      for (let i = -1; i <= 1; i++) piece(group, cyan, i * 0.094, 0, 0, 0.041, 0.176, 0.25)
      piece(group, cyan, 0, 0.15, 0, 0.43, 0.024, 0.25)
    }
    const ring = new T.Mesh(
      new T.PlaneGeometry(1.15, 1.15),
      new T.MeshBasicMaterial({
        map: this.ringTex,
        color: med ? 0xff9a2e : 0x35f6ff,
        transparent: true,
        opacity: 0.72,
        blending: T.AdditiveBlending,
        depthWrite: false,
      }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.y = -0.39
    group.add(ring)

    const glow = new T.Sprite(
      new T.SpriteMaterial({
        color: med ? 0xff8023 : 0x2dffff,
        opacity: 0.7,
        blending: T.AdditiveBlending,
        depthWrite: false,
        map: this.star,
      }),
    )
    glow.scale.set(2.7, 2.7, 1)
    group.add(glow)
    group.position.copy(at)
    group.scale.setScalar(0.01)
    this.drops.push({ med, mesh: group, time: 28, age: 0, ring })
    this.gfx.scene.add(group)
  }

  burst(at: T.Vector3, color: number, count: number, force = 3) {
    for (let i = 0; i < count; i++) {
      this.sparks.push({
        p: at.clone(),
        color: new T.Color(i % 4 === 1 ? 0xffe49c : color).multiplyScalar(4.2),
        v: vec(Math.random() - 0.5, Math.random() - 0.12, Math.random() - 0.5).multiplyScalar(force),
        age: 0,
        life: 0.24 + Math.random() * 0.46,
      })
    }
    if (this.sparks.length > 260) this.sparks.splice(0, this.sparks.length - 260)
  }

  puff(
    at: T.Vector3,
    velocity: T.Vector3,
    color: number,
    startSize = 0.24,
    endSize = 1.2,
    life = 0.48,
  ) {
    this.puffs.push({
      pos: at.clone(),
      v: velocity.clone(),
      age: 0,
      life,
      startSize,
      endSize,
      color: new T.Color(color),
    })
    if (this.puffs.length > 56) this.puffs.shift()
  }

  shockRing(at: T.Vector3, color: number, maxRadius = 0.6, life = 0.26, flat = false) {
    this.rings.push({
      pos: at.clone(),
      age: 0,
      life,
      maxRadius,
      color: new T.Color(color).multiplyScalar(2.4),
      flat,
    })
    if (this.rings.length > 36) this.rings.shift()
  }

  impact(at: T.Vector3, kind: ImpactKind) {
    const p = getImpactProfile(kind)
    this.burst(at, p.sparkColor, p.sparkCount, p.sparkSpeed)
    const ringPos = p.splashRing ? vec(at.x, Math.max(0.05, Math.min(at.y, 0.08)), at.z) : at
    this.shockRing(ringPos, p.ringColor, p.ringRadius, p.ringLife, p.splashRing)
    if (kind === 'headshot' || kind === 'kill') {
      this.shockRing(at, p.ringColor, p.ringRadius * 0.72, p.ringLife * 0.75, false)
    }
    if (p.splashRing) {
      this.gfx.addRipple(at.x, at.z, Math.max(1.3, p.ringRadius * 1.8), 0.75)
      if (kind === 'water') {
        this.puff(vec(at.x, 0.14, at.z), vec((Math.random() - 0.5) * 0.8, 1.5, (Math.random() - 0.5) * 0.8), 0x4ee6ff, 0.22, 0.9, 0.36)
      }
    }
  }

  dodgeWake(at: T.Vector3, moveDir: T.Vector3) {
    this.gfx.addRipple(at.x, at.z, 2.35, 0.7)
    this.shockRing(vec(at.x, 0.06, at.z), 0x45e8ff, 1.15, 0.36, true)
    for (let i = 0; i < 6; i++) {
      const side = (i % 2 ? 1 : -1) * (0.4 + Math.random() * 0.8)
      const back = vec(-moveDir.x * 2.2 + side, 0.9 + Math.random() * 1.1, -moveDir.z * 2.2 + (Math.random() - 0.5))
      this.puff(vec(at.x, 0.18, at.z), back, 0x3ad8ff, 0.28, 1.15, 0.38)
    }
    this.burst(vec(at.x, 0.15, at.z), 0x6ef4ff, 12, 3.8)
  }

  trace(end: T.Vector3, wide: boolean) {
    if (this.traces.length < 24)
      this.traces.push({ start: this.gfx.effects.muzzle.value.clone(), end: end.clone(), age: 0, wide })
  }

  shoot(slot: number, dir: T.Vector3) {
    const { camera, scene, effects } = this.gfx
    this.smoke = 1
    this.recoilSpring.impulse(slot === 1 ? 8.2 : slot === 2 ? 5.1 : 4.2)
    this.randomAngle = Math.random() * Math.PI
    this.burst(effects.muzzle.value, slot === 0 ? 0x5cffff : 0xff851a, slot === 1 ? 14 : 6, slot === 1 ? 2.6 : 2.1)
    // Muzzle vapor / gunpowder smoke puff
    const puffVel = dir.clone().multiplyScalar(slot === 1 ? 2.4 : 1.5)
    puffVel.y += 0.55
    this.puff(
      effects.muzzle.value,
      puffVel,
      slot === 0 ? 0x35c9ff : 0xff9a44,
      slot === 1 ? 0.22 : 0.12,
      slot === 1 ? 1.15 : 0.62,
      slot === 1 ? 0.44 : 0.28,
    )
    if (slot === 2) {
      this.flareTimer = 6.5
      effects.flare.value.copy(effects.muzzle.value)
      this.flareVelocity.copy(dir).multiplyScalar(17)
      this.flareVelocity.y += 1.55
      return
    }
    const mesh = new T.Mesh(casingGeo, casingMat)
    mesh.position.set(0.09, 0.01, -0.08).applyMatrix4(this.item.matrixWorld)
    const v = vec(1.17 + Math.random(), 1.26, 0.12).applyQuaternion(camera.quaternion)
    const spin = vec(12 + Math.random() * 10, (Math.random() - 0.5) * 14, 8 + Math.random() * 9)
    this.shell.push({ mesh, v, spin, lifetime: 1.8, bounced: false })
    scene.add(mesh)
  }

  update(dt: number, state: Pose) {
    const { camera, effects, scene, hands } = this.gfx,
      t = effects.clock.value
    const { moving, sprint, bob, reload, switching, slot, firstPerson, dodge } = state
    const reloadRatio = state.reloadRatio ?? (reload > 0 ? 1 - reload * 0.5 : 0)
    const strafe = state.strafe ?? 0
    const pump = slot === 1 ? (state.pump ?? 0) : 0
    const lowHp = state.lowHp ?? 0
    const yawRate = state.yawRate ?? 0
    const pitchRate = state.pitchRate ?? 0

    if (dt > 0) {
      this.swayYaw = T.MathUtils.damp(this.swayYaw, T.MathUtils.clamp(-yawRate * 0.018, -0.08, 0.08), 11, dt)
      this.swayPitch = T.MathUtils.damp(this.swayPitch, T.MathUtils.clamp(-pitchRate * 0.016, -0.06, 0.06), 11, dt)
      this.strafeTilt = T.MathUtils.damp(this.strafeTilt, strafe, 10, dt)
      const wantSprintCant = moving && sprint && reload <= 0.02 && this.smoke < 0.25 && dodge < 0.1 ? 1 : 0
      this.sprintBlend = T.MathUtils.damp(this.sprintBlend, wantSprintCant, 9.5, dt)
      if (this.wasDodge > 0.15 && dodge <= 0.08) this.landSpring.impulse(-0.68)
    } else {
      this.swayYaw = this.swayPitch = this.strafeTilt = this.sprintBlend = 0
      this.recoilSpring.reset(0)
      this.landSpring.reset(0)
    }
    this.wasDodge = dodge
    const kick = Math.max(0, this.recoilSpring.step(dt))
    const land = this.landSpring.step(dt)

    if (this.item.parent !== (firstPerson ? hands : scene)) (firstPerson ? hands : scene).add(this.item)
    this.survivor.pose(dt, state, this.item, this.smoke)

    const rMotion = reloadPhase(reloadRatio, slot)
    const sMotion = switchArc(switching)

    if (firstPerson) {
      const bobScale = sprint ? 1.45 : 1
      const breathRate = 2.15 + lowHp * 2.1
      const breathAmp = 0.0045 * (1 + lowHp * 0.85)
      const vertical = (moving ? Math.sin(2 * bob) * 0.014 * bobScale : Math.sin(t * breathRate) * breathAmp) + land * 0.042
      const lean = moving ? Math.cos(bob) * 0.022 * bobScale : Math.cos(t * 1.1) * 0.0025
      const flareTilt = slot === 2 ? -kick * 0.45 : 0
      const flareWave = slot === 2 && !moving ? Math.sin(t * 3.2) * 0.018 : 0
      const cant = this.sprintBlend
      this.item.position
        .set(
          Math.min(0.238, camera.aspect * 0.19) + lean + this.swayYaw * 0.42 - rMotion.magPull * 0.028 - cant * 0.055,
          -0.238 + vertical - 0.17 * rMotion.dip - sMotion.drop * 0.34 - dodge * 0.16 - cant * 0.052 + pump * 0.018,
          -0.534 + this.smoke * 0.055 + kick * 0.085 + rMotion.rack * 0.05 + pump * 0.022 + cant * 0.025,
        )
        .applyQuaternion(camera.quaternion)
        .add(camera.position)
      this.item.rotation.set(
        0.055 + 0.11 * this.smoke + kick * (slot === 1 ? 0.34 : 0.18) + flareTilt - rMotion.tilt * 0.48 + sMotion.pitch * 0.85 + this.swayPitch + land * 0.14 - cant * 0.16 + pump * 0.12,
        0.174 + lean + this.swayYaw * 0.85 + rMotion.yaw * 0.42 + sMotion.yaw + cant * 0.34 + flareWave,
        -0.048 - 0.62 * rMotion.roll - sMotion.roll * 0.55 - dodge * 0.67 - this.strafeTilt * 0.065 + cant * 0.32 - pump * 0.24 + flareWave * 1.6,
        'YXZ',
      )
      this.item.quaternion.premultiply(camera.quaternion)

      // Animate left support sleeve during mag pull / shotgun post-fire pump / weapon draw
      this.sleeves[0].position.set(
        -rMotion.magPull * 0.022,
        -rMotion.magPull * 0.065 - sMotion.drop * 0.04 - pump * 0.015,
        rMotion.rack * 0.082 + pump * 0.11 - rMotion.magPull * 0.025,
      )
      this.sleeves[0].rotation.set(rMotion.magPull * 0.24 - rMotion.rack * 0.14 - pump * 0.18, 0, rMotion.magPull * 0.18)
      this.sleeves[1].position.set(0, 0, kick * 0.014)
    } else {
      this.sleeves[0].position.set(0, 0, 0)
      this.sleeves[0].rotation.set(0, 0, 0)
      this.sleeves[1].position.set(0, 0, 0)
    }

    this.guns.forEach((m, i) => (m.visible = i === slot))
    this.sleeves[0].visible = firstPerson && slot !== 2
    this.sleeves[1].visible = firstPerson
    const pulse = slot === 0
    const strength = slot === 2 ? (this.flareTimer <= 0 ? 0.5 : 0) : this.smoke ** 2
    if (pulse) effects.flashColor.value.set(0.18, 1.35, 2.05)
    else effects.flashColor.value.set(2.1, 0.72, 0.18)
    this.muzzle.visible = this.rays.visible = strength > 0.012
    this.muzzle.position.set(0, slot === 2 ? 0.28 : 0.018, slot === 2 ? 0 : -0.71)
    this.rays.position.copy(this.muzzle.position)
    this.muzzle.material.color.setFromVector3(effects.flashColor.value).multiplyScalar(1.75)
    this.rays.material.color.setFromVector3(effects.flashColor.value).multiplyScalar(4.4)
    this.rays.material.rotation = this.randomAngle + this.smoke * 0.95
    const size = slot === 2 ? 0.24 + Math.sin(32 * t) * 0.032 : (slot === 1 ? 1.15 : 0.74) * strength
    this.muzzle.scale.setScalar(size * 0.74)
    this.rays.scale.setScalar(size * 1.56)
    this.item.updateMatrixWorld()
    effects.muzzle.value.copy(this.muzzle.position).applyMatrix4(this.item.matrixWorld)
    effects.flash.value = strength * 0.88
    this.smoke = Math.max(0, this.smoke - dt * 7.2)

    // Multi-layered plasma/pellet tracers (white-hot core + colored outer sheath)
    this.bolts.count = 0
    this.traces = this.traces.filter((trace) => {
      const decay = Math.max(0, 1 - trace.age / 0.095)
      if (!decay) return false
      const { start, end, wide } = trace
      const a = this.temp
      _dir.subVectors(end, start)
      const len = _dir.length()
      if (len < 0.001) return false
      a.quaternion.setFromUnitVectors(_up, _dir.divideScalar(len))
      a.position.lerpVectors(start, end, 0.5 + 0.5 * (1 - decay))
      const layers: [number, number, number][] = wide
        ? [
            [0.85, 0xfff3d0, 5.5],
            [2.4, 0xff9429, 1.35],
            [5.2, 0xff4c12, 0.28],
          ]
        : [
            [0.85, 0xe8ffff, 5.8],
            [2.5, 0x38eaff, 1.55],
            [5.4, 0x168aff, 0.3],
          ]
      for (const [layer, hex, power] of layers) {
        if (this.bolts.count >= 72) break
        const r = (wide ? 0.0042 : 0.0082) * layer * decay
        a.scale.set(r, len * decay, r)
        a.updateMatrix()
        _col.setHex(hex).multiplyScalar(power * decay)
        this.bolts.setColorAt(this.bolts.count, _col)
        this.bolts.setMatrixAt(this.bolts.count++, a.matrix)
      }
      trace.age += dt
      return true
    })
    this.bolts.instanceMatrix.needsUpdate = true
    if (this.bolts.instanceColor) this.bolts.instanceColor.needsUpdate = true

    for (const s of this.shell) {
      s.v.y -= 9 * dt
      s.mesh.position.addScaledVector(s.v, dt)
      s.mesh.rotation.x += dt * s.spin.x
      s.mesh.rotation.y += dt * s.spin.y
      s.mesh.rotation.z += dt * s.spin.z
      if (s.mesh.position.y < 0.012) {
        s.mesh.position.y = 0.015
        s.v.y *= -0.29
        s.v.x *= 0.68
        s.v.z *= 0.68
        s.spin.multiplyScalar(0.55)
        if (!s.bounced) {
          s.bounced = true
          this.burst(s.mesh.position, 0x8beeff, 2, 1.1)
        }
      }
      s.lifetime -= dt
      if (s.lifetime <= 0) scene.remove(s.mesh)
    }
    this.shell = this.shell.filter((s) => s.lifetime > 0)

    for (const d of this.drops) {
      d.age += dt
      const pop = d.age < 0.32 ? 1 + Math.sin((d.age / 0.32) * Math.PI) * 0.22 * (1 - d.age / 0.32) : 1
      const scaleIn = Math.min(1, d.age * 7) * pop
      d.mesh.scale.setScalar(scaleIn)
      d.mesh.rotation.y += dt * 2.22
      d.mesh.rotation.z = Math.sin(t * 2.6 + d.time) * 0.075
      d.mesh.position.y = 0.43 + 0.085 * Math.sin(t * 3.1 + d.time)
      d.ring.position.y = 0.045 - d.mesh.position.y
      const pulseScale = 1 + 0.14 * Math.sin(t * 5.2)
      d.ring.scale.setScalar(pulseScale)
      d.time -= dt
      if (d.time <= 0) {
        scene.remove(d.mesh)
        ;(d.mesh.children.at(-1) as T.Sprite).material.dispose()
        ;(d.ring.material as T.Material).dispose()
      }
    }
    this.drops = this.drops.filter((d) => d.time > 0)

    const flare = effects.flare.value
    this.flare.visible = this.flareTimer > 0
    if (this.flare.visible) {
      const wasAirborne = flare.y > 0.12
      this.flareTimer -= dt
      if (flare.y > 0.1) {
        flare.addScaledVector(this.flareVelocity, dt)
        this.flareVelocity.y -= 12.3 * dt
      }
      flare.y = Math.max(0.1, flare.y)
      if (wasAirborne && flare.y <= 0.11) {
        this.gfx.addRipple(flare.x, flare.z, 2.6, 0.82)
        this.shockRing(vec(flare.x, 0.07, flare.z), 0xff8c28, 1.35, 0.4, true)
      }
      flare.x = T.MathUtils.clamp(flare.x, -8.5, 8.5)
      flare.z = T.MathUtils.clamp(flare.z, -40, 40)
      this.flare.position.copy(flare)
      const camDist = flare.distanceTo(camera.position)
      const nearScale = T.MathUtils.clamp((camDist - 1.2) / 4.5, 0.38, 1)
      this.flare.scale.setScalar((2.85 + Math.cos(t * 24) * 0.55) * nearScale)
      this.flareSmokeTick += dt
      if (this.flareTimer > 0) {
        this.burst(flare, 0xff7217, 3, 4.1)
        if (this.flareSmokeTick > 0.11) {
          this.flareSmokeTick = 0
          this.puff(
            vec(flare.x, flare.y + 0.18, flare.z),
            vec(-0.6 + (Math.random() - 0.5) * 0.5, 1.55 + Math.random() * 0.6, (Math.random() - 0.5) * 0.5),
            0xcc4212,
            0.22,
            1.1,
            0.65,
          )
        }
      } else flare.set(0, -100, 0)
    }

    // Sparks
    this.count = 0
    this.sparks = this.sparks.filter((s) => {
      s.age += dt
      if (s.age >= s.life || s.p.y < 0) return false
      s.v.y -= dt * 6.4
      s.p.addScaledVector(s.v, dt)
      this.temp.position.copy(s.p)
      const speed = s.v.length()
      const lifeRatio = 1 - s.age / s.life
      this.temp.scale.set(0.014, 0.03 + speed * 0.038, 0.014).multiplyScalar(lifeRatio)
      _vel.copy(s.v).divideScalar(Math.max(0.001, speed))
      this.temp.quaternion.setFromUnitVectors(_up, _vel)
      this.temp.updateMatrix()
      this.bursts.setMatrixAt(this.count, this.temp.matrix)
      this.bursts.setColorAt(this.count++, s.color)
      return true
    })
    this.bursts.count = this.count
    this.bursts.instanceMatrix.needsUpdate = true
    if (this.bursts.instanceColor) this.bursts.instanceColor.needsUpdate = true

    // Expanding impact & splash shockwave rings
    _camQuat.copy(camera.quaternion)
    let rCount = 0
    this.rings = this.rings.filter((r) => {
      r.age += dt
      if (r.age >= r.life) return false
      const p = r.age / r.life
      const ease = 1 - (1 - p) * (1 - p)
      const fade = (1 - p) * (1 - p)
      const rad = Math.max(0.05, r.maxRadius * (0.18 + 0.82 * ease))
      this.temp.position.copy(r.pos)
      this.temp.quaternion.copy(r.flat ? _flatQuat : _camQuat)
      this.temp.scale.setScalar(rad)
      this.temp.updateMatrix()
      _col.copy(r.color).multiplyScalar(fade)
      this.ringMesh.setMatrixAt(rCount, this.temp.matrix)
      this.ringMesh.setColorAt(rCount++, _col)
      return true
    })
    this.ringMesh.count = rCount
    this.ringMesh.instanceMatrix.needsUpdate = true
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true

    // Soft additive smoke & spray puffs
    let pCount = 0
    this.puffs = this.puffs.filter((pf) => {
      pf.age += dt
      if (pf.age >= pf.life) return false
      const p = pf.age / pf.life
      pf.pos.addScaledVector(pf.v, dt)
      pf.v.multiplyScalar(Math.exp(-dt * 2.4))
      const size = T.MathUtils.lerp(pf.startSize, pf.endSize, 1 - (1 - p) * (1 - p))
      const fade = Math.sin(Math.min(1, p * 4) * Math.PI * 0.5) * (1 - p) * (1 - p)
      this.temp.position.copy(pf.pos)
      this.temp.quaternion.copy(_camQuat)
      this.temp.scale.setScalar(size)
      this.temp.updateMatrix()
      _col.copy(pf.color).multiplyScalar(fade * 0.85)
      this.puffMesh.setMatrixAt(pCount, this.temp.matrix)
      this.puffMesh.setColorAt(pCount++, _col)
      return true
    })
    this.puffMesh.count = pCount
    this.puffMesh.instanceMatrix.needsUpdate = true
    if (this.puffMesh.instanceColor) this.puffMesh.instanceColor.needsUpdate = true
  }
}
