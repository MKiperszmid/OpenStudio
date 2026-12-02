// One-time setup: checks what OpenStudio needs, downloads the speech model,
// connects Claude Code (MCP) and installs the /openstudio command.
//
//   node scripts/setup.mjs              everything
//   node scripts/setup.mjs --no-model   skip the model download
//   node scripts/setup.mjs --no-claude  skip Claude Code
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { findTool, whisperModel, MODEL_DIR, MODEL_NAME } from '../lib/tools.mjs'
import { chromePath } from '../lib/chrome.mjs'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const args = new Set(process.argv.slice(2))
const MODEL_URL = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL_NAME}`
const MCP_URL = 'http://127.0.0.1:4848/mcp'

let problems = 0
const ok = (msg) => console.log(`  ok    ${msg}`)
const bad = (msg, fix) => { problems++; console.log(`  MISSING  ${msg}\n           ${fix}`) }
const warn = (msg, fix) => console.log(`  warn  ${msg}\n        ${fix}`)
const brew = process.platform === 'darwin' ? 'brew install' : 'sudo apt install'

console.log('\nOpenStudio setup\n')

// 1. What the app runs on
const major = +process.versions.node.split('.')[0]
if (major >= 22) ok(`Node.js ${process.versions.node}`)
else bad(`Node.js 22 or newer (this is ${process.versions.node})`, 'https://nodejs.org')
for (const [name, pkg] of [['ffmpeg', 'ffmpeg'], ['ffprobe', 'ffmpeg'], ['whisper-cli', process.platform === 'darwin' ? 'whisper-cpp' : 'whisper.cpp (build it: github.com/ggml-org/whisper.cpp)']]) {
  const p = findTool(name)
  p ? ok(`${name}  ${p}`) : bad(name, `${brew} ${pkg}`)
}
const chrome = chromePath()
chrome ? ok(`Chrome (draws title and captions on export)  ${chrome}`) : warn('No Chrome, Edge, Brave or Chromium: Export needs one to draw the title and captions', 'Install Chrome (https://www.google.com/chrome), or set OPENSTUDIO_CHROME to a Chromium-based browser')

// 2. The speech model (multilingual, ~470 MB)
const model = whisperModel()
if (model) ok(`speech model  ${model}`)
else if (args.has('--no-model')) bad('speech model', 'Run again without --no-model, or set OPENSTUDIO_WHISPER_MODEL')
else {
  console.log(`  ..    downloading the speech model (${MODEL_NAME}, about 470 MB) into ${MODEL_DIR}`)
  await fsp.mkdir(MODEL_DIR, { recursive: true })
  const dest = path.join(MODEL_DIR, MODEL_NAME)
  const part = dest + '.part'
  const res = await fetch(MODEL_URL)
  if (!res.ok || !res.body) bad('speech model', `Download failed (${res.status}): ${MODEL_URL}`)
  else {
    const total = +res.headers.get('content-length') || 0
    const out = fs.createWriteStream(part)
    let got = 0
    let shown = -1
    for await (const chunk of res.body) {
      out.write(chunk)
      got += chunk.length
      const pct = total ? Math.floor((got / total) * 100) : 0
      if (pct !== shown && pct % 10 === 0) { shown = pct; process.stdout.write(`        ${pct}%\r`) }
    }
    await new Promise((r) => out.end(r))
    await fsp.rename(part, dest)
    ok(`speech model  ${dest}`)
  }
}

// 3. Claude Code: the MCP server and the /openstudio command
if (args.has('--no-claude')) console.log('  --    Claude Code skipped')
else {
  const claude = findTool('claude')
  if (!claude) warn('Claude Code not found: install it to have Claude apply your notes', 'https://claude.com/claude-code, then run ./install.sh again')
  else {
    try { execFileSync(claude, ['mcp', 'remove', '--scope', 'user', 'openstudio'], { stdio: 'ignore' }) } catch {}
    execFileSync(claude, ['mcp', 'add', '--transport', 'http', '--scope', 'user', 'openstudio', MCP_URL], { stdio: 'ignore' })
    ok(`Claude Code: MCP server "openstudio" at ${MCP_URL}`)
    const skillDir = path.join(os.homedir(), '.claude', 'skills', 'openstudio')
    await fsp.mkdir(skillDir, { recursive: true })
    const skill = (await fsp.readFile(path.join(ROOT, 'skills', 'openstudio', 'SKILL.md'), 'utf8')).replaceAll('{{DIR}}', ROOT)
    await fsp.writeFile(path.join(skillDir, 'SKILL.md'), skill)
    ok(`Claude Code: /openstudio command  ${skillDir}`)
  }
}

if (problems) console.log(`\n${problems} thing(s) missing: install them and run this again.\n`)
else if (!process.env.OPENSTUDIO_INSTALLER) console.log(`\nReady. Start it with:  ./start.sh   (or node server.mjs, then open http://127.0.0.1:4848)\nIn Claude Code, type /openstudio to have Claude listen and apply your notes.\n`)
process.exit(problems ? 1 : 0)
