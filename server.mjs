// OpenStudio: a local video review app where Claude applies your feedback.
// node server.mjs  ->  http://127.0.0.1:4848  (MCP for Claude at /mcp)
import http from 'node:http'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import * as store from './lib/store.mjs'
import { enqueueTranscription } from './lib/feedback.mjs'
import { handleMcp, agentState, notifyFeedback } from './lib/mcp.mjs'
import { versionWords, chunkWords, editWords } from './lib/captions.mjs'
import { exportVersion, exportState } from './lib/export.mjs'
import { levelledAudio } from './lib/audio.mjs'

// Spoken language of voice feedback for whisper: auto-detect unless set (e.g. OPENSTUDIO_LANGUAGE=es).
const DEFAULT_LANGUAGE = process.env.OPENSTUDIO_LANGUAGE || 'auto'

let port = process.env.PORT !== undefined && process.env.PORT !== '' ? +process.env.PORT : 4848
const HOST = '127.0.0.1'
const PUBLIC = path.join(store.ROOT, 'public')
const ORIGINS = new Set([`http://${HOST}:${port}`, `http://localhost:${port}`])

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.json': 'application/json',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg'
}

function send(res, status, body, type = 'application/json') {
  const data = type === 'application/json' ? JSON.stringify(body) : body
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  res.end(data)
}

async function readBody(req, limit = 300 * 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > limit) throw store.httpError(413, 'too large')
    chunks.push(c)
  }
  return Buffer.concat(chunks)
}

/** Streams a request body straight to a file (big videos). */
function bodyToFile(req, file) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file)
    req.pipe(out)
    out.on('finish', resolve)
    out.on('error', reject)
    req.on('error', reject)
  })
}

