import './style.css'
import { setup, $, icon } from './menu'
import { AudioEngine } from './audio'
import { Input } from './input'
import { dashCost } from './storm'
import { lightningEnvelope } from './vfx-math'
import type { Game } from './game'

const weather = setup()
const audio = new AudioEngine()
const input = new Input((code) => {
  if (phase === 'active') game?.action(code)
}, pause)
document.addEventListener('visibilitychange', () => audio.sync())
const modal = $<HTMLDialogElement>('overlay')
const body = $('contents')
const start = $<HTMLButtonElement>('start')
type Phase = 'home' | 'loading' | 'active' | 'pause' | 'over'
let phase: Phase = 'home'
const setPhase = (next: Phase) => {
  phase = next
  document.body.dataset.state =
    next === 'active' ? 'playing' : next === 'pause' ? 'paused' : next === 'over' ? 'gameover' : 'title'
}
setPhase('home')
let panel = ''
let pauseAt = 0
let game: Game | undefined
let high = !input.touch,
  customQuality = false
let best = 0,
  total = 0,
  tracked = 0
const storage = 'monsoon.2099.v1'
try {
  const pref = JSON.parse(localStorage.getItem(storage) ?? '{}')
  best = pref.best ?? 0
  total = pref.total ?? 0
  customQuality = typeof pref.high === 'boolean'
  high = pref.high ?? high
  input.sensitivity = pref.sensitivity ?? 1
  audio.muted = pref.muted ?? false
  audio.volume = pref.volume ?? 0.7
} catch {}
function save() {
  const { muted, volume } = audio
  try {
    localStorage.setItem(
      storage,
      JSON.stringify({
        best,
        total,
        high: customQuality ? high : undefined,
        muted,
        volume,
        sensitivity: input.sensitivity,
      }),
    )
  } catch {}
  $('best').textContent = String(best).padStart(2, '0')
  $('total').textContent = String(total).padStart(4, '0')
  const btn = $('audio')
  btn.title = audio.muted ? 'Enable sound' : 'Mute sound'
  btn.setAttribute('aria-label', btn.title)
  btn.innerHTML = icon(audio.muted ? 'mute' : 'volume')
}
save()
function openPanel(heading: string, content: string, closable = true) {
  panel = heading
  body.innerHTML =
    '<h2>' +
    heading +
    '</h2>' +
    (closable ? '<button class="square" id="close" aria-label="Close">' + icon('close') + '</button>' : '') +
    content
  if (!modal.open) modal.showModal()
  if (closable) $('close').onclick = back
}
function back() {
  if (panel === 'Paused') {
    resume()
    return
  }
  if (phase === 'pause') pauseMenu()
  else if (phase === 'over') gameOver()
  else modal.close()
}
modal.addEventListener('cancel', (e) => {
  e.preventDefault()
  if (performance.now() - pauseAt > 180) back()
})
modal.addEventListener('click', (e) => {
  if (e.target === modal) back()
})
function controls() {
  audio.start()
  audio.click()
  const rows = [
    ['Move', 'W A S D'],
    ['Look / fire', 'Mouse'],
    ['Sprint', 'Shift'],
    ['Dodge', 'Q'],
    ['Switch camera', 'V'],
    ['Reload', 'R'],
    ['Pulse rifle / Shotgun / Flare', '1 2 3'],
    ['Flashlight', 'F'],
    ['Pause', 'Esc P'],
  ]
    .map(
      ([label, keys]) =>
        '<div class="row">' +
        label +
        '<span>' +
        keys
          .split(' ')
          .map((k) => '<kbd>' + k + '</kbd>')
          .join(' ') +
        '</span></div>',
    )
    .join('')
  const touch =
    '<div class="row">Move<strong>Left stick</strong></div><div class="row">Sprint<strong>Push past ring</strong></div>' +
    '<div class="row">Aim<strong>Drag screen</strong></div><div class="row">Shoot & aim<strong>Hold & drag fire</strong></div>' +
    '<div class="row">Reload / switch<strong>R / Arrows</strong></div><div class="row">Dodge<strong>Double chevron</strong></div><div class="row">Switch view<strong>Camera</strong></div>'
  openPanel(
    'Controls',
    (input.touch ? touch : rows) +
      `<p>Dodge costs ${Math.round(dashCost * 100)}% stamina, marked by the gold tick. Dodge when the warning arc turns gold to call down Kilat, striking nearby hantu and refunding the cost.</p>` +
      '<p>Hold the gold SOS ring before time runs out. Each rescue calls lightning and banks one auto-revive. Carry one at a time.</p>' +
      '<p>Walk over cyan ammo packs and orange Teh Tarik medkits to collect them.</p>' +
      (input.touch
        ? ''
        : '<p>If the mouse stays unlocked, click to shoot and drag with the right button to turn.</p>'),
  )
}
function settings() {
  audio.start()
  audio.click()
  openPanel(
    'Settings',
    `
    <div class="row">Quality<button class="choice" id="quality">${high ? 'High' : 'Performance'}</button></div>
    <label class="row">Look sensitivity<input type="range" id="sense" value="${input.sensitivity}" min=".25" step=".05" max="2.2"></label>
    <label class="row">Volume<input id="volume" type="range" value="${audio.volume}" min="0" step=".01" max="1"></label>
    <div class="row">Audio<button class="choice" id="sound">${audio.muted ? 'Off' : 'On'}</button></div>
    <button id="apply" class="primary">Done</button>`,
  )
  $('quality').onclick = () => {
    customQuality = true
    high = !high
    game?.resize(high)
    $('quality').textContent = high ? 'High' : 'Performance'
    save()
    audio.click()
  }
  $('sound').onclick = () => {
    audio.muted = !audio.muted
    audio.sync()
    audio.click()
    save()
    $('sound').textContent = audio.muted ? 'Off' : 'On'
  }
  const vol = $<HTMLInputElement>('volume')
  vol.oninput = () => {
    audio.volume = +vol.value
    audio.muted = false
    $('sound').textContent = 'On'
    audio.sync()
    save()
  }
  const sense = $<HTMLInputElement>('sense')
  sense.oninput = () => {
    input.sensitivity = +sense.value
    save()
  }
  $('apply').onclick = back
}
function home() {
  audio.end()
  input.disable()
  modal.close()
  setPhase('home')
  $('title').hidden = false
  $('hud').hidden = true
  audio.sync(false)
}
function pauseMenu() {
  openPanel(
    'Paused',
    `
    <button id="resume" class="primary">${icon('play')} Resume</button>
    <button id="keys">Controls</button><button id="options">Settings</button>
    <button id="restart">Restart run</button><button id="quit">Main menu</button>`,
  )
  $('resume').onclick = resume
  $('options').onclick = settings
  $('keys').onclick = controls
  $('restart').onclick = begin
  $('quit').onclick = home
}
function pause() {
  if (phase !== 'active') return
  setPhase('pause')
  pauseAt = performance.now()
  game?.cancelInputs()
  input.disable()
  audio.sync(true)
  pauseMenu()
}
function resume() {
  modal.close()
  setPhase('active')
  input.enable()
  audio.sync(false)
  last = performance.now()
}
function gameOver() {
  if (!game) return
  setPhase('over')
  input.disable()
  audio.end()
  audio.sync(true)
  openPanel(
    'Overrun',
    `
    <div class="row">Wave reached<strong>${game.wave}</strong></div>
    <div class="row">Hantu killed<strong>${game.kills}</strong></div>
    <div class="row">People rescued<strong>${game.rescue.saved}</strong></div>
    <div class="row">Best wave<strong>${best}</strong></div>
    <button id="retry" class="primary">Try again</button>
    <button id="return">Main menu</button>`,
    false,
  )
  $('retry').onclick = begin
  $('return').onclick = home
}
let ready: Promise<Game> | undefined
function prepare() {
  return (ready ??= import('./game')
    .then((m) => m.Game.create(input, audio, high))
    .then((created) => {
      if (!customQuality && created.software) high = false
      return created
    }))
}
async function begin() {
  if (phase === 'loading') return
  setPhase('loading')
  modal.close()
  audio.end()
  audio.start()
  audio.sync(false)
  audio.click()
  input.enable()
  start.disabled = true
  const original = start.innerHTML
  start.innerHTML = 'Entering Chow Kit…'
  try {
    game = await prepare()
    game.resize(high)
    tracked = 0
    game.onDeath = gameOver
    game.onRecord = () => {
      if (!game) return
      best = Math.max(best, game.wave)
      total += game.kills - tracked
      tracked = game.kills
      save()
    }
    game.reset()
    $('title').hidden = true
    $('hud').hidden = false
    setPhase('active')
    last = performance.now()
    nextStorm = weatherTime + 3300
    bolt = -10000
    game.frame(0, 0)
    audio.begin()
    if (!input.enabled || document.hidden) pause()
  } catch (err) {
    console.error(err)
    ready = undefined
    home()
    openPanel(
      'Signal lost',
      '<p>Chow Kit could not load. Check your connection and WebGL 2 support, then try again.</p><button class="primary" id="try">Retry</button>',
    )
    $('try').onclick = begin
  } finally {
    start.innerHTML = original
    start.disabled = false
  }
}
start.onclick = begin
$('controls').onclick = controls
$('settings').onclick = settings
$('audio').onclick = () => {
  audio.start()
  audio.muted = !audio.muted
  audio.sync()
  audio.click()
  save()
}
$('screen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    $('screen').hidden = true
  }
}
if (!document.fullscreenEnabled) $('screen').hidden = true
document.addEventListener('fullscreenchange', () => {
  $('screen').innerHTML = icon(document.fullscreenElement ? 'shrink' : 'expand')
})
window.addEventListener('resize', () => game?.resize(high))
window.addEventListener(
  'keydown',
  (e) => {
    if (e.code === 'KeyP' && phase === 'pause' && panel === 'Paused' && !e.repeat) {
      e.stopImmediatePropagation()
      resume()
    } else if (
      (e.code === 'Enter' || e.code === 'Space') &&
      phase === 'home' &&
      !modal.open &&
      document.activeElement === document.body
    ) {
      e.preventDefault()
      begin()
    }
  },
  true,
)
let last = performance.now(),
  weatherTime = 0,
  nextStorm = 5900,
  bolt = -10000,
  paint = 0
function scheduleNext() {
  requestAnimationFrame(animate)
}
function animate(now: number) {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000))
  last = now
  let drewSoftware = false
  if (!document.hidden && (phase === 'home' || phase === 'active')) {
    weatherTime += dt * 1000
    if (weatherTime > nextStorm) {
      bolt = weatherTime
      nextStorm = weatherTime + 5300 + Math.random() * 11500
      audio.thunder()
    }
    const light = lightningEnvelope(weatherTime - bolt)
    if (phase === 'active' && game) {
      game.frame(dt, light)
      drewSoftware = game.software
    } else if (now > paint + 32) {
      weather(now, light)
      paint = now
      audio.update(17, 100)
    }
  }
  if (drewSoftware && game) game.afterDraw(scheduleNext)
  else scheduleNext()
}
scheduleNext()
// Support direct launch via ?autostart=1, otherwise pre-warm WebGL lazily.
if (new URLSearchParams(location.search).get('autostart') === '1') {
  begin()
} else {
  window.setTimeout(() => {
    prepare().catch(() => {
      ready = undefined
    })
  }, 750)
}
