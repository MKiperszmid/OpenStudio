// Prints one line each time the user presses "Send to agent" in OpenStudio.
// Meant to run under an agent's background monitor (Claude Code: Monitor),
// so the agent is woken by sent feedback instead of blocking on it.
// Usage: node scripts/watch.mjs [http://127.0.0.1:4848]
const base = process.argv[2] || 'http://127.0.0.1:4848'
const told = new Set()
let down = false
for (;;) {
  try {
    const items = await fetch(`${base}/api/inbox`).then((r) => r.json())
    if (down) console.log('OpenStudio is back.')
    down = false
    for (const f of items) {
      if (told.has(f.id)) continue
      told.add(f.id)
      console.log(`OpenStudio feedback sent: project ${f.project} "${f.name}", feedback ${f.id} on v${f.version}. Read it with get_feedback.`)
    }
  } catch {
    if (!down) console.log(`OpenStudio is not running at ${base}.`)
    down = true
  }
  await new Promise((r) => setTimeout(r, 2000))
}
