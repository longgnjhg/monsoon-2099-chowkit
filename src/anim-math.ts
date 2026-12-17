const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0))
  return t * t * (3 - 2 * t)
}
const bell = (a: number, b: number, c: number, x: number) =>
  x <= a || x >= c ? 0 : x < b ? smooth(a, b, x) : 1 - smooth(b, c, x)

/**
 * Second-order damped spring for crisp recoil recovery, landing compression,
 * and weapon draw settle without frame-rate dependence.
 */
export class Spring1D {
  value = 0
  velocity = 0
  target = 0
  stiffness: number
  damping: number
  constructor(stiffness = 180, damping = 22) {
    this.stiffness = stiffness
    this.damping = damping
  }
  impulse(v: number) {
    this.velocity += v
  }
  reset(v = 0) {
    this.value = v
    this.target = v
    this.velocity = 0
  }
  step(dt: number): number {
    if (dt <= 0) return this.value
    const h = Math.min(dt, 0.04)
    const force = -this.stiffness * (this.value - this.target) - this.damping * this.velocity
    this.velocity += force * h
    this.value += this.velocity * h
    return this.value
  }
}

export interface ReloadMotion {
  dip: number
  tilt: number
  roll: number
  yaw: number
  magPull: number
  rack: number
}

/**
 * Multi-stage weapon reload choreography (0 = just finished, 1 = just started;
 * elapsed = 1 - remainingRatio moves 0 -> 1 through the reload).
 */
export function reloadPhase(remainingRatio: number, slot: number): ReloadMotion {
  if (remainingRatio <= 0 || remainingRatio >= 1) {
    return { dip: 0, tilt: 0, roll: 0, yaw: 0, magPull: 0, rack: 0 }
  }
  const p = 1 - remainingRatio
  if (slot === 1) {
    // Shotgun: roll side open, two shell feed bumps, then crisp pump rack
    const open = smooth(0, 0.16, p) * (1 - smooth(0.84, 1, p))
    const feed1 = bell(0.14, 0.27, 0.42, p)
    const feed2 = bell(0.42, 0.55, 0.7, p)
    const pump = bell(0.7, 0.82, 0.94, p)
    return {
      dip: open * 0.42 + (feed1 + feed2) * 0.22 - pump * 0.08,
      tilt: open * 0.36 + (feed1 + feed2) * 0.14 - pump * 0.22,
      roll: open * 0.86,
      yaw: open * 0.24,
      magPull: feed1 + feed2 * 0.9,
      rack: pump,
    }
  }
  if (slot === 2) {
    // Flare: tuck down into pouch, flick fresh tube up & snap striker cap
    const tuck = bell(0, 0.45, 0.88, p)
    const snap = bell(0.58, 0.76, 0.96, p)
    return {
      dip: tuck * 0.95 - snap * 0.14,
      tilt: tuck * 0.72 - snap * 0.32,
      roll: tuck * 0.48 + snap * 0.26,
      yaw: -tuck * 0.28,
      magPull: tuck,
      rack: snap,
    }
  }
  // Pulse rifle: eject old mag, seat fresh cell, rack charging handle
  const hold = smooth(0, 0.14, p) * (1 - smooth(0.86, 1, p))
  const seat = bell(0.32, 0.5, 0.68, p)
  const rack = bell(0.68, 0.8, 0.94, p)
  return {
    dip: hold * 0.65 + seat * 0.24 - rack * 0.1,
    tilt: hold * 0.45 - seat * 0.24 - rack * 0.18,
    roll: hold * 0.74 - rack * 0.16,
    yaw: hold * 0.24,
    magPull: bell(0.1, 0.34, 0.64, p),
    rack,
  }
}

export interface SwitchArc {
  drop: number
  pitch: number
  roll: number
  yaw: number
}

/**
 * Curved weapon draw / holster arc with subtle lock-in snap when switching slots.
 */
export function switchArc(switching: number): SwitchArc {
  const s = clamp01(switching)
  if (s <= 0) return { drop: 0, pitch: 0, roll: 0, yaw: 0 }
  const curve = s * s * (1.25 - 0.25 * s)
  const settle = Math.sin(s * Math.PI) * 0.22
  return {
    drop: curve,
    pitch: -curve * 0.95 - settle * 0.35,
    roll: curve * 0.58 + settle * 0.4,
    yaw: -settle * 0.42,
  }
}

export interface StrideSample {
  swing: number
  stance: number
  kneeBend: number
  hipDrop: number
  twist: number
}

