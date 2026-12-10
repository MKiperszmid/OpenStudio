// Export: a version with the overlays that are on (title, captions) burned in
// and the audio levelled when that is on,
// written to the project's exports/ folder. Overlays never touch a version.
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { FFMPEG } from './tools.mjs'
import * as store from './store.mjs'
import { versionWords, chunkWords } from './captions.mjs'
import { openPage } from './chrome.mjs'
import { levelledAudioFile } from './audio.mjs'

const run = promisify(execFile)
const states = new Map() // project -> { status, message, file, url }
export const exportState = (projectId) => states.get(projectId) || null

const safeName = (s) => String(s).replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'video'

export async function exportVersion(projectId, n, baseUrl) {
  if (states.get(projectId)?.status === 'working') throw store.httpError(409, 'an export is already running')
  const p = await store.getProject(projectId)
  const { v, file } = store.versionPath(p, n)
  states.set(projectId, { status: 'working', message: 'Preparing…', version: v.n })
  ;(async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'openstudio-export-'))
    try {
      const o = store.overlaysOf(p)
      const inputs = ['-i', file]
      const steps = []
      let last = '0:v'
      let nInputs = 1
      // Title and captions are pictures taken of the same page code the editor
      // uses (render-overlay.html), so the export looks exactly like the preview.
      const page = (data) => `${baseUrl}/render-overlay.html#${encodeURIComponent(JSON.stringify({ width: v.width, height: v.height, ...data }))}`
      if (o.title.enabled && o.title.text.trim()) {
        states.set(projectId, { status: 'working', message: 'Drawing the title…', version: v.n })
        const png = path.join(tmp, 'title.png')
        const tab = await openPage(page({ title: o.title }), v.width, v.height)
        try { await fsp.writeFile(png, await tab.png()) } finally { await tab.close() }
        const k = nInputs++
        inputs.push('-i', png)
        const when = o.title.duration > 0 ? `:enable='lte(t,${o.title.duration})'` : ''
        steps.push(`[${last}][${k}:v]overlay=0:0${when}[t]`)
        last = 't'
      }
      if (o.captions.enabled) {
        states.set(projectId, { status: 'working', message: 'Transcribing for captions…', version: v.n })
        let got = await versionWords(projectId, v.n)
        while (got.status === 'transcribing') {
          await new Promise((r) => setTimeout(r, 1000))
          got = await versionWords(projectId, v.n)
        }
        if (got.status === 'error') throw new Error(`Caption transcription failed: ${got.error}`)
        const chunks = chunkWords(got.words, o.captions.per)
        const tab = await openPage(page({ captions: { x: o.captions.x, y: o.captions.y } }), v.width, v.height)
        const list = []
        try {
          await tab.evaluate('showCaption("")')
          await fsp.writeFile(path.join(tmp, 'blank.png'), await tab.png())
          let at = 0
          for (const [i, c] of chunks.entries()) {
            states.set(projectId, { status: 'working', message: `Drawing captions ${i + 1}/${chunks.length}…`, version: v.n })
            const start = Math.max(c.start, at)
            if (c.end - start < 0.02) continue
            if (start - at > 0.001) list.push(['blank.png', start - at])
            const f = `cap${i}.png`
            await tab.evaluate(`showCaption(${JSON.stringify(c.words.map((w) => w.w).join(' '))})`)
            await fsp.writeFile(path.join(tmp, f), await tab.png())
            list.push([f, c.end - start])
            at = c.end
          }
          list.push(['blank.png', Math.max(0.1, v.duration - at + 1)])
        } finally {
          await tab.close()
        }
        // one still per caption, each held for its time: a transparent track over the video
        const concat = list.map(([f, d]) => `file '${path.join(tmp, f)}'\nduration ${d.toFixed(3)}`).join('\n') + `\nfile '${path.join(tmp, 'blank.png')}'\n`
        await fsp.writeFile(path.join(tmp, 'captions.txt'), concat)
        const k = nInputs++
        inputs.push('-f', 'concat', '-safe', '0', '-i', path.join(tmp, 'captions.txt'))
        steps.push(`[${k}:v]format=rgba,setpts=PTS-STARTPTS[capv];[${last}][capv]overlay=0:0:eof_action=pass[c]`)
        last = 'c'
      }
      const dir = path.join(store.projectDir(p.id), 'exports')
      await fsp.mkdir(dir, { recursive: true })
      const name = `${safeName(p.name)} v${v.n}.mp4`
      const out = path.join(dir, name)
      // the sound: levelled when that is on (two passes: measure, then apply)
      let audio = ['-map', '0:a?', '-c:a', 'copy']
      if (o.audio.enabled) {
        // the same levelled file the page plays
        states.set(projectId, { status: 'working', message: 'Levelling the audio…', version: v.n })
        const k = nInputs++
        inputs.push('-i', await levelledAudioFile(projectId, v.n, o.audio.strength))
        audio = ['-map', `${k}:a`, '-c:a', 'copy']
      }
      states.set(projectId, { status: 'working', message: 'Rendering…', version: v.n })
      if (steps.length) {
        await run(FFMPEG, ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', steps.join(';'), '-map', `[${last}]`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', ...audio, '-movflags', '+faststart', out], { maxBuffer: 16 * 1024 * 1024 })
      } else if (o.audio.enabled) {
        await run(FFMPEG, ['-y', '-loglevel', 'error', ...inputs, '-map', '0:v', '-c:v', 'copy', ...audio, '-shortest', '-movflags', '+faststart', out], { maxBuffer: 16 * 1024 * 1024 })
      } else {
        await fsp.copyFile(file, out)
      }
      states.set(projectId, { status: 'done', message: `Exported ${name}`, version: v.n, file: out, url: `/media/${p.id}/exports/${encodeURIComponent(name)}`, name })
    } catch (err) {
      states.set(projectId, { status: 'error', message: String(err.message || err), version: v.n })
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true })
    }
  })()
}
