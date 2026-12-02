// The command-line tools this app uses: ffmpeg, ffprobe and whisper.cpp.
// Looked up on PATH, then Homebrew, then ~/.agentic-editing/tools/bin.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const COURSE_BIN = path.join(os.homedir(), '.agentic-editing', 'tools', 'bin')

/** The full path of a command, or null when it is not installed. */
export function findTool(name) {
  for (const dir of [...(process.env.PATH || '').split(':'), '/opt/homebrew/bin', '/usr/local/bin', COURSE_BIN]) {
    const p = dir && path.join(dir, name)
    if (p && fs.existsSync(p)) return p
  }
  return null
}
const tool = (name) => findTool(name) || name

export const FFMPEG = tool('ffmpeg')
export const FFPROBE = tool('ffprobe')
export const WHISPER = tool('whisper-cli')

/** A multilingual whisper.cpp model (Spanish needs one without ".en"). */
export const MODEL_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'models')
export const MODEL_NAME = 'ggml-small.bin'

export function whisperModel() {
  const candidates = [
    process.env.OPENSTUDIO_WHISPER_MODEL,
    path.join(MODEL_DIR, MODEL_NAME), // where scripts/setup.mjs puts it
    path.join(os.homedir(), '.cache', 'hyperframes', 'whisper', 'models', 'ggml-small.bin'),
    path.join(os.homedir(), '.cache', 'hyperframes', 'whisper', 'models', 'ggml-medium.bin'),
    path.join(os.homedir(), 'Library', 'Application Support', 'Screen Studio', 'models', 'ggml-small.bin')
  ].filter(Boolean)
  return candidates.find((p) => fs.existsSync(p)) || null
}
