import * as T from 'three'
import { vec } from './assets'
import type { Enemy } from './horde'
import type { StreetMap } from './navigation'
import type { Input } from './input'
import { Spring1D } from './anim-math'

const damp = T.MathUtils.damp

export class ChaseCamera {
  shoulder = true
  firstPerson = false
  private reach = 1
  private offset = vec()
  private focus = vec()
  private arm = vec()
  private shake = 0
  private time = 0
  private strafeRoll = 0
  private wasDodge = 0
  private landSpring = new Spring1D(210, 22)
  private recoilSpring = new Spring1D(280, 24)
  constructor(
    private camera: T.PerspectiveCamera,
    private map: StreetMap,
  ) {}
  kick(strength: number) {
    this.shake = Math.min(1, this.shake + strength)
    this.recoilSpring.impulse(strength * 0.55)
  }
  reset() {
    this.shake = this.time = this.strafeRoll = this.wasDodge = 0
    this.reach = 1
    this.landSpring.reset(0)
    this.recoilSpring.reset(0)
  }
  update(
    dt: number,
    input: Input,
    eye: T.Vector3,
    enemies: Enemy[],
    sprint: boolean,
    dodge: number,
    recoil: number,
    moving = false,
    bob = 0,
    strafe = 0,
  ) {
    const c = this.camera
    const { yaw, pitch } = input
    const sin = Math.sin(yaw),
      cos = Math.cos(yaw)
    let close = 0
    for (const e of enemies) {
      const dx = e.pos.x - eye.x,
        dz = e.pos.z - eye.z
      if (e.dead || dx * sin + dz * cos > 0) continue
      close = Math.max(close, 1 - T.MathUtils.smoothstep(Math.hypot(dx, dz), 1.5, 6))
    }
    const snap = this.time === 0
    this.time += dt
    this.shake *= Math.exp(-dt * 14)

    if (!snap) {
      if (this.wasDodge > 0.15 && dodge <= 0.08) this.landSpring.impulse(-0.65)
      this.strafeRoll = damp(this.strafeRoll, strafe, 11, dt)
    }
    this.wasDodge = dodge
    const landBounce = this.landSpring.step(dt)
    const kickClimb = this.recoilSpring.step(dt)

    const kick = this.shake,
      t = this.time
    // Leave look input direct. Only damp the boom, gait, and action framing.
    const fov = (this.shoulder ? 60 + close * 7 : 67) + (sprint ? 4 : 0) + dodge * 6
    c.fov = snap ? fov : damp(c.fov, fov, 9, dt)
    c.updateProjectionMatrix()

    const stepSway = moving ? Math.cos(bob) * (sprint ? 0.0085 : 0.0045) : 0
    const stepBobPitch = moving ? Math.sin(bob * 2) * (sprint ? 0.0065 : 0.0032) : 0
    c.rotation.set(
      pitch + recoil * 0.008 + kickClimb * 0.045 + Math.sin(t * 97) * kick * 0.021 + stepBobPitch + landBounce * 0.045,
      yaw + Math.sin(t * 79) * kick * 0.015 + stepSway * 0.45,
      Math.cos(t * 69) * kick * 0.026 - dodge * 0.048 * (Math.abs(this.strafeRoll) > 0.15 ? Math.sign(this.strafeRoll) : 1) - this.strafeRoll * 0.022 + stepSway * 1.1,
      'YXZ',
    )

    this.focus.copy(eye)
    this.focus.y += landBounce * 0.065
    if (this.shoulder) {
      this.focus.y = 1.79 - dodge * 0.24 + landBounce * 0.075
      const side = Math.min(0.84, c.aspect * 0.78) - close * 0.13
      this.arm.set(side + stepSway * 2.2, 0.06 + stepBobPitch * 1.4, 2.72 + close * 0.29 + (sprint ? 0.25 : 0))
      if (snap) this.offset.copy(this.arm)
      else this.offset.lerp(this.arm, 1 - Math.exp(-dt * 8))
      this.arm.copy(this.offset).applyQuaternion(c.quaternion)
      const length = this.arm.length()
      this.arm.normalize()
      const room = this.map.clearance(this.focus, this.arm, length, 0.19)
      const floor = this.arm.y < 0 ? (this.focus.y - 0.36) / -this.arm.y : length
      const free = Math.min(room, floor, length) / length
      this.reach = Math.min(free, damp(this.reach, free, 7, dt))
      this.firstPerson = this.reach < (this.firstPerson ? 0.5 : 0.38)
      c.position.copy(this.focus).addScaledVector(this.arm, length * this.reach)
    } else this.firstPerson = true
    if (this.firstPerson) {
      c.position.copy(this.focus)
    }
    c.updateMatrixWorld()
  }
}
