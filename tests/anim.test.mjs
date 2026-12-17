import test from 'node:test'
import assert from 'node:assert/strict'
import {
  Spring1D,
  reloadPhase,
  switchArc,
  strideCycle,
  collapsePose,
  dampAngle,
  shotgunPumpPhase,
  dodgePosture,
  monorailPosition,
} from '../src/anim-math.ts'

test('Spring1D responds to impulse and settles back toward target without NaN', () => {
  const s = new Spring1D(220, 20)
  s.impulse(8)
  let peak = 0
  for (let i = 0; i < 40; i++) {
    const v = s.step(1 / 60)
    assert.ok(Number.isFinite(v))
    if (v > peak) peak = v
  }
  assert.ok(peak > 0.15)
  for (let i = 0; i < 120; i++) s.step(1 / 60)
  assert.ok(Math.abs(s.value) < 0.01)
})

test('reloadPhase distinguishes pulse rifle, shotgun, and flare choreography', () => {
  const idle = reloadPhase(0, 0)
  assert.equal(idle.dip, 0)
  assert.equal(idle.rack, 0)

  const rifleMag = reloadPhase(0.7, 0)
  const rifleRack = reloadPhase(0.2, 0)
  assert.ok(rifleMag.magPull > 0.5)
  assert.ok(rifleRack.rack > 0.5)

  const shotgunOpen = reloadPhase(0.6, 1)
  assert.ok(shotgunOpen.roll > 0.6)

  const flareTuck = reloadPhase(0.55, 2)
  assert.ok(flareTuck.dip > 0.5)
})

test('switchArc rests cleanly at 0 and arcs smoothly when drawing a weapon', () => {
  const rest = switchArc(0)
  assert.equal(rest.drop, 0)
  const mid = switchArc(0.5)
  const full = switchArc(1)
  assert.ok(mid.drop > 0 && mid.drop < full.drop)
  assert.ok(full.pitch < -0.5)
})

test('strideCycle produces opposite phase swings for left vs right legs', () => {
  const left = strideCycle(0.8, -1)
  const right = strideCycle(0.8, 1)
  assert.ok(left.swing * right.swing <= 0)
  assert.ok(left.kneeBend >= 0 && right.kneeBend >= 0)
})

test('collapsePose progresses from knee buckle to full ground impact with bounce', () => {
  const alive = collapsePose(0, 1)
  assert.equal(alive.hitGround, false)
  assert.equal(alive.drop, 0)

  const mid = collapsePose(0.16, 1)
  assert.ok(mid.kneeFold > 0.5)
  assert.ok(mid.drop > 0)
  assert.equal(mid.hitGround, false)

  const down = collapsePose(0.45, -1)
  assert.equal(down.hitGround, true)
  assert.ok(down.pitch < -1.1)
  assert.ok(down.roll < 0)
})

test('dampAngle interpolates across the PI/-PI seam along the shortest arc', () => {
  const next = dampAngle(Math.PI - 0.1, -Math.PI + 0.1, 10, 0.05)
  assert.ok(next > Math.PI - 0.1)
  const steady = dampAngle(0.5, 0.5, 10, 0.05)
  assert.equal(steady, 0.5)
})

test('shotgunPumpPhase peaks mid-cooldown and rests at endpoints', () => {
  assert.equal(shotgunPumpPhase(0, 0.69), 0)
  assert.equal(shotgunPumpPhase(0.69, 0.69), 0)
  assert.ok(shotgunPumpPhase(0.33, 0.69) > 0.85)
})

test('dodgePosture banks opposite to strafe direction and lunges on forward dash', () => {
  const left = dodgePosture(1, -1, 0)
  const right = dodgePosture(1, 1, 0)
  const fwd = dodgePosture(1, 0, -1)
  const back = dodgePosture(1, 0, 1)
  assert.ok(left.roll > right.roll)
  assert.ok(fwd.pitch > back.pitch)
})

test('monorailPosition sweeps across the street then rests between trains', () => {
  const start = monorailPosition(0.5, 18)
  const mid = monorailPosition(4.75, 18)
  const gap = monorailPosition(14, 18)
  const reverse = monorailPosition(19, 18)
  assert.equal(start.visible, true)
  assert.ok(mid.z > start.z)
  assert.equal(gap.visible, false)
  assert.equal(reverse.visible, true)
  assert.equal(reverse.direction, -1)
})
