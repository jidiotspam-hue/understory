// Seeded woodcut landscapes, drawn locally without opening a video.
const palettes = [
  ['#264341', '#f3c584', '#ffedbb', '#776f51', '#49533f', '#283d32', '#132722'],
  ['#273f49', '#a7c2b7', '#f1eacc', '#667e76', '#405e5b', '#253e40', '#152b2c'],
  ['#642f2a', '#efa96e', '#ffe4ab', '#ad6352', '#794638', '#4e312b', '#271f20'],
  ['#2e3740', '#dfab9c', '#fff0ce', '#8e7372', '#594f53', '#373a40', '#1e272a'],
  ['#4f5942', '#ede1ae', '#fff8dc', '#8c956d', '#586b4c', '#364836', '#1e2d24'],
  ['#192f3b', '#678999', '#f0dfaf', '#526978', '#304d5c', '#233942', '#11272e'],
]
function landscape(canvas, seed, hero = false) {
  if (hero) seed = 6
  let s = seed + 3425
  const rand = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
  const w = (canvas.width = hero ? 1440 : 464),
    h = (canvas.height = hero ? 864 : 261)
  const c = canvas.getContext('2d', { willReadFrequently: true })
  const p = palettes[seed % palettes.length]
  const sky = c.createLinearGradient(0, 0, 0, h * 0.68)
  sky.addColorStop(0, p[0])
  sky.addColorStop(1, p[1])
  c.fillStyle = sky
  c.fillRect(0, 0, w, h)
  c.fillStyle = p[2]
  for (let i = 0; i < 90; i++) c.fillRect(rand() * w, rand() * h * 0.4, (rand() * w) / 350, w / 750)
  const cx = hero ? 0.5 : 0.18 + rand() * 0.64,
    cy = hero ? 0.27 : 0.21 + rand() * 0.22
  c.beginPath()
  c.arc(w * cx, h * cy, h * (hero ? 0.065 : 0.067 + rand() * 0.085), 0, 7)
  c.fill()
  c.globalAlpha = 0.15
  for (let i = 0; i < 39; i++) {
    let x = rand() * w,
      y = h * (0.24 + rand() * 0.36)
    c.fillRect(x, y, rand() * w * 0.24, rand() * h * 0.005)
  }
  c.globalAlpha = 1
  for (let layer = 0; layer < 4; layer++) {
    const heights = [],
      steps = hero ? 2048 : 512
    const slope = (rand() - 0.5) * 0.48,
      phase = rand() * 6
    for (let i = 0; i <= steps; i += steps / 8) {
      let u = i / steps
      heights[i] =
        h *
        (0.45 +
          layer * 0.128 +
          Math.sin(u * 6 + phase) * 0.086 +
          rand() * 0.1 +
          slope * (u - 0.5) -
          (hero ? Math.pow(Math.abs(u - 0.5) * 2, 2) * 0.29 : 0))
    }
    for (let step = steps / 16; step >= 1; step /= 2)
      for (let i = step; i < steps; i += step * 2)
        heights[i] =
          (heights[i - step] + heights[i + step]) * 0.5 +
          (rand() - 0.5) * h * Math.pow(step / steps, 0.79) * 0.62
    c.fillStyle = p[layer + 3]
    c.beginPath()
    c.moveTo(0, h)
    heights.forEach((y, i) => c.lineTo((i * w) / steps, y))
    c.lineTo(w, h)
    c.fill()
    if (layer === 0) continue
    for (let i = 0; i < steps; i += 1 + Math.floor(rand() * layer)) {
      let x = (w * i) / steps,
        y = heights[i] + 2,
        r =
          h *
          (0.003 + rand() ** 3 * 0.009 * layer ** 3) *
          (hero ? Math.abs(i / steps - 0.5) * 2 + 0.1 : 1)
      c.beginPath()
      c.moveTo(x, y - r)
      for (let j = 1; j <= 6; j++) {
        let a = (j * r) / 6
        c.lineTo(x + a * 0.16, y - r + a)
        c.lineTo(x + a * 0.06, y - r + a * 0.88)
      }
      for (let j = 6; j > 0; j--) {
        let a = (j * r) / 6
        c.lineTo(x - a * 0.06, y - r + a * 0.88)
        c.lineTo(x - a * 0.16, y - r + a)
      }
      c.fill()
    }
  }
  const pixels = c.getImageData(0, 0, w, h),
    d = pixels.data
  for (let i = 0; i < d.length; i += 4) {
    let noise = (rand() - 0.5) * 16
    d[i] += noise
    d[i + 1] += noise
    d[i + 2] += noise
  }
  c.putImageData(pixels, 0, 0)
}

if (typeof document === 'undefined')
  self.onmessage = ({ data: { seed, hero } }) => {
    const c = new OffscreenCanvas(1, 1)
    landscape(c, seed, hero)
    const bitmap = c.transferToImageBitmap()
    postMessage({ seed, bitmap }, [bitmap])
  }
