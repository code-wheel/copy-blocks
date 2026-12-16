import type { On } from 'claude-code'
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

// Each hook here stands for the engine: the shell, the files the mod reads, and what the person was told.
const engine = (on: On, opts: { canWrite?: boolean; handler?: boolean } = {}) => {
  let handler = opts.handler !== false
  const ran: { script: string; args: readonly string[]; stdin?: string }[] = []
  const toasts: string[] = []
  // copy-block's note of the last click, as the desktop handler writes it
  const note = { name: '', mtimeMs: 0 }
  on('process.run', (_, e) => {
    const script = e.argv[0] === 'bash' ? `bash ${e.argv.slice(1).join(' ')}` : e.argv[2] ?? ''
    ran.push({ script, args: e.argv.slice(3), stdin: e.init?.stdin })
    if (script.startsWith('bash ') && script.includes('/desktop/install.sh')) handler = !script.endsWith('--remove')
    if (script.startsWith('xdg-mime query default')) return { value: { exitCode: 0, stdout: handler ? 'copy-block.desktop\n' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    const home = script.startsWith('printf %s "$HOME"')
    const exitCode = script.includes('.cache/copy-blocks/$1') && opts.canWrite === false ? 1 : 0
    return { value: { exitCode, stdout: home ? '/home/test' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.stat', (_, e) => {
    if (!e.path.endsWith('/last-click') || note.mtimeMs === 0) return { deny: 'ENOENT' }
    return { value: { kind: 'file' as const, size: note.name.length + 1, mtimeMs: note.mtimeMs, isLink: false } }
  })
  on('fs.read', (_, e) => (e.path.endsWith('/last-click') ? { value: `${note.name}\n` } : { deny: 'ENOENT' }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('command.register', () => ({ value: { command: 'clip' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const xclip = () => ran.filter(r => r.script.startsWith('xclip'))
  const writes = () => ran.filter(r => r.script.includes('.cache/copy-blocks/$1'))
  return { ran, toasts, xclip, writes, note }
}
const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
// a slash command as the person types it at the composer
const clip = (args: string) => ({ command: 'clip', args, origin: { kind: 'composer' as const }, presentation: { isFullscreen: false, columns: 120 } })
const label = async (ui: { find: (q: { type: string; text: string }) => Promise<unknown> }) =>
  (await ui.find({ type: 'Text', text: '✓ copied!' })) ? 'copied' : (await ui.find({ type: 'Text', text: '⧉ copy' })) ? 'copy' : (await ui.find({ type: 'Text', text: '⧉ ctrl+click' })) ? 'ctrl+click' : 'none'

test('fullscreen: one copy mark; a click hands the block to xclip as written, and the mark says "✓ copied!" for two seconds', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const { xclip, writes } = engine(on)
  await $.session.start(START)
  const ui = await $.ui.mount(BLOCK('! cp a b\ncp c d\n', true))
  expect(await label(ui)).toBe('copy')
  await ui.press({ key: 'copy' })
  expect(xclip().length).toBe(1)
  expect(xclip()[0]?.script).toBe('xclip -selection clipboard -i >/dev/null 2>&1')
  expect(xclip()[0]?.stdin).toBe('! cp a b\ncp c d')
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
  const { writes, xclip } = engine(on)
  await $.session.start(START)
  await (await $.ui.mount(BLOCK('! echo the step', false))).unmount()
  expect(writes().length).toBe(1)
  for (const isFullscreen of [true, false]) {
    const ui = await $.ui.mount(BLOCK('systemctl --user disable --now a.service', isFullscreen, true, 'undo'))
    expect(await label(ui)).toBe('none')
    expect(await ui.find({ key: 'copy' })).toBeUndefined()
    expect(await ui.find({ type: 'Link' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: '/clip' })).toBeUndefined()
    await ui.unmount()
  }
  expect(writes().length).toBe(1)
  expect((await $.command.run(clip(''))).text).toBe('clip: copied the newest block: 1 line')
  expect(xclip().at(-1)?.stdin).toBe('! echo the step')
  expect((await $.command.run(clip('2'))).text).toBe('clip: only 1 block drawn so far')
  // any other fence keeps its mark
  const bash = await $.ui.mount(BLOCK('echo with a language', true, true, 'bash'))
  expect(await label(bash)).toBe('copy')
  await bash.unmount()
})

test('/clip copies the newest block, /clip 2 the one before; it says when there is none', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { xclip } = engine(on)
  await $.session.start(START)
  expect((await $.command.run(clip(''))).text).toBe('clip: no code block drawn yet in this session')
  for (const source of ['first block', '! second block']) await (await $.ui.mount(BLOCK(source, false))).unmount()
  expect((await $.command.run(clip(''))).text).toBe('clip: copied the newest block: 1 line')
  expect(xclip().at(-1)?.stdin).toBe('! second block')
  await $.command.run(clip('2'))
  expect(xclip().at(-1)?.stdin).toBe('first block')
  expect((await $.command.run(clip('5'))).text).toBe('clip: only 2 blocks drawn so far')
})

test('/clip <code> copies the block whose mark shows that code, and each mark shows its code', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { xclip } = engine(on)
  await $.session.start(START)
  const ui = await $.ui.mount(BLOCK('echo the first', false))
  const shown = (await ui.find({ type: 'Text', text: ' · /clip ' }))
  const marks = JSON.stringify(await ui.find({ type: 'Box' }))
  await ui.unmount()
  await (await $.ui.mount(BLOCK('echo the second', false))).unmount()
  const code = (marks.match(/\/clip ([0-9a-f]{4})/) ?? [])[1] ?? ''
  expect(code).toMatch(/^[0-9a-f]{4}$/)
  expect((await $.command.run(clip(code))).text).toBe(`clip: copied block ${code}: 1 line`)
  expect(xclip().at(-1)?.stdin).toBe('echo the first')
  expect((await $.command.run(clip('ffff'))).text).toBe('clip: no block drawn in this session shows the code ffff')
  void shown
})
