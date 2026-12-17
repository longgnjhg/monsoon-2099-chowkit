import * as T from 'three'
import { Graphics } from './graphics'
import { vec } from './assets'
import { Contacts, softDisc } from './contact'
import { recovery, windup, canCounter } from './storm'
import { collapsePose, strideCycle } from './anim-math'

export type Enemy = {
  pos: T.Vector3
  angle: number
  kind: number
  scale: number
  phase: number
  spawnAge: number
  hit: number
  hitSide: number
  hitHead: boolean
  knockedBack: boolean
  attack: number
  dead: number
  splashed: boolean
  hp: number
  speed: number
  fallen: number
  impulse: T.Vector3
  head: T.Vector3
  torso: T.Vector3
}

export function spawn(x: number, z: number, kind = 0, wave = 1): Enemy {
  const size = [1, 0.92, 1.27][kind]
  return {
    pos: vec(x, 0, z),
    impulse: vec(),
    head: vec(x, 1.62 * size, z),
    torso: vec(x, 1.2 * size, z),
    kind,
    scale: size,
    phase: Math.random() * 10,
    spawnAge: 0,
    angle: 0,
    dead: 0,
    splashed: false,
    attack: 0,
    hit: 0,
    hitSide: Math.random() < 0.5 ? -1 : 1,
    hitHead: false,
    knockedBack: false,
    fallen: Math.random() < 0.5 ? -1 : 1,
    hp: [68, 54, 179][kind] + 4 * wave,
    speed: [0.95, 2.68, 0.83][kind] + Math.min(1.35, wave * 0.074),
  }
}