/**
 * Ground-contact weighted locomotion stride: stance foot stays planted slightly
 * longer while the swing knee snaps cleanly forward.
 */
export function strideCycle(phase: number, side: number): StrideSample {
  const shifted = phase + (side < 0 ? 0 : Math.PI)
  const rawSin = Math.sin(shifted)
  const swing = rawSin + 0.18 * Math.sin(shifted * 2)
  const lift = Math.max(0, Math.cos(shifted))
  const kneeBend = Math.pow(lift, 0.78)
  return {
    swing,
    stance: Math.max(0, -rawSin),
    kneeBend,
    hipDrop: Math.abs(Math.sin(phase)) * 0.055,
    twist: Math.sin(phase) * 0.16,
  }
}

export interface CollapsePose {
  drop: number
  pitch: number
  roll: number
  yawTwist: number
  kneeFold: number
  armSplay: number
  headLoll: number
  hitGround: boolean
}

/**
 * Multi-phase hantu collapse curve: knee buckle stagger -> accelerating fall ->
 * damped asphalt impact settle.
 */
export function collapsePose(deadTime: number, fallenSign: number): CollapsePose {
  if (deadTime <= 0) {
    return {
      drop: 0,
      pitch: 0,
      roll: 0,
      yawTwist: 0,
      kneeFold: 0,
      armSplay: 0,
      headLoll: 0,
      hitGround: false,
    }
  }
  const t = clamp01(deadTime / 0.52)
  const buckle = smooth(0, 0.38, t)
  const fall = Math.min(1, t * t * 1.18)
  const bounce = t > 0.74 ? Math.sin(((t - 0.74) / 0.26) * Math.PI) * 0.065 * (1 - t) * 3.5 : 0
  const pitch = -(1.52 * fall - bounce)
  const drop = 0.74 * fall + buckle * 0.11 - bounce * 0.28
  return {
    drop,
    pitch,
    roll: fallenSign * (0.34 * fall + 0.12 * buckle),
    yawTwist: fallenSign * (0.28 * buckle + 0.19 * fall),
    kneeFold: buckle * 1.15,
    armSplay: 0.45 * buckle + 0.55 * fall,
    headLoll: 0.52 * buckle + 0.35 * fall,
    hitGround: deadTime >= 0.36,
  }
}

/**
 * Shortest-arc frame-rate-independent angular damping in radians.
 */
export function dampAngle(current: number, target: number, lambda: number, dt: number): number {
  if (dt <= 0) return current
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI
  if (diff < -Math.PI) diff += Math.PI * 2
  return current + diff * (1 - Math.exp(-lambda * dt))
}

/**
 * Post-shot shotgun pump action curve (0 -> 1 -> 0) occurring after initial recoil
 * settles and before the next shell is ready.
 */
export function shotgunPumpPhase(cooldown: number, maxCooldown: number): number {
  if (cooldown <= 0 || maxCooldown <= 0) return 0
  const elapsed = 1 - clamp01(cooldown / maxCooldown)
  return bell(0.24, 0.52, 0.84, elapsed)
}

export interface DodgePosture {
  pitch: number
  roll: number
  yaw: number
  coatBack: number
  coatSide: number
}

/**
 * Directional dodge posture driven by dash vector in character-local space
 * (dashLocalX: +right/-left, dashLocalZ: +back/-forward).
 */
export function dodgePosture(dodge: number, dashLocalX: number, dashLocalZ: number): DodgePosture {
  const d = clamp01(dodge)
  if (d <= 0.001) return { pitch: 0, roll: 0, yaw: 0, coatBack: 0, coatSide: 0 }
  const forward = -dashLocalZ
  return {
    pitch: d * (0.48 + forward * 0.28),
    roll: d * (0.16 - dashLocalX * 0.42),
    yaw: d * (-dashLocalX * 0.34),
    coatBack: d * (0.48 + forward * 0.32),
    coatSide: d * (-dashLocalX * 0.38),
  }
}

export interface MonorailState {
  z: number
  visible: boolean
  direction: number
}

/**
 * Elevated Chow Kit Monorail glide schedule: passes swiftly overhead down the
 * guideway on a clean periodic cadence so the street skyline feels alive.
 */
export function monorailPosition(clock: number, period = 18): MonorailState {
  const cycle = Math.floor(clock / period)
  const local = (clock % period + period) % period
  const travel = 9.5
  if (local > travel) return { z: 140, visible: false, direction: 1 }
  const dir = cycle % 2 === 0 ? 1 : -1
  const u = local / travel
  const z = (-118 + 236 * u) * dir
  return { z, visible: true, direction: dir }
}

