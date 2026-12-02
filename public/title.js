// Draws the title into an element. Shared by the page and the export render
// (render-title.html), so what you see is what is burned in.

/** t: { text, box, size, x, y } — size in frame heights, x/y 0..1 (top centre). */
export function drawTitle(el, t) {
  el.className = `ov-title${t.box ? ' box' : ''}`
  el.style.left = `${t.x * 100}%`
  el.style.top = `${t.y * 100}%`
  el.style.fontSize = `${t.size}em`
  el.textContent = ''
  const lines = String(t.text || '').split('\n')
  lines.forEach((line, i) => {
    const span = document.createElement('span')
    span.className = 'tl'
    span.textContent = line || ' '
    el.append(span)
    if (i + 1 < lines.length) el.append('\n')
  })
}
