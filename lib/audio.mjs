// Audio levelling: evens out loud and soft parts and brings the whole video to
// the loudness TikTok, Reels and YouTube play at. A version's levelled sound is
// made once (two-pass loudnorm, the same result every time) and cached; the
// page plays that file and Export uses that same file, so they sound identical.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { FFMPEG } from './tools.mjs'
import * as store from './store.mjs'

const run = promisify(execFile)

export const TARGET = { I: -14, TP: -1.5, LRA: 7 } // LUFS, dBTP, LU
// Strength 1..5: how much the compressor evens soft words against loud ones
// (threshold in dB, ratio). The loudness target stays -14 LUFS at every strength.
const STRENGTH = { 1: [-18, 1.5], 2: [-21, 2], 3: [-24, 3], 4: [-27, 4.5], 5: [-30, 6] }
const pre = (s) => {
  const [db, ratio] = STRENGTH[s] || STRENGTH[3]
  return `highpass=f=70,acompressor=threshold=${Math.pow(10, db / 20).toFixed(4)}:ratio=${ratio}:attack=10:release=200:makeup=1`
}

async function ffmpegStderr(args) {
  try {
    const { stderr } = await run(FFMPEG, args, { maxBuffer: 32 * 1024 * 1024 })
    return stderr
  } catch (err) {
    throw new Error(`ffmpeg: ${String(err.stderr || err.message).split('\n').slice(-3).join(' ')}`)
  }
}

const jobs = new Map() // `${project}:${version}` -> Promise of the file

/**
 * The levelled sound of version n as an AAC file, made on the first ask.
 * Returns { version, file, url } or { version, working: true } while it is made.
 */
export async function levelledAudio(projectId, n, strength = 3) {
  const s = STRENGTH[+strength] ? +strength : 3
  const p = await store.getProject(projectId)
  const { v, file } = store.versionPath(p, n)
  const name = `${path.parse(v.file).name}.levelled-${s}.m4a`
  const dest = path.join(store.projectDir(p.id), 'versions', name)
  const done = { version: v.n, strength: s, file: dest, url: `/media/${p.id}/versions/${name}` }
  if (fs.existsSync(dest)) return done
  const key = `${p.id}:${v.n}:${s}`
  if (!jobs.has(key)) {
    const job = (async () => {
      // pass 1: measure what loudnorm has to do
      const stderr = await ffmpegStderr(['-hide_banner', '-nostats', '-i', file, '-vn', '-af', `${pre(s)},loudnorm=I=${TARGET.I}:TP=${TARGET.TP}:LRA=${TARGET.LRA}:print_format=json`, '-f', 'null', '-'])
      const m = JSON.parse(stderr.slice(stderr.lastIndexOf('{'), stderr.lastIndexOf('}') + 1))
      // pass 2: apply it with the measured values (linear: no pumping)
      const af = `${pre(s)},loudnorm=I=${TARGET.I}:TP=${TARGET.TP}:LRA=${TARGET.LRA}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`
      const part = dest.replace(/\.m4a$/, '.part.m4a')
      await run(FFMPEG, ['-y', '-loglevel', 'error', '-i', file, '-vn', '-af', af, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', part])
      await fsp.rename(part, dest)
    })().finally(() => jobs.delete(key))
    job.catch(() => {})
    jobs.set(key, job)
  }
  return { version: v.n, strength: s, working: true }
}

/** Waits for the levelled sound of version n (Export). */
export async function levelledAudioFile(projectId, n, strength = 3) {
  for (;;) {
    const got = await levelledAudio(projectId, n, strength)
    if (got.file) return got.file
    const job = jobs.get(`${projectId}:${got.version}:${got.strength}`)
    if (job) await job
  }
}