async function serveFile(req, res, file) {
  const st = await fsp.stat(file).catch(() => null)
  if (!st || !st.isFile()) return send(res, 404, { error: 'not found' })
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'
  const range = req.headers.range
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range)
    let start = m && m[1] ? +m[1] : 0
    let end = m && m[2] ? +m[2] : st.size - 1
    if (!m[1] && m[2]) { start = st.size - +m[2]; end = st.size - 1 }
    end = Math.min(end, st.size - 1)
    if (start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` })
      return res.end()
    }
    res.writeHead(206, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes' })
    fs.createReadStream(file, { start, end }).pipe(res)
  } else {
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': type.startsWith('text/') ? 'no-store' : 'private, max-age=60' })
    fs.createReadStream(file).pipe(res)
  }
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean) // api, projects, :id, ...
  const [, kind, id, sub, subId] = parts
  const m = req.method

  if (kind === 'status' && m === 'GET') {
    const { whisperModel, WHISPER, FFMPEG } = await import('./lib/tools.mjs')
    return send(res, 200, { whisperModel: whisperModel(), whisper: WHISPER, ffmpeg: FFMPEG })
  }
  if (kind === 'agent' && m === 'GET') {
    const now = Date.now()
    const waiting = agentState.waiting > 0 || now - agentState.lastWait < 8000
    const watching = now - agentState.lastWatcher < 8000
    const mode = waiting ? 'waiting' : watching ? 'watching' : 'idle'
    return send(res, 200, { listening: waiting || watching, waiting, watching, mode })
  }
  if (kind === 'inbox' && m === 'GET') {
    // what a watcher (scripts/watch.mjs) polls: sent feedback not done yet
    agentState.lastWatcher = Date.now()
    const items = []
    for (const p of await store.listProjects()) {
      for (const f of await store.listFeedback(p.id)) {
        if (f.sent && !f.done && f.status === 'ready') items.push({ project: p.id, name: p.name, id: f.id, version: f.version, sentAt: f.sentAt })
      }
    }
    return send(res, 200, items)
  }
  if (kind !== 'projects') return send(res, 404, { error: 'not found' })

  if (!id) {
    if (m === 'GET') return send(res, 200, await store.listProjects())
    if (m === 'POST') {
      // body: the video itself; ?name=&filename=
      const name = url.searchParams.get('name') || ''
      const filename = url.searchParams.get('filename') || 'video.mp4'
      const p = await store.createProject(name || filename.replace(/\.[^.]+$/, ''))
      const tmp = path.join(store.projectDir(p.id), 'upload.tmp')
      await bodyToFile(req, tmp)
      await store.addVersion(p.id, tmp, { origName: filename, notes: 'Original' })
      versionWords(p.id, 1).catch(() => {}) // transcribed once, in the background, for captions and for Claude
      return send(res, 201, await store.getProject(p.id))
    }
  }

  if (!sub) {
    if (m === 'GET') {
      const p = await store.getProject(id)
      return send(res, 200, { ...p, overlays: store.overlaysOf(p), feedback: await store.listFeedback(id), export: exportState(id) })
    }
    if (m === 'PATCH') {
      const body = JSON.parse((await readBody(req)).toString() || '{}')
      if (body.overlays) await store.setOverlays(id, body.overlays)
      return send(res, 200, body.name !== undefined ? await store.renameProject(id, body.name) : await store.getProject(id))
    }
    if (m === 'DELETE') {
      await store.deleteProject(id)
      return send(res, 200, { ok: true })
    }
  }

  if (sub === 'versions' && m === 'POST') {
    const filename = url.searchParams.get('filename') || 'video.mp4'
    const tmp = path.join(store.projectDir(id), `upload-${Date.now()}.tmp`)
    await store.getProject(id)
    await bodyToFile(req, tmp)
    const v = await store.addVersion(id, tmp, { origName: filename, notes: url.searchParams.get('notes') || '' })
    versionWords(id, v.n).catch(() => {})
    return send(res, 201, v)
  }

  // the levelled sound of a version: made on the first ask, then the page plays it
  if (sub === 'audio' && m === 'GET') return send(res, 200, await levelledAudio(id, url.searchParams.get('version'), url.searchParams.get('strength')))
  if (sub === 'captions' && ((!subId && m === 'GET') || (subId === 'retry' && m === 'POST'))) {
    // the words of a version grouped for the live preview (transcribed on the first ask)
    const { words, ...got } = await versionWords(id, url.searchParams.get('version'), { retry: m === 'POST' })
    const per = +url.searchParams.get('per') || 2
    return send(res, 200, { ...got, chunks: words ? chunkWords(words, per) : [] })
  }
  if (sub === 'captions' && subId === 'text' && m === 'PUT') {
    // a corrected caption: { version, start, end, text }
    const body = JSON.parse((await readBody(req)).toString() || '{}')
    await editWords(id, body.version, +body.start, +body.end, String(body.text || ''))
    return send(res, 200, { ok: true })
  }
  if (sub === 'export' && m === 'POST') {
    const body = JSON.parse((await readBody(req)).toString() || '{}')
    await exportVersion(id, body.version, `http://${HOST}:${port}`)
    return send(res, 202, { ok: true })
  }
  if (sub === 'send' && m === 'POST') {
    const sent = await store.sendFeedback(id)
    notifyFeedback()
    return send(res, 200, { sent })
  }

  if (sub === 'feedback') {
    if (!subId && m === 'POST') {
      const body = JSON.parse((await readBody(req)).toString())
      const fid = store.newId(8)
      const dir = store.feedbackDir(id, fid)
      await fsp.mkdir(dir, { recursive: true })
      const snapshots = []
      for (const [i, s] of (body.snapshots || []).entries()) {
        const b64 = String(s.dataUrl || '').split(',')[1]
        if (!b64) continue
        const file = `snap-${i + 1}.jpg`
        await fsp.writeFile(path.join(dir, file), Buffer.from(b64, 'base64'))
        snapshots.push({ file, rt: +s.rt || 0, videoTime: +s.videoTime || 0 })
      }
      const f = {
        id: fid,
        type: body.type === 'text' ? 'text' : 'voice',
        version: +body.version || 1,
        createdAt: new Date().toISOString(),
        done: false,
        reply: '',
        snapshots,
        language: body.language || DEFAULT_LANGUAGE
      }
      if (f.type === 'text') {
        f.status = 'ready'
        f.transcript = String(body.text || '')
        f.moments = [{ videoTime: +body.videoTime || 0, videoEnd: +body.videoTime || 0, recStart: 0, recEnd: 0, text: f.transcript, snapshots: snapshots.map((s) => s.file) }]
      } else {
        const ext = /mp4/.test(body.audioType || '') ? 'm4a' : 'webm'
        f.audio = `audio.${ext}`
        f.duration = +body.duration || 0
        f.status = 'pending'
        await fsp.writeFile(path.join(dir, f.audio), Buffer.from(String(body.audio || '').split(',').pop(), 'base64'))
        await fsp.writeFile(path.join(dir, 'events.json'), JSON.stringify(body.events || []))
      }
      await store.saveFeedback(id, f)
      if (f.type === 'voice') enqueueTranscription(id, fid)
      return send(res, 201, f)
    }
    if (subId && m === 'PATCH') {
      const body = JSON.parse((await readBody(req)).toString() || '{}')
      return send(res, 200, await store.updateFeedback(id, subId, body))
    }
    if (subId && m === 'DELETE') {
      await store.deleteFeedback(id, subId)
      return send(res, 200, { ok: true })
    }
  }
  return send(res, 404, { error: 'not found' })
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}:${port}`)
    // Web pages from other sites must not drive this app.
    const origin = req.headers.origin
    if (origin && !ORIGINS.has(origin)) return send(res, 403, { error: 'origin not allowed' })

    if (url.pathname === '/mcp') {
      if (req.method !== 'POST') {
        res.writeHead(405, { Allow: 'POST' })
        return res.end()
      }
      const body = JSON.parse((await readBody(req, 10 * 1024 * 1024)).toString() || 'null')
      const ac = new AbortController()
      res.on('close', () => { if (!res.writableEnded) ac.abort() })
      const opts = { signal: ac.signal }
      const out = Array.isArray(body) ? (await Promise.all(body.map((item) => handleMcp(item, opts)))).filter(Boolean) : await handleMcp(body, opts)
      if (ac.signal.aborted) return
      if (!out || (Array.isArray(out) && !out.length)) {
        res.writeHead(202)
        return res.end()
      }
      return send(res, 200, out)
    }
    if (url.pathname.startsWith('/api/')) return await api(req, res, url)
    if (url.pathname.startsWith('/media/')) {
      // /media/<project>/versions/<file>  or  /media/<project>/feedback/<fid>/<file>
      const rel = decodeURIComponent(url.pathname.slice('/media/'.length))
      const file = path.resolve(store.DATA, rel)
      if (!file.startsWith(store.DATA + path.sep)) return send(res, 403, { error: 'no' })
      return await serveFile(req, res, file)
    }
    const rel = url.pathname === '/' || !path.extname(url.pathname) ? 'index.html' : url.pathname.slice(1)
    const file = path.resolve(PUBLIC, rel)
    if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, { error: 'no' })
    return await serveFile(req, res, file)
  } catch (err) {
    if (!res.headersSent) send(res, err.status || 500, { error: String(err.message || err) })
    else res.end()
  }
})

server.requestTimeout = 0
server.listen(port, HOST, () => {
  port = server.address().port
  ORIGINS.clear()
  ORIGINS.add(`http://${HOST}:${port}`)
  ORIGINS.add(`http://localhost:${port}`)
  console.log(`OpenStudio:     http://${HOST}:${port}`)
  console.log(`MCP for Claude:  http://${HOST}:${port}/mcp`)
  console.log(`Data: ${store.DATA} (${os.hostname()})`)
})
