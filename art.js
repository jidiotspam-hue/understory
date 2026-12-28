const painter =
  typeof OffscreenCanvas !== 'undefined' && location.protocol !== 'file:'
    ? new Worker('paint.js')
    : null
const artCache = new Map(),
  painting = new Map()
function draw(canvas, bitmap) {
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  canvas.getContext('2d').drawImage(bitmap, 0, 0)
}
if (painter)
  painter.onmessage = ({ data: { seed, bitmap } }) => {
    for (const canvas of painting.get(seed) || []) if (canvas.isConnected) draw(canvas, bitmap)
    painting.delete(seed)
    artCache.set(seed, bitmap)
    if (artCache.size > 38) {
      const first = artCache.keys().next().value
      artCache.get(first).close()
      artCache.delete(first)
    }
  }
function paint(canvas, seed, hero = false) {
  if (!painter) return landscape(canvas, seed, hero)
  if (artCache.has(seed)) return draw(canvas, artCache.get(seed))
  if (!painting.has(seed)) {
    painting.set(seed, [])
    painter.postMessage({ seed, hero })
  }
  painting.get(seed).push(canvas)
}
const scenery = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries)
      if (isIntersecting) {
        scenery.unobserve(target)
        if (target.isConnected) paint(target, +target.dataset.seed)
      }
  },
  { rootMargin: '250px' },
)
const mural = document.createElement('canvas')
$('.horizon').append(mural)
paint(mural, -6, true)
