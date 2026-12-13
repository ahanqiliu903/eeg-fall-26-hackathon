import { CanvasTexture, SRGBColorSpace } from 'three'

function canvas(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const el = document.createElement('canvas')
  el.width = w; el.height = h
  draw(el.getContext('2d')!)
  const t = new CanvasTexture(el)
  t.colorSpace = SRGBColorSpace; t.anisotropy = 8
  return t
}
const FONT = 'Overpass, "Highway Gothic", "Arial Narrow", sans-serif'
let fonts: Promise<unknown> | undefined
/** Labels are drawn once the UI's road-sign face has loaded, or after a short wait without it. */
export const signFont = () => fonts ??= Promise.race([
  document.fonts.load(`700 48px ${FONT}`), new Promise(r => setTimeout(r, 1500)),
]).catch(() => undefined)

export const glow = () => canvas(64, 64, c => {
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.4, 'rgba(255,255,255,.38)'); g.addColorStop(1, 'rgba(255,255,255,0)')
  c.fillStyle = g; c.fillRect(0, 0, 64, 64)
})

/** Headlight throw: bright at the bumper (u = 0), widening and fading ahead. */
export const beam = () => canvas(128, 64, c => {
  for (let x = 0; x < 128; x++) {
    const u = x / 127, w = 8 + 24 * u, g = c.createLinearGradient(0, 32 - w, 0, 32 + w), a = (1 - u) ** 1.6
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(.5, `rgba(255,255,255,${a})`); g.addColorStop(1, 'rgba(255,255,255,0)')
    c.fillStyle = g; c.fillRect(x, 32 - w, 1, w * 2)
  }
})

function shieldPath(c: CanvasRenderingContext2D, x: number, y: number, s: number) {
  c.beginPath()
  c.moveTo(x + s * .5, y + s * .06)
  c.bezierCurveTo(x + s * .62, y + s * .13, x + s * .78, y + s * .12, x + s * .87, y + s * .03)
  c.bezierCurveTo(x + s * 1.08, y + s * .36, x + s * 1.02, y + s * .78, x + s * .5, y + s)
  c.bezierCurveTo(x - s * .02, y + s * .78, x - s * .08, y + s * .36, x + s * .13, y + s * .03)
  c.bezierCurveTo(x + s * .22, y + s * .12, x + s * .38, y + s * .13, x + s * .5, y + s * .06)
  c.closePath()
}

export interface Label { texture: CanvasTexture; aspect: number }
/** Green guide-sign label. An interstate number in the name becomes its route shield. */
export function roadLabel(name: string): Label {
  const route = /\bI[- ]?(\d{1,3})\b/i.exec(name)
  const text = (route ? name.replace(route[0], '') : name).replace(/\s*·\s*/g, ' ').trim().replace(/\s+/g, ' ')
  const probe = document.createElement('canvas').getContext('2d')!
  probe.font = `700 44px ${FONT}`
  const tw = Math.ceil(probe.measureText(text).width), sh = route ? 70 : 0
  const w = 36 + sh + (sh && text ? 14 : 0) + tw, h = 92
  return { aspect: w / h, texture: canvas(w, h, c => {
    c.fillStyle = '#0b5a3c'; c.beginPath(); c.roundRect(0, 0, w, h, 14); c.fill()
    c.strokeStyle = '#fff'; c.lineWidth = 3.5; c.beginPath(); c.roundRect(5, 5, w - 10, h - 10, 10); c.stroke()
    if (route) {
      c.save(); shieldPath(c, 18, 11, 70); c.fillStyle = '#fff'; c.fill(); c.clip()
      shieldPath(c, 21, 14, 64); c.fillStyle = '#1d4f91'; c.fill()
      c.fillStyle = '#b3282d'; c.fillRect(18, 11, 70, 19); c.fillStyle = '#fff'; c.fillRect(18, 30, 70, 3); c.restore()
      c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'
      c.font = `700 ${route[1]!.length > 2 ? 27 : 35}px ${FONT}`; c.fillText(route[1]!, 53, 55)
    }
    c.fillStyle = '#fff'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.font = `700 44px ${FONT}`
    c.fillText(text, 18 + sh + (sh ? 14 : 0), h / 2 + 4)
  }) }
}

