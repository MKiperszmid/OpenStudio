import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

async function waitFor(check) {
  for (let i = 0; i < 100; i++) {
    const result = await check()
    if (result) return result
    await delay(30)
  }
  assert.fail('Timed out waiting for a status change')
}

async function startServer(dir, env) {
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: dir,
    env: { ...process.env, PORT: '0', ...env },
    stdio: ['ignore', 'pipe', 'inherit']
  })
  const exited = once(server, 'exit')
  const base = await new Promise((resolve, reject) => {
    let out = ''
    server.stdout.setEncoding('utf8')
    server.stdout.on('data', (chunk) => {
      out += chunk
      const m = /OpenStudio:\s+(http:\/\/127\.0\.0\.1:\d+)/.exec(out)
      if (m) resolve(m[1])
    })
    exited.then(([code]) => reject(new Error(`Server exited early with code ${code}`)))
  })
  const stop = async () => { server.kill(); await exited }
  return { base, stop }
}

test('failed transcription stays failed until Retry, then serves cached captions and recovers from corrupt cache', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'openstudio-captions-test-'))
  let stopServer
  t.after(async () => {
    if (stopServer) await stopServer()
    await rm(dir, { recursive: true, force: true })
  })
  await cp(new URL('../lib/', import.meta.url), path.join(dir, 'lib'), { recursive: true })
  await cp(new URL('../server.mjs', import.meta.url), path.join(dir, 'server.mjs'))
  const model = path.join(dir, 'model')
  await writeFile(model, '')
  await writeFile(path.join(dir, 'ffmpeg'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  await writeFile(path.join(dir, 'ffprobe'), '#!/bin/sh\nprintf "{}"\n', { mode: 0o755 })
  await writeFile(path.join(dir, 'whisper-cli'), `#!/bin/sh
printf x >> "$OPENSTUDIO_WHISPER_MODEL"
[ -f "$OPENSTUDIO_WHISPER_MODEL.success" ] || exit 132
while [ "$1" != "-of" ]; do shift; done
printf '%s' '{"transcription":[{"tokens":[{"text":" Hello.","offsets":{"from":0,"to":500}}]}]}' > "$2.json"
`, { mode: 0o755 })

  const { base, stop } = await startServer(dir, {
    PATH: dir + ':' + process.env.PATH,
    OPENSTUDIO_WHISPER_MODEL: model
  })
  stopServer = stop

  async function json(url, options, status = 200) {
    const res = await fetch(base + url, options)
    assert.equal(res.status, status)
    return res.json()
  }
  const project = await json('/api/projects?filename=test.mp4', { method: 'POST', body: 'video fixture' }, 201)
  const projectUrl = `/api/projects/${project.id}`
  const captions = (retry = false) => json(`${projectUrl}/captions${retry ? '/retry' : ''}?version=1`, retry ? { method: 'POST' } : {})
  const failure = await waitFor(async () => {
    const got = await captions()
    return got.status === 'error' && got
  })
  const message = "Couldn't generate captions for version 1."
  assert.deepEqual(failure, { version: 1, status: 'error', error: message, chunks: [] })
  assert.deepEqual(await captions(), failure)

  const transcript = await json('/mcp', { method: 'POST', body: JSON.stringify({
    id: 1, method: 'tools/call', params: { name: 'get_transcript', arguments: { project: project.id, version: 1 } }
  }) })
  assert.equal(transcript.result.isError, true)
  assert.equal(transcript.result.content[0].text, `Error: ${message} Retry from the Captions panel.`)
  await json(projectUrl, { method: 'PATCH', body: JSON.stringify({ overlays: { captions: { enabled: true } } }) })
  await json(projectUrl + '/export', { method: 'POST', body: '{"version":1}' }, 202)
  const exported = await waitFor(async () => {
    const { export: state } = await json(projectUrl)
    return state?.status === 'error' && state
  })
  assert.equal(exported.message, message)
  assert.equal(await readFile(model, 'utf8'), 'x')

  // Concurrent retries only start one transcription job
  await writeFile(model + '.success', '')
  const [r1, r2] = await Promise.all([captions(true), captions(true)])
  assert.deepEqual(r1, { version: 1, status: 'transcribing', chunks: [] })
  assert.deepEqual(r2, { version: 1, status: 'transcribing', chunks: [] })
  const ready = await waitFor(async () => {
    const got = await captions()
    return got.status === 'ready' && got
  })
  assert.equal(ready.chunks[0].words[0].w, 'Hello.')
  assert.deepEqual(await captions(true), ready)
  assert.equal(await readFile(model, 'utf8'), 'xx')

  // A corrupted words cache is cleared and re-transcribed rather than returning 500
  const cachePath = path.join(dir, 'data', 'projects', project.id, 'versions', 'v1.words.json')
  await writeFile(cachePath, '{corrupt json')
  assert.deepEqual(await captions(true), { version: 1, status: 'transcribing', chunks: [] })
  const recovered = await waitFor(async () => {
    const got = await captions()
    return got.status === 'ready' && got
  })
  assert.equal(recovered.chunks[0].words[0].w, 'Hello.')
  assert.equal(await readFile(model, 'utf8'), 'xxx')
})
