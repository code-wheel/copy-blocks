import type { On, UiCopyResult } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const BLOCK = (source: string, isFullscreen: boolean, isClosed = true, language = '') =>
  ({
    plugin: 'copy-blocks',
    surface: 'terminal',
    component: 'CodeBlock',
    requestId: `b-${source.replace(/[^a-z0-9]+/gi, '_')}-${isClosed}-${isFullscreen}-${language}`,
    props: { language, source, isClosed },
    viewport: { columns: 120, rows: 40, isFullscreen },
  }) as const

// Each hook here stands for the engine: the shell, the clipboard, the files the mod reads, and what the person was told.
// tmux: is the session in a tmux pane. commands: the blocks run-block reads as a command. pane: what tmux's exit code is.
const engine = (on: On, opts: { canWrite?: boolean; handler?: boolean; tmux?: boolean; commands?: readonly string[]; pane?: number; copy?: UiCopyResult } = {}) => {
  let handler = opts.handler !== false
  const ran: { script: string; args: readonly string[]; stdin?: string }[] = []
  const toasts: string[] = []
  const copies: { text: string; surface?: string }[] = []
  // copy-block's note of the last click, as the desktop handler writes it
  const note = { name: '', mtimeMs: 0 }
  on('process.run', (_, e) => {
    const script = e.argv[0] === 'bash' ? `bash ${e.argv.slice(1).join(' ')}` : e.argv[2] ?? ''
    ran.push({ script, args: e.argv.slice(3), stdin: e.init?.stdin })
    if (script.startsWith('bash ') && script.includes('/desktop/install.sh')) handler = !script.endsWith('--remove')
    if (script.startsWith('xdg-mime query default')) return { value: { exitCode: 0, stdout: handler ? 'copy-block.desktop\n' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    const home = script.startsWith('printf %s "$HOME"')
    const exitCode = script.includes('.cache/copy-blocks/$1') && opts.canWrite === false ? 1
      : script.includes('"$TMUX_PANE" ]') ? (opts.tmux ? 0 : 1)
      : script.endsWith('/desktop/run-block --check') ? (opts.commands?.includes(e.init?.stdin ?? '') ? 0 : 1)
      : script.startsWith('tmux split-window') ? opts.pane ?? 0 : 0
    return { value: { exitCode, stdout: home ? '/home/test' : '', stderr: exitCode && script.startsWith('tmux') ? 'no space for new pane\n' : '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.stat', (_, e) => {
    if (!e.path.endsWith('/last-click') || note.mtimeMs === 0) return { deny: 'ENOENT' }
    return { value: { kind: 'file' as const, size: note.name.length + 1, mtimeMs: note.mtimeMs, isLink: false } }
  })
  on('fs.read', (_, e) => (e.path.endsWith('/last-click') ? { value: `${note.name}\n` } : { deny: 'ENOENT' }))
  on('ui.copy', (_, e) => {
    copies.push({ text: e.text, surface: e.surface })
    return { value: opts.copy ?? { isCopied: true } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('command.register', () => ({ value: { command: 'clip' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const writes = () => ran.filter(r => r.script.includes('.cache/copy-blocks/$1'))
  const panes = () => ran.filter(r => r.script.startsWith('tmux split-window'))
  const checks = () => ran.filter(r => r.script.endsWith('/desktop/run-block --check'))
  return { ran, toasts, copies, writes, panes, checks, note }
}
const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
// a slash command as the person types it at the composer
const clip = (args: string) => ({ command: 'clip', args, origin: { kind: 'composer' as const }, presentation: { isFullscreen: false, columns: 120 } })
const label = async (ui: { find: (q: { type: string; text: string }) => Promise<unknown> }) =>
  (await ui.find({ type: 'Text', text: '✓ copied!' })) ? 'copied' : (await ui.find({ type: 'Text', text: '⧉ copy' })) ? 'copy' : (await ui.find({ type: 'Text', text: '⧉ ctrl+click' })) ? 'ctrl+click' : 'none'

test('fullscreen: one copy mark; a click copies the block as written, and the mark says "✓ copied!" for two seconds', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const { copies, writes } = engine(on)
  await $.session.start(START)
  const ui = await $.ui.mount(BLOCK('! cp a b\ncp c d\n', true))
  expect(await label(ui)).toBe('copy')
  await ui.press({ key: 'copy' })
  expect(copies).toEqual([{ text: '! cp a b\ncp c d', surface: 'terminal' }])
  expect(writes().length).toBe(0)
  expect(await label(ui)).toBe('copied')
  await clock.advance(2100)
  expect(await label(ui)).toBe('copy')
  await ui.unmount()
})

test('the ordinary layout: the block is written to its own file, and the copy mark is a link to it', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { writes } = engine(on)
  await $.session.start(START)
  const ui = await $.ui.mount(BLOCK('! echo one\n', false))
  expect(writes().length).toBe(1)
  expect(writes()[0]?.stdin).toBe('! echo one')
  const name = writes()[0]?.args[1]
  expect(name).toMatch(/^[0-9a-f]{8}-\d+\.copyblock$/)
  expect((await ui.find({ type: 'Link' }))?.props.href).toBe(`file:///home/test/.cache/copy-blocks/${name}`)
  expect(await ui.find({ key: 'copy' })).toBeUndefined()
  expect(await label(ui)).toBe('ctrl+click')
  await ui.unmount()
})

test('the ordinary layout: a click the desktop handler notes turns that block\'s mark into "✓ copied!", and only that one', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const { writes, note } = engine(on)
  note.name = 'older.copyblock'; note.mtimeMs = 500   // a note from before the session: not a click now
  await $.session.start(START)
  const one = await $.ui.mount(BLOCK('echo one', false))
  const two = await $.ui.mount(BLOCK('echo two', false))
  await clock.advance(600)
  expect([await label(one), await label(two)]).toEqual(['ctrl+click', 'ctrl+click'])
  note.name = writes().find(w => w.stdin === 'echo two')?.args[1] ?? ''; note.mtimeMs = clock.now()
  await clock.advance(600)
  expect([await label(one), await label(two)]).toEqual(['ctrl+click', 'copied'])
  await clock.advance(2100)
  expect(await label(two)).toBe('ctrl+click')
  await one.unmount(); await two.unmount()
})

test('the ordinary layout: where the file cannot be written, no link that would copy nothing: the mark points to /clip', async ($, on) => {
  mock.clock(on, { now: 1000 })
  engine(on, { canWrite: false })
  await $.session.start(START)
  const ui = await $.ui.mount(BLOCK('echo two', false))
  expect(await ui.find({ type: 'Link' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: '⧉ /clip' }))?.text).toMatch(/^⧉ \/clip [0-9a-f]{4}$/)
  await ui.unmount()
})

test('the ordinary layout, before /clip setup: no link (it would open the block in an editor), and no file written; after setup, the link', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { writes, ran } = engine(on, { handler: false })
  await $.session.start(START)
  const before = await $.ui.mount(BLOCK('echo three', false))
  expect(await before.find({ type: 'Link' })).toBeUndefined()
  expect((await before.find({ type: 'Text', text: '⧉ /clip' }))?.text).toMatch(/^⧉ \/clip [0-9a-f]{4}$/)
  expect(writes().length).toBe(0)
  await before.unmount()
  const done = await $.command.run(clip('setup'))
  expect(done.text).toBe('clip setup: done. In the ordinary layout, ctrl+click "⧉ ctrl+click" under a code block to copy it')
  expect(ran.some(r => r.script.startsWith('bash ') && r.script.endsWith('/desktop/install.sh'))).toBe(true)
  const after = await $.ui.mount(BLOCK('echo four', false))
  expect((await after.find({ type: 'Link' }))?.props.href).toMatch(/^file:\/\/\/home\/test\/\.cache\/copy-blocks\/[0-9a-f]{8}-\d+\.copyblock$/)
  await after.unmount()
  expect((await $.command.run(clip('setup remove'))).text).toBe('clip setup: the desktop handler is taken out')
})

test('a block still streaming gets nothing', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { writes } = engine(on)
  await $.session.start(START)
  const ui = await $.ui.mount(BLOCK('', false, false))
  expect(await ui.find({ type: 'Link' })).toBeUndefined()
  expect(writes().length).toBe(0)
  await ui.unmount()
})

test('a block fenced undo gets no mark in either layout, no file, and /clip never hands it out', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { writes, copies } = engine(on, { tmux: true, commands: ['systemctl --user disable --now a.service'] })
  await $.session.start(START)
  await (await $.ui.mount(BLOCK('! echo the step', false))).unmount()
  expect(writes().length).toBe(1)
  for (const isFullscreen of [true, false]) {
    const ui = await $.ui.mount(BLOCK('systemctl --user disable --now a.service', isFullscreen, true, 'undo'))
    expect(await label(ui)).toBe('none')
    expect(await ui.find({ key: 'copy' })).toBeUndefined()
    expect(await ui.find({ key: 'run' })).toBeUndefined()
    expect(await ui.find({ type: 'Link' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: '/clip' })).toBeUndefined()
    await ui.unmount()
  }
  expect(writes().length).toBe(1)
  expect((await $.command.run(clip(''))).text).toBe('clip: copied the newest block: 1 line')
  expect(copies.at(-1)?.text).toBe('! echo the step')
  expect((await $.command.run(clip('2'))).text).toBe('clip: only 1 block drawn so far')
  // any other fence keeps its mark
  const bash = await $.ui.mount(BLOCK('echo with a language', true, true, 'bash'))
  expect(await label(bash)).toBe('copy')
  await bash.unmount()
})

test('/clip copies the newest block, /clip 2 the one before; it says when there is none', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { copies } = engine(on)
  await $.session.start(START)
  expect((await $.command.run(clip(''))).text).toBe('clip: no code block drawn yet in this session')
  for (const source of ['first block', '! second block']) await (await $.ui.mount(BLOCK(source, false))).unmount()
  expect((await $.command.run(clip(''))).text).toBe('clip: copied the newest block: 1 line')
  expect(copies.at(-1)?.text).toBe('! second block')
  await $.command.run(clip('2'))
  expect(copies.at(-1)?.text).toBe('first block')
  expect((await $.command.run(clip('5'))).text).toBe('clip: only 2 blocks drawn so far')
})

test('/clip <code> copies the block whose mark shows that code, and each mark shows its code', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { copies } = engine(on)
  await $.session.start(START)
  const ui = await $.ui.mount(BLOCK('echo the first', false))
  const shown = (await ui.find({ type: 'Text', text: ' · /clip ' }))
  const marks = JSON.stringify(await ui.find({ type: 'Box' }))
  await ui.unmount()
  await (await $.ui.mount(BLOCK('echo the second', false))).unmount()
  const code = (marks.match(/\/clip ([0-9a-f]{4})/) ?? [])[1] ?? ''
  expect(code).toMatch(/^[0-9a-f]{4}$/)
  expect((await $.command.run(clip(code))).text).toBe(`clip: copied block ${code}: 1 line`)
  expect(copies.at(-1)?.text).toBe('echo the first')
  expect((await $.command.run(clip('ffff'))).text).toBe('clip: no block drawn in this session shows the code ffff')
  void shown
})

test('a copy that reached no clipboard says so: no "copied!", and why', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { toasts } = engine(on, { copy: { isCopied: false, reason: 'no-clipboard' } })
  await $.session.start(START)
  const ui = await $.ui.mount(BLOCK('echo one', true))
  await ui.press({ key: 'copy' })
  expect(await label(ui)).toBe('copy')
  expect(toasts).toEqual(['not copied: no clipboard was reached (on Linux, xclip or wl-copy gives it one)'])
  expect((await $.command.run(clip(''))).text).toBe('clip: not copied')
  await ui.unmount()
})

test('in tmux, a block that reads as a command gets a run mark; a press hands its file to run-block in a new pane', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { writes, panes, checks, copies } = engine(on, { tmux: true, commands: ['echo one'] })
  await $.session.start(START)
  const ui = await $.ui.mount(BLOCK('echo one\n', true))
  expect((await ui.find({ key: 'run' }))?.text).toBe('▶ run')
  expect([writes().length, panes().length]).toEqual([0, 0])   // drawing the mark writes and opens nothing
  await ui.press({ key: 'run' })
  expect(writes()[0]?.stdin).toBe('echo one')
  expect(panes().length).toBe(1)
  expect(panes()[0]?.args[1]).toMatch(/\/desktop\/run-block$/)
  expect(panes()[0]?.args[2]).toBe(`/home/test/.cache/copy-blocks/${writes()[0]?.args[1]}`)
  expect(panes()[0]?.script).not.toContain('echo one')
  expect(copies.length).toBe(0)
  await ui.unmount()
  await (await $.ui.mount(BLOCK('echo one\n', false))).unmount()
  expect(checks().length).toBe(1)   // drawn again: not asked again
})

test('no run mark: outside tmux, on text that is no command, and under another language', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { checks } = engine(on, { tmux: true, commands: ['echo one', 'print(1)'] })
  await $.session.start(START)
  for (const [source, language, has] of [['echo one', '', true], ['echo one', 'bash', true], ['approve 12 ab: yes', '', false], ['print(1)', 'python', false]] as const) {
    const ui = await $.ui.mount(BLOCK(source, true, true, language))
    expect([source, language, (await ui.find({ key: 'run' })) !== undefined]).toEqual([source, language, has])
    expect(await label(ui)).toBe('copy')
    await ui.unmount()
  }
  expect(checks().some(c => c.stdin === 'print(1)')).toBe(false)
})