/** Brown sign for landmarks, the colour US roads use for places of interest. */
export function placeLabel(name: string): Label {
  const probe = document.createElement('canvas').getContext('2d')!
  probe.font = `700 40px ${FONT}`
  const w = 40 + Math.ceil(probe.measureText(name).width), h = 72
  return { aspect: w / h, texture: canvas(w, h, c => {
    c.fillStyle = '#5b3a21'; c.beginPath(); c.roundRect(0, 0, w, h, 12); c.fill()
    c.strokeStyle = '#fff'; c.lineWidth = 2.5; c.beginPath(); c.roundRect(4, 4, w - 8, h - 8, 9); c.stroke()
    c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `700 40px ${FONT}`; c.fillText(name, w / 2, h / 2 + 3)
  }) }
}

/** Yellow warning plate for trouble now, white for where it used to be. */
export function noteLabel(text: string, past: boolean): Label {
  const probe = document.createElement('canvas').getContext('2d')!
  probe.font = `800 40px ${FONT}`
  const w = 44 + Math.ceil(probe.measureText(text).width), h = 76
  return { aspect: w / h, texture: canvas(w, h, c => {
    c.fillStyle = past ? '#fff' : '#ffcf24'; c.beginPath(); c.roundRect(0, 0, w, h, 12); c.fill()
    c.strokeStyle = '#14211d'; c.lineWidth = 3.5; if (past) c.setLineDash([12, 8])
    c.beginPath(); c.roundRect(5, 5, w - 10, h - 10, 8); c.stroke()
    c.fillStyle = '#14211d'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `800 40px ${FONT}`; c.fillText(text, w / 2, h / 2 + 3)
  }) }
}

function wheelman(c: CanvasRenderingContext2D, x: number, y: number, s: number) {
  c.save(); c.translate(x, y); c.scale(s, s); c.lineWidth = .09; c.lineCap = c.lineJoin = 'round'
  for (const w of [-.5, .5]) { c.beginPath(); c.arc(w, .25, .27, 0, 7); c.stroke() }
  c.beginPath(); c.moveTo(-.5, .25); c.lineTo(-.22, -.2); c.lineTo(.28, -.2); c.lineTo(0, .25); c.closePath(); c.moveTo(.5, .25); c.lineTo(.24, -.36); c.lineTo(.4, -.4)
  c.moveTo(-.22, -.2); c.lineTo(-.28, -.34); c.moveTo(-.38, -.34); c.lineTo(-.16, -.34); c.stroke(); c.restore()
}
/** Three road markings side by side: BUS, ONLY and a bicycle. */
export const roadWords = () => canvas(768, 256, c => {
  c.fillStyle = c.strokeStyle = '#e9e8e2'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `800 150px ${FONT}`
  for (const [i, t] of ['BUS', 'ONLY'].entries()) { const w = c.measureText(t).width; c.save(); c.translate(128 + i * 256, 132); c.scale(230 / w, 1.75); c.fillText(t, 0, 0); c.restore() }
  c.save(); c.translate(640, 128); c.scale(1, 1.15); wheelman(c, 0, 0, 150); c.restore()
})
/** Signal lenses side by side: a disc, a bicycle, a raised hand and a walking figure. White takes the lamp colour. */
export const signalFaces = () => canvas(512, 128, c => {
  c.fillStyle = c.strokeStyle = '#fff'; c.beginPath(); c.arc(64, 64, 58, 0, 7); c.fill()
  wheelman(c, 192, 64, 72)
  c.save(); c.translate(320, 66); c.lineCap = c.lineJoin = 'round'; c.lineWidth = 13
  for (const [x, y] of [[-22, -34], [-7, -46], [8, -44], [23, -32]]) { c.beginPath(); c.moveTo(x!, 4); c.lineTo(x!, y!); c.stroke() }
  c.beginPath(); c.moveTo(-28, 6); c.lineTo(-42, -10); c.stroke(); c.beginPath(); c.roundRect(-29, -6, 59, 52, 20); c.fill(); c.restore()
  c.save(); c.translate(446, 64); c.lineCap = c.lineJoin = 'round'; c.beginPath(); c.arc(4, -44, 11, 0, 7); c.fill(); c.lineWidth = 17
  const line = (...p: number[]) => { c.beginPath(); c.moveTo(p[0]!, p[1]!); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i]!, p[i + 1]!); c.stroke() }
  line(2, -20, 0, 10); c.lineWidth = 11; line(0, 10, 14, 30, 18, 52); line(0, 10, -8, 32, -22, 50); c.lineWidth = 8; line(2, -22, 18, -6, 30, -4); line(0, -22, -16, -8, -18, 8); c.restore()
})

