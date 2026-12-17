import {
  createElement,
  MapPin,
  Volume2,
  VolumeX,
  Settings,
  Maximize,
  Minimize,
  Keyboard,
  Play,
  Skull,
  Trophy,
  Plus,
  Pause,
  X,
  Crosshair,
  Repeat2,
  Flashlight,
  ChevronsRight,
  Camera,
} from 'lucide'
const icons = {
  pin: MapPin,
  volume: Volume2,
  mute: VolumeX,
  settings: Settings,
  expand: Maximize,
  shrink: Minimize,
  keyboard: Keyboard,
  play: Play,
  skull: Skull,
  trophy: Trophy,
  plus: Plus,
  pause: Pause,
  close: X,
  cross: Crosshair,
  next: Repeat2,
  sun: Flashlight,
  dash: ChevronsRight,
  view: Camera,
}
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T
export function icon(name: keyof typeof icons) {
  return createElement(icons[name], {
    'stroke-width': name === 'plus' ? 4.3 : 2,
    fill: name === 'play' ? 'currentColor' : 'none',
  }).outerHTML
}
export function setup() {
  document
    .querySelectorAll<HTMLElement>('[data-icon]')
    .forEach((i) => (i.innerHTML = icon(i.dataset.icon as keyof typeof icons)))
  const rain = $<HTMLCanvasElement>('weather')
  const ctx = rain.getContext('2d')!
  const particles = Array.from({ length: 560 }, () => [
    Math.random(),
    Math.random(),
    Math.random(),
    Math.random(),
  ])
  const mists = Array.from({ length: 6 }, (_, i) => ({
    x: i / 6,
    y: 0.64 + (i % 3) * 0.11,
    rx: 0.24 + (i % 2) * 0.14,
    ry: 0.08 + (i % 3) * 0.03,
    speed: 0.012 + (i % 3) * 0.007,
    pink: i % 3 === 1,
  }))
  let boltSeed = 0.68
  let wasStorm = false

  function resize() {
    rain.width = innerWidth
    rain.height = innerHeight
  }
  resize()
  window.addEventListener('resize', resize)
  return (now: number, storm: number) => {
    const { width: w, height: h } = rain
    const t = now / 1000
    ctx.clearRect(0, 0, w, h)

    // Drifting neon-tinted low monsoon mist over the flooded street
    for (const m of mists) {
      const cx = (((m.x + t * m.speed) % 1.4) - 0.2) * w
      const cy = m.y * h + Math.sin(t * 0.6 + m.x * 8) * 14
      const rad = m.rx * w
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad)
      const alpha = 0.075 + storm * 0.06
      grad.addColorStop(0, m.pink ? `rgba(255,44,104,${alpha * 0.72})` : `rgba(58,205,245,${alpha})`)
      grad.addColorStop(1, 'rgba(10,30,52,0)')
      ctx.fillStyle = grad
      ctx.fillRect(cx - rad, cy - rad * 0.45, rad * 2, rad * 0.9)
    }

    // Multi-layered storm cloud sheet flash & distant forked bolt
    if (storm > 0.02) {
      if (!wasStorm) boltSeed = 0.52 + Math.random() * 0.36
      wasStorm = true
      const fx = w * boltSeed
      const grad = ctx.createRadialGradient(fx, 0, 0, fx, 0, h * 0.95)
      grad.addColorStop(0, `rgba(176,238,255,${storm * 0.68})`)
      grad.addColorStop(0.38, `rgba(82,165,245,${storm * 0.26})`)
      grad.addColorStop(1, 'rgba(34,82,188,0)')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, w, h)

      if (storm > 0.24) {
        ctx.save()
        ctx.strokeStyle = `rgba(225,250,255,${Math.min(1, storm * 1.15)})`
        ctx.shadowColor = 'rgba(72,226,255,0.95)'
        ctx.shadowBlur = 18
        ctx.lineWidth = 2.2
        ctx.beginPath()
        let bx = fx
        let by = 0
        ctx.moveTo(bx, by)
        for (let s = 1; s <= 10; s++) {
          const jitter = Math.sin(s * 9.3 + boltSeed * 50) * (w * 0.018)
          bx += jitter
          by = (s / 10) * h * 0.56
          ctx.lineTo(bx, by)
        }
        ctx.stroke()
        ctx.restore()
      }
    } else {
      wasStorm = false
    }

    // Slanted 3-layer monsoon rain + glowing warm embers
    const gust = 0.34 + Math.sin(t * 0.8) * 0.045
    for (const [u, v, k, r] of particles) {
      const speed = 0.52 + k * k * 0.95
      const y = ((t * speed + v) % 1) * h
      const x = (u * w - y * gust + w * 2) % w
      const l = (0.012 + k * k * 0.056) * h
      const rightWeight = x < w * 0.44 ? 0.1 : 0.27
      const tint = x > w * 0.66 && r > 0.72 ? '255,148,196' : '178,228,255'
      const alpha = rightWeight * r * (1 + storm * 0.75)
      ctx.strokeStyle = `rgba(${tint},${Math.min(0.85, alpha)})`
      ctx.lineWidth = 0.45 + k * 1.15
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + gust * l, y - l)
      ctx.stroke()

      if (k < 0.22) {
        const age = (t * 0.28 + r) % 1
        const ex = (0.91 - 0.18 * age + u * 0.14 - 0.07 + Math.cos(t * 3.1 + v * 30) * 0.012) * w
        const ey = (0.66 - 0.45 * age - v * 0.12) * h
        const er = (1.1 + r * 1.8) * (1 - age * 0.55)
        const ea = Math.sin(Math.min(1, age * 5) * Math.PI * 0.5) * (1 - age)
        ctx.fillStyle = `rgba(255,${Math.round(125 + v * 95)},48,${ea * 0.92})`
        ctx.beginPath()
        ctx.arc(ex, ey, er, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
}
