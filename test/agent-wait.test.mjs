import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
  assert.fail('Timed out waiting for condition')
}

async function startServer(dir) {
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: dir,
    env: { ...process.env, PORT: '0', PATH: dir + ':' + process.env.PATH },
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

async function setupProjectServer(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'openstudio-agent-test-'))
  let stopServer
  t.after(async () => {
    if (stopServer) await stopServer()
    await rm(dir, { recursive: true, force: true })
  })
  await cp(new URL('../lib/', import.meta.url), path.join(dir, 'lib'), { recursive: true })
  await cp(new URL('../server.mjs', import.meta.url), path.join(dir, 'server.mjs'))
  await writeFile(path.join(dir, 'ffmpeg'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  await writeFile(path.join(dir, 'ffprobe'), '#!/bin/sh\nprintf "{}"\n', { mode: 0o755 })
  const { base, stop } = await startServer(dir)
  stopServer = stop
  const json = async (url, options, status = 200) => {
    const res = await fetch(base + url, options)
    assert.equal(res.status, status)
    return res.json()
  }
  const mcp = (method, params, signal) => json('/mcp', {
    method: 'POST',
    body: JSON.stringify({ id: 1, method, params }),
    signal
  })
  return { base, json, mcp }
}

test('distinguishes watcher polling from active wait_for_feedback and wakes immediately on send', async (t) => {
  const { json, mcp } = await setupProjectServer(t)

  // 1. Idle initially
  assert.deepEqual(await json('/api/agent'), {
    listening: false, waiting: false, watching: false, mode: 'idle'
  })

  // 2. Watcher polling /api/inbox reports watching, NOT waiting
  assert.deepEqual(await json('/api/inbox'), [])
  assert.deepEqual(await json('/api/agent'), {
    listening: true, waiting: false, watching: true, mode: 'watching'
  })

  // 3. Create project + text feedback (unsent)
  const project = await json('/api/projects?filename=clip.mp4', { method: 'POST', body: 'video' }, 201)
  const fb = await json(`/api/projects/${project.id}/feedback`, {
    method: 'POST',
    body: JSON.stringify({ type: 'text', version: 1, videoTime: 2, text: 'Trim the intro' })
  }, 201)

  // 4. Long-poll wait_for_feedback (> 50s cap) flips status to waiting and wakes immediately on send
  const waitPromise = mcp('tools/call', {
    name: 'wait_for_feedback',
    arguments: { project: project.id, seconds: 120 }
  })
  await waitFor(async () => (await json('/api/agent')).mode === 'waiting')
  const agentWhileWaiting = await json('/api/agent')
  assert.equal(agentWhileWaiting.waiting, true)
  assert.equal(agentWhileWaiting.mode, 'waiting')

  const tSend = Date.now()
  await json(`/api/projects/${project.id}/send`, { method: 'POST' })
  const waitRes = await waitPromise
  const elapsed = Date.now() - tSend
  assert.ok(elapsed < 500, `Expected immediate wake-up on send, took ${elapsed}ms`)
  assert.match(waitRes.result.content[0].text, new RegExp(fb.id))
  assert.match(waitRes.result.content[0].text, /Trim the intro/)

  // Returning feedback clears waiting immediately (no false-active grace window)
  const agentAfterReturn = await json('/api/agent')
  assert.equal(agentAfterReturn.waiting, false)
  assert.notEqual(agentAfterReturn.mode, 'waiting')
})

test('aborted wait_for_feedback clears waiting state and does not swallow feedback', async (t) => {
  const { json, mcp } = await setupProjectServer(t)
  const project = await json('/api/projects?filename=clip.mp4', { method: 'POST', body: 'video' }, 201)

  const ac = new AbortController()
  const abortedWait = mcp('tools/call', {
    name: 'wait_for_feedback',
    arguments: { project: project.id, seconds: 300 }
  }, ac.signal).catch(() => null)

  await waitFor(async () => (await json('/api/agent')).waiting === true)
  ac.abort()
  await abortedWait

  // Waiting state should drop back to idle immediately after disconnect
  await waitFor(async () => (await json('/api/agent')).waiting === false)
  assert.equal((await json('/api/agent')).mode, 'idle')

  // Feedback sent after abort must be delivered to the next waiter
  const fb = await json(`/api/projects/${project.id}/feedback`, {
    method: 'POST',
    body: JSON.stringify({ type: 'text', version: 1, videoTime: 1, text: 'Boost audio' })
  }, 201)
  await json(`/api/projects/${project.id}/send`, { method: 'POST' })

  const nextWait = await mcp('tools/call', {
    name: 'wait_for_feedback',
    arguments: { project: project.id, seconds: 5 }
  })
  assert.match(nextWait.result.content[0].text, new RegExp(fb.id))
  assert.match(nextWait.result.content[0].text, /Boost audio/)
})

test('wait_for_feedback advertises raised cap and returns Nothing yet on timeout', async (t) => {
  const { json, mcp } = await setupProjectServer(t)
  const listed = await mcp('tools/list', {})
  const waitTool = listed.result.tools.find((tool) => tool.name === 'wait_for_feedback')
  assert.match(waitTool.description, /600/)

  const t0 = Date.now()
  const res = await mcp('tools/call', { name: 'wait_for_feedback', arguments: { seconds: 1 } })
  const elapsed = Date.now() - t0
  assert.ok(elapsed < 3000, `Expected ~1s wait, took ${elapsed}ms`)
  assert.equal(res.result.content[0].text, 'Nothing yet: call wait_for_feedback again.')
  // Timeout keeps waiting=true during the brief re-call grace window
  assert.equal((await json('/api/agent')).waiting, true)
})

test('concurrent wait_for_feedback calls across multiple projects do not duplicate delivery', async (t) => {
  const { json, mcp } = await setupProjectServer(t)
  const p1 = await json('/api/projects?filename=a.mp4', { method: 'POST', body: 'v1' }, 201)
  await json('/api/projects?filename=b.mp4', { method: 'POST', body: 'v2' }, 201)
  const fb = await json(`/api/projects/${p1.id}/feedback`, {
    method: 'POST',
    body: JSON.stringify({ type: 'text', version: 1, videoTime: 0, text: 'Only once' })
  }, 201)

  const w1 = mcp('tools/call', { name: 'wait_for_feedback', arguments: { seconds: 1 } })
  const w2 = mcp('tools/call', { name: 'wait_for_feedback', arguments: { seconds: 1 } })
  await waitFor(async () => (await json('/api/agent')).waiting === true)
  await json(`/api/projects/${p1.id}/send`, { method: 'POST' })

  const results = (await Promise.all([w1, w2])).map((r) => r.result.content[0].text)
  const delivered = results.filter((t) => t.includes(fb.id))
  const empty = results.filter((t) => t === 'Nothing yet: call wait_for_feedback again.')
  assert.equal(delivered.length, 1)
  assert.equal(empty.length, 1)
})