/** Orange temporary-traffic diamond with a plain pictogram. */
export const eventSign = (type: string, car = false) => canvas(160, 160, c => {
  c.translate(80, 80); c.rotate(Math.PI / 4)
  c.fillStyle = '#ff7a1a'; c.beginPath(); c.roundRect(-52, -52, 104, 104, 11); c.fill()
  c.strokeStyle = '#171310'; c.lineWidth = 4; c.beginPath(); c.roundRect(-45, -45, 90, 90, 7); c.stroke()
  c.rotate(-Math.PI / 4); c.fillStyle = '#171310'; c.lineWidth = 7; c.lineCap = 'round'; c.lineJoin = 'round'
  const line = (...p: number[]) => { c.beginPath(); c.moveTo(p[0]!, p[1]!); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i]!, p[i + 1]!); c.stroke() }
  if (type === 'TRUCK_ROLLOVER' && car) { // the sedan lies on its roof
    c.save(); c.rotate(.22); c.beginPath(); c.roundRect(-34, -14, 68, 17, 5); c.fill()
    c.beginPath(); c.moveTo(-19, 3); c.lineTo(20, 3); c.lineTo(12, 20); c.lineTo(-12, 20); c.fill()
    for (const x of [-19, 19]) { c.beginPath(); c.arc(x, -17, 8, 0, 7); c.fill() } c.restore()
  } else if (type === 'TRUCK_ROLLOVER') {
    c.save(); c.rotate(-.5); c.fillRect(-34, -14, 44, 25); c.fillRect(13, -5, 17, 16)
    for (const x of [-24, -8, 22]) { c.beginPath(); c.arc(x, 17, 6, 0, 7); c.fill() } c.restore()
  } else if (type === 'FALLEN_TREE') {
    c.save(); c.rotate(1.15); c.fillRect(-4, 14, 8, 22)
    for (const [y, w] of [[-38, 13], [-24, 19], [-8, 25]]) { c.beginPath(); c.moveTo(0, y!); c.lineTo(w!, y! + 24); c.lineTo(-w!, y! + 24); c.fill() }
    c.restore()
  } else if (type === 'AIRCRAFT_OBSTRUCTION') {
    c.save(); c.rotate(.6); c.beginPath(); c.roundRect(-6, -38, 12, 74, 6); c.fill()
    c.beginPath(); c.moveTo(0, -12); c.lineTo(38, 12); c.lineTo(38, 19); c.lineTo(0, 8); c.lineTo(-38, 19); c.lineTo(-38, 12); c.fill()
    c.beginPath(); c.moveTo(0, 20); c.lineTo(15, 34); c.lineTo(-15, 34); c.fill(); c.restore()
  } else if (type === 'HARD_BRAKE') {
    c.font = `700 62px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('!', 0, 5)
  } else { line(-16, 30, -16, -30); line(16, 30, 16, 4, 2, -20) ; line(-2, -8, 2, -21, 14, -15) }
})
