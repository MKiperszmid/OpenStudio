import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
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

test('failed transcription stays failed until Retry, then serves cached captions', async (t) => {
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

  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const { port } = socket.address()
  await new Promise((resolve) => socket.close(resolve))
  const base = `http://127.0.0.1:${port}`
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: dir,
    env: { ...process.env, PORT: String(port), PATH: dir + ':' + process.env.PATH, OPENSTUDIO_WHISPER_MODEL: model },
    stdio: ['ignore', 'ignore', 'inherit']
  })
  const exited = once(server, 'exit')
  stopServer = async () => { server.kill(); await exited }
  await waitFor(() => fetch(base + '/api/status').then((r) => r.ok, () => false))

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

  await writeFile(model + '.success', '')
  assert.deepEqual(await captions(true), { version: 1, status: 'transcribing', chunks: [] })
  const ready = await waitFor(async () => {
    const got = await captions()
    return got.status === 'ready' && got
  })
  assert.equal(ready.chunks[0].words[0].w, 'Hello.')
  assert.deepEqual(await captions(true), ready)
  assert.equal(await readFile(model, 'utf8'), 'xx')
})
