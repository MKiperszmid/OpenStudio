// Captions: a version's words (whisper.cpp, cached), grouped a few at a time,
// corrected by hand; drawn live on the page and by the export.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { FFMPEG } from './tools.mjs'
import { transcribe } from './feedback.mjs'
import * as store from './store.mjs'

const run = promisify(execFile)

// ===== Words of a version ===================================================

const jobs = new Map() // `${project}:${version}` -> running or failed job

const wordsFile = (p, v) => path.join(store.projectDir(p.id), 'versions', `${path.parse(v.file).name}.words.json`)

async function writeWords(cache, words) {
  const tmp = `${cache}.${store.newId(6)}.tmp`
  try {
    await fsp.writeFile(tmp, JSON.stringify(words))
    await fsp.rename(tmp, cache)
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

async function readWords(cache) {
  if (!fs.existsSync(cache)) return null
  try {
    const words = JSON.parse(await fsp.readFile(cache, 'utf8'))
    if (Array.isArray(words)) return words
  } catch {}
  await fsp.rm(cache, { force: true }).catch(() => {})
  return null
}

function transcriptionError(err) {
  if (!err.cmd) return String(err.message || err).split('\n', 1)[0]
  const tool = err.cmd.startsWith(FFMPEG + ' ') ? 'FFmpeg' : 'Whisper'
  if (err.code === 'ENOENT') return `${tool} could not be started. Run ./install.sh to install the required tools.`
  if (err.signal) return `${tool} stopped (${err.signal}).`
  return `${tool} exited with code ${err.code}.`
}

/** Start on the first ask and keep a failure until explicitly retried. */
export async function versionWords(projectId, n, { retry = false } = {}) {
  const p = await store.getProject(projectId)
  const { v, file } = store.versionPath(p, n)
  const key = `${p.id}:${v.n}`
  const existing = jobs.get(key)
  if (existing?.status === 'transcribing' || (existing?.status === 'error' && !retry)) return existing

  const cache = wordsFile(p, v)
  if (!existing) {
    const cached = await readWords(cache)
    if (cached) return { version: v.n, status: 'ready', words: cached }
    const current = jobs.get(key)
    if (current?.status === 'transcribing' || (current?.status === 'error' && !retry)) return current
  }

  const pending = { version: v.n, status: 'transcribing' }
  jobs.set(key, pending)
  ;(async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'openstudio-words-'))
    try {
      const audio = path.join(tmp, 'audio.wav')
      await run(FFMPEG, ['-y', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '16000', audio])
      // the user's corrections on earlier versions are carried over
      const fixes = (await store.getProject(p.id)).captionFixes || []
      const words = applyFixes(await transcribe(audio), fixes)
      await writeWords(cache, words)
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {})
    }
  })().then(
    () => { if (jobs.get(key) === pending) jobs.delete(key) },
    (err) => {
      console.warn(`Caption transcription failed (${key}): ${transcriptionError(err)}`)
      if (jobs.get(key) === pending) {
        jobs.set(key, { version: v.n, status: 'error', error: `Couldn't generate captions for version ${v.n}.` })
      }
    }
  )
  return pending
}

/**
 * A corrected caption: the words said in [start, end) become `text`. Same
 * number of words: each keeps its time; otherwise the new words share the span.
 */
export async function editWords(projectId, n, start, end, text) {
  const p = await store.getProject(projectId)
  const { v } = store.versionPath(p, n)
  const cache = wordsFile(p, v)
  const words = await readWords(cache)
  if (!words) throw store.httpError(409, 'this version has no words yet')
  const idx = words.map((w, i) => (w.start >= start - 0.001 && w.start < end - 0.001 ? i : -1)).filter((i) => i >= 0)
  if (!idx.length) throw store.httpError(404, 'no words there')
  const from = idx.map((i) => words[i].w)
  const fix = { from, to: text, before: words[idx[0] - 1]?.w || '', after: words[idx[idx.length - 1] + 1]?.w || '' }
  replaceSpan(words, idx[0], idx.length, text)
  await writeWords(cache, words)
  // remembered so the next versions, transcribed from scratch, get it too
  if (from.join(' ') !== toWords(text).join(' ')) await store.addCaptionFix(p.id, fix)
}

/** words[at .. at+count) become `text`: same number of words keep their times, else they share the span. */
function replaceSpan(words, at, count, text) {
  const old = words.slice(at, at + count)
  const next = toWords(text)
  let repl
  if (next.length === old.length) repl = old.map((w, k) => ({ ...w, w: next[k] }))
  else {
    const a = old[0].start
    const b = old[old.length - 1].end
    const step = (b - a) / Math.max(1, next.length)
    repl = next.map((w, k) => ({ w, start: a + k * step, end: a + (k + 1) * step }))
  }
  words.splice(at, count, ...repl)
}

const toWords = (text) => String(text || '').trim().split(/\s+/).filter(Boolean)

// "Cody." and "cody" are the same word when looking for a corrected one
const norm = (w) => String(w || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '')

/**
 * Applies the user's corrections (in the order they were made) to a fresh
 * transcript. A correction goes where the same words were said next to the
 * most matching neighbours (before, after); with none matching, only when
 * those words appear once. Words already as corrected are left alone.
 */
export function applyFixes(words, fixes) {
  for (const fix of fixes) {
    const from = (fix.from || []).map(norm)
    const n = from.length
    if (!n || from.every((w) => !w)) continue
    const at = []
    for (let i = 0; i + n <= words.length; i++) {
      let ok = true
      for (let k = 0; k < n && ok; k++) ok = norm(words[i + k].w) === from[k]
      if (ok) at.push(i)
    }
    // how many neighbours match where the correction was made: only the best places get it
    const score = (i) => (fix.before && norm(words[i - 1]?.w) === norm(fix.before) ? 1 : 0) + (fix.after && norm(words[i + n]?.w) === norm(fix.after) ? 1 : 0)
    const best = Math.max(0, ...at.map(score))
    const near = best ? at.filter((i) => score(i) === best) : []
    const pick = (near.length ? near : at.length === 1 ? at : []).filter((i, j, a) => j === 0 || i >= a[j - 1] + n)
    for (let j = pick.length - 1; j >= 0; j--) {
      const i = pick[j]
      if (words.slice(i, i + n).map((w) => w.w).join(' ') === toWords(fix.to).join(' ')) continue
      replaceSpan(words, i, n, fix.to)
    }
  }
  return words
}

// ===== Grouping =============================================================

/** Words shown together: `per` at a time, never across the end of a sentence or a long pause. */
export function chunkWords(words, per = 2) {
  per = Math.max(1, Math.min(8, Math.round(+per) || 2))
  const clean = (w) => w.trim() // shown as said, punctuation and all
  const chunks = []
  let cur = null
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const text = clean(w.w)
    if (!text) continue
    const prev = words[i - 1]
    const pause = prev && w.start - prev.end > 0.45
    if (!cur || cur.words.length >= per || pause || /[.?!…]$/.test(prev?.w || '')) {
      if (cur) chunks.push(cur)
      cur = { words: [] }
    }
    cur.words.push({ w: text, start: w.start, end: w.end })
  }
  if (cur) chunks.push(cur)
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]
    const next = chunks[i + 1]
    c.start = c.words[0].start
    const last = c.words[c.words.length - 1].end
    // once captions start, the screen is never left empty: each one stays until the next
    c.end = next ? next.words[0].start : last + 0.5
    c.words.forEach((w, j) => (w.until = j + 1 < c.words.length ? c.words[j + 1].start : c.end))
  }
  return chunks
}
