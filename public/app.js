// OpenStudio — the review page. Plain JS, no build step.
import { drawTitle } from '/title.js'

const $ = (sel, root = document) => root.querySelector(sel)
const app = $('#app')

// ===== Small helpers =====================================================

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'html') el.innerHTML = v
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v)
    else el.setAttribute(k, v === true ? '' : v)
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)))
  }
  return el
}

const ICON = {
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 7 5.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  text: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h10M4 18h7"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12M9 7V4h6v3"/></svg>',
  panel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>',
  compare: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="8" height="14" rx="1.5"/><rect x="13" y="5" width="8" height="14" rx="1.5"/></svg>',
  undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
  claude: '<svg viewBox="0 0 24 24" fill="#d97757"><path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z"/></svg>',
  cc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M10.5 10.2a2.2 2.2 0 1 0 0 3.6M16.5 10.2a2.2 2.2 0 1 0 0 3.6"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l4-1 11-11-3-3L5 16l-1 4z"/></svg>'
}
const icon = (name) => h('span', { html: ICON[name], style: { display: 'inline-flex' } })

const fmt = (s) => {
  s = Math.max(0, +s || 0)
  const m = Math.floor(s / 60)
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`
}
const fmtFine = (s) => {
  s = Math.max(0, +s || 0)
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`
}
function ago(iso) {
  const d = (Date.now() - new Date(iso).getTime()) / 1000
  if (d < 60) return 'just now'
  if (d < 3600) return `${Math.floor(d / 60)} min ago`
  if (d < 86400) return `${Math.floor(d / 3600)} h ago`
  return new Date(iso).toLocaleDateString('en-US')
}

let toastTimer
function toast(msg, ms = 2600) {
  const t = $('#toast')
  t.textContent = msg
  t.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (t.hidden = true), ms)
}

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || res.statusText)
  return data
}

function upload(url, file, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest()
    x.open('POST', url)
    x.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
    x.onload = () => (x.status < 300 ? resolve(JSON.parse(x.responseText)) : reject(new Error(x.responseText)))
    x.onerror = () => reject(new Error('upload failed'))
    x.send(file)
  })
}

const blobToDataUrl = (b) => new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b) })

// ===== Router ============================================================

let cleanup = () => {}
function route() {
  cleanup()
  cleanup = () => {}
  const m = location.hash.match(/^#\/p\/([\w-]+)/)
  if (m) projectView(m[1])
  else homeView()
}
window.addEventListener('hashchange', route)
route()

// ===== Home ==============================================================

async function homeView() {
  document.title = 'OpenStudio'
  app.innerHTML = ''
  const grid = h('div', { class: 'grid' })
  const fileInput = h('input', { type: 'file', accept: 'video/*', hidden: true, onchange: (e) => e.target.files[0] && create(e.target.files[0]) })
  const bar = h('div', { class: 'progress', hidden: true }, h('div'))
  const dropLabel = h('div', {}, 'Drop a video or click')
  const drop = h('div', { class: 'drop', onclick: () => fileInput.click() }, icon('upload'), dropLabel, h('div', { class: 'muted', style: { fontSize: '12px' } }, 'It becomes version 1 (original)'), bar)
  for (const ev of ['dragover', 'dragenter']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over') })
  drop.addEventListener('dragleave', () => drop.classList.remove('over'))
  drop.addEventListener('drop', (e) => {
    e.preventDefault()
    drop.classList.remove('over')
    const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv)$/i.test(x.name))
    if (f) create(f)
  })

  async function create(file) {
    bar.hidden = false
    dropLabel.textContent = `Uploading ${file.name}…`
    try {
      const p = await upload(`/api/projects?filename=${encodeURIComponent(file.name)}`, file, (k) => (bar.firstChild.style.width = `${k * 100}%`))
      location.hash = `#/p/${p.id}`
    } catch (err) {
      toast('Upload failed: ' + err.message)
      bar.hidden = true
      dropLabel.textContent = 'Drop a video or click'
    }
  }

  app.append(
    h('div', { class: 'topbar' }, h('span', { class: 'logo' }, 'openstudio')),
    h('div', { class: 'home' }, h('h1', {}, 'Projects'), grid, fileInput)
  )
  grid.append(drop)
  const projects = await api('/api/projects').catch(() => [])
  for (const p of projects) {
    const v = p.versions[p.versions.length - 1]
    const del = async (e) => {
      e.stopPropagation()
      const ok = await confirmDialog({
        title: `Delete "${p.name}"?`,
        body: `Its ${p.versions.length} version${p.versions.length > 1 ? 's' : ''}, feedback, captions and exports are deleted from OpenStudio. The video you uploaded stays where it was on your computer.`,
        confirm: 'Delete project'
      })
      if (!ok) return
      await api(`/api/projects/${p.id}`, { method: 'DELETE' }).then(() => { card.remove(); toast(`Deleted "${p.name}"`) }).catch((err) => toast('Could not delete: ' + err.message))
    }
    const card = h('div', { class: 'card', onclick: () => (location.hash = `#/p/${p.id}`) },
        h('button', { class: 'icon-btn card-del', title: 'Delete project', onclick: del }, icon('trash')),
        h('div', { class: 'thumb' }, v ? h('video', { src: `/media/${p.id}/versions/${v.file}#t=0.5`, preload: 'metadata', muted: true }) : null),
        h('div', { class: 'meta' },
          h('div', { class: 'name' }, p.name),
          h('div', { class: 'sub' },
            h('span', {}, `v${p.versions.length}`),
            p.openFeedback ? h('span', { class: 'badge red' }, `${p.openFeedback} open`) : null,
            h('span', {}, ago(p.updatedAt))
          )
        )
      )
    grid.append(card)
  }
}

/** A small modal asking to confirm; resolves true or false. */
function confirmDialog({ title, body, confirm = 'Confirm' }) {
  return new Promise((resolve) => {
    const done = (v) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(v) }
    const onKey = (e) => { if (e.key === 'Escape') done(false); if (e.key === 'Enter') done(true) }
    const overlay = h('div', { class: 'modal-backdrop', onclick: (e) => e.target === overlay && done(false) },
      h('div', { class: 'modal', role: 'alertdialog', 'aria-modal': 'true' },
        h('h2', {}, title),
        h('p', {}, body),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn', onclick: () => done(false) }, 'Cancel'),
          h('button', { class: 'btn danger', onclick: () => done(true) }, confirm))))
    document.body.append(overlay)
    document.addEventListener('keydown', onKey)
    overlay.querySelector('.danger').focus()
  })
}

// ===== Project ===========================================================