test('outside tmux nothing is asked and nothing offers a run', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { checks, panes } = engine(on, { commands: ['echo one'] })
  await $.session.start(START)
  const ui = await $.ui.mount(BLOCK('echo one', true))
  expect(await ui.find({ key: 'run' })).toBeUndefined()
  await ui.unmount()
  expect((await $.command.run(clip('run'))).text).toBe('clip: not run: this session is not in tmux, so there is no pane to run it in')
  expect([checks().length, panes().length]).toEqual([0, 0])
})

test('the ordinary layout: the run mark is the command to type, and tmux saying no is passed on', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { toasts } = engine(on, { tmux: true, commands: ['echo one'], pane: 1 })
  await $.session.start(START)
  const ui = await $.ui.mount(BLOCK('echo one', false))
  expect((await ui.find({ type: 'Text', text: '▶ /clip run' }))?.text).toMatch(/^ · ▶ \/clip run [0-9a-f]{4}$/)
  await ui.unmount()
  const full = await $.ui.mount(BLOCK('echo one', true))
  await full.press({ key: 'run' })
  expect(toasts).toEqual(['not run: tmux opened no pane: no space for new pane'])
  await full.unmount()
})

test('/clip run opens a pane for the person at the prompt, never for another plugin', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { panes, writes } = engine(on, { tmux: true })
  await $.session.start(START)
  for (const source of ['echo first', 'echo second']) await (await $.ui.mount(BLOCK(source, true))).unmount()
  const asked = await $.command.run({ ...clip('run'), origin: { kind: 'plugin' as const, name: 'other' } })
  expect(asked.text).toBe('clip: run is only for the person at the prompt')
  expect(panes().length).toBe(0)
  expect((await $.command.run(clip('run'))).text).toBe('clip: the newest block is in the pane that just opened: Enter there runs it')
  expect(writes().at(-1)?.stdin).toBe('echo second')
  await $.command.run(clip('run 2'))
  expect(writes().at(-1)?.stdin).toBe('echo first')
  expect(panes().length).toBe(2)
})
