# OpenStudio

Review your videos by talking over them, and let Claude make the edits.
Everything runs on your computer: no account, no cloud.

## Install

```bash
git clone git@github.com:MKiperszmid/OpenStudio.git
cd OpenStudio
./install.sh
```

`install.sh` installs Node.js, ffmpeg and whisper.cpp if they are missing (with
[Homebrew](https://brew.sh); without it, it tells you what to install), downloads
the speech model (about 470 MB, into `models/`), connects
[Claude Code](https://claude.com/claude-code) to the app and adds the
`/openstudio` command. It ends with the command to start the app. Run it again
any time; it only does what is left.

Also needed, not installed for you: Claude Code, and a Chromium browser (Chrome,
Edge, Brave or Chromium) that Export uses to draw the title and captions. The
app itself works in any browser.

## Use

```bash
./start.sh                 # starts OpenStudio and opens http://127.0.0.1:4848
```

In Claude Code, type **`/openstudio`**: Claude starts listening to the app.

1. **Upload** a video: it becomes version 1. Your file is copied, never moved.
2. **Give Feedback**: talk while you play, pause, jump around and draw on the
   frame. Each sentence is pinned to the second it was about. You can also type.
3. **Send to agent**: Claude gets your notes, edits the video and uploads the
   next version with notes on what changed.
4. **Compare** any two versions side by side.
5. **Title** and **Captions**: switch them on and they show over every version.
   Fix caption words in the list (the fix carries over to later versions),
   drag either one into place.
6. **Level audio**: evens out loud and soft parts (strength 1 gentle to 5
   strong) and brings the video to -14 LUFS (TikTok, Reels, YouTube). You hear
   the levelled sound while it is on, and Export uses that same sound.
7. **Safe zones**: see where TikTok or Reels put their buttons (never exported).
8. **Export**: downloads the version on screen with what is switched on: title,
   captions and levelled audio. Versions themselves never change.

Projects and their versions, notes and exports live in `data/`. Deleting a
project removes them; your original file stays where it was.

If `/openstudio` says the OpenStudio tools are missing, Claude Code started
before the app: run `/mcp` and reconnect `openstudio`.

## For agents

Tools over MCP (`http://127.0.0.1:4848/mcp`): `list_projects`, `get_project`,
`list_feedback`, `get_feedback` (moments with frames and drawings), `get_frame`,
`get_transcript` (each version is transcribed once, in the background),
`wait_for_feedback` (long-poll up to 600 s; wakes immediately on Send to agent),
`add_version`, `reply_feedback`. `node scripts/watch.mjs` prints a line each
time the user presses Send to agent (for hosts with a wake-on-output monitor
like Claude Code; other hosts should loop on `wait_for_feedback`). The
`/openstudio` command's instructions are in `skills/openstudio/SKILL.md`.
