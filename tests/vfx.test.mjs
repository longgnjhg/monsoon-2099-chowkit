import test from 'node:test'
import assert from 'node:assert/strict'
import { computePostFxState, lightningEnvelope, getImpactProfile, smoothStep } from '../src/vfx-math.ts'

test('post-processing state stays calm at idle and ramps cleanly on combat events', () => {
  const idle = computePostFxState({
    hurt: 0,
    evade: 0,
    storm: 0,
    recoil: 0,
    sprint: false,
    firstPerson: false,
  })
  assert.equal(idle.chromatic, 0)
  assert.equal(idle.speedLines, 0)
  assert.equal(idle.bloomBoost, 1)
  assert.ok(idle.lensRain > 0 && idle.lensRain < 1)

  const intense = computePostFxState({
    hurt: 0.9,
    evade: 0.8,
    storm: 1,
    recoil: 1,
    sprint: true,
    firstPerson: true,
  })
  assert.equal(intense.chromatic, 1)
  assert.ok(intense.bloomBoost > 1.3)
  assert.ok(intense.speedLines > 0.8)
  assert.ok(intense.lensRain > idle.lensRain)
  assert.ok(intense.vignette <= 1 && intense.vignette > idle.vignette)
})

test('lightning envelope produces a double-peak strike followed by exponential decay', () => {
  assert.equal(lightningEnvelope(-10), 0)
  const leader = lightningEnvelope(20)
  const gap = lightningEnvelope(100)
  const mainStroke = lightningEnvelope(160)
  const secondary = lightningEnvelope(330)
  const tail = lightningEnvelope(750)
  const done = lightningEnvelope(1200)

  assert.ok(leader > gap)
  assert.ok(mainStroke > leader)
  assert.ok(secondary > gap)
  assert.ok(tail > 0 && tail < secondary)
  assert.equal(done, 0)
})

test('impact profiles distinguish headshots, kills, water splashes, and kilat strikes', () => {
  const body = getImpactProfile('body')
  const head = getImpactProfile('headshot')
  const kill = getImpactProfile('kill')
  const water = getImpactProfile('water')
  const kilat = getImpactProfile('kilat')

  assert.ok(head.ringRadius > body.ringRadius)
  assert.ok(head.sparkCount > body.sparkCount)
  assert.ok(kill.ringRadius > head.ringRadius)
  assert.equal(water.splashRing, true)
  assert.equal(kilat.splashRing, true)
  assert.ok(kilat.ringRadius >= kill.ringRadius)
})

test('smoothStep clamps smoothly between 0 and 1', () => {
  assert.equal(smoothStep(0, 1, -2), 0)
  assert.equal(smoothStep(0, 1, 0.5), 0.5)
  assert.equal(smoothStep(0, 1, 5), 1)
})
