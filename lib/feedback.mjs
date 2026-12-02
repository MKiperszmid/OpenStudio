// Turning a recorded feedback (voice + what happened on the player) into
// moments: "at 0:30 of the video you said X, and drew this".
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { FFMPEG, WHISPER, whisperModel } from './tools.mjs'
import { feedbackDir, getFeedback, saveFeedback } from './store.mjs'

const run = promisify(execFile)

// ===== Transcription (whisper.cpp, on this computer) ====================

/**
 * Words with their times in the recording, in seconds.
 *
 * Long silences are taken out before whisper hears the audio, keeping a map:
 * across a silence whisper merges a repeated take into one ("Artificial intelligence"
 * said twice came out once) and invents or misplaces words. The speech parts
 * are joined with a short pause, transcribed once, and every word is put back
 * at its real time through the map.
 */
export async function transcribe(audioFile, language = 'auto') {
  const model = whisperModel()
  if (!model) throw new Error('No multilingual whisper model found (ggml-small.bin). Run ./install.sh, or set OPENSTUDIO_WHISPER_MODEL.')
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'openstudio-whisper-'))
  try {
    const wav = path.join(dir, 'audio16k.wav')
    await run(FFMPEG, ['-y', '-loglevel', 'error', '-i', audioFile, '-vn', '-ac', '1', '-ar', '16000', wav])
    const parts = await speechParts(wav)
    let heard = wav
    let map = null
    if (parts.length) {
      // the speech parts, back to back with GAP seconds of silence between them
      const GAP = 0.3
      map = []
      let at = 0
      const chains = parts.map(([a, b], i) => {
        map.push({ from: at, to: at + (b - a), real: a })
        at += b - a + GAP
        return `[0:a]atrim=${a.toFixed(3)}:${b.toFixed(3)},asetpts=PTS-STARTPTS,apad=pad_dur=${GAP}[p${i}]`
      })
      const filter = chains.join(';') + ';' + parts.map((_, i) => `[p${i}]`).join('') + `concat=n=${parts.length}:v=0:a=1[out]`
      const script = path.join(dir, 'speech.filter')
      await fsp.writeFile(script, filter)
      heard = path.join(dir, 'speech.wav')
      await run(FFMPEG, ['-y', '-loglevel', 'error', '-i', wav, '-filter_complex_script', script, '-map', '[out]', '-ac', '1', '-ar', '16000', heard]).catch(async () => {
        // newer ffmpeg reads a filter file with -/filter_complex
        await run(FFMPEG, ['-y', '-loglevel', 'error', '-i', wav, '-/filter_complex', script, '-map', '[out]', '-ac', '1', '-ar', '16000', heard])
      })
    }
    const outBase = path.join(dir, 'whisper')
    const args = ['-m', model, '-l', language, '-ojf', '-of', outBase, '-f', heard]
    const preset = dtwPreset(model)
    if (preset) args.push('-dtw', preset, '-nfa') // word times aligned to the audio (needs flash attention off)
    await run(WHISPER, args, { maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000 })
    const j = JSON.parse(await fsp.readFile(outBase + '.json', 'utf8'))
    const words = tokensToWords(j.transcription || [], await voiceMap(heard))
    if (!map) return words
    // back to real time: each word belongs to the speech part it falls in
    const real = (t) => {
      let k = map.findIndex((m) => t < m.to + 0.15)
      if (k < 0) k = map.length - 1
      const m = map[k]
      return m.real + Math.min(Math.max(0, t - m.from), m.to - m.from)
    }
    return words.map((w) => ({ ...(process.env.OS_DEBUG ? { off: w.off, aligned: w.aligned } : {}), w: w.w, start: +real(w.start).toFixed(3), end: +Math.max(real(w.start) + 0.05, real(w.end)).toFixed(3) }))
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

/**
 * Where someone speaks: the audio minus silences of 0.6 s or more (below
 * -40 dB), each part padded by 0.2 s. Empty when there is nothing to take out.
 */
async function speechParts(wav) {
  const { stderr } = await run(FFMPEG, ['-hide_banner', '-nostats', '-i', wav, '-af', 'silencedetect=noise=-40dB:d=0.6', '-f', 'null', '-'], { maxBuffer: 32 * 1024 * 1024 })
  const dur = +(/Duration: (\d+):(\d+):([\d.]+)/.exec(stderr) || []).slice(1).reduce((s, x, i) => s + x * [3600, 60, 1][i], 0) || 0
  const sil = []
  for (const m of stderr.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    if (m[1] === 'start') sil.push([+m[2], dur])
    else if (sil.length) sil[sil.length - 1][1] = +m[2]
  }
  if (!sil.length || !dur) return []
  const PAD = 0.2
  const parts = []
  let at = 0
  for (const [a, b] of sil) {
    if (a - at > 0.05) parts.push([Math.max(0, at - PAD), Math.min(dur, a + PAD)])
    at = b
  }
  if (dur - at > 0.05) parts.push([Math.max(0, at - PAD), dur])
  // padded parts that touch become one
  const merged = []
  for (const p of parts) {
    const last = merged[merged.length - 1]
    if (last && p[0] <= last[1]) last[1] = Math.max(last[1], p[1])
    else merged.push([...p])
  }
  const removed = dur - merged.reduce((s, [a, b]) => s + b - a, 0)
  return removed > 1 ? merged : []
}

/** voiceAt(t): is someone speaking around second t of this audio (level above -40 dB, 50 ms steps). */
async function voiceMap(wav) {
  const { stderr } = await run(FFMPEG, ['-hide_banner', '-nostats', '-i', wav, '-af', 'aresample=16000,asetnsamples=800,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level', '-f', 'null', '-'], { maxBuffer: 64 * 1024 * 1024 })
  const lv = [...stderr.matchAll(/RMS_level=(-?[\d.]+|-inf)/g)].map((m) => (m[1] === '-inf' ? -99 : +m[1]))
  const on = (i) => (lv[i] ?? -99) > -40
  // a word starts at most a step before its sound, so look just after t too
  return (t) => { const i = Math.floor(t / 0.05); return on(i) || on(i + 1) || on(i + 2) }
}

/** whisper.cpp's DTW preset for a model file (ggml-small.bin -> small), or null. */
function dtwPreset(model) {
  const m = /ggml-(tiny|base|small|medium|large-v[123](?:-turbo)?)(\.en)?\.bin$/.exec(path.basename(model))
  return m ? m[1].replace(/-/g, '.') + (m[2] || '') : null
}

/**
 * Tokens to words. Each word has two candidate start times: whisper's own
 * (exact when right, but it drifts by seconds around silences and false starts)
 * and DTW's (aligned to the audio, but it can land late after a short pause).
 * Where they agree, whisper's is kept; where they do not, the earlier one that
 * falls on voice wins (voiceAt: is there speech at this second of the heard audio).
 */
function tokensToWords(segments, voiceAt = () => true) {
  const words = []
  for (const seg of segments) {
    for (const tok of seg.tokens || []) {
      const text = tok.text || ''
      if (/^\[_|^\[/.test(text.trim()) || !text.trim()) continue
      const off = (tok.offsets?.from ?? 0) / 1000
      const offEnd = (tok.offsets?.to ?? 0) / 1000
      const dtw = typeof tok.t_dtw === 'number' && tok.t_dtw >= 0 ? tok.t_dtw / 100 : null
      // A token that starts with a space starts a new word; others continue it.
      if (/^\s/.test(text) || !words.length) {
        const aligned = dtw === null ? off : Math.max(0, dtw - 0.12)
        // both errors seen are lateness: whisper's time drifting later, or DTW landing
        // after a short pause. So when they differ, the earlier one wins if it falls on voice.
        const early = Math.min(off, aligned)
        const late = Math.max(off, aligned)
        const start = Math.abs(off - aligned) < 0.15 ? off : voiceAt(early) ? early : voiceAt(late) ? late : off
        words.push({ w: text.trim(), start, len: Math.max(0.08, offEnd - off), off, aligned })
      } else {
        const last = words[words.length - 1]
        last.w += text
        last.len += Math.max(0, offEnd - off)
      }
    }
  }
  // keep the order, and end each word by the next one (or by its own length)
  const out = words.filter((w) => w.w)
  for (let i = 0; i < out.length; i++) {
    if (i && out[i].start < out[i - 1].start) out[i].start = out[i - 1].start + 0.01
  }
  return out.map((w, i) => {
    const next = out[i + 1]
    // whisper stretches the last word of a phrase into the silence after it: a word lasts 0.7 s at most
    const end = Math.min(w.start + Math.min(0.7, w.len), next ? next.start : Infinity)
    return { w: w.w, start: +w.start.toFixed(3), end: +Math.max(w.start + 0.05, end).toFixed(3), ...(process.env.OS_DEBUG ? { off: w.off, aligned: w.aligned } : {}) }
  })
}

// ===== Where the video was at each moment of the recording =============

/** Video time at recording time `rt`, from the player events. */
export function videoTimeAt(events, rt) {
  let s = null
  for (const e of events) {
    if (e.type !== 'state') continue
    if (e.rt <= rt) s = e
    else break
  }
  if (!s) s = events.find((e) => e.type === 'state') || { rt: 0, vt: 0, playing: false, rate: 1 }
  return s.vt + (s.playing ? Math.max(0, rt - s.rt) * (s.rate || 1) : 0)
}

/**
 * The jumps the user made. Dragging the timeline fires dozens of seeks a
 * second: seeks closer than 0.6 s apart are one jump, landing where the
 * last one did. A jump that ends within a second of where it started is
 * fine-tuning, not a new point of the video.
 */
export function jumpsOf(events) {
  const seeks = events.filter((e) => e.type === 'seek')
  const jumps = []
  let cur = null
  for (const s of seeks) {
    if (cur && s.rt - cur.end < 0.6) {
      cur.end = s.rt
      continue
    }
    if (cur) jumps.push(cur)
    cur = { start: s.rt, end: s.rt }
  }
  if (cur) jumps.push(cur)
  return jumps
    .map((j) => ({ ...j, from: videoTimeAt(events, j.start - 0.001), to: videoTimeAt(events, j.end + 0.3) }))
    .filter((j) => Math.abs(j.to - j.from) >= 1)
}

/**
 * Words → moments. A new moment starts when the user jumps to another
 * point of the video (the words said while dragging go with where they
 * land), after a long silence, or after a sentence once the video has moved
 * on. Moments of one or two words join the next one. Drawings go to the
 * moment they were made in.
 */
export function buildMoments(words, events, snapshots) {
  const jumps = jumpsOf(events)
  const moments = []
  let cur = null
  let j = 0 // the next jump not yet used
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const prev = words[i - 1]
    // a jump that began before the middle of this word
    let jump = null
    while (j < jumps.length && jumps[j].start < (w.start + w.end) / 2) jump = jumps[j++]
    const split =
      !cur ||
      jump ||
      (prev && w.start - prev.end > 1.2) ||
      (prev && /[.?!]$/.test(prev.w) && cur.words.length >= 6 && Math.abs(videoTimeAt(events, w.start) - cur.videoTime) > 1.5)
    if (split) {
      if (cur) moments.push(cur)
      // after a jump: the point it landed on (the player reports it a moment later)
      cur = { recStart: w.start, recEnd: w.end, videoTime: jump ? jump.to : videoTimeAt(events, w.start), words: [] }
    }
    cur.words.push(w)
    cur.recEnd = w.end
  }
  if (cur) moments.push(cur)

  // One or two loose words are not a moment: they join the next (or last) one.
  for (let i = 0; i < moments.length; i++) {
    const m = moments[i]
    if (m.words.length > 2 || moments.length === 1) continue
    const next = moments[i + 1]
    const prev = moments[i - 1]
    if (next) {
      next.words = [...m.words, ...next.words]
      next.recStart = m.recStart
    } else if (prev) {
      prev.words.push(...m.words)
      prev.recEnd = m.recEnd
    } else continue
    moments.splice(i, 1)
    i--
  }

  for (const m of moments) {
    const settled = jumps.find((jp) => jp.end > m.recStart && jp.end < m.recEnd)
    m.videoEnd = settled ? m.videoTime : videoTimeAt(events, m.recEnd)
    m.text = m.words.map((w) => w.w).join(' ')
    m.snapshots = []
    delete m.words
  }

  // Drawings: to the moment whose recording span holds them (or the nearest).
  for (const s of snapshots) {
    let best = null
    let bestD = Infinity
    for (const m of moments) {
      const d = s.rt < m.recStart ? m.recStart - s.rt : s.rt > m.recEnd ? s.rt - m.recEnd : 0
      // a drawing belongs to the same point of the video
      const sameSpot = Math.abs((s.videoTime ?? 0) - m.videoTime) < 1.5 ? 0 : 3
      if (d + sameSpot < bestD) {
        bestD = d + sameSpot
        best = m
      }
    }
    if (best && bestD < 6) best.snapshots.push(s.file)
    else moments.push({ recStart: s.rt, recEnd: s.rt, videoTime: s.videoTime ?? 0, videoEnd: s.videoTime ?? 0, text: '', snapshots: [s.file] })
  }
  moments.sort((a, b) => a.recStart - b.recStart)
  return moments.map((m) => ({
    videoTime: round(m.videoTime),
    videoEnd: round(Math.max(m.videoEnd, m.videoTime)),
    recStart: round(m.recStart),
    recEnd: round(m.recEnd),
    text: m.text,
    snapshots: m.snapshots
  }))
}

const round = (x) => Math.round(x * 100) / 100

// ===== The queue: one transcription at a time ===========================

const queue = []
let busy = false

export function enqueueTranscription(projectId, fid) {
  queue.push({ projectId, fid })
  pump()
}

async function pump() {
  if (busy) return
  const job = queue.shift()
  if (!job) return
  busy = true
  const { projectId, fid } = job
  try {
    const f = await getFeedback(projectId, fid)
    f.status = 'transcribing'
    await saveFeedback(projectId, f)
    const dir = feedbackDir(projectId, fid)
    const words = await transcribe(path.join(dir, f.audio), f.language || 'auto')
    const events = JSON.parse(await fsp.readFile(path.join(dir, 'events.json'), 'utf8'))
    f.transcript = words.map((w) => w.w).join(' ')
    f.words = words
    f.moments = buildMoments(words, events, f.snapshots || [])
    f.status = 'ready'
    await saveFeedback(projectId, f)
  } catch (err) {
    const f = await getFeedback(projectId, fid).catch(() => null)
    if (f) {
      f.status = 'error'
      f.error = String(err.message || err)
      await saveFeedback(projectId, f)
    }
  } finally {
    busy = false
    pump()
  }
}
