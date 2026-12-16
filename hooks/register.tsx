import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Copied } from '../types'

// copy-blocks: a copy mark under every code block of a Claude Code reply, so a command meant to be pasted is one
// click away, onto the X11 clipboard (xclip).
//
// Every closed code block of a reply keeps its normal look and gets one copy mark under it ("⧉ copy" in fullscreen,
// "⧉ ctrl+click" in the ordinary layout), which copies the block as it is written; clicked, it reads "✓ copied!" for
// two seconds.
// - In the fullscreen layout Claude Code reports clicks: the mark is a Button.
// - In the ordinary layout the terminal reports no clicks to Claude Code, and opens a link itself: the mark is a link
//   to a small file holding the block (~/.cache/copy-blocks/<hash>.copyblock), which the desktop opens with
//   `copy-block` (desktop/install.sh puts it in place). That copies the file's text and writes the file's name to
//   ~/.cache/copy-blocks/last-click, which this mod looks at twice a second to turn the mark into "✓ copied!".
// Anywhere, `/clip` copies the newest block, `/clip 2` the one before, and `/clip a3f9` the block whose mark shows that
// code (`/copy` is Claude Code's own). `/clip setup`
// puts the desktop handler in place (and `/clip setup remove` takes it out); until it is there, the ordinary layout's
// mark reads "⧉ /clip", since a link would open the block's file in an editor.

const SHOWN_MS = 2000
const copied = atom({ plugin: 'copy-blocks', key: 'copied' } as const, null as Copied | null, { shape: 'copied-1' })

// The blocks drawn in this session, newest last. Module memory: a reload of the mod starts it over.
const seen: string[] = []
// The home folder, read once at the session's start: where the block files go.
let home: string | undefined
// The last time copy-block's note was seen to change, so an old note does not read as a new click.
let lastClick = 0
// Is the desktop handler in place (a *.copyblock file opens with copy-block)? Read at the start, and after /clip setup.
let handlerReady = false
const TYPE = 'application/x-claude-copy-block'

const checkHandler = async ($: EngineInterface) => {
  try {
    handlerReady = (await $.process.run(['sh', '-c', `xdg-mime query default ${TYPE} 2>/dev/null`], { timeoutMs: 5000 })).stdout.trim() === 'copy-block.desktop'
  } catch {
    handlerReady = false
  }
}

// `/clip setup [remove]`: the desktop handler, put in place or taken out by the installer the mod ships.
const setup = async ($: EngineInterface, remove: boolean) => {
  const ran = await $.process.run(['bash', `${$.plugin.root}/desktop/install.sh`, ...(remove ? ['--remove'] : [])], { timeoutMs: 30000 })
  await checkHandler($)
  if (ran.exitCode !== 0) return { text: `clip setup: the installer ended with ${ran.exitCode}: ${(ran.stderr || ran.stdout).trim().slice(-300)}` }
  return { text: remove ? 'clip setup: the desktop handler is taken out' : handlerReady ? 'clip setup: done. In the ordinary layout, ctrl+click "⧉ ctrl+click" under a code block to copy it' : `clip setup: installed, but the desktop does not name copy-block for ${TYPE} yet` }
}

const remember = (source: string) => {
  const at = seen.indexOf(source)
  if (at >= 0) seen.splice(at, 1)
  seen.push(source)
  if (seen.length > 50) seen.shift()
}

const trimmed = (text: string) => text.replace(/\n+$/, '')
const lines = (text: string) => trimmed(text).split('\n').length

// A short name from the block's text (FNV-1a, 32 bits, with its length): the same block, the same file.
const nameOf = (text: string) => {
  const t = trimmed(text)
  let h = 0x811c9dc5
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193) >>> 0
  return `${h.toString(16).padStart(8, '0')}-${t.length}.copyblock`
}

// The block's file, for the link; its path, or undefined where it could not be written.
const fileFor = async ($: EngineInterface, text: string) => {
  if (!home) return undefined
  const name = nameOf(text)
  try {
    const ran = await $.process.run(['sh', '-c', 'mkdir -p "$HOME/.cache/copy-blocks" && cat > "$HOME/.cache/copy-blocks/$1"', 'sh', name], {
      stdin: trimmed(text),
      timeoutMs: 3000,
    })
    return ran.exitCode === 0 ? `${home}/.cache/copy-blocks/${name}` : undefined
  } catch {
    return undefined
  }
}

// The mark of the block named reads "✓ copied!" for a while, then "⧉ copy" again.
const markCopied = async ($: EngineInterface, name: string) => {
  const until = (await $.clock.now()) + SHOWN_MS
  await update($, copied, () => ({ name, until }))
  $.clock.after(SHOWN_MS, () => update($, copied, now => (now && now.name === name && now.until <= until ? null : now)))
}

// xclip forks to keep serving the selection; with its output sent nowhere, the call ends as soon as `sh` does.
const copy = async ($: EngineInterface, text: string, what: string) => {
  try {
    const ran = await $.process.run(['sh', '-c', 'xclip -selection clipboard -i >/dev/null 2>&1'], {
      stdin: trimmed(text),
      timeoutMs: 5000,
    })
    if (ran.exitCode !== 0) $.ui.toast(`not copied: xclip ended with ${ran.exitCode} (is DISPLAY set?)`)
    return ran.exitCode === 0 ? `copied ${what}: ${lines(text)} line${lines(text) === 1 ? '' : 's'}` : undefined
  } catch (err) {
    $.ui.toast(`not copied: ${err instanceof Error ? err.message : String(err)}`)
    return undefined
  }
}

