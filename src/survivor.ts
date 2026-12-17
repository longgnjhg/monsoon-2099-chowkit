import * as T from 'three'
import { vec } from './assets'
import { Contacts } from './contact'
import type { Graphics } from './graphics'
import { Spring1D, dodgePosture, reloadPhase, strideCycle, switchArc } from './anim-math'

export type Pose = {
  eye: T.Vector3
  yaw: number
  pitch: number
  bob: number
  moving: boolean
  sprint: boolean
  dodge: number
  injury: number
  reload: number
  reloadRatio?: number
  switching: number
  slot: number
  firstPerson: boolean
  reveal: boolean
  strafe?: number
  moveForward?: number
  dashLocalX?: number
  dashLocalZ?: number
  pump?: number
  lowHp?: number
  yawRate?: number
  pitchRate?: number
}

const down = vec(0, -1, 0)
const _chestQuat = new T.Quaternion()

export class Survivor {
  private root = new T.Group()
  private joints: Record<string, T.Mesh> = {}
  private shade = new Contacts(1)
  private grip = vec()
  private axis = vec()
  private elbow = vec()
  private gait = 0
  private sprintBlend = 0
  private strafeBlend = 0
  private forwardBlend = 1
  private wasDodge = 0
  private landSpring = new Spring1D(210, 22)
  private fade = { value: 0 }
  constructor(private gfx: Graphics) {
    const mat = gfx.material({ coatFade: this.fade })
    mat.defines.SURVIVOR = 1
    mat.defines.PLAYER = 1
    mat.side = T.DoubleSide
    const joint = (name: string, parent: T.Object3D, x = 0, y = 0, z = 0) => {
      const part = new T.Mesh(gfx.assets['survivor.' + name], mat)
      part.castShadow = part.receiveShadow = true
      part.position.set(x, y, z)
      this.joints[name] = part
      parent.add(part)
      return part
    }
    const chest = joint('chest', this.root)
    joint('skull', chest, 0, .55, .043)
    for (const s of [-1, 1]) {
      const side = s === 1 ? 'R' : 'L'
      joint('coat' + side, this.root)
      joint('upper' + side, chest, s * .235, .45, 0)
      joint('arm' + side, chest)
      const thigh = joint('thigh' + side, this.root, s * .104)
      joint('shin' + side, thigh, 0, -.437)
    }
    gfx.scene.add(this.root, this.shade)
  }
  // Two-bone solve in torso space. The elbow pole stays outboard while
  // both wrists follow their grips through recoil and magazine changes.
  private reach(side: string, sign: number) {
    const upper = this.joints['upper' + side], lower = this.joints['arm' + side]
    const axis = this.axis.subVectors(this.grip, upper.position)
    const len = Math.min(.65, axis.length())
    axis.normalize()
    const pole = this.elbow.set(sign * .56, -1, -.14)
    pole.addScaledVector(axis, -pole.dot(axis)).normalize()
    lower.position.copy(upper.position).addScaledVector(axis, len * .5)
      .addScaledVector(pole, Math.sqrt(Math.max(0, .325 ** 2 - len ** 2 * .25)))
    upper.quaternion.setFromUnitVectors(down, axis.subVectors(lower.position, upper.position).normalize())
    lower.quaternion.setFromUnitVectors(down, axis.subVectors(this.grip, lower.position).normalize())
  }
  pose(dt: number, state: Pose, item: T.Group, recoil: number) {
    const { eye, yaw, pitch, moving, sprint, bob, dodge, injury, reload, switching, slot } = state
    const strafe = state.strafe ?? 0
    const moveForward = state.moveForward ?? 1
    const dashLocalX = state.dashLocalX ?? 0
    const dashLocalZ = state.dashLocalZ ?? -1
    const pump = state.pump ?? 0
    const lowHp = state.lowHp ?? 0
    const reloadRatio = state.reloadRatio ?? (reload > 0 ? 1 - reload * 0.5 : 0)
    const b = this.joints, t = this.gfx.effects.clock.value
    if (state.firstPerson || !t) this.fade.value = 0
    else this.fade.value = state.reveal ? .8 : this.fade.value * Math.exp(-18 * dt)
    this.root.visible = this.shade.visible = !state.firstPerson
    if (state.firstPerson) return

    if (dt === 0 && t === 0) {
      this.gait = 0
      this.sprintBlend = 0
      this.strafeBlend = 0
      this.forwardBlend = 1
      this.landSpring.reset(0)
    } else {
      this.gait = T.MathUtils.damp(this.gait, +moving, 14, dt)
      this.sprintBlend = T.MathUtils.damp(this.sprintBlend, moving && sprint ? 1 : 0, 9.5, dt)
      this.strafeBlend = T.MathUtils.damp(this.strafeBlend, strafe, 12, dt)
      this.forwardBlend = T.MathUtils.damp(this.forwardBlend, moveForward < -0.2 ? -1 : 1, 10, dt)
      if (this.wasDodge > 0.15 && dodge <= 0.08) this.landSpring.impulse(-0.85)
    }
    this.wasDodge = dodge
    const landBounce = this.landSpring.step(dt)

    const gait = this.gait
    const breathRate = 2.15 + lowHp * 2.1
    const breathAmp = (1 - gait * 0.65) * (1 + lowHp * 0.7)
    const breath = Math.sin(t * breathRate) * breathAmp
    const strideDir = this.forwardBlend
    const stride = Math.sin(bob * strideDir) * gait
    const rMotion = reloadPhase(reloadRatio, slot)
    const sMotion = switchArc(switching)
    const dPosture = dodgePosture(dodge, dashLocalX, dashLocalZ)
    const sprintCant = this.sprintBlend * Math.max(0, 1 - recoil * 2.2) * (1 - reload)
    const lean = 0.085 + this.sprintBlend * 0.195 - (strideDir < 0 ? 0.05 * gait : 0)
    const drop = strideCycle(bob, 1).hipDrop * gait

    this.root.position.set(eye.x, .895 - drop - dodge * .315 + landBounce * 0.06, eye.z)
    this.root.rotation.y = yaw + Math.PI + dPosture.yaw - this.strafeBlend * 0.16 * gait

    b.chest.position.y = breath * 0.01 + landBounce * 0.02
    b.chest.rotation.set(
      lean - pitch * .44 - .19 * injury - .082 * recoil + dPosture.pitch + breath * 0.024 + rMotion.tilt * 0.14 - landBounce * 0.16,
      .21 + stride * (.09 + this.sprintBlend * 0.05) + this.strafeBlend * 0.16 * gait - rMotion.yaw * 0.48 - sMotion.yaw * 0.25 - dPosture.yaw * 0.65,
      .035 * stride + .19 * injury + dPosture.roll - this.strafeBlend * 0.085,
    )
    b.skull.rotation.set(
      -lean - pitch * .49 + rMotion.dip * 0.24 - breath * 0.025 + injury * 0.16,
      -.21 + Math.sin(t * 1.15) * 0.045 * (1 - gait * 0.7) + rMotion.yaw * 0.2 - this.strafeBlend * 0.12,
      .042 * Math.sin(t * 2.1) - this.strafeBlend * 0.045 - dPosture.roll * 0.35,
    )

    const bobY = moving ? Math.cos(bob * 2) * 0.016 * gait : Math.cos(t * breathRate) * 0.011 * (1 + lowHp * 0.45)
    item.position.set(
      -.106 - rMotion.magPull * 0.024 + sprintCant * 0.045,
      .489 + bobY - rMotion.dip * .16 - sMotion.drop * .22 - sprintCant * 0.055 - dodge * 0.06,
      .222 - recoil * .078 + rMotion.rack * 0.045 + pump * 0.032 - sprintCant * 0.035,
    )
    item.rotation.set(
      pitch * .51 + lean + .135 * recoil - rMotion.tilt * .42 + sMotion.pitch * .72 - sprintCant * 0.26 - pump * 0.16,
      Math.PI - .21 + rMotion.yaw * .28 + sMotion.yaw * .32 + sprintCant * 0.48,
      -.055 - rMotion.roll * .52 - sMotion.roll * .45 + sprintCant * 0.24 - pump * 0.2,
      'YXZ',
    )
    item.updateMatrix()

    const gust = Math.sin(t * 4.4) * 0.042 + Math.sin(t * 7.8) * 0.026
    for (const s of [-1, 1]) {
      const side = s === 1 ? 'R' : 'L'
      const sample = strideCycle(bob * strideDir, s)
      const tailFlutter = Math.sin(t * 5.2 + s + bob) * (0.065 + 0.06 * gait + 0.12 * this.sprintBlend)
      b['coat' + side].rotation.set(
        .08 + .29 * gait + .16 * this.sprintBlend + dPosture.coatBack + tailFlutter + gust,
        .028 * stride - this.strafeBlend * 0.06 + dPosture.coatSide * 0.35,
        s * (.042 + .064 * gait + dodge * 0.15) + dPosture.coatSide * 0.6,
      )
      b['thigh' + side].rotation.set(
        (.64 + this.sprintBlend * 0.15) * sample.swing * gait * s - .17 - .89 * dodge + landBounce * 0.28,
        0,
        s * (.16 + .29 * dodge),
      )
      b['shin' + side].rotation.x =
        .31 + sample.kneeBend * gait * (.76 + this.sprintBlend * 0.24) + 1.12 * dodge - landBounce * 0.35

      const pumpPull = slot === 1 ? pump : 0
      if (s < 0) {
        if (slot === 2 && rMotion.magPull > 0.05) {
          this.grip.set(-0.08, -0.24, 0.12)
        } else {
          this.grip.set(
            0 - rMotion.magPull * 0.04,
            -.124 - rMotion.magPull * 0.16,
            .046 + rMotion.rack * 0.09 + pumpPull * 0.11,
          )
        }
      } else if (slot === 2) {
        this.grip.set(-.18, -.398 + rMotion.dip * 0.12, .029 - rMotion.rack * 0.08)
      } else {
        this.grip.set(-.05, -.122 - rMotion.dip * .06, -.32 + rMotion.magPull * .18)
      }
      this.grip.applyMatrix4(item.matrix)
      this.reach(side, s)
    }
    this.root.updateMatrixWorld()
    this.shade.place(0, eye, 1, b.shinL, b.shinR)
    item.position.applyMatrix4(b.chest.matrixWorld)
    item.quaternion.premultiply(b.chest.getWorldQuaternion(_chestQuat))
  }
}
