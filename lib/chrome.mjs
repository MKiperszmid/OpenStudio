// Headless Chrome over the DevTools protocol: renders pages of this app to
// transparent PNGs, so the export draws overlays exactly as the page does.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const CANDIDATES = [
  process.env.OPENSTUDIO_CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  path.join(os.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
  '/usr/bin/google-chrome',
  '/usr/bin/chromium'
].filter(Boolean)

export const chromePath = () => CANDIDATES.find((p) => fs.existsSync(p)) || null

/**
 * Opens `url` at width x height with a transparent background and waits for
 * window.READY. Returns { evaluate(expr), png(), close() }.
 */
export async function openPage(url, width, height) {
  const bin = chromePath()
  if (!bin) throw new Error('Exporting the title and captions needs Chrome, Edge, Brave or Chromium (or set OPENSTUDIO_CHROME).')
  const profile = await fsp.mkdtemp(path.join(os.tmpdir(), 'openstudio-chrome-'))
  const port = 9300 + Math.floor(Math.random() * 600)
  const chrome = spawn(bin, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--hide-scrollbars', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' })
  const close = async () => {
    chrome.kill()
    await new Promise((r) => { chrome.once('exit', r); setTimeout(r, 2000) })
    await fsp.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
  }
  try {
    let target
    for (let i = 0; i < 60 && !target; i++) {
      await new Promise((r) => setTimeout(r, 150))
      target = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null)
    }
    if (!target) throw new Error('Chrome did not start')
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }) })
    let id = 0
    const pending = new Map()
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data)
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
    })
    const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })) })
    const evaluate = async (expression) => {
      const m = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || 'page error')
      return m.result?.result?.value
    }
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
    await send('Page.navigate', { url })
    for (let i = 0; i < 100 && !(await evaluate('window.READY === true').catch(() => false)); i++) await new Promise((r) => setTimeout(r, 100))
    const png = async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 } })).result.data, 'base64')
    return { evaluate, png, close: async () => { ws.close(); await close() } }
  } catch (err) {
    await close()
    throw err
  }
}
