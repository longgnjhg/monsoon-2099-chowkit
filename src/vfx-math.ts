export interface PostFxInput {
  hurt: number
  evade: number
  storm: number
  recoil: number
  sprint: boolean
  firstPerson: boolean
}

export interface PostFxState {
  chromatic: number
  bloomBoost: number
  lensRain: number
  speedLines: number
  vignette: number
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/**
 * Compute physically restrained screen-space post-processing parameters from
 * live combat and weather state so each event reads clearly without washing
 * out the center reticle.
 */
export function computePostFxState(input: PostFxInput): PostFxState {
  const hurt = clamp01(input.hurt)
  const evade = clamp01(input.evade)
  const storm = clamp01(input.storm)
  const recoil = clamp01(input.recoil)
  const chromatic = clamp01(
    hurt * 0.62 +
      evade * 0.42 +
      storm * 0.28 +
      recoil * 0.16,
  )
  const bloomBoost = 1 + storm * 0.32 + recoil * 0.14 + evade * 0.08
  const lensRain = input.firstPerson ? 0.85 : 0.55
  const speedLines = clamp01(evade * 0.9 + (input.sprint ? 0.34 : 0))
  const vignette = clamp01(0.64 + hurt * 0.26 + evade * 0.12)
  return { chromatic, bloomBoost, lensRain, speedLines, vignette }
}

/**
 * Multi-strike monsoon lightning luminance curve: sharp leader stroke, brief dark
 * gap, brighter main return stroke, secondary flicker, and exponential cloud glow.
 */
export function lightningEnvelope(elapsedMs: number): number {
  if (elapsedMs < 0) return 0
  if (elapsedMs < 68) return 0.52 * (1 - elapsedMs / 95)
  if (elapsedMs < 135) return 0.06
  if (elapsedMs < 245) return 0.95 * (1 - (elapsedMs - 135) / 260)
  if (elapsedMs < 310) return 0.14
  if (elapsedMs < 395) return 0.64 * (1 - (elapsedMs - 310) / 140)
  if (elapsedMs > 960) return 0
  const decay = (elapsedMs - 395) / 565
  return 0.32 * Math.exp(-decay * 3.4)
}

export type ImpactKind = 'body' | 'headshot' | 'water' | 'surface' | 'kilat' | 'kill'

export interface ImpactProfile {
  ringRadius: number
  ringLife: number
  ringColor: number
  sparkCount: number
  sparkSpeed: number
  sparkColor: number
  splashRing: boolean
}

export function getImpactProfile(kind: ImpactKind): ImpactProfile {
  switch (kind) {
    case 'headshot':
      return {
        ringRadius: 0.72,
        ringLife: 0.28,
        ringColor: 0xffe26a,
        sparkCount: 16,
        sparkSpeed: 6.2,
        sparkColor: 0xffc845,
        splashRing: false,
      }
    case 'kill':
      return {
        ringRadius: 1.35,
        ringLife: 0.42,
        ringColor: 0xff2b5e,
        sparkCount: 22,
        sparkSpeed: 5.4,
        sparkColor: 0xff3b64,
        splashRing: true,
      }
    case 'water':
      return {
        ringRadius: 0.68,
        ringLife: 0.36,
        ringColor: 0x5beeff,
        sparkCount: 9,
        sparkSpeed: 3.4,
        sparkColor: 0x8ef5ff,
        splashRing: true,
      }
    case 'kilat':
      return {
        ringRadius: 1.8,
        ringLife: 0.46,
        ringColor: 0x52f2ff,
        sparkCount: 18,
        sparkSpeed: 6.8,
        sparkColor: 0x62f4ff,
        splashRing: true,
      }
    case 'surface':
      return {
        ringRadius: 0.34,
        ringLife: 0.2,
        ringColor: 0xffb84d,
        sparkCount: 7,
        sparkSpeed: 4.1,
        sparkColor: 0xffc95e,
        splashRing: false,
      }
    case 'body':
    default:
      return {
        ringRadius: 0.44,
        ringLife: 0.22,
        ringColor: 0xff355e,
        sparkCount: 10,
        sparkSpeed: 4.7,
        sparkColor: 0xff2954,
        splashRing: false,
      }
  }
}

export function smoothStep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}