// The short code a block's mark shows: `/clip <code>` copies that block, wherever a click does not reach (tmux with its
// mouse on takes the click before the terminal can open a link: the owner, 2026-12-05, "ctrl click still doesnt work").
const codeOf = (text: string) => nameOf(text).slice(0, 4)

// `/clip [n]`: the block n back from the newest (1 the newest); `/clip <code>`: the block whose mark shows that code.
const clip = async ($: EngineInterface, args: string) => {
  const words = args.trim().split(/\s+/)
  if (words[0] === 'setup') return setup($, words[1] === 'remove')
  if (/^[0-9a-f]{4}$/.test(words[0] ?? '')) {
    const found = [...seen].reverse().find(t => codeOf(t) === words[0])
    if (!found) return { text: `clip: no block drawn in this session shows the code ${words[0]}` }
    const done = await copy($, found, `block ${words[0]}`)
    if (done) void markCopied($, nameOf(found))
    return { text: done ? `clip: ${done}` : 'clip: not copied' }
  }
  const back = Number.parseInt(args.trim() || '1', 10)
  if (!Number.isInteger(back) || back < 1) return { text: 'clip: say which block, counted back from the newest: /clip, /clip 2' }
  const source = seen[seen.length - back]
  if (source === undefined) return { text: `clip: ${seen.length === 0 ? 'no code block drawn yet in this session' : `only ${seen.length} block${seen.length === 1 ? '' : 's'} drawn so far`}` }
  const done = await copy($, source, back === 1 ? 'the newest block' : `block ${back} back`)
  if (done) void markCopied($, nameOf(source))
  return { text: done ? `clip: ${done}` : 'clip: not copied' }
}

// copy-block's note of a click in the ordinary layout: when it changes, the clicked block's mark says so.
const lookForClicks = async ($: EngineInterface) => {
  if (!home) return
  try {
    const st = await $.fs.stat(`${home}/.cache/copy-blocks/last-click`)
    if (st.mtimeMs <= lastClick) return
    const first = lastClick === 0
    lastClick = st.mtimeMs
    if (first) return   // a note from before this session started is not a click now
    const name = (await $.fs.read(`${home}/.cache/copy-blocks/last-click`)).trim().split(/\s+/)[0]
    if (name) await markCopied($, name)
  } catch {
    // no note yet: nothing has been clicked
  }
}

// At the session's start: the home folder, and block files more than a week old taken away.
const start = async ($: EngineInterface) => {
  try {
    const ran = await $.process.run(['sh', '-c', 'printf %s "$HOME"; find "$HOME/.cache/copy-blocks" -name "*.copyblock" -mtime +7 -delete 2>/dev/null; true'], { timeoutMs: 5000 })
    home = ran.exitCode === 0 && ran.stdout.startsWith('/') ? ran.stdout : undefined
  } catch {
    home = undefined
  }
  await checkHandler($)
  await lookForClicks($)   // takes the note's time as it is now, so only later clicks count
  $.clock.every(500, () => lookForClicks($))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await start($)
    await $.command.register({ name: 'clip', description: 'Copy a code block of a reply: /clip the newest, /clip 2 the one before, /clip a3f9 the one whose mark shows that code; /clip setup for ctrl+click' })
    return next(e)
  })

  on('command.run', { command: 'clip' }, async ($, e) => {
    try {
      return await clip($, e.args)
    } catch (err) {
      return { text: `clip: ${err instanceof Error ? err.message : String(err)}` }
    }
  })

  on('ui.render', { component: 'CodeBlock' }, async ($, e, next) => {
    // A block fenced ```undo is a way back, not a step: it gets no mark, and /clip never hands it out. A copy mark says
    // "run this now", and on 2026-11-23 a service was taken out right after its undo line was shown as a block of its own.
    if (e.props.language === 'undo') return next(e)
    if (!e.props.isClosed || e.props.source.trim() === '') return next(e)
    const source = e.props.source
    remember(source)
    const { Box, Button, Link, Text } = $.ui.resolve(e)
    const block = await next(e)
    const name = nameOf(source)
    const shown = await read($, copied)
    const isCopied = shown !== null && shown.name === name && shown.until > (await $.clock.now())
    // the ordinary layout's mark says how to press it: there the terminal opens a link on Ctrl+click only
    const label = (idle: string) => (isCopied ? <Text color="success">✓ copied!</Text> : <Text dimColor>{idle}</Text>)

    if (e.viewport?.isFullscreen === true) {
      return (
        <Box flexDirection="column">
          {block}
          <Box flexDirection="row" justifyContent="flex-end">
            <Button key="copy" onPress={async () => { if (await copy($, source, 'the block')) await markCopied($, name) }}>
              {label('⧉ copy')}
            </Button>
          </Box>
        </Box>
      )
    }
    const file = handlerReady ? await fileFor($, source) : undefined
    if (!file) {
      return (
        <Box flexDirection="column">
          {block}
          <Box flexDirection="row" justifyContent="flex-end">
            {label(`⧉ /clip ${codeOf(source)}`)}
          </Box>
        </Box>
      )
    }
    return (
      <Box flexDirection="column">
        {block}
        <Box flexDirection="row" justifyContent="flex-end">
          <Link href={`file://${file}`}>{label('⧉ ctrl+click')}</Link>
          <Text dimColor>{` · /clip ${codeOf(source)}`}</Text>
        </Box>
      </Box>
    )
  })
}
