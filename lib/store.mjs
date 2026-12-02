// Projects, versions and feedback, kept as plain files under data/.
//
// data/projects/<id>/project.json    { id, name, createdAt, versions: [...] }
// data/projects/<id>/versions/vN.<ext>
// data/projects/<id>/feedback/<fid>/feedback.json (+ audio, snapshots)
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { FFPROBE } from './tools.mjs'

const run = promisify(execFile)

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
export const DATA = path.join(ROOT, 'data', 'projects')
fs.mkdirSync(DATA, { recursive: true })

export const newId = (n = 8) => crypto.randomBytes(n).toString('base64url').slice(0, n)
export const projectDir = (id) => path.join(DATA, safe(id))
export const feedbackDir = (id, fid) => path.join(projectDir(id), 'feedback', safe(fid))

function safe(s) {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(String(s))) throw httpError(400, 'bad id')
  return String(s)
}

export function httpError(status, message) {
  const e = new Error(message)
  e.status = status
  return e
}

async function readJson(file) {
  return JSON.parse(await fsp.readFile(file, 'utf8'))
}

async function writeJson(file, data) {
  const tmp = file + '.tmp'
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2))
  await fsp.rename(tmp, file)
}

export async function listProjects() {
  const ids = await fsp.readdir(DATA).catch(() => [])
  const out = []
  for (const id of ids) {
    try {
      const p = await getProject(id)
      const fb = await listFeedback(id)
      out.push({ ...p, openFeedback: fb.filter((f) => !f.done).length })
    } catch {
      /* not a project */
    }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function getProject(id) {
  const p = await readJson(path.join(projectDir(id), 'project.json')).catch(() => null)
  if (!p) throw httpError(404, `no project ${id}`)
  return p
}

async function saveProject(p) {
  p.updatedAt = new Date().toISOString()
  await writeJson(path.join(projectDir(p.id), 'project.json'), p)
  return p
}

export async function probe(file) {
  try {
    const { stdout } = await run(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration:stream=width,height,codec_type:stream_tags=rotate:stream_side_data=rotation', '-of', 'json', file])
    const j = JSON.parse(stdout)
    const v = (j.streams || []).find((s) => s.codec_type === 'video') || {}
    // Phone videos are stored sideways with a rotation flag: report what plays.
    const rot = Math.abs(+(v.side_data_list || []).find((d) => d.rotation !== undefined)?.rotation || +v.tags?.rotate || 0) % 180
    const [width, height] = rot === 90 ? [v.height, v.width] : [v.width, v.height]
    return { duration: +j.format?.duration || 0, width: width || 0, height: height || 0 }
  } catch {
    return { duration: 0, width: 0, height: 0 }
  }
}

export async function createProject(name) {
  const id = newId()
  await fsp.mkdir(path.join(projectDir(id), 'versions'), { recursive: true })
  await fsp.mkdir(path.join(projectDir(id), 'feedback'), { recursive: true })
  const now = new Date().toISOString()
  return saveProject({ id, name: name || 'Untitled', createdAt: now, updatedAt: now, versions: [] })
}

/** Moves (or copies) a video file in as the next version. */
export async function addVersion(id, srcFile, { notes = '', origName = '', copy = false, resolves = [] } = {}) {
  const p = await getProject(id)
  const n = p.versions.length + 1
  const ext = (path.extname(origName || srcFile) || '.mp4').toLowerCase()
  const file = `v${n}${ext}`
  const dest = path.join(projectDir(id), 'versions', file)
  if (copy) await fsp.copyFile(srcFile, dest)
  else await fsp.rename(srcFile, dest).catch(async () => { await fsp.copyFile(srcFile, dest); await fsp.rm(srcFile, { force: true }) })
  const meta = await probe(dest)
  const v = { n, file, notes, origName: origName || path.basename(srcFile), createdAt: new Date().toISOString(), resolves, ...meta }
  p.versions.push(v)
  await saveProject(p)
  for (const fid of resolves) {
    await updateFeedback(id, fid, { done: true, doneIn: n }).catch(() => {})
  }
  return v
}

// ===== Caption fixes: the user's corrections, carried to every later version =====
// project.captionFixes: [{ from: [words as they were], to: 'new text', before, after }]

export async function addCaptionFix(id, fix) {
  const p = await getProject(id)
  p.captionFixes = [...(p.captionFixes || []), fix].slice(-500)
  return saveProject(p)
}

export async function renameProject(id, name) {
  const p = await getProject(id)
  p.name = String(name).slice(0, 120)
  return saveProject(p)
}

// ===== Overlays: title, captions and audio levelling; shown live, applied only on export =====

export const OVERLAY_DEFAULTS = {
  // x, y: 0..1 of the frame; captions sit on their bottom centre, the title on its top centre
  captions: { enabled: false, per: 2, x: 0.5, y: 0.71 },
  title: { enabled: false, text: '', duration: 0, box: true, size: 0.045, x: 0.5, y: 0.12 }, // duration 0: the whole video
  audio: { enabled: false, strength: 3 } // level the volume on export (lib/audio.mjs); strength 1 gentle .. 5 strong
}

const clamp = (v, a, b, d) => (Number.isFinite(+v) ? Math.max(a, Math.min(b, +v)) : d)

export function overlaysOf(p) {
  const o = p.overlays || {}
  return {
    captions: { ...OVERLAY_DEFAULTS.captions, ...(p.captions || {}), ...(o.captions || {}) },
    title: { ...OVERLAY_DEFAULTS.title, ...(o.title || {}) },
    audio: { ...OVERLAY_DEFAULTS.audio, ...(o.audio || {}) }
  }
}

export async function setOverlays(id, patch = {}) {
  const p = await getProject(id)
  const o = overlaysOf(p)
  const c = { ...o.captions, ...(patch.captions || {}) }
  const t = { ...o.title, ...(patch.title || {}) }
  const a = { ...o.audio, ...(patch.audio || {}) }
  p.overlays = {
    captions: { enabled: !!c.enabled, per: Math.round(clamp(c.per, 1, 5, 2)), x: clamp(c.x, 0.05, 0.95, 0.5), y: clamp(c.y, 0.08, 0.98, 0.71) },
    title: { enabled: !!t.enabled, text: String(t.text || '').slice(0, 300), duration: clamp(t.duration, 0, 36000, 0), box: !!t.box, size: clamp(t.size, 0.02, 0.09, 0.045), x: clamp(t.x, 0.05, 0.95, 0.5), y: clamp(t.y, 0.0, 0.9, 0.12) },
    audio: { enabled: !!a.enabled, strength: Math.round(clamp(a.strength, 1, 5, 3)) }
  }
  delete p.captions
  return saveProject(p)
}

export async function deleteProject(id) {
  await getProject(id)
  await fsp.rm(projectDir(id), { recursive: true, force: true })
}

export function versionPath(p, n) {
  const v = p.versions.find((x) => x.n === +n) || p.versions[p.versions.length - 1]
  if (!v) throw httpError(404, 'project has no versions')
  return { v, file: path.join(projectDir(p.id), 'versions', v.file) }
}

// ===== Feedback =========================================================

export async function listFeedback(id) {
  const dir = path.join(projectDir(id), 'feedback')
  const fids = await fsp.readdir(dir).catch(() => [])
  const out = []
  for (const fid of fids) {
    const f = await readJson(path.join(dir, fid, 'feedback.json')).catch(() => null)
    if (f) out.push(f)
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export async function getFeedback(id, fid) {
  const f = await readJson(path.join(feedbackDir(id, fid), 'feedback.json')).catch(() => null)
  if (!f) throw httpError(404, `no feedback ${fid}`)
  return f
}

export async function saveFeedback(id, f) {
  await fsp.mkdir(feedbackDir(id, f.id), { recursive: true })
  f.updatedAt = new Date().toISOString()
  await writeJson(path.join(feedbackDir(id, f.id), 'feedback.json'), f)
  return f
}

export async function updateFeedback(id, fid, patch) {
  const f = await getFeedback(id, fid)
  for (const k of ['done', 'doneIn', 'reply', 'status', 'transcript', 'moments', 'error', 'text', 'sent', 'sentAt']) {
    if (k in patch) f[k] = patch[k]
  }
  return saveFeedback(id, f)
}

/** Hands every open, transcribed feedback not sent yet to the agent. */
export async function sendFeedback(id) {
  const sent = []
  for (const f of await listFeedback(id)) {
    if (f.done || f.sent || f.status !== 'ready') continue
    await updateFeedback(id, f.id, { sent: true, sentAt: new Date().toISOString() })
    sent.push(f.id)
  }
  return sent
}

export async function deleteFeedback(id, fid) {
  await getFeedback(id, fid)
  await fsp.rm(feedbackDir(id, fid), { recursive: true, force: true })
}
