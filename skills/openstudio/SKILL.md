---
name: openstudio
description: Listen to OpenStudio and apply the user's video feedback. Use when the user says "/openstudio", "listen to OpenStudio", "apply the feedback", "apply my notes", or sends feedback with the "Send to agent" button and wants it applied.
---

# OpenStudio: listen and apply

OpenStudio is a local video review app (`{{DIR}}`, http://127.0.0.1:4848).
The user records voice notes over a version, draws on the frame, and presses
**Send to agent**. You apply the notes and upload the next version. Its MCP
server is `openstudio` (tools `list_projects`, `get_project`, `list_feedback`,
`get_feedback`, `get_frame`, `get_transcript`, `wait_for_feedback`,
`add_version`, `reply_feedback`).

The app transcribes every version once: use `get_transcript` for what is said
and when (lines, or `words: true` for word times). Do not run whisper on the
versions yourself.

Reply to the user in their language, briefly.

## 1. Make sure it runs

```bash
curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:4848/api/status || (cd "{{DIR}}" && nohup node server.mjs > data/server.log 2>&1 &)
```

If the `openstudio` MCP tools are missing, tell the user to run `/mcp` and
reconnect `openstudio` (it fails to connect when Claude starts before the app).

## 2. Listen for feedback

First apply anything already sent: `list_feedback` (open, "sent to you").
Then choose the listening mode based on your host:

### Hosts WITH a wake-on-output monitor (Claude Code's `Monitor` tool)

Only use `watch.mjs` if you have a tool like Claude Code's `Monitor` that
automatically wakes you and starts a new turn when a background command prints
to stdout. Start a Monitor (timeout 30 min) on:

```bash
node "{{DIR}}/scripts/watch.mjs"
```

It prints one line each time the user presses Send to agent; the app shows
"Watcher only: agent may not react". When it expires, re-arm it; if an hour
passes with nothing, stop and tell the user to write when they send.

### Hosts WITHOUT a wake-on-output monitor (Devin CLI, passive background shells)

Do **not** run `watch.mjs` in a background shell: passive background output
does not wake an idle agent, so feedback would sit in "sent to you" until the
user types a message.

Instead, end every round with a `wait_for_feedback` loop (without ending your
turn):

1. Call `wait_for_feedback` with `seconds: 300` (max `600`; use a smaller value
   if your MCP client enforces a shorter tool timeout). The app shows "Agent is
   listening" while you are inside `wait_for_feedback`.
2. When it returns `"Nothing yet"`, immediately call `wait_for_feedback` again.
3. When feedback arrives, apply it (step 3) and then return to this
   `wait_for_feedback` loop.
4. If an hour passes with nothing, stop and tell the user to write when they
   send.

## 3. Apply a note

1. `get_feedback` gives moments: the exact second of the version the note was
   left on, what was said there, and the drawing. Map those times to the latest
   version by the words said, not only by the second.
2. Edit **on top of the latest real version**. `get_project` lists the files
   and a work folder (`data/projects/<id>/work/`) for your sources and renders.
   Keep the cut as a plan of source ranges from v1 and render it again with
   ffmpeg for each round, so every version is the plan plus the new change.
3. **Title and captions are overlays**: never burn them into a version. The
   user turns them on in the app, and Export burns them in.
4. `add_version` with the render, notes in plain words (what changed, at which
   second) and `resolves` = the note ids. Then `reply_feedback` in one or two
   sentences.

## Defaults for talking-head Shorts (TikTok, Reels)

- **Tight cuts:** no dead air at any join. End a clip about 50 ms after the
  last clear syllable (level above -30 dB on a 10 ms envelope) and start the
  next ~30 ms before its first word (-40 dB). Cut pauses over 0.15 s inside a
  clip. After `add_version`, check the new version with `get_transcript`:
  no word may be clipped.
- **A J-cut** (people may say "shaycat" or "J-cat") means the next clip's audio
  starts about 2 frames (0.07 s) before its picture; longer shows a silent face.
  It is not a shake.
- Cut fillers and restarted sentences.
- Whisper's word times can be off by up to a second on noisy starts: find
  exact edges by the audio level; to settle one edge, transcribing a few
  seconds around it is fine.
- Whisper invents phrases like "Thanks for watching!" on trailing silence:
  the user did not say them.
- Animations on the picture: short and punchy, where the user drew, timed to
  the word.