const capacity = 48
export class Horde {
  list: Enemy[] = []
  private pieces: Record<string, T.InstancedMesh> = {}
  private joints: Record<string, T.Bone> = {}
  private base = new T.Bone()
  private eyes: T.InstancedMesh
  private shade = new Contacts(capacity)
  private temp = new T.Object3D()
  private col = new T.Color()
  constructor(g: Graphics) {
    const mat = g.material({})
    mat.defines = { HANTU: 1 }
    mat.side = T.DoubleSide
    const joint = (name: string, parent: T.Bone, x: number, y: number, z: number) => {
      const pivot = new T.Bone()
      pivot.position.set(x, y, z)
      parent.add(pivot)
      this.joints[name] = pivot
      const mesh = new T.InstancedMesh(g.assets['hantu.' + name], mat, capacity)
      mesh.castShadow = mesh.receiveShadow = true
      mesh.frustumCulled = false
      g.scene.add(mesh)
      this.pieces[name] = mesh
      return pivot
    }
    const chest = joint('chest', this.base, 0, 0, 0)
    const skull = joint('skull', chest, 0, 0.559, 0.108)
    joint('cowl', skull, 0, 0, 0)
    for (const s of [-1, 1]) {
      const side = s === 1 ? 'R' : 'L'
      const upper = joint('upper' + side, chest, s * 0.233, 0.45, 0)
      joint('plate' + side, upper, 0, 0, 0).scale.set(1.23, 1.18, 1.18)
      joint('fin' + side, upper, 0, 0, 0).scale.set(1.3, 1.45, 1.18)
      joint('coat' + side, this.base, 0, 0, 0)
      joint('arm' + side, upper, 0, -0.32, 0)
      const leg = joint('thigh' + side, this.base, s * 0.104, 0, 0)
      joint('shin' + side, leg, 0, -0.437, 0)
    }
    this.eyes = new T.InstancedMesh(
      new T.PlaneGeometry(),
      new T.MeshBasicMaterial({
        map: softDisc,
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
        side: T.DoubleSide,
      }),
      capacity * 2,
    )
    this.eyes.frustumCulled = this.shade.frustumCulled = false
    g.scene.add(this.eyes, this.shade)
  }
  update() {
    const bones = this.joints,
      root = this.base,
      tmp = this.temp,
      col = this.col
    const parts = Object.entries(this.pieces)
    for (const [, mesh] of parts) mesh.count = 0
    this.list.forEach((e, i) => {
      const { kind, phase: t, scale, dead, angle, hit } = e
      const run = kind === 1
      const brute = kind === 2
      const stride = Math.sin(t)
      const sway = Math.cos(t * 0.5)
      const stalkLimp = kind === 0 ? Math.max(0, Math.sin(t)) * 0.14 : 0
      const remaining = Math.max(0, e.attack - recovery)
      const wind = Math.sin(Math.PI * (remaining / windup[kind]))
      const lunge = Math.max(0, 1 - Math.abs(e.attack - recovery) * 4.7)
      const charged = !dead && canCounter(e.attack)
      const dodge = run ? Math.sin(t * 0.68) : 0
      const rise = 1 - Math.min(1, e.spawnAge / 0.48)
      const emerge = rise * rise
      const collapse = collapsePose(dead, e.fallen)
      const fallDir = e.knockedBack ? 1 : -1
      const hitSnap = hit * hit
      const headSnap = e.hitHead ? hitSnap : 0
      const bodySnap = e.hitHead ? 0 : hitSnap

      root.position.copy(e.pos)
      root.position.y +=
        scale *
        (0.879 +
          0.034 * Math.cos(t * 2) -
          collapse.drop -
          (brute ? 0.14 * wind : 0.095 * wind) -
          0.38 * emerge -
          stalkLimp * 0.18)
      root.rotation.set(
        -collapse.pitch * fallDir + 0.34 * emerge,
        angle + collapse.yawTwist,
        sway * (brute ? 0.105 : 0.054) + collapse.roll + stalkLimp * 0.35,
        'YXZ',
      )
      root.scale.setScalar(scale * (1 - 0.12 * emerge))
      if (brute) root.scale.x *= 1.31

      const torsoBasePitch = run ? 0.44 : brute ? 0.13 : 0.24
      // Brute arches back dramatically to raise a double-handed overhead slam;
      // body shots hunch the enemy inward while headshots snap the upper spine back.
      const chestAttack = brute
        ? -wind * 0.46 + lunge * 0.68
        : -wind * 0.21 + lunge * (run ? 0.46 : 0.36)
      bones.chest.rotation.set(
        torsoBasePitch +
          0.075 * stride -
          headSnap * 0.68 +
          bodySnap * 0.32 +
          chestAttack +
          0.42 * emerge,
        0.21 * stride + (brute ? 0 : e.fallen * (wind * 0.66 - lunge * 0.54)) + hitSnap * e.hitSide * 0.42,
        sway * (brute ? 0.15 : 0.086) - hitSnap * e.hitSide * 0.28 + dodge * 0.24 + stalkLimp * 0.22,
      )

      // Stalkers exhibit uncanny twitching head cricks; headshots whip the skull sharply back
      const crick = kind === 0 ? Math.pow(Math.max(0, Math.sin(t * 1.5)), 6) * 0.4 * e.fallen : 0
      bones.skull.rotation.set(
        -0.062 +
          0.14 * Math.cos(t) -
          headSnap * 0.85 -
          bodySnap * 0.22 -
          wind * 0.28 +
          lunge * 0.34 +
          collapse.headLoll,
        -0.14 * stride + crick - hitSnap * e.hitSide * 0.42,
        sway * 0.24 + crick * 0.65 + headSnap * e.hitSide * 0.28,
      )

      for (const s of [-1, 1]) {
        const side = s === 1 ? 'R' : 'L'
        const leg = strideCycle(t, s)
        const legGain = run ? 0.8 : brute ? 0.44 : 0.52
        const asymmetricLimp = kind === 0 && s < 0 ? 0.72 : 1
        bones['coat' + side].rotation.set(
          0.16 + 0.11 * Math.sin(t + s) + (run ? 0.41 : 0) + hitSnap * 0.56 - collapse.armSplay * 0.34,
          0.025 * stride,
          s * (0.048 + collapse.armSplay * 0.14),
        )
        bones['thigh' + side].rotation.set(
          legGain * leg.swing * asymmetricLimp * s - 0.13 - collapse.kneeFold * 0.82 - 0.75 * emerge,
          0,
          s * (0.113 + collapse.armSplay * 0.18),
        )
        bones['shin' + side].rotation.x =
          0.21 + leg.kneeBend * (run ? 1.2 : 0.62) * asymmetricLimp + collapse.kneeFold * 1.35 + 1.1 * emerge

        // Archetype-distinct attack arm paths:
        // - Brute: both arms hoist high overhead then smash straight down
        // - Runner: coiled sprint rake
        // - Stalker: wide claw spread then snapping inward X-slash
        const armPitch = brute
          ? -0.24 - s * stride * 0.34 - wind * 2.15 + lunge * 1.85
          : -0.246 -
            s * stride * (run ? 0.78 : 0.44) -
            lunge * (1.28 + 0.38 * s * e.fallen) +
            wind * (run ? 0.82 : 0.65)
        const armRoll = brute
          ? s * (0.24 + 0.14 * Math.cos(t) + wind * 0.35 + collapse.armSplay * 0.68)
          : s * (0.24 + 0.18 * Math.cos(t) + collapse.armSplay * 0.68 + wind * 1.05 - lunge * 0.42 + headSnap * 0.48)

        bones['upper' + side].rotation.set(
          armPitch + collapse.armSplay * 0.95 - headSnap * 0.52 - 0.35 * emerge,
          0.13 * s - hitSnap * e.hitSide * 0.28 + (!brute ? lunge * -s * 0.35 : 0),
          armRoll + s * 0.32 * emerge,
        )
        bones['arm' + side].rotation.set(
          (run ? -1.18 : -0.42) +
            s * 0.24 * Math.sin(t * 0.5) -
            wind * (brute ? 0.45 : 0.84) +
            lunge * (run ? 0.78 : brute ? 0.32 : 0.15) +
            collapse.armSplay * 0.3,
          0.22,
          -s * 0.21,
        )
      }

      root.updateMatrixWorld()
      e.head.set(0, 0.122, 0.018).applyMatrix4(bones.skull.matrixWorld)
      e.torso.set(0, 0.32, 0).applyMatrix4(bones.chest.matrixWorld)

      for (const [name, m] of parts) {
        if (name === 'cowl' && kind !== 0) continue
        if (name.startsWith('fin') && kind !== 1) continue
        if (name.startsWith('plate') && kind !== 2) continue
        m.setMatrixAt(m.count, bones[name].matrixWorld)
        col.setRGB(1, 1, 1)
        if (name === 'chest' || name.startsWith('upper') || name.startsWith('coat')) {
          if (kind === 1) col.setRGB(1.24, 0.53, 0.38)
          if (kind === 2) col.setRGB(0.62, 0.84, 1.35)
        }
        col.r += hit * 2.8
        // Encode the attack stage outside the palette range for the rim shader.
        if (!dead && remaining > 0) col.b += charged ? 6 : 3
        m.setColorAt(m.count++, col)
      }
      for (let j = 0; j < 2; j++) {
        tmp.position.set((j - 0.5) * 0.104, 0.137, 0.15)
        tmp.rotation.set(0, 0, (j - 0.5) * 0.19)
        tmp.scale.set(charged ? 0.48 : 0.172, charged ? 0.21 : 0.12, 1)
        tmp.updateMatrix()
        this.eyes.setMatrixAt(2 * i + j, tmp.matrix.premultiply(bones.skull.matrixWorld))
        this.eyes.setColorAt(
          2 * i + j,
          charged
            ? col.setRGB(8, 3, 0.46)
            : col.setRGB(3.7 + 6 * wind, kind === 2 ? 0.75 : 0.094, 0.017),
        )
      }
      this.shade.place(i, e.pos, scale, bones.shinL, bones.shinR)
    })
    this.eyes.count = this.list.length * 2
    this.shade.count = this.list.length * 3
    for (const m of [...Object.values(this.pieces), this.eyes]) {
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor) m.instanceColor.needsUpdate = true
    }
  }
}
