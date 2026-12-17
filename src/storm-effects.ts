import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { canvasMap, rgb, tint, vec, type Assets } from './assets'
import type { Graphics } from './graphics'
import { rescueRadius, type Rescue } from './storm'
import { softDisc } from './contact'

// Re-pose the street survivor in a reflective rescue vest. Only the raised
// arm needs its own draw call. All geometry is shared between waves.
function passenger(assets: Assets, mat: T.Material) {
  const pieces: T.BufferGeometry[] = []
  const part = (key: string, x = 0, y = 0, z = 0, roll = 0) =>
    assets['survivor.' + key].clone().rotateZ(roll).translate(x, y, z)
  pieces.push(part('chest'), part('skull', 0, .55, .043))
  for (const s of [-1, 1]) {
    const side = s < 0 ? 'L' : 'R'
    pieces.push(part('coat' + side), part('thigh' + side, .104 * s), part('shin' + side, .104 * s, -.437))
    pieces.push(tint(new T.BoxGeometry(.114, .46, .38).translate(.119 * s, .26, 0), rgb('#ff9c0c'), .63))
    for (const y of [.18, .36])
      pieces.push(tint(new T.BoxGeometry(.12, .044, .394).translate(.119 * s, y, 0), rgb('#fffed3'), 1))
  }
  pieces.push(part('upperL', -.235, .45, 0, -.26), part('armL', -.317, .14, 0, -.07))
  const body = new T.Mesh(mergeGeometries(pieces), mat)
  const arm = new T.Mesh(mergeGeometries([part('upperR'), part('armR', 0, -.32, 0, .42)]), mat)
  arm.position.set(.235, .45, 0)
  body.add(arm)
  body.castShadow = true
  return { body, arm }
}

function signal() {
  const map = canvasMap(256, 192, c => {
    c.fillStyle = '#00050e'
    c.strokeStyle = '#ffdf79'
    c.lineWidth = 7
    c.fillRect(12, 8, 232, 113)
    c.strokeRect(12, 8, 232, 113)
    c.fillStyle = '#ffdf79'
    c.textAlign = 'center'
    c.font = '94px Anton'
    c.fillText('SOS', 128, 105)
    c.beginPath()
    c.moveTo(82, 142)
    c.lineTo(128, 180)
    c.lineTo(174, 142)
    c.stroke()
  })
  const sprite = new T.Sprite(new T.SpriteMaterial({ map, depthWrite: false }))
  sprite.scale.set(1.36, 1.02, 1)
  return sprite
}

function waveRing(color: number) {
  const map = canvasMap(512, 512, c => {
    c.translate(256, 256)
    c.strokeStyle = c.shadowColor = '#ffffff'
    c.shadowBlur = 14
    for (const [r, w] of [[238, 6], [218, 3], [202, 10]]) {
      c.lineWidth = w
      c.beginPath()
      c.arc(0, 0, r, 0, 2 * Math.PI)
      c.stroke()
      c.setLineDash(r === 238 ? [64, 12] : [3, 17])
    }
  })
  const mesh = new T.Mesh(new T.PlaneGeometry(2.15, 2.15), new T.MeshBasicMaterial({
    map, color, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
  }))
  mesh.rotation.x = -Math.PI / 2
  return mesh
}