async function projectView(pid) {
  app.innerHTML = ''
  let project
  try {
    project = await api(`/api/projects/${pid}`)
  } catch {
    location.hash = '#/'
    return
  }
  document.title = `${project.name} · OpenStudio`

  const S = {
    project,
    version: project.versions.length, // the version on screen
    compare: null, // the version beside it
    panel: true,
    tab: 'open',
    ink: [], // strokes on the paused frame: { color, pts: [[x, y]] } in 0..1
    inkColor: '#ff3b30',
    pendingSnap: null, // a drawing waiting to go with a typed note
    rec: null,
    rate: 1 // the speed chosen
  }

  // ----- Layout ------------------------------------------------------------
  const video = h('video', { playsinline: true, preload: 'auto' })
  const ink = h('canvas', { class: 'ink' })
  const inkTools = h('div', { class: 'ink-tools', hidden: true })
  // Overlays: drawn live over the video, burned in only on export.
  const capLine = h('div', { class: 'cap-line drag', hidden: true })
  const titleEl = h('div', { class: 'ov-title drag', hidden: true })
  const ovLayer = h('div', { class: 'ov-layer ov-live' }, titleEl, capLine)
  const safeLayer = h('div', { class: 'ov-layer safe', hidden: true })
  const screenA = h('div', { class: 'screen' }, video, ink, ovLayer, safeLayer, inkTools)
  const video2 = h('video', { playsinline: true, preload: 'auto', muted: true })
  video2.muted = true // the version beside it is only for the eye
  const labelA = h('span', { class: 'badge label' })
  const labelB = h('span', { class: 'badge label' })
  const screenB = h('div', { class: 'screen', hidden: true }, video2, labelB)
  const viewer = h('div', { class: 'viewer' }, screenA, screenB)

  const composer = h('div', { class: 'composer' })
  const hint = h('div', { class: 'hint', hidden: true }, 'Talk while you move through the video, pause and draw on it. Everything is pinned to its second.')
  const stage = h('div', { class: 'stage' }, viewer, composer, hint)

  const playBtn = h('button', { class: 'icon-btn', title: 'Play (space)', onclick: () => togglePlay() }, icon('play'))
  const timeEl = h('span', { class: 'time mono' })
  const scrub = h('div', { class: 'scrub' }, h('div', { class: 'track' }), h('div', { class: 'fill' }), h('div', { class: 'head' }))
  const versionsChip = h('button', { class: 'chip', onclick: (e) => versionsPop(e.currentTarget) })
  const RATES = [1, 1.5, 2, 0.5]
  const rateChip = h('button', { class: 'chip mono', title: 'Playback speed', onclick: () => setRate(RATES[(RATES.indexOf(S.rate) + 1) % RATES.length]) }, '1x')
  // Speed extensions (Video Speed Controller) answer every ratechange by
  // putting their own speed back. Our own changes are kept from them.
  let ownRate = false
  const rateGuard = (e) => { if (ownRate && (e.target === video || e.target === video2 || e.target === lev)) e.stopImmediatePropagation() }
  window.addEventListener('ratechange', rateGuard, true)
  function setRate(r) {
    S.rate = r
    ownRate = true
    video.defaultPlaybackRate = r
    video.playbackRate = r
    if (S.compare) video2.playbackRate = r
    lev.playbackRate = r
    setTimeout(() => (ownRate = false), 150) // the ratechange event comes a task later
    rateChip.textContent = `${r}x`
    syncB()
    logState()
  }
  const transport = h('div', { class: 'transport' }, versionsChip, playBtn, timeEl, scrub, rateChip)

  const list = h('div', { class: 'list' })
  const tabs = h('div', { class: 'tabs' })
  const agentStatus = h('div', { class: 'agent-status' })
  const sendAgentBtn = h('button', { class: 'btn primary send-agent', onclick: () => sendToAgent() })
  const side = h('div', { class: 'side' }, h('div', { class: 'side-head' }, h('b', {}, 'Feedback'), h('span', { class: 'spacer' }), tabs), list, h('div', { class: 'side-foot' }, agentStatus, sendAgentBtn))

  const titleInput = h('input', { class: 'title-input', value: project.name, onchange: async (e) => { await api(`/api/projects/${pid}`, { method: 'PATCH', body: JSON.stringify({ name: e.target.value }) }); toast('Name saved') } })
  const titleBtn = h('button', { class: 'btn ghost', title: 'Title', onclick: () => openPanel('title') }, icon('text'), 'Title')
  const captionsBtn = h('button', { class: 'btn ghost', title: 'Captions', onclick: () => openPanel('captions') }, icon('cc'), 'Captions')
  const levelBtn = h('button', { class: 'btn ghost level-btn', title: 'Even out the volume and bring it to -14 LUFS (TikTok, Reels, YouTube). You hear exactly what Export will use.', onclick: () => openPanel('level') })
  const safeSelect = h('select', { class: 'btn ghost safe-select', title: 'See where TikTok or Reels put their buttons and text (never exported)', onchange: (e) => setSafe(e.target.value) },
    h('option', { value: '' }, 'Safe zones: off'), h('option', { value: 'tiktok' }, 'TikTok'), h('option', { value: 'reels' }, 'Instagram Reels'))
  const exportBtn = h('button', { class: 'btn primary', title: 'Export this version with the title and captions burned in', onclick: () => startExport() }, icon('upload'), 'Export')
  const compareBtn = h('button', { class: 'icon-btn', title: 'Compare versions', onclick: () => setCompare(S.compare ? null : Math.max(1, S.version - 1)) }, icon('compare'))
  const panelBtn = h('button', { class: 'icon-btn on', title: 'Feedback panel', onclick: () => { S.panel = !S.panel; side.hidden = !S.panel; panelBtn.classList.toggle('on', S.panel); fitInk() } }, icon('panel'))
  const fileInput = h('input', { type: 'file', accept: 'video/*', hidden: true, onchange: (e) => e.target.files[0] && uploadVersion(e.target.files[0]) })
  const topbar = h('div', { class: 'topbar' },
    h('button', { class: 'icon-btn', title: 'Projects', onclick: () => (location.hash = '#/') }, icon('back')),
    h('span', { class: 'logo' }, 'openstudio'), h('span', { class: 'crumb' }, '/'), titleInput,
    h('span', { class: 'spacer' }), titleBtn, captionsBtn, levelBtn, safeSelect, compareBtn, panelBtn, exportBtn, fileInput)

  app.append(h('div', { class: 'project' }, topbar, stage, side, transport))

  // ----- Versions ----------------------------------------------------------
  const vOf = (n) => S.project.versions.find((v) => v.n === n)
  const srcOf = (n) => `/media/${pid}/versions/${vOf(n).file}`

  function showVersion(n, keepTime = true) {
    const t = keepTime ? video.currentTime : 0
    S.version = n
    clearInk()
    video.src = srcOf(n)
    video.addEventListener('loadedmetadata', () => { video.currentTime = Math.min(t, video.duration || t); fitInk(); renderScrub() }, { once: true })
    versionsChip.innerHTML = ''
    versionsChip.append(`Version ${n}`, h('span', { class: 'muted' }, `of ${S.project.versions.length}`))
    labelA.textContent = `v${n}`
    if (S.compare) syncB(true)
    renderList()
    if (typeof loadCaptions === 'function') loadCaptions()
    if (typeof loadLevel === 'function') { L.ready = false; loadLevel() }
  }

  function setCompare(n) {
    if (S.rec) return toast('Finish the recording first')
    if (n && S.project.versions.length < 2) return toast('Compare needs a second version')
    S.compare = n
    screenB.hidden = !n
    compareBtn.classList.toggle('on', !!n)
    if (labelA.parentNode !== screenA) screenA.append(labelA)
    labelA.hidden = !n
    if (n) {
      video2.src = srcOf(n)
      labelB.textContent = `v${n}`
      video2.addEventListener('loadedmetadata', () => syncB(true), { once: true })
    } else {
      // a video without its src keeps playing until it is paused and reloaded
      video2.pause()
      video2.removeAttribute('src')
      video2.load()
    }
    clearInk()
    setTimeout(fitInk, 50)
  }

  function syncB(force) {
    if (!S.compare || !video2.duration) return
    if (force || Math.abs(video2.currentTime - video.currentTime) > 0.15) video2.currentTime = Math.min(video.currentTime, video2.duration)
    if (!video.paused && video2.paused) video2.play().catch(() => {})
    if (video.paused && !video2.paused) video2.pause()
    video2.playbackRate = video.playbackRate
  }

  function versionsPop(anchor) {
    closePops()
    const pop = h('div', { class: 'pop' })
    for (const v of [...S.project.versions].reverse()) {
      pop.append(
        h('div', { class: `vrow ${v.n === S.version ? 'on' : ''}`, onclick: () => { showVersion(v.n); closePops() } },
          h('span', { class: 'vnum' }, `v${v.n}`),
          h('div', { style: { flex: 1 } },
            h('div', {}, v.n === 1 ? 'Original' : `Version ${v.n}`, ' ', h('span', { class: 'muted', style: { fontSize: '11px' } }, `· ${fmt(v.duration)} · ${ago(v.createdAt)}`)),
            v.notes && v.n !== 1 ? h('div', { class: 'notes' }, v.notes) : null),
          v.n !== S.version ? h('button', { class: 'btn ghost', title: 'Compare with the one on screen', onclick: (e) => { e.stopPropagation(); setCompare(v.n); closePops() } }, icon('compare')) : null
        )
      )
    }
    pop.append(h('div', { class: 'sep' }), h('div', { class: 'vrow', onclick: () => { closePops(); fileInput.click() } }, h('span', { class: 'vnum' }, '+'), h('div', {}, 'Upload a new version')))
    const r = anchor.getBoundingClientRect()
    pop.style.left = `${r.left}px`
    pop.style.bottom = `${innerHeight - r.top + 8}px`
    document.body.append(pop)
    setTimeout(() => document.addEventListener('click', closePops, { once: true }), 0)
  }
  function closePops() { document.querySelectorAll('.pop').forEach((p) => p.remove()) }

  async function uploadVersion(file) {
    toast(`Uploading ${file.name}…`, 60000)
    try {
      await upload(`/api/projects/${pid}/versions?filename=${encodeURIComponent(file.name)}`, file)
      await refresh()
      showVersion(S.project.versions.length, false)
      toast(`Version ${S.project.versions.length} ready`)
    } catch (err) {
      toast('Upload failed: ' + err.message)
    }
  }

  // ----- Playback ----------------------------------------------------------
  function togglePlay() {
    if (video.paused) video.play()
    else video.pause()
  }
  function renderTransport() {
    playBtn.innerHTML = ''
    playBtn.append(icon(video.paused ? 'play' : 'pause'))
    timeEl.innerHTML = ''
    timeEl.append(h('b', {}, fmtFine(video.currentTime)), ` / ${fmt(video.duration || 0)}`)
    const k = video.duration ? video.currentTime / video.duration : 0
    $('.fill', scrub).style.width = `${k * 100}%`
    $('.head', scrub).style.left = `${k * 100}%`
  }
  function renderScrub() {
    scrub.querySelectorAll('.mark').forEach((m) => m.remove())
    const d = video.duration
    if (!d) return
    for (const f of S.project.feedback) {
      if (f.version !== S.version) continue
      for (const m of f.moments || []) {
        scrub.append(h('div', { class: `mark ${f.done ? 'done' : ''}`, style: { left: `${(m.videoTime / d) * 100}%` }, title: `${fmt(m.videoTime)} · ${m.text || 'drawing'}`, onclick: (e) => { e.stopPropagation(); seek(m.videoTime) } }))
      }
    }
  }
  function seek(t) {
    video.currentTime = Math.max(0, Math.min(t, video.duration || t))
  }
  let dragging = false
  const scrubTo = (e) => {
    const r = scrub.getBoundingClientRect()
    seek(((e.clientX - r.left) / r.width) * (video.duration || 0))
  }
  scrub.addEventListener('pointerdown', (e) => { if (e.target.classList.contains('mark')) return; dragging = true; scrub.setPointerCapture(e.pointerId); scrubTo(e) })
  scrub.addEventListener('pointermove', (e) => dragging && scrubTo(e))
  scrub.addEventListener('pointerup', () => (dragging = false))

  video.addEventListener('play', () => { clearInk(); renderTransport(); syncB(); logState() })
  video.addEventListener('pause', () => { renderTransport(); syncB(); logState() })
  video.addEventListener('seeking', () => { clearInk(); logEvent({ type: 'seek', to: video.currentTime }) })
  video.addEventListener('seeked', () => { syncB(true); logState(); renderComposer() })
  video.addEventListener('ratechange', () => {
    // changed from outside (an extension's keys): show the speed it really plays at
    S.rate = video.playbackRate
    rateChip.textContent = `${+S.rate.toFixed(2)}x`
    syncB()
    logState()
  })
  video.addEventListener('loadedmetadata', () => setRate(S.rate))
  let lastTick = 0
  video.addEventListener('timeupdate', () => {
    renderTransport()
    renderComposer()
    syncB()
    if (S.rec && !video.paused && performance.now() - lastTick > 500) { lastTick = performance.now(); logState() }
  })
  video.addEventListener('loadedmetadata', renderTransport)

  const onKey = (e) => {
    if (/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return
    if (e.code === 'Space') { e.preventDefault(); togglePlay() }
    else if (e.code === 'ArrowLeft') seek(video.currentTime - (e.shiftKey ? 1 / 30 : 2))
    else if (e.code === 'ArrowRight') seek(video.currentTime + (e.shiftKey ? 1 / 30 : 2))
    else if (e.key === 'z' && (e.metaKey || e.ctrlKey)) { S.ink.pop(); drawInk() }
  }
  document.addEventListener('keydown', onKey)

  // ----- Drawing on the frame ----------------------------------------------
  const ictx = ink.getContext('2d')
  function fitInk() {
    if (!video.videoWidth) return
    const r = video.getBoundingClientRect()
    const pr = screenA.getBoundingClientRect()
    ink.style.left = `${r.left - pr.left}px`
    ink.style.top = `${r.top - pr.top}px`
    ink.style.width = `${r.width}px`
    ink.style.height = `${r.height}px`
    for (const l of [ovLayer, safeLayer]) Object.assign(l.style, { left: ink.style.left, top: ink.style.top, width: ink.style.width, height: ink.style.height, fontSize: `${r.height}px` })
    ink.width = Math.round(r.width * devicePixelRatio)
    ink.height = Math.round(r.height * devicePixelRatio)
    drawInk()
  }
  new ResizeObserver(fitInk).observe(video)
  addEventListener('resize', fitInk)

  function paintStrokes(ctx, w, hh, strokes) {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const s of strokes) {
      ctx.strokeStyle = s.color
      ctx.lineWidth = Math.max(2, hh * 0.007)
      ctx.beginPath()
      s.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * hh) : ctx.moveTo(x * w, y * hh)))
      if (s.pts.length === 1) ctx.lineTo(s.pts[0][0] * w + 0.1, s.pts[0][1] * hh)
      ctx.stroke()
    }
  }
  function drawInk() {
    ictx.clearRect(0, 0, ink.width, ink.height)
    paintStrokes(ictx, ink.width, ink.height, S.ink)
    renderInkTools()
  }
  function clearInk() {
    if (!S.ink.length) return
    S.ink = []
    drawInk()
  }
  function renderInkTools() {
    inkTools.innerHTML = ''
    for (const c of ['#ff3b30', '#ffd60a', '#30d158', '#0a84ff', '#ffffff']) {
      inkTools.append(h('button', { class: `swatch ${S.inkColor === c ? 'on' : ''}`, style: { background: c }, onclick: () => { S.inkColor = c; renderInkTools() } }))
    }
    inkTools.append(h('button', { class: 'icon-btn', title: 'Undo stroke (⌘Z)', onclick: () => { S.ink.pop(); drawInk() } }, icon('undo')))
    inkTools.append(h('button', { class: 'icon-btn', title: 'Clear drawing', onclick: () => { clearInk(); S.pendingSnap = null; renderComposer() } }, icon('trash')))
    inkTools.hidden = !S.ink.length && !S.rec
  }

  let stroke = null
  let downAt = null
  let snapTimer = null
  ink.addEventListener('pointerdown', (e) => {
    if (S.compare) return togglePlay()
    ink.setPointerCapture(e.pointerId)
    downAt = { x: e.clientX, y: e.clientY, t: performance.now(), wasPlaying: !video.paused }
    if (!video.paused) video.pause()
    const r = ink.getBoundingClientRect()
    stroke = { color: S.inkColor, pts: [[(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]] }
    S.ink.push(stroke)
    clearTimeout(snapTimer)
  })
  ink.addEventListener('pointermove', (e) => {
    if (!stroke) return
    const r = ink.getBoundingClientRect()
    stroke.pts.push([(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height])
    drawInk()
  })
  ink.addEventListener('pointerup', (e) => {
    if (!stroke) return
    const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y)
    const s = stroke
    stroke = null
    if (moved < 4 && performance.now() - downAt.t < 300) {
      // a click: play / pause, not a dot
      S.ink.splice(S.ink.indexOf(s), 1)
      drawInk()
      if (!downAt.wasPlaying) video.play()
      return
    }
    drawInk()
    snapTimer = setTimeout(takeSnapshot, 700)
  })

  /** The frame on screen with the drawing over it, as a JPEG. */
  function snapshotDataUrl() {
    const H = Math.min(960, video.videoHeight || 960)
    const W = Math.round((video.videoWidth / video.videoHeight) * H)
    const c = document.createElement('canvas')
    c.width = W
    c.height = H
    const ctx = c.getContext('2d')
    ctx.drawImage(video, 0, 0, W, H)
    paintStrokes(ctx, W, H, S.ink)
    return c.toDataURL('image/jpeg', 0.85)
  }
  function takeSnapshot() {
    if (!S.ink.length) return
    const snap = { dataUrl: snapshotDataUrl(), videoTime: video.currentTime }
    if (S.rec) {
      snap.rt = recTime()
      // a later stroke on the same frame replaces the earlier picture
      const last = S.rec.snapshots[S.rec.snapshots.length - 1]
      if (last && Math.abs(last.videoTime - snap.videoTime) < 0.05 && snap.rt - last.rt < 20) S.rec.snapshots[S.rec.snapshots.length - 1] = { ...snap, rt: last.rt }
      else S.rec.snapshots.push(snap)
    } else {
      S.pendingSnap = snap
      renderComposer()
    }
  }

  // ----- Recording voice feedback -------------------------------------------
  const recTime = () => (S.rec ? (performance.now() - S.rec.t0) / 1000 : 0)
  function logEvent(e) {
    if (S.rec) S.rec.events.push({ rt: +recTime().toFixed(3), ...e })
  }
  function logState() {
    logEvent({ type: 'state', vt: +video.currentTime.toFixed(3), playing: !video.paused, rate: video.playbackRate })
  }

  async function startRecording() {
    if (S.compare) setCompare(null)
    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch {
      return toast('No microphone access: allow it in the browser')
    }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || ''
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : {})
    const ac = new AudioContext()
    const analyser = ac.createAnalyser()
    analyser.fftSize = 256
    ac.createMediaStreamSource(stream).connect(analyser)
    S.rec = { recorder, stream, ac, analyser, chunks: [], events: [], snapshots: [], t0: performance.now(), version: S.version, levels: [] }
    recorder.ondataavailable = (e) => e.data.size && S.rec?.chunks.push(e.data)
    recorder.start(1000)
    S.rec.t0 = performance.now()
    logState()
    if (S.ink.length) takeSnapshot()
    hint.hidden = false
    renderComposer()
    renderInkTools()
    meterLoop()
  }

  function meterLoop() {
    if (!S.rec) return
    const buf = new Uint8Array(S.rec.analyser.frequencyBinCount)
    S.rec.analyser.getByteTimeDomainData(buf)
    let peak = 0
    for (const v of buf) peak = Math.max(peak, Math.abs(v - 128) / 128)
    S.rec.levels.push(peak)
    if (S.rec.levels.length > 60) S.rec.levels.shift()
    const meter = $('.meter', composer)
    if (meter) {
      meter.innerHTML = ''
      for (const l of S.rec.levels) meter.append(h('i', { style: { height: `${Math.max(2, Math.min(18, l * 40))}px` } }))
    }
    const clock = $('.rec-clock', composer)
    if (clock) clock.textContent = fmt(recTime())
    requestAnimationFrame(meterLoop)
  }

  async function stopRecording(save = true) {
    const rec = S.rec
    if (!rec) return
    clearTimeout(snapTimer)
    if (save && S.ink.length && !rec.snapshots.some((s) => Math.abs(s.videoTime - video.currentTime) < 0.05)) takeSnapshot()
    logState()
    const duration = recTime()
    const done = new Promise((r) => (rec.recorder.onstop = r))
    rec.recorder.stop()
    await done
    rec.stream.getTracks().forEach((t) => t.stop())
    rec.ac.close()
    S.rec = null
    hint.hidden = true
    renderComposer()
    renderInkTools()
    if (!save) return toast('Recording discarded')
    if (duration < 0.8) return toast('Too short: not saved')
    const blob = new Blob(rec.chunks, { type: rec.recorder.mimeType || 'audio/webm' })
    try {
      await api(`/api/projects/${pid}/feedback`, {
        method: 'POST',
        body: JSON.stringify({ type: 'voice', version: rec.version, events: rec.events, snapshots: rec.snapshots, audio: await blobToDataUrl(blob), audioType: blob.type, duration })
      })
      clearInk()
      toast('Feedback saved: transcribing…')
      S.tab = 'open'
      await refresh()
    } catch (err) {
      toast('Could not save: ' + err.message)
    }
  }

  // ----- Typed note --------------------------------------------------------
  async function sendText(input) {
    const text = input.value.trim()
    if (!text && !S.pendingSnap) return
    const snap = S.pendingSnap || (S.ink.length ? { dataUrl: snapshotDataUrl(), videoTime: video.currentTime } : null)
    await api(`/api/projects/${pid}/feedback`, {
      method: 'POST',
      body: JSON.stringify({ type: 'text', version: S.version, text, videoTime: snap ? snap.videoTime : video.currentTime, snapshots: snap ? [{ ...snap, rt: 0 }] : [] })
    })
    input.value = ''
    S.pendingSnap = null
    clearInk()
    renderComposer()
    S.tab = 'open'
    await refresh()
  }

  // Both pills are built once and only shown or hidden: rebuilding the
  // input while someone types loses their focus and their words.
  const noteInput = h('input', { placeholder: 'Comment at 0:00…', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); sendText(noteInput) } }, oninput: () => renderComposer(), onfocus: () => renderComposer() })
  const sendBtn = h('button', { class: 'send', title: 'Send', onclick: () => sendText(noteInput) }, icon('send'))
  const attach = h('span', { class: 'attach', title: 'Sent with the drawing', hidden: true })
  const idlePill = h('div', { class: 'pill' },
    h('button', { class: 'rec-btn', title: 'Record your voice while you go through the video', onclick: startRecording }, h('span', { class: 'wave' }, h('i'), h('i'), h('i'), h('i'), h('i'), h('i')), 'Give Feedback'),
    noteInput, attach, sendBtn)
  const recPill = h('div', { class: 'pill recording', hidden: true },
    h('div', { class: 'rec-live' }, h('span', { class: 'dot' }), h('span', { class: 'rec-clock mono' }, '0:00'), h('div', { class: 'meter' })),
    h('button', { class: 'cancel-btn', onclick: () => stopRecording(false) }, 'Discard'),
    h('button', { class: 'stop-btn', onclick: () => stopRecording(true) }, 'Done'))
  composer.append(idlePill, recPill)

  function renderComposer() {
    idlePill.hidden = !!S.rec
    recPill.hidden = !S.rec
    if (S.rec) return
    const at = S.pendingSnap ? S.pendingSnap.videoTime : video.currentTime
    noteInput.placeholder = `Comment at ${fmt(at)}…`
    attach.hidden = !S.pendingSnap
    attach.innerHTML = ''
    if (S.pendingSnap) attach.append(icon('pen'), fmt(S.pendingSnap.videoTime))
    sendBtn.classList.toggle('ready', !!noteInput.value.trim() || !!S.pendingSnap)
  }

  // ----- Overlays: title and captions -----------------------------------------
  // They live on the project, show over the video whenever they are on, and
  // are burned in only by Export: a version is never changed by them.
  const ov = () => S.project.overlays
  let ovPending = null // a change not saved yet
  let ovSaveTimer = null
  function setOverlay(kind, patch, now) {
    S.project.overlays = { ...ov(), [kind]: { ...ov()[kind], ...patch } }
    ovPending = { ...(ovPending || {}), [kind]: { ...(ovPending?.[kind] || {}), ...patch } }
    clearTimeout(ovSaveTimer)
    ovSaveTimer = setTimeout(saveOverlays, now ? 0 : 400)
  }
  async function saveOverlays() {
    clearTimeout(ovSaveTimer)
    if (!ovPending) return
    const overlays = ovPending
    ovPending = null
    await api(`/api/projects/${pid}`, { method: 'PATCH', body: JSON.stringify({ overlays }) }).catch(() => toast('Could not save the overlay'))
  }

  // the switch in a panel's head
  const toggle = (on, onchange, disabled) => h('label', { class: `switch${disabled ? ' off' : ''}`, title: on ? 'On: click to turn off' : 'Off: click to turn on' }, h('input', { type: 'checkbox', checked: on, disabled, onchange: (e) => onchange(e.target.checked), 'aria-label': 'On' }), h('span'))

  /** A status line with a spinner made once, so polling does not restart its turn. */
  function setStatus(el, text) {
    if (!el._text) { el._text = document.createTextNode(''); el.append(h('span', { class: 'spin' }), el._text) }
    el._text.textContent = text ? ` ${text}` : ''
    el.hidden = !text
  }

  const panels = {}
  let openName = null
  function openPanel(name) {
    if (openName === name) return closePanel()
    closePanel()
    openName = name
    const btn = { title: titleBtn, captions: captionsBtn, level: levelBtn }[name]
    btn.classList.add('on')
    const r = btn.getBoundingClientRect()
    const p = panels[name]
    p.style.top = `${r.bottom + 8}px`
    p.style.left = `${Math.max(8, Math.min(innerWidth - 340, r.left))}px`
    p.hidden = false
    if (name === 'title') renderTitlePanel()
    else if (name === 'level') renderLevel()
    else { renderCapPanel(); loadCaptions() }
  }
  function closePanel() {
    if (!openName) return
    panels[openName].hidden = true
    for (const b of [titleBtn, captionsBtn, levelBtn]) b.classList.remove('on')
    openName = null
  }

  // ----- Title panel
  const tText = h('textarea', { rows: 3, placeholder: 'How to START a business\nwith zero risk', oninput: (e) => setOverlay('title', { text: e.target.value }) })
  const tWhole = h('input', { type: 'checkbox', onchange: (e) => { setOverlay('title', { duration: e.target.checked ? 0 : 3 }, true); renderTitlePanel() } })
  const tSecs = h('input', { type: 'number', min: 0.5, step: 0.5, class: 'num', oninput: (e) => setOverlay('title', { duration: Math.max(0.5, +e.target.value || 3) }) })
  const tBox = h('input', { type: 'checkbox', onchange: (e) => setOverlay('title', { box: e.target.checked }, true) })
  const tSize = h('input', { type: 'range', min: 0.025, max: 0.07, step: 0.001, oninput: (e) => setOverlay('title', { size: +e.target.value }) })
  const tHead = h('div', { class: 'cap-head' })
  panels.title = h('div', { class: 'popover ov-panel', hidden: true },
    tHead, tText,
    h('div', { class: 'cap-row' }, h('span', {}, 'Length'), h('div', { class: 'inline' }, h('label', { class: 'check' }, tWhole, 'Whole video'), tSecs, h('span', { class: 'muted' }, 's'))),
    h('label', { class: 'cap-row check' }, tBox, 'Black background'),
    h('div', { class: 'cap-row' }, h('span', {}, 'Size'), tSize),
    h('div', { class: 'cap-hint' }, 'Drag the title on the video to move it.'))
  function renderTitlePanel() {
    const t = ov().title
    tHead.innerHTML = ''
    tHead.append(h('b', {}, 'Title'), h('span', { class: 'spacer' }), toggle(t.enabled, (on) => { setOverlay('title', { enabled: on }, true); renderTitlePanel(); if (on && !t.text) tText.focus() }), h('button', { class: 'icon-btn', title: 'Close', onclick: closePanel }, icon('close')))
    if (document.activeElement !== tText) tText.value = t.text
    tWhole.checked = !t.duration
    tSecs.disabled = !t.duration
    if (document.activeElement !== tSecs) tSecs.value = t.duration || 3
    tBox.checked = t.box
    tSize.value = t.size
  }

  // ----- Captions panel
  const C = { chunks: [], status: '', error: '', version: null, timer: null, request: 0, shown: -1, rows: [] }
  const capHead = h('div', { class: 'cap-head' })
  const capSeg = h('div', { class: 'seg' })
  const capStatus = h('div', { class: 'cap-status' })
  const capError = h('span', { role: 'alert' })
  const capFailure = h('div', { class: 'cap-status cap-error', hidden: true }, capError,
    h('button', { class: 'btn', onclick: () => loadCaptions(true) }, 'Retry'))
  const capList = h('div', { class: 'cap-list' })
  panels.captions = h('div', { class: 'popover ov-panel', hidden: true },
    capHead,
    h('div', { class: 'cap-row' }, h('span', {}, 'Words at a time'), capSeg),
    h('div', { class: 'cap-hint' }, 'Drag the caption on the video to move it. Fix a word below.'),
    capList, capStatus, capFailure)
  for (const p of Object.values(panels)) document.body.append(p)

  async function loadCaptions(retry = false) {
    clearTimeout(C.timer)
    const request = ++C.request
    if (!ov().captions.enabled && openName !== 'captions') return
    const v = S.version
    if (C.version !== v || retry) {
      Object.assign(C, { version: v, status: 'transcribing', error: '', chunks: [], shown: -2 })
      renderCapList()
      renderCapStatus()
    }
    const got = await api(`/api/projects/${pid}/captions${retry ? '/retry' : ''}?version=${v}&per=${ov().captions.per}`,
      { method: retry ? 'POST' : 'GET' }).catch(() => ({ version: v, status: 'error', chunks: [] }))
    if (request !== C.request || v !== S.version) return
    const changed = got.status !== C.status || JSON.stringify(got.chunks) !== JSON.stringify(C.chunks)
    C.status = got.status
    C.error = got.error || ''
    C.version = got.version
    if (changed) { C.chunks = got.chunks; C.shown = -2; renderCapList() }
    renderCapStatus()
    if (C.status === 'transcribing') C.timer = setTimeout(loadCaptions, 1500)
  }

  function renderCapStatus() {
    const current = C.version === S.version
    setStatus(capStatus, current && C.status === 'transcribing' ? `Transcribing version ${S.version}…` : '')
    capFailure.hidden = !current || C.status !== 'error'
    capError.textContent = capFailure.hidden ? '' : (C.error || `Couldn't generate captions for version ${S.version}.`)
  }

  function renderCapPanel() {
    const c = ov().captions
    capHead.innerHTML = ''
    capHead.append(h('b', {}, 'Captions'), h('span', { class: 'spacer' }), toggle(c.enabled, (on) => { setOverlay('captions', { enabled: on }, true); renderCapPanel(); loadCaptions() }), h('button', { class: 'icon-btn', title: 'Close', onclick: closePanel }, icon('close')))
    capSeg.innerHTML = ''
    for (const n of [1, 2, 3, 4, 5]) capSeg.append(h('button', { class: c.per === n ? 'on' : '', onclick: () => { setOverlay('captions', { per: n }, true); renderCapPanel(); setTimeout(loadCaptions, 50) } }, String(n)))
    renderCapStatus()
  }

  /** One row per caption: its time and its words, editable. */
  function renderCapList() {
    if (capList.contains(document.activeElement)) return // never under someone's typing
    capList.innerHTML = ''
    const version = C.version
    C.rows = C.chunks.map((c) => {
      const said = c.words.map((w) => w.w).join(' ')
      const input = h('input', { value: said, spellcheck: false,
        onfocus: () => { seek(c.start + 0.01); video.pause() },
        onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = said; e.target.blur() } },
        onblur: async (e) => {
          if (version !== C.version) setTimeout(renderCapList, 0)
          const text = e.target.value.trim()
          if (!text || text === said) { e.target.value = said; return }
          await api(`/api/projects/${pid}/captions/text`, { method: 'PUT', body: JSON.stringify({ version, start: c.start, end: c.end, text }) }).catch((err) => toast('Could not save: ' + err.message))
          setTimeout(loadCaptions, 0)
        } })
      const row = h('div', { class: 'cap-item' }, h('span', { class: 'tc', onclick: () => { seek(c.start + 0.01); video.pause() } }, fmt(c.start)), input)
      capList.append(row)
      return row
    })
    if (!C.chunks.length && C.status !== 'error') capList.append(h('div', { class: 'muted', style: { padding: '8px 2px' } }, C.status === 'ready' ? 'No words found.' : 'The captions appear here once transcribed.'))
  }

  // ----- Dragging an overlay on the video (x, y: 0..1 of the frame)
  function draggable(el, kind, yMin, yMax) {
    let d = null
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      el.setPointerCapture(e.pointerId)
      const r = ovLayer.getBoundingClientRect()
      d = { r, x0: ov()[kind].x, y0: ov()[kind].y, px: e.clientX, py: e.clientY }
      el.classList.add('dragging')
    })
    el.addEventListener('pointermove', (e) => {
      if (!d) return
      let x = d.x0 + (e.clientX - d.px) / d.r.width
      if (Math.abs(x - 0.5) < 0.02) x = 0.5 // snaps to the middle
      const y = Math.max(yMin, Math.min(yMax, d.y0 + (e.clientY - d.py) / d.r.height))
      S.project.overlays = { ...ov(), [kind]: { ...ov()[kind], x: Math.max(0.05, Math.min(0.95, x)), y } }
      ovKey = ''
    })
    el.addEventListener('pointerup', () => {
      if (!d) return
      d = null
      el.classList.remove('dragging')
      setOverlay(kind, { x: ov()[kind].x, y: ov()[kind].y }, true)
    })
  }
  draggable(capLine, 'captions', 0.08, 0.98)
  draggable(titleEl, 'title', 0, 0.9)
  titleEl.addEventListener('dblclick', () => { if (openName !== 'title') openPanel('title'); tText.focus() })
  capLine.addEventListener('dblclick', () => {
    if (openName !== 'captions') openPanel('captions')
    setTimeout(() => { const input = C.rows[C.shown]?.querySelector('input'); if (input) { input.focus(); input.select() } }, 50)
  })

  /** Every frame: the title and the caption at the playhead, as the export draws them. */
  let ovKey = ''
  function ovFrame() {
    const t = video.currentTime
    const ti = ov().title
    const showTitle = ti.enabled && ti.text.trim() && (!ti.duration || t <= ti.duration)
    titleEl.hidden = !showTitle
    const key = JSON.stringify(ti)
    if (showTitle && key !== ovKey) { drawTitle(titleEl, ti); titleEl.classList.add('drag'); ovKey = key }
    const c = ov().captions
    const ready = c.enabled && C.version === S.version && C.chunks.length
    const i = ready ? C.chunks.findIndex((ch) => t >= ch.start && t < ch.end) : -1
    capLine.style.left = `${c.x * 100}%`
    capLine.style.top = `${c.y * 100}%`
    if (i !== C.shown) {
      const ch = C.chunks[i]
      capLine.textContent = ch ? ch.words.map((w) => w.w).join(' ') : ''
      C.rows[C.shown]?.classList.remove('now')
      if (C.rows[i]) {
        C.rows[i].classList.add('now')
        if (!capList.contains(document.activeElement) && openName === 'captions') C.rows[i].scrollIntoView({ block: 'nearest' })
      }
      C.shown = i
    }
    capLine.hidden = !ready || i < 0
    capRaf = requestAnimationFrame(ovFrame)
  }
  let capRaf = requestAnimationFrame(ovFrame)

  // ----- Level audio: the levelled sound plays instead of the video's own ------
  // The server makes it once per version with the same chain Export uses, and
  // Export muxes that same file: what you hear here is what you get.
  const lev = h('audio', { preload: 'auto', class: 'level-audio', hidden: true })
  document.body.append(lev)
  const L = { ready: false, working: false, version: null, timer: null, userMuted: false }
  // its panel: the switch and the strength (1 gentle .. 5 strong)
  const lvHead = h('div', { class: 'cap-head' })
  const lvSeg = h('div', { class: 'seg' })
  const lvStatus = h('div', { class: 'cap-status' })
  panels.level = h('div', { class: 'popover ov-panel', hidden: true },
    lvHead,
    h('div', { class: 'cap-row' }, h('span', {}, 'Strength'), lvSeg),
    h('div', { class: 'seg-ends' }, h('span', {}, 'Gentle'), h('span', {}, 'Strong')),
    h('div', { class: 'cap-hint' }, 'Evens out soft and loud parts, then sets the volume to -14 LUFS, the level TikTok, Reels and YouTube play at. What you hear is what Export uses.'),
    lvStatus)
  document.body.append(panels.level)
  // the button's parts are made once: a spinner made again restarts its turn
  const lvSpin = h('span', { class: 'spin', hidden: true })
  const lvDot = h('span', { class: 'lvl-dot' })
  const lvLabel = h('span', {}, 'Level audio')
  levelBtn.append(lvSpin, lvDot, lvLabel)
  function renderLevel() {
    const a = ov().audio
    const busy = a.enabled && L.working
    lvSpin.hidden = !busy
    lvDot.hidden = busy
    lvDot.classList.toggle('lit', a.enabled)
    lvLabel.textContent = busy ? 'Levelling…' : 'Level audio'
    if (openName !== 'level') return
    lvHead.innerHTML = ''
    lvHead.append(h('b', {}, 'Level audio'), h('span', { class: 'spacer' }), toggle(a.enabled, (on) => { setOverlay('audio', { enabled: on }, true); loadLevel() }, a.enabled && L.working), h('button', { class: 'icon-btn', title: 'Close', onclick: closePanel }, icon('close')))
    lvSeg.innerHTML = ''
    // while a strength is being made, nothing else can be asked
    for (const n of [1, 2, 3, 4, 5]) lvSeg.append(h('button', { class: a.strength === n ? 'on' : '', disabled: a.enabled && L.working, onclick: () => { setOverlay('audio', { strength: n }, true); loadLevel() } }, String(n)))
    setStatus(lvStatus, busy ? `Levelling version ${S.version} at strength ${a.strength}…` : '')
  }
  async function loadLevel() {
    clearTimeout(L.timer)
    const on = ov().audio.enabled
    if (!on) { useLevel(false); renderLevel(); return }
    const v = S.version
    const st = ov().audio.strength
    if (L.ready && L.version === v && L.strength === st) { useLevel(true); renderLevel(); return }
    useLevel(false)
    L.working = true
    renderLevel()
    const got = await api(`/api/projects/${pid}/audio?version=${v}&strength=${st}`).catch(() => null)
    if (v !== S.version || !ov().audio.enabled || st !== ov().audio.strength) return
    if (!got?.url) { L.timer = setTimeout(loadLevel, 1000); return }
    L.working = false
    L.ready = true
    L.version = got.version
    L.strength = st
    const at = video.currentTime
    lev.src = got.url
    lev.currentTime = at
    useLevel(true)
    renderLevel()
  }
  /** Swap the sound: the video goes quiet and the levelled file follows it. */
  function useLevel(on) {
    if (on && !L.active) { L.userMuted = video.muted; video.muted = true; L.active = true; levelSync(true) }
    if (!on && L.active) { lev.pause(); video.muted = L.userMuted; L.active = false }
  }
  function levelSync(force) {
    if (!L.active) return
    if (force || Math.abs(lev.currentTime - video.currentTime) > 0.08) lev.currentTime = video.currentTime
    if (!video.paused && lev.paused) lev.play().catch(() => {})
    if (video.paused && !lev.paused) lev.pause()
  }
  for (const ev of ['play', 'pause', 'timeupdate']) video.addEventListener(ev, () => levelSync(false))
  video.addEventListener('seeked', () => levelSync(true))
  video.addEventListener('volumechange', () => { if (L.active && !video.muted) { L.userMuted = false; video.muted = true } })

  // ----- Safe zones: where TikTok / Reels draw their buttons and text (never exported)
  const SAFE = {
    tiktok: `<text x="540" y="140" text-anchor="middle" font-size="40" font-weight="700" fill="#fff" opacity=".9">Following    For You</text>
      <circle cx="990" cy="1010" r="50" fill="#fff" opacity=".75"/>
      ${[1170, 1320, 1460, 1590].map((y) => `<circle cx="990" cy="${y}" r="38" fill="#fff" opacity=".75"/><rect x="960" y="${y + 50}" width="60" height="16" rx="8" fill="#fff" opacity=".6"/>`).join('')}
      <text x="44" y="1640" font-size="40" font-weight="700" fill="#fff" opacity=".9">@username</text>
      <rect x="44" y="1670" width="720" height="26" rx="13" fill="#fff" opacity=".6"/><rect x="44" y="1712" width="540" height="26" rx="13" fill="#fff" opacity=".6"/>
      <rect x="44" y="1760" width="420" height="24" rx="12" fill="#fff" opacity=".5"/>
      <rect x="0" y="1810" width="1080" height="110" fill="#000" opacity=".55"/>`,
    reels: `<text x="44" y="140" font-size="48" font-weight="800" fill="#fff" opacity=".9">Reels</text>
      <circle cx="1020" cy="125" r="30" fill="none" stroke="#fff" stroke-width="6" opacity=".8"/>
      ${[1190, 1330, 1460, 1580].map((y) => `<circle cx="1000" cy="${y}" r="36" fill="#fff" opacity=".75"/>`).join('')}
      <rect x="966" y="1660" width="68" height="68" rx="14" fill="#fff" opacity=".75"/>
      <circle cx="80" cy="1640" r="34" fill="#fff" opacity=".75"/>
      <text x="130" y="1654" font-size="38" font-weight="700" fill="#fff" opacity=".9">username · Follow</text>
      <rect x="44" y="1700" width="700" height="26" rx="13" fill="#fff" opacity=".6"/><rect x="44" y="1742" width="500" height="26" rx="13" fill="#fff" opacity=".6"/>
      <rect x="44" y="1790" width="380" height="24" rx="12" fill="#fff" opacity=".5"/>
      <rect x="0" y="1840" width="1080" height="80" fill="#000" opacity=".55"/>`
  }
  function setSafe(kind) {
    safeSelect.value = kind
    safeLayer.hidden = !kind
    safeLayer.innerHTML = kind ? `<svg viewBox="0 0 1080 1920" preserveAspectRatio="none" width="100%" height="100%">
      <defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".35"/><stop offset=".12" stop-color="#000" stop-opacity="0"/><stop offset=".78" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></linearGradient></defs>
      <rect width="1080" height="1920" fill="url(#sg)"/>
      <rect x="60" y="200" width="840" height="1380" rx="20" fill="none" stroke="#3ecf8e" stroke-width="4" stroke-dasharray="18 14" opacity=".8"/>
      ${SAFE[kind]}</svg>` : ''
  }
  setSafe('') // always starts off: it is a check, not a setting

  // ----- Export: this version with the overlays that are on, burned in
  let exportTimer = null
  function exportLabel(text) { exportBtn.innerHTML = ''; exportBtn.append(icon('upload'), text) }
  async function startExport() {
    await saveOverlays()
    try {
      await api(`/api/projects/${pid}/export`, { method: 'POST', body: JSON.stringify({ version: S.version }) })
    } catch (err) {
      return toast('Export failed: ' + err.message, 5000)
    }
    exportBtn.disabled = true
    exportLabel('Exporting…')
    pollExport()
  }
  async function pollExport() {
    clearTimeout(exportTimer)
    clearTimeout(L.timer)
    lev.pause()
    lev.remove()
    const p = await api(`/api/projects/${pid}`).catch(() => null)
    const e = p?.export
    if (e?.status === 'working') {
      exportLabel(e.message)
      exportBtn.disabled = true
      exportTimer = setTimeout(pollExport, 1000)
      return
    }
    exportBtn.disabled = false
    exportLabel('Export')
    if (e?.status === 'done' && e.url !== S.lastExport) {
      S.lastExport = e.url
      const a = h('a', { href: e.url, download: e.name })
      document.body.append(a)
      a.click()
      a.remove()
      toast(`Exported ${e.name}: it is in your Downloads`, 5000)
    }
    if (e?.status === 'error' && e.message !== S.lastExportError) { S.lastExportError = e.message; toast('Export failed: ' + e.message, 7000) }
  }

  // ----- Sending to the agent ------------------------------------------------
  const AGENT_UI = {
    waiting: { dot: 'on', label: 'Agent is listening', title: 'An agent is actively waiting for feedback and will pick up sent notes immediately.' },
    watching: { dot: 'watch', label: 'Agent may not be listening', title: 'A background script is checking for notes, but no agent is actively waiting. Only works automatically in Claude Code.' },
    idle: { dot: '', label: 'Agent is not listening: run /openstudio', title: 'Run /openstudio in your agent so it listens for feedback.' }
  }
  let agentMode = 'idle' // 'waiting' | 'watching' | 'idle'
  const toSend = () => S.project.feedback.filter((f) => !f.done && !f.sent && f.status === 'ready')
  function renderSend() {
    const n = toSend().length
    const busy = S.project.feedback.some((f) => !f.done && (f.status === 'pending' || f.status === 'transcribing'))
    sendAgentBtn.textContent = n ? `Send to agent (${n})` : busy ? 'Transcribing…' : 'Send to agent'
    sendAgentBtn.disabled = !n
    const ui = AGENT_UI[agentMode] || AGENT_UI.idle
    agentStatus.title = ui.title
    agentStatus.innerHTML = ''
    agentStatus.append(h('span', { class: `live ${ui.dot}` }), ui.label)
  }
  async function sendToAgent() {
    const { sent } = await api(`/api/projects/${pid}/send`, { method: 'POST' })
    const msg = agentMode === 'waiting'
      ? `Sent ${sent.length} to agent`
      : agentMode === 'watching'
        ? `Sent ${sent.length} (message your agent if it doesn't react)`
        : `Queued ${sent.length}: agent gets it when it listens`
    toast(msg, 3500)
    await refresh(true)
  }
  async function pollAgent() {
    const a = await api('/api/agent').catch(() => null)
    const next = a?.mode || (a?.listening ? 'waiting' : 'idle')
    if (a && next !== agentMode) { agentMode = next; renderSend() }
  }

  // ----- Feedback list -----------------------------------------------------
  function renderList() {
    const fb = S.project.feedback
    const open = fb.filter((f) => !f.done)
    tabs.innerHTML = ''
    for (const [k, label] of [['open', `Open ${open.length}`], ['done', `Done ${fb.length - open.length}`]]) {
      tabs.append(h('button', { class: S.tab === k ? 'on' : '', onclick: () => { S.tab = k; renderList() } }, label))
    }
    const shown = (S.tab === 'open' ? open : fb.filter((f) => f.done)).slice().reverse()
    list.innerHTML = ''
    if (!shown.length) {
      list.append(h('div', { class: 'empty' }, S.tab === 'open'
        ? h('div', {}, 'No open feedback.', h('br'), h('br'), 'Press ', h('b', {}, 'Give Feedback'), ' and talk while you go through the video: pause, jump to another second and draw on it. Claude knows which second each sentence was about.')
        : 'Nothing resolved yet.'))
    }
    for (const f of shown) list.append(fbCard(f))
    renderScrub()
    renderSend()
  }

  function goTo(f, t) {
    if (f.version !== S.version && vOf(f.version)) {
      showVersion(f.version, false)
      video.addEventListener('loadedmetadata', () => seek(t), { once: true })
    } else seek(t)
    video.pause()
  }

  function fbCard(f) {
    const status = f.done
      ? h('span', { class: 'badge ok' }, icon('check'), f.doneIn ? `in v${f.doneIn}` : 'done')
      : f.status === 'pending' || f.status === 'transcribing'
        ? h('span', { class: 'badge' }, h('span', { class: 'spin' }), 'transcribing')
        : f.status === 'error' ? h('span', { class: 'badge red', title: f.error }, 'error')
        : f.sent ? h('span', { class: 'badge sent', title: f.sentAt ? `Sent ${ago(f.sentAt)}` : '' }, 'sent')
        : h('span', { class: 'badge' }, 'not sent')
    const moments = (f.moments || []).map((m) =>
      h('div', { class: 'moment' },
        h('span', { class: 'tc', title: 'Go to this moment', onclick: () => goTo(f, m.videoTime) }, m.videoEnd - m.videoTime > 0.5 ? `${fmt(m.videoTime)}–${fmt(m.videoEnd)}` : fmt(m.videoTime)),
        h('div', { class: 'txt' }, m.text || h('span', { class: 'muted' }, 'drawing'),
          m.snapshots?.length ? h('div', { class: 'snaps' }, m.snapshots.map((s) => h('img', { src: `/media/${pid}/feedback/${f.id}/${s}`, onclick: (e) => lightbox(e.target.src) }))) : null)
      )
    )
    let confirmDel = false
    const delBtn = h('button', { class: 'icon-btn', title: 'Delete', onclick: async () => {
      if (!confirmDel) { confirmDel = true; delBtn.style.color = 'var(--accent)'; delBtn.title = 'Click again to delete'; setTimeout(() => { confirmDel = false; delBtn.style.color = '' }, 2500); return }
      await api(`/api/projects/${pid}/feedback/${f.id}`, { method: 'DELETE' })
      refresh()
    } }, icon('trash'))
    return h('div', { class: `fb ${f.done ? 'done' : ''}` },
      h('div', { class: 'fb-head' },
        h('span', { class: 'avatar' }, icon(f.type === 'voice' ? 'mic' : 'text')),
        h('span', { class: 'who' }, f.type === 'voice' ? `Voice note${f.duration ? ` · ${fmt(f.duration)}` : ''}` : 'Note'),
        h('span', { class: 'badge' }, `v${f.version}`),
        h('span', { class: 'when' }, ago(f.createdAt)),
        h('span', { class: 'spacer' }), status),
      moments.length ? clampable(moments) : f.status !== 'ready' ? h('div', { class: 'muted' }, 'Transcribing your voice on this computer…') : null,
      f.reply ? h('div', { class: 'reply' }, h('div', { class: 'by' }, icon('claude'), 'Claude'), f.reply) : null,
      h('div', { class: 'fb-actions' },
        f.audio ? h('audio', { src: `/media/${pid}/feedback/${f.id}/${f.audio}`, controls: true, preload: 'none' }) : h('span', { class: 'spacer' }),
        delBtn)
    )
  }

  /** Long feedback shows its first 5 lines and a "Show more" that opens it (and "Show less"). */
  const expanded = new Set()
  function clampable(kids) {
    const id = Math.random().toString(36).slice(2)
    const body = h('div', { class: 'clamp' }, kids)
    const toggle = h('button', { class: 'more', hidden: true })
    const wrap = h('div', {}, body, toggle)
    const set = (open) => { body.classList.toggle('open', open); toggle.textContent = open ? 'Show less' : 'Show more' }
    toggle.addEventListener('click', () => { const open = !body.classList.contains('open'); set(open); open ? expanded.add(body.dataset.key) : expanded.delete(body.dataset.key) })
    // measured once it is on the page: only feedback taller than 5 lines gets the button
    requestAnimationFrame(() => {
      body.dataset.key = body.textContent.slice(0, 80)
      // 5 lines of words; drawings do not count against them
      const line = parseFloat(getComputedStyle(body).lineHeight) || 19
      const pics = [...body.querySelectorAll('.snaps')].reduce((n, el) => n + el.offsetHeight + 6, 0)
      const limit = Math.round(line * 5 + 10 + pics)
      const tall = body.scrollHeight > limit + 2
      toggle.hidden = !tall
      body.style.setProperty('--limit', `${limit}px`)
      if (tall) set(expanded.has(body.dataset.key))
      else body.classList.add('open')
    })
    return wrap
  }

  function lightbox(src) {
    const lb = h('div', { class: 'lightbox', onclick: () => lb.remove() }, h('img', { src }))
    document.body.append(lb)
  }

  // ----- Live updates (Claude adds versions, transcriptions finish) ----------
  let sig = ''
  async function refresh(force) {
    const p = await api(`/api/projects/${pid}`).catch(() => null)
    if (!p) return
    const before = S.project.versions.length
    const next = JSON.stringify([p.versions, p.feedback.map((f) => [f.id, f.updatedAt])])
    if (next === sig && !force) return
    sig = next
    // the overlays are edited only here: a poll that left before a save must not undo it
    p.overlays = S.project.overlays
    S.project = p
    if (p.versions.length > before) {
      const v = p.versions[p.versions.length - 1]
      toast(`New version: v${v.n}${v.notes ? ` · ${v.notes.slice(0, 80)}` : ''}`, 5000)
      if (!S.rec && S.version === before) showVersion(v.n, false)
    }
    showVersionChip()
    renderList()
  }
  function showVersionChip() {
    versionsChip.innerHTML = ''
    versionsChip.append(`Version ${S.version}`, h('span', { class: 'muted' }, `of ${S.project.versions.length}`))
  }
  const poll = setInterval(() => { refresh(); pollAgent() }, 2500)
  pollAgent()

  cleanup = () => {
    clearInterval(poll)
    document.removeEventListener('keydown', onKey)
    window.removeEventListener('ratechange', rateGuard, true)
    cancelAnimationFrame(capRaf)
    clearTimeout(C.timer)
    C.request++
    clearTimeout(exportTimer)
    for (const p of Object.values(panels)) p.remove()
    if (S.rec) stopRecording(false)
    video.pause()
  }

  sig = JSON.stringify([project.versions, project.feedback.map((f) => [f.id, f.updatedAt])])
  showVersion(S.version, false)
  loadCaptions()
  loadLevel()
  if (project.export?.status === 'working') pollExport()
  renderComposer()
  renderList()
  renderTransport()
}