function beaconPillar(effects: Graphics['effects']) {
  const geo = new T.CylinderGeometry(0.92, 1, 7.2, 24, 1, true)
  geo.translate(0, 3.6, 0)
  const mat = new T.ShaderMaterial({
    uniforms: {
      clock: effects.clock,
      insideZone: { value: 0 },
      progress: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      void main(){
        vUv=uv;
        vec4 wp=modelMatrix*vec4(position,1.);
        vNormal=normalize(mat3(modelMatrix)*normal);
        vView=normalize(cameraPosition-wp.xyz);
        gl_Position=projectionMatrix*viewMatrix*wp;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      uniform float clock, insideZone, progress;
      void main(){
        float h=vUv.y;
        // Soft edge feather so the beam dissolves seamlessly with zero hard vertical edges
        float softEdge=pow(abs(dot(normalize(vNormal),normalize(vView))),2.2);
        float rise=fract(h*3.6-clock*(1.1+insideZone*1.3));
        float band=smoothstep(.0,.12,rise)*smoothstep(.32,.12,rise);
        float vertFade=smoothstep(0.,.08,h)*pow(1.-h,2.2);
        float a=(.038+band*(.11+insideZone*.18))*softEdge*vertFade*(.7+.45*insideZone);
        vec3 gold=vec3(1.25,.72,.16);
        vec3 hot=vec3(.45,1.15,1.45);
        vec3 col=mix(gold,hot,progress*.55*band);
        gl_FragColor=vec4(col,a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
  })
  const mesh = new T.Mesh(geo, mat)
  mesh.renderOrder = 8
  return { mesh, mat }
}

export class StormEffects {
  private gfx: Graphics
  private zone = waveRing(0xffb72c)
  private wave = waveRing(0x45dcff)
  private marker = signal()
  private pillar: T.Mesh
  private pillarMat: T.ShaderMaterial
  private strikeFlash: T.Sprite
  private body: T.Mesh
  private arm: T.Mesh
  private line = new T.Mesh(new T.CylinderGeometry(.018, .018, 30, 6), new T.MeshBasicMaterial({ color: 0xffd268 }))
  private liftTime = 0
  private age = 1
  private radius = 0
  private origin = vec()
  private segment = new T.Object3D()
  private arcs = new T.InstancedMesh(
    new T.CylinderGeometry(1, 1, 1, 4),
    new T.MeshBasicMaterial({ color: new T.Color(2.4, 5.2, 7.2), transparent: true, depthWrite: false,
      blending: T.AdditiveBlending }), 340,
  )
  private arcHalo = new T.InstancedMesh(
    new T.CylinderGeometry(1, 1, 1, 4),
    new T.MeshBasicMaterial({ color: new T.Color(0.35, 1.45, 2.8), transparent: true, depthWrite: false,
      blending: T.AdditiveBlending }), 340,
  )
  constructor(g: Graphics) {
    this.gfx = g
    const raincoat = g.material({ injury: { value: 0 } })
    raincoat.defines.SURVIVOR = 1
    raincoat.side = T.DoubleSide
    const person = passenger(g.assets, raincoat)
    this.body = person.body
    this.arm = person.arm
    const b = beaconPillar(g.effects)
    this.pillar = b.mesh
    this.pillarMat = b.mat
    this.strikeFlash = new T.Sprite(
      new T.SpriteMaterial({
        map: softDisc,
        color: new T.Color(1.4, 3.6, 5.2),
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
      }),
    )
    this.strikeFlash.renderOrder = 14
    this.arcs.frustumCulled = this.arcHalo.frustumCulled = false
    this.arcs.renderOrder = 15
    this.arcHalo.renderOrder = 14
    g.scene.add(this.zone, this.pillar, this.body, this.marker, this.line, this.wave, this.arcs, this.arcHalo, this.strikeFlash)
    this.reset()
  }
  reset() {
    this.arcs.count = this.arcHalo.count = 0
    this.age = 1
    this.wave.visible =
      this.line.visible =
      this.body.visible =
      this.marker.visible =
      this.zone.visible =
      this.pillar.visible =
      this.strikeFlash.visible =
        false
  }
  deploy(site: T.Vector3) {
    this.liftTime = 0
    this.zone.position.copy(site).setY(.039)
    this.zone.scale.setScalar(rescueRadius)
    this.pillar.position.copy(site).setY(.04)
    this.pillar.scale.set(rescueRadius * 0.96, 1, rescueRadius * 0.96)
    this.body.position.copy(site)
    this.body.position.x += Math.sign(site.x) * .98
    this.marker.position.copy(this.body.position)
    this.line.position.copy(this.body.position)
  }
  lift() {
    this.liftTime = .001
  }
  strike(center: T.Vector3, radius: number) {
    this.age = 0
    this.radius = radius
    this.origin.copy(center).setY(.18)
    this.wave.position.copy(center).setY(.05)
    this.strikeFlash.position.copy(center).setY(0.75)
    this.arcs.count = this.arcHalo.count = 0
    this.arc(this.origin.clone().add(vec(1.7, 20, -.7)), 28, .044)
    this.arc(this.origin.clone().add(vec(-3, 13, 1)), 17, .022)
    this.gfx.addRipple(center.x, center.z, radius * 1.15, 0.9)
  }
  arc(end: T.Vector3, count = 8, width = .021, origin = this.origin) {
    const start = origin.clone()
    const point = vec(), axis = vec()
    const tmp = this.segment
    for (let i = 1; i <= count; i++) {
      if (this.arcs.count >= 340) break
      point.lerpVectors(origin, end, i / count)
      if (i < count) {
        const spread = count > 8 ? 1.65 : .65
        point.x += (Math.random() - .5) * spread
        point.y += (Math.random() - .5) * spread * .55
        point.z += (Math.random() - .5) * spread
      }
      axis.subVectors(point, start)
      const segLen = axis.length()
      tmp.position.lerpVectors(start, point, .5)
      tmp.quaternion.setFromUnitVectors(T.Object3D.DEFAULT_UP, axis.normalize())
      tmp.scale.set(width, segLen + width, width)
      tmp.updateMatrix()
      this.arcs.setMatrixAt(this.arcs.count++, tmp.matrix)
      tmp.scale.set(width * 3.6, segLen + width * 2, width * 3.6)
      tmp.updateMatrix()
      this.arcHalo.setMatrixAt(this.arcHalo.count++, tmp.matrix)
      // Branch at the lower bends so the forks stay in the camera frustum.
      if (count > 8 && (i === 3 || i === 6 || i === 10)) {
        const branch = point.clone().add(vec(Math.sign(end.x - origin.x) * (2.2 + Math.random()), .96, -.45))
        this.arc(branch, 4, width * .38, point)
      }
      start.copy(point)
    }
    this.arcs.instanceMatrix.needsUpdate = true
    this.arcHalo.instanceMatrix.needsUpdate = true
  }
  update(dt: number, time: number, rescue: Rescue, player: T.Vector3) {
    this.age += dt
    this.arcs.visible = this.arcHalo.visible = this.age < .38
    const flicker = .65 + .35 * Math.cos(this.age * 62)
    const arcAlpha = Math.max(0, 1 - this.age / .38) * flicker
    ;(this.arcs.material as T.MeshBasicMaterial).opacity = arcAlpha
    ;(this.arcHalo.material as T.MeshBasicMaterial).opacity = arcAlpha * .42

    this.strikeFlash.visible = this.age < .26
    if (this.strikeFlash.visible) {
      const f = 1 - this.age / .26
      this.strikeFlash.scale.setScalar(3.5 + (1 - f) * this.radius * 1.35)
      ;(this.strikeFlash.material as T.SpriteMaterial).opacity = f * f * 0.9
    }

    this.wave.visible = this.age < .68
    const fade = Math.max(0, 1 - this.age / .68)
    this.wave.scale.setScalar((1 - fade * fade) * this.radius)
    ;(this.wave.material as T.MeshBasicMaterial).opacity = fade

    if (this.liftTime) this.liftTime += dt
    this.zone.visible = rescue.left > 0
    this.zone.rotation.z = time * (rescue.inside ? 0.92 : 0.47)
    ;(this.zone.material as T.MeshBasicMaterial).opacity = rescue.inside ? 1 : .76 + .23 * Math.sin(time * 6)
    this.pillar.visible = this.zone.visible
    this.pillarMat.uniforms.insideZone.value = rescue.inside ? 1 : 0
    this.pillarMat.uniforms.progress.value = rescue.progress
    const pillarScale = rescueRadius * (rescue.inside ? 0.92 - rescue.progress * 0.14 : 0.98)
    this.pillar.scale.set(pillarScale, 1, pillarScale)

    this.marker.visible = this.zone.visible && !rescue.inside
    this.marker.position.y = 2.67 + Math.sin(time * 4.2) * .11
    const markerPulse = 1 + 0.08 * Math.sin(time * 6.5)
    this.marker.scale.set(1.36 * markerPulse, 1.02 * markerPulse, 1)

    const pos = this.body.position
    const brace = rescue.inside ? Math.min(1, rescue.progress * 1.4) : 0
    const hoistHeight = this.liftTime > 0 ? Math.min(1.5, this.liftTime * 2.2) * 0.12 + this.liftTime ** 2 * 5.2 : 0
    const breath = Math.sin(time * 3.1) * 0.022
    pos.y = .9 + breath - brace * 0.08 + hoistHeight
    const distance = Math.hypot(player.x - pos.x, player.z - pos.z)
    this.body.visible = (this.zone.visible || (this.liftTime > 0 && this.liftTime < 2)) && (distance > .62 || pos.y > 2.5)

    const facePlayer = Math.atan2(player.x - pos.x, player.z - pos.z)
    if (this.liftTime > 0) {
      // Gentle winch pendulum swing & updraft spin while ascending
      this.body.rotation.set(
        0.16 * Math.sin(this.liftTime * 5.2),
        facePlayer + this.liftTime * 0.85,
        0.14 * Math.cos(this.liftTime * 4.1),
        'YXZ',
      )
      this.arm.rotation.z = 2.95 + Math.sin(this.liftTime * 11) * 0.12
    } else {
      // Urgent weight shift & beckoning double-wave when outside; braced harness grip when inside
      const waveCycle = Math.sin(time * 7.8) * 0.34 + Math.sin(time * 15.6) * 0.1
      this.body.rotation.set(
        0.055 * (1 - brace) - brace * 0.14 + Math.sin(time * 3.1) * 0.03,
        facePlayer + Math.sin(time * 2.1) * 0.12 * (1 - brace),
        Math.sin(time * 3.9) * 0.05 * (1 - brace),
        'YXZ',
      )
      this.arm.rotation.z = rescue.inside ? 2.86 + Math.sin(time * 5) * 0.06 : 2.38 + waveCycle
    }

    this.line.visible = this.body.visible && (rescue.progress > 0 || this.liftTime > 0)
    this.line.position.y = pos.y + 15.43 + (this.liftTime ? 0 : 5 * (1 - rescue.progress))
    return Math.max(0, .74 - this.age * 2.6)
  }
}
